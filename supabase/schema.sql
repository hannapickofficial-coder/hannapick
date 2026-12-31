-- 한나픽 주문 시스템 DB. Supabase > SQL Editor에 전체를 붙여넣고 한 번 실행하세요.
-- 고객(비로그인)은 표를 직접 읽거나 쓸 수 없고, 아래 함수만 부를 수 있습니다.
--   get_shop(상품 보기) · get_claims(호명된 내 상품) · check_coupon(쿠폰 확인) · get_benefit(확인된 내 혜택) · is_combined(합배송 여부) · place_order(주문) · lookup_order(내 주문 조회)

create table admins (user_id uuid primary key references auth.users(id) on delete cascade);

create function is_admin() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from admins where user_id = auth.uid()) $$;

create table settings (key text primary key, value jsonb not null);

create table lives (
  id bigint generated always as identity primary key,
  title text not null, live_date date not null default (now() at time zone 'Asia/Seoul')::date,
  is_open boolean not null default true, created_at timestamptz not null default now()
);

create table products (
  id bigint generated always as identity primary key,
  live_id bigint not null references lives(id),
  no int not null, name text not null, price int not null check (price >= 0),
  cost int check (cost >= 0), vendor text, code text, image_url text, info text,
  route text not null default 'cj' check (route in ('hanjin','cj','vendor')),
  is_active boolean not null default true, needs_note boolean not null default false, created_at timestamptz not null default now(),
  unique (live_id, no)
);

create table variants (
  id bigint generated always as identity primary key,
  product_id bigint not null references products(id) on delete cascade,
  name text not null default 'FREE',
  stock int check (stock >= 0)            -- 비어 있으면 수량 제한 없음
);

create table coupons (
  code text primary key,
  amount int not null check (amount > 0), is_active boolean not null default true
);

create sequence order_no_seq;
create table orders (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique,                  -- 두 번 눌러도 주문은 한 번만
  order_no text not null unique default to_char(now() at time zone 'Asia/Seoul','YYMMDD') || '-' || lpad(nextval('order_no_seq')::text, 4, '0'),
  live_id bigint references lives(id),
  source text not null default 'web' check (source in ('web','sms')),
  nickname text not null, depositor text, recipient text not null, phone text not null,
  zip text not null, addr1 text not null, addr2 text not null default '', memo text not null default '',
  ship_type text not null default 'normal' check (ship_type in ('normal','island','free','combined','welcome','manual')),
  request text not null default '',   -- 고객 요청사항
  items_total int not null, shipping_fee int not null check (shipping_fee >= 0),
  coupon_code text, discount int not null default 0 check (discount >= 0),
  credit_used int not null default 0 check (credit_used >= 0),   -- 적립금 사용
  total int generated always as (items_total + shipping_fee - discount - credit_used) stored,
  pay_status text not null default 'pending' check (pay_status in ('pending','paid','cancelled','refunded')),
  paid_at timestamptz, paid_via text check (paid_via in ('kakao','kbank','manual','credit')),
  bank_txn_id bigint,
  benefit_id bigint, welcome_used boolean not null default false,
  combined_with uuid references orders(id),   -- 합배송: 배송비를 낸 첫 주문
  needs_check text, admin_memo text not null default '',
  agreed_at timestamptz, created_at timestamptz not null default now(),
  constraint total_ok check (items_total + shipping_fee - discount - credit_used >= 0)
);
create index on orders (created_at);
create index on orders (phone);

create table order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete cascade,
  product_id bigint references products(id) on delete set null,
  variant_id bigint references variants(id) on delete set null,
  no int, name text not null, option text not null, price int not null, cost int, vendor text,
  qty int not null check (qty > 0),
  route text not null default 'cj' check (route in ('hanjin','cj','vendor')),
  ship_status text not null default 'ready' check (ship_status in ('ready','hold','backorder','shipped')),
  courier text, tracking_no text, shipped_at timestamptz
);
create index on order_items (order_id);

-- 라이브에서 호명된 사람과 상품
create function nick_key(t text) returns text language sql immutable set search_path = pg_catalog as
$$ select regexp_replace(regexp_replace(lower(normalize(t, NFC)), '\s', '', 'g'), '^@', '') $$;
create table claims (
  id bigint generated always as identity primary key,
  live_id bigint not null references lives(id),
  variant_id bigint not null references variants(id),
  nickname text not null check (nick_key(nickname) <> ''),
  nick_key text generated always as (nick_key(nickname)) stored,
  qty int not null default 1 check (qty between 1 and 30),
  state text not null default 'open' check (state in ('open','ordered')),
  order_id uuid references orders(id), created_at timestamptz not null default now()
);
create unique index on claims (live_id, variant_id, nick_key) where state = 'open';

-- 관리자가 확인한 닉네임의 웰컴무배·적립금
create table benefits (
  id bigint generated always as identity primary key,
  nickname text not null check (nick_key(nickname) <> ''),
  nick_key text generated always as (nick_key(nickname)) stored unique,
  phone text not null default '',          -- 적어 두면 연락처까지 같아야 쓸 수 있음
  welcome boolean not null default false,  -- 웰컴무배 1회
  credit int not null default 0 check (credit >= 0),
  memo text not null default '', created_at timestamptz not null default now()
);
alter table orders add foreign key (benefit_id) references benefits(id) on delete set null;

create table bank_txns (
  id bigint generated always as identity primary key,
  bank text not null check (bank in ('kakao','kbank')),
  txn_at timestamptz not null, name text not null, amount int not null check (amount > 0),
  state text not null default 'open' check (state in ('open','matched','ignored')),
  dedupe text not null unique              -- 같은 파일을 다시 올려도 중복 저장되지 않음
);
alter table orders add foreign key (bank_txn_id) references bank_txns(id);

-- 주문과 별개로 발주서에 직접 추가한 상품
create table purchase_extras (
  id bigint generated always as identity primary key,
  live_id bigint references lives(id), vendor text not null, name text not null, option text not null default '',
  qty int not null check (qty > 0), direct boolean not null default false,
  recipient text not null default '', phone text not null default '', zip text not null default '', address text not null default '',
  memo text not null default '', code text not null default '', price int check (price >= 0), backorder boolean not null default false,
  created_at timestamptz not null default now()
);

-- 권한: 로그인한 관리자만 표에 접근
do $$ declare t text; begin
  foreach t in array array['admins','settings','lives','products','variants','coupons','orders','order_items','claims','benefits','bank_txns','purchase_extras'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon', t);
    if t <> 'admins' then
      execute format('grant select, insert, update, delete on %I to authenticated', t);
      execute format('create policy admin_all on %I for all to authenticated using (is_admin()) with check (is_admin())', t);
    end if;
  end loop;
end $$;
revoke all on admins from authenticated;
revoke all on sequence order_no_seq from anon;

-- 고객 화면에 보일 내용 (매입가·업체명은 절대 포함하지 않음)
create function get_shop() returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'settings', (select value from settings where key = 'shop'),
    'live', (select jsonb_build_object('id', id, 'title', title) from lives where is_open order by id desc limit 1),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'no', p.no, 'name', p.name, 'price', p.price, 'image_url', p.image_url, 'info', p.info, 'needs_note', p.needs_note,
        'variants', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'stock', v.stock) order by v.id), '[]') from variants v where v.product_id = p.id)
      ) order by p.no)
      from products p where (select value->>'mode' from settings where key = 'shop') = 'catalog' and p.is_active and p.live_id = (select id from lives where is_open order by id desc limit 1)), '[]'))
$$;

-- 닉네임으로 내 호명 상품 보기
create function get_claims(p_nick text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'qty', c.qty, 'option', v.name, 'no', p.no, 'name', p.name, 'price', p.price, 'image_url', p.image_url, 'info', p.info) order by c.id), '[]')
  from claims c join variants v on v.id = c.variant_id join products p on p.id = v.product_id
  where c.state = 'open' and c.nick_key = nick_key(p_nick) and c.live_id = (select id from lives where is_open order by id desc limit 1)
$$;

-- 내 혜택: 관리자가 등록한 닉네임만 (연락처가 등록돼 있으면 연락처도 확인)
create function get_benefit(p_nick text, p_phone text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('welcome', welcome, 'credit', credit) from benefits
  where nick_key = nick_key(p_nick) and (phone = '' or phone = regexp_replace(p_phone, '\D', '', 'g')) and (welcome or credit > 0)
$$;
create function grant_credit(p_id bigint, p_delta int) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  update benefits set credit = credit + p_delta where id = p_id and credit + p_delta >= 0;
  if not found then raise exception 'NO_CREDIT'; end if;
end $$;

create function check_coupon(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('code', code, 'amount', amount) from coupons
  where upper(code) = upper(trim(p_code)) and is_active
$$;

create function is_island(p_zip text) returns boolean language sql stable security definer set search_path = public as $$
  select p_zip ~ '^\d{5}$' and exists (select 1 from settings, jsonb_array_elements(value->'islands') r where key = 'shop' and p_zip between lpad(r->>0, 5, '0') and lpad(r->>1, 5, '0'))
$$;
-- p_island: 고객이 도서산간을 직접 고른 경우. 우편번호가 도서산간이면 일반을 골라도 도서산간으로 계산
create function shipping_for(p_goods int, p_zip text, p_island boolean) returns int language plpgsql stable security definer set search_path = public as $$
declare s jsonb;
begin
  select value into s from settings where key = 'shop';
  if p_goods >= (s->>'free_over')::int then return 0; end if;
  return (s->>case when p_island or is_island(p_zip) then 'fee_island' else 'fee' end)::int;
end $$;

-- 합배송: 같은 라이브, 같은 받는분·연락처·주소이고 아직 출고 전인 주문
create function parcel_of(p_live bigint, p_phone text, p_name text, p_zip text, p_addr text) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(o.combined_with, o.id) from orders o
  where o.live_id = p_live and o.phone = regexp_replace(p_phone, '\D', '', 'g') and o.recipient = trim(p_name) and o.zip = p_zip
    and regexp_replace(o.addr1 || o.addr2, '\s', '', 'g') = regexp_replace(p_addr, '\s', '', 'g')
    and o.pay_status in ('pending','paid') and exists (select 1 from order_items i where i.order_id = o.id and i.ship_status <> 'shipped')
  order by o.created_at limit 1
$$;
create function is_combined(p_phone text, p_name text, p_zip text, p_addr text) returns boolean language sql stable security definer set search_path = public as $$
  select parcel_of((select id from lives where is_open order by id desc limit 1), p_phone, p_name, p_zip, p_addr) is not null
$$;
-- 배송비를 낸 주문이 취소되면, 묶여 있던 주문을 '확인 필요'로 표시
create function flag_combined(p_order uuid) returns void language sql security definer set search_path = public as $$
  update orders set needs_check = null where id = p_order and needs_check like '합배송%';
  update orders set needs_check = concat_ws(' / ', needs_check, '합배송 첫 주문이 취소됨, 배송비 확인') where combined_with = p_order and pay_status in ('pending','paid') and coalesce(needs_check, '') not like '%합배송%'
$$;

-- 주문 접수: 금액·재고는 서버가 다시 계산하므로 화면에서 조작할 수 없음
create function place_order(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare it record; v record; o orders; goods int := 0; ship int; disc int := 0; c coupons; ph text; lv bigint; adm boolean := is_admin(); cl bigint[]; par uuid; isl boolean := coalesce(p->>'ship_type', '') = 'island'; b benefits; want_w boolean := coalesce((p->>'use_welcome')::boolean, false); cr int := coalesce((p->>'use_credit')::int, 0); used_w boolean := false;
begin
  select * into o from orders where request_id = (p->>'request_id')::uuid;
  if found then return jsonb_build_object('id', o.id, 'order_no', o.order_no, 'total', o.total); end if;

  ph := regexp_replace(coalesce(p->>'phone',''), '\D', '', 'g');
  if ph !~ '^0\d{8,11}$' then raise exception 'BAD_PHONE'; end if;
  if coalesce(p->>'zip','') !~ '^\d{5}$' then raise exception 'BAD_ZIP'; end if;
  if trim(coalesce(p->>'nickname','')) = '' or trim(coalesce(p->>'recipient','')) = '' or trim(coalesce(p->>'addr1','')) = '' then raise exception 'MISSING'; end if;
  if length(p::text) > 8000 then raise exception 'TOO_LONG'; end if;
  if not adm then
    if not coalesce((p->>'agree')::boolean, false) then raise exception 'NEED_AGREE'; end if;
    if (select count(*) from orders where phone = ph and created_at > now() - interval '10 minutes') >= 10 then raise exception 'TOO_MANY'; end if;
  end if;
  select id into lv from lives where is_open order by id desc limit 1;
  if lv is null then raise exception 'CLOSED'; end if;
  if jsonb_typeof(p->'claim_ids') = 'array' then
    -- 호명 주문: 본인 닉네임으로 호명된 상품만, 한 번만 주문 가능
    select array_agg(distinct x::bigint) into cl from jsonb_array_elements_text(p->'claim_ids') x;
    perform 1 from claims where id = any(cl) order by id for update;
    if cl is null or (select count(*) from claims where id = any(cl) and state = 'open' and live_id = lv and nick_key = nick_key(p->>'nickname')) <> cardinality(cl) then raise exception 'CLAIM_CHANGED'; end if;
    p := jsonb_set(p, '{items}', (select jsonb_agg(jsonb_build_object('variant_id', variant_id, 'qty', qty)) from claims where id = any(cl)));
  elsif not adm and (select value->>'mode' from settings where key = 'shop') = 'claim' then raise exception 'NEED_CLAIM';
  end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') not between 1 and 50 then raise exception 'EMPTY'; end if;

  perform pg_advisory_xact_lock(hashtext(ph));
  par := parcel_of(lv, ph, p->>'recipient', p->>'zip', (p->>'addr1') || coalesce(p->>'addr2',''));
  insert into orders (combined_with, request_id, live_id, source, nickname, depositor, recipient, phone, zip, addr1, addr2, memo, items_total, shipping_fee, agreed_at)
  values (par, (p->>'request_id')::uuid, lv, case when adm and p->>'source' = 'sms' then 'sms' else 'web' end,
    trim(p->>'nickname'), nullif(trim(coalesce(p->>'depositor','')), ''), trim(p->>'recipient'), ph, p->>'zip', trim(p->>'addr1'),
    trim(coalesce(p->>'addr2','')), trim(coalesce(p->>'memo','')), 0, 0,
    case when coalesce((p->>'agree')::boolean, false) then now() end)
  returning * into o;

  -- 같은 옵션은 합치고 번호순으로 잠가 동시 주문에도 재고가 꼬이지 않게 함
  for it in select (x->>'variant_id')::bigint vid, left(trim(regexp_replace(coalesce(x->>'note',''), '\s+', ' ', 'g')), 60) note, sum((x->>'qty')::int)::int q, min((x->>'qty')::int) mn from jsonb_array_elements(p->'items') x group by 1, 2 order by 1, 2 loop
    if it.mn < 1 or it.q > 30 then raise exception 'BAD_QTY'; end if;
    select va.id, va.name opt, va.stock, pr.id pid, pr.no, pr.name, pr.price, pr.cost, pr.vendor, pr.route, pr.needs_note into v
      from variants va join products pr on pr.id = va.product_id
      where va.id = it.vid and pr.live_id = lv and (pr.is_active or adm) for update of va;
    if not found then raise exception 'GONE'; end if;
    if v.needs_note and it.note = '' then raise exception 'NEED_NOTE'; end if;
    if v.stock is not null and v.stock < it.q then raise exception 'SOLD_OUT:%번 %', v.no, v.opt; end if;
    update variants set stock = stock - it.q where id = v.id and stock is not null;
    insert into order_items (order_id, product_id, variant_id, no, name, option, price, cost, vendor, qty, route)
      values (o.id, v.pid, v.id, v.no, v.name, case when v.needs_note then it.note else v.opt end, v.price, v.cost, v.vendor, it.q, v.route);
    goods := goods + v.price * it.q;
  end loop;

  if trim(coalesce(p->>'coupon','')) <> '' then
    select * into c from coupons where upper(code) = upper(trim(p->>'coupon')) and is_active;
    if not found then raise exception 'BAD_COUPON'; end if;
    disc := least(c.amount, goods);
  end if;
  ship := case when par is not null then 0 else shipping_for(goods, p->>'zip', isl) end;
  if want_w or cr <> 0 then
    if cr < 0 then raise exception 'NO_CREDIT'; end if;
    select * into b from benefits where nick_key = nick_key(p->>'nickname') and (adm or phone = '' or phone = ph) for update;
    if not found or (want_w and not b.welcome) then raise exception 'NO_BENEFIT'; end if;
    if want_w and ship > 0 then used_w := true; ship := 0; end if;   -- 이미 무료면 웰컴무배를 쓰지 않고 남겨 둠
    if cr > b.credit then raise exception 'NO_CREDIT'; end if;
    cr := least(cr, goods + ship - disc);
    update benefits set credit = credit - cr, welcome = welcome and not used_w where id = b.id;
  end if;
  if p ? 'expected_total' and (p->>'expected_total')::int <> goods + ship - disc - cr then raise exception 'PRICE_CHANGED'; end if;

  update orders set request = trim(coalesce(p->>'request','')), ship_type = case when used_w then 'welcome' when par is not null then 'combined' when ship = 0 then 'free' when isl or is_island(o.zip) then 'island' else 'normal' end, benefit_id = case when used_w or cr > 0 then b.id end, welcome_used = used_w, credit_used = cr, needs_check = case when (used_w or cr > 0) and b.phone = '' and not adm then '혜택 사용, 닉네임 본인 확인' end, items_total = goods, shipping_fee = ship, discount = disc, coupon_code = c.code where id = o.id returning * into o;
  if o.total = 0 then update orders set pay_status = 'paid', paid_at = now(), paid_via = 'credit' where id = o.id; end if;
  update claims set state = 'ordered', order_id = o.id where id = any(cl);
  return jsonb_build_object('id', o.id, 'order_no', o.order_no, 'total', o.total);
end $$;

-- 주문조회: 연락처와 받는분 이름이 모두 맞아야 하고, 주소는 돌려주지 않음
create function lookup_order(p_phone text, p_name text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]') from (
    select jsonb_build_object('id', o.id, 'order_no', o.order_no, 'created_at', o.created_at, 'total', o.total, 'shipping_fee', o.shipping_fee, 'ship_type', o.ship_type, 'discount', o.discount, 'credit_used', o.credit_used,
      'pay_status', o.pay_status,
      'items', (select jsonb_agg(jsonb_build_object('no', i.no, 'name', i.name, 'option', i.option, 'qty', i.qty, 'price', i.price,
        'ship_status', i.ship_status, 'courier', i.courier, 'tracking_no', i.tracking_no) order by i.id) from order_items i where i.order_id = o.id)) x
    from orders o
    where o.phone = regexp_replace(p_phone, '\D', '', 'g') and o.recipient = trim(p_name) and o.created_at > now() - interval '90 days'
    order by o.created_at desc limit 20) t
$$;

create function restore_stock(p_order uuid) returns void language sql security definer set search_path = public as $$
  update variants v set stock = v.stock + i.q
  from (select variant_id, sum(qty)::int q from order_items where order_id = p_order and ship_status <> 'shipped' group by 1) i
  where v.id = i.variant_id and v.stock is not null
$$;

create function cancel_order(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into o from orders where id = p_id for update;
  if o.pay_status in ('cancelled','refunded') then return; end if;
  update orders set pay_status = case when o.pay_status = 'paid' then 'refunded' else 'cancelled' end where id = p_id;
  update benefits set credit = credit + o.credit_used, welcome = welcome or o.welcome_used where id = o.benefit_id;
  perform restore_stock(p_id);
  perform flag_combined(p_id);
end $$;

-- 관리자가 결제 전 주문에 쿠폰·적립금·배송비를 적용
create function adjust_order(p_id uuid, p_coupon text, p_credit int, p_shipping int, p_type text) returns int language plpgsql security definer set search_path = public as $$
declare o orders; c coupons; disc int := 0; b benefits; w boolean; d int;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into o from orders where id = p_id for update;
  if o.pay_status is distinct from 'pending' then raise exception 'NOT_PENDING'; end if;
  if coalesce(p_coupon, '') <> '' then
    select * into c from coupons where code = p_coupon and (is_active or code = o.coupon_code);
    if not found then raise exception 'BAD_COUPON'; end if;
    disc := least(c.amount, o.items_total);
  end if;
  w := coalesce(p_type, o.ship_type) = 'welcome'; d := coalesce(p_credit, 0) - o.credit_used;
  if coalesce(p_credit, 0) < 0 then raise exception 'NO_CREDIT'; end if;
  if d <> 0 or w <> o.welcome_used then
    select * into b from benefits where id = o.benefit_id or (o.benefit_id is null and nick_key = nick_key(o.nickname)) for update;
    if not found or (w and not o.welcome_used and not b.welcome) then raise exception 'NO_BENEFIT'; end if;
    if d > b.credit then raise exception 'NO_CREDIT'; end if;
    update benefits set credit = credit - d, welcome = case when w = o.welcome_used then welcome else not w end where id = b.id;
    update orders set benefit_id = b.id, welcome_used = w where id = p_id;
  end if;
  update orders set coupon_code = c.code, discount = disc, credit_used = coalesce(p_credit, 0), ship_type = coalesce(p_type, ship_type), shipping_fee = coalesce(p_shipping, o.shipping_fee)
    where id = p_id returning * into o;
  return o.total;
end $$;

create function mark_paid(p_id uuid, p_via text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  update orders set pay_status = 'paid', paid_at = now(), paid_via = p_via where id = p_id and pay_status = 'pending';
  if not found then raise exception 'NOT_PENDING'; end if;
end $$;

-- 입금 1건을 주문(여러 건 합산 가능)에 연결
create function link_deposit(p_txn bigint, p_orders uuid[]) returns void language plpgsql security definer set search_path = public as $$
declare t bank_txns; s int; n int;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into t from bank_txns where id = p_txn for update;
  if t.state is distinct from 'open' then raise exception 'TXN_USED'; end if;
  perform 1 from orders where id = any(p_orders) for update;
  select count(*), sum(total) into n, s from orders where id = any(p_orders) and pay_status = 'pending';
  if n = 0 or n <> cardinality(p_orders) then raise exception 'NOT_PENDING'; end if;
  update orders set pay_status = 'paid', paid_at = t.txn_at, paid_via = t.bank, bank_txn_id = t.id,
    needs_check = coalesce(case when s <> t.amount then format('입금 %s원 / 주문 %s원 차이', t.amount, s) end, needs_check)
    where id = any(p_orders);
  update bank_txns set state = 'matched' where id = p_txn;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function nick_key(text), get_shop(), get_claims(text), get_benefit(text, text), check_coupon(text), is_combined(text, text, text, text), place_order(jsonb), lookup_order(text, text) to anon, authenticated;
grant execute on function is_admin(), grant_credit(bigint, int), cancel_order(uuid), adjust_order(uuid, text, int, int, text), mark_paid(uuid, text), link_deposit(bigint, uuid[]) to authenticated;

-- 지난번 배송지: 닉네임과 연락처가 모두 맞는 '결제완료' 주문만 씀. 화면에는 일부를 가려서 돌려주고, 전체 주소는 서버 안에서만 씀
create function last_dest(p_nick text, p_phone text) returns orders language sql stable security definer set search_path = public as $$
  select o from orders o
  where o.phone = regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') and nick_key(o.nickname) = nick_key(p_nick) and nick_key(p_nick) <> ''
    and o.pay_status = 'paid' and o.zip ~ '^\d{5}$' and trim(o.addr1) <> '' and trim(o.recipient) <> ''
  order by o.created_at desc limit 1
$$;
create function dest_island(o orders) returns boolean language sql stable security definer set search_path = public as $$
  select o.ship_type = 'island' or is_island(o.zip) or o.addr1 ~ '^\s*제주' or o.addr1 ~ '울릉군'
$$;
create function get_last_address(p_nick text, p_phone text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o orders; w text[]; n text;
begin
  o := last_dest(p_nick, p_phone); if o.id is null then return null; end if;
  w := regexp_split_to_array(trim(o.addr1), '\s+'); n := trim(o.recipient);
  return jsonb_build_object(
    'name', case when length(n) <= 1 then '*' when length(n) = 2 then left(n, 1) || '*' else left(n, 1) || repeat('*', length(n) - 2) || right(n, 1) end,
    'addr', case when cardinality(w) >= 3 then w[1] || ' ' || w[2] || ' ' || left(w[3], 2) || '○○' else left(trim(o.addr1), 4) || '○○' end,
    'memo', trim(coalesce(o.memo, '')) <> '', 'island', dest_island(o),
    'combined', parcel_of((select id from lives where is_open order by id desc limit 1), o.phone, o.recipient, o.zip, o.addr1 || o.addr2) is not null);
end $$;
-- 지난번 배송지로 주문: 주소만 서버에서 채우고 나머지 확인은 place_order가 그대로 함
create function place_order_last(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  o := last_dest(p->>'nickname', p->>'phone'); if o.id is null then raise exception 'NO_LAST'; end if;
  return place_order(p || jsonb_build_object('recipient', o.recipient, 'zip', o.zip, 'addr1', o.addr1, 'addr2', o.addr2, 'source', 'web',
    'memo', coalesce(nullif(trim(coalesce(p->>'memo', '')), ''), o.memo, ''), 'ship_type', case when dest_island(o) then 'island' else coalesce(p->>'ship_type', 'normal') end));
end $$;
revoke all on function last_dest(text, text), dest_island(orders), get_last_address(text, text), place_order_last(jsonb) from public, anon, authenticated;
grant execute on function get_last_address(text, text), place_order_last(jsonb) to anon, authenticated;

-- 상품 사진 보관함
insert into storage.buckets (id, name, public) values ('products', 'products', true) on conflict do nothing;
create policy products_admin on storage.objects for all to authenticated using (bucket_id = 'products' and is_admin()) with check (bucket_id = 'products' and is_admin());

-- 처음 설정값 (관리자 화면 > 설정에서 수정)
insert into settings values ('shop', '{"name": "HANNA PICK", "intro": "라이브에서 호명된 상품을 확인하고 주문해 주세요", "bank": "카카오뱅크", "account": "", "holder": "이한나", "contact_url": "", "fee": 4000, "fee_island": 7000, "free_over": 100000, "notices": [{"title": "주문 방법", "body": "1. 라이브에서 호명되면 이 페이지에 닉네임을 적어주세요.\n2. 내 상품을 확인하고 배송지를 적은 뒤 주문해 주세요.\n3. 계좌이체는 닉네임으로 입금한 뒤 \"입완\"을 남겨주세요."}, {"title": "입금 안내", "body": "입금자명은 닉네임과 똑같이 적어주세요.\n라이브가 끝난 뒤 입금되지 않은 주문은 자동으로 취소됩니다."}, {"title": "배송 안내", "body": "10만원 미만 주문은 배송비 4,000원, 도서산간은 7,000원입니다.\n10만원 이상은 무료배송입니다.\n같은 라이브에서 같은 곳으로 나눠 주문하면 배송비는 한 번만 받습니다."}, {"title": "교환·반품", "body": ""}], "business": "", "privacy": "수집 항목: 닉네임, 입금자명, 받는분 이름, 연락처, 주소\n이용 목적: 주문 확인, 결제, 배송, 고객 문의 응대\n제공: 배송을 위해 택배사와 직접 발송하는 업체에 이름, 연락처, 주소를 전달합니다.\n보관: 관련 법령이 정한 기간 동안 보관 후 삭제합니다.\n동의하지 않으면 주문할 수 없습니다.", "islands": [[22386, 22388], [23004, 23010], [23100, 23116], [23124, 23136], [32133, 32133], [33411, 33411], [40200, 40240], [46768, 46771], [52570, 52571], [53031, 53033], [53089, 53104], [54000, 54000], [56347, 56349], [57068, 57069], [58760, 58762], [58800, 58810], [58816, 58818], [58826, 58826], [58832, 58832], [58839, 58841], [58843, 58866], [58953, 58958], [59102, 59103], [59106, 59106], [59127, 59127], [59129, 59129], [59137, 59145], [59149, 59170], [59421, 59421], [59531, 59531], [59551, 59551], [59563, 59563], [59568, 59568], [59650, 59650], [59766, 59766], [59781, 59790], [63000, 63644]], "mode": "claim"}'), ('admin', '{"vendor_opts": {"라릴라": {"format": "list", "rate": 70}}, "vendors": ["라릴라", "마리노블", "제평"], "tpl_call": "{목록} 주문확인됐어요💙 프로필 링크에서 닉네임 적고 주문서 작성해 주세요", "tpl_order": "{목록} 주문 접수됐어요💙 닉네임으로 입금하고 \"입완\" 남겨주세요", "tpl_paid": "{목록} 입금확인 완료💙 예쁘게 보내드릴게요", "cols_hanjin": "받는분성명=recipient\n받는분전화번호=phone\n받는분우편번호=zip\n받는분주소=address\n품목명=goods\n수량=qty\n배송메시지=memo\n주문번호=order_no", "cols_cj": "닉네임=nickname\n받는분성명=recipient\n받는분전화번호=phone\n받는분주소(전체, 분할)=address\n배송메세지1=memo\n운송장번호="}');
