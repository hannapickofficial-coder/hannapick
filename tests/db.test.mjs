// DB 규칙 테스트: npm i @electric-sql/pglite && node tests/db.test.mjs
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs'; import assert from 'node:assert/strict';
const db = new PGlite(), ADMIN = '00000000-0000-0000-0000-000000000001', OTHER = '00000000-0000-0000-0000-000000000002';
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create table auth.users(id uuid primary key); insert into auth.users values('${ADMIN}'),('${OTHER}');
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid',true),'')::uuid $$;
 grant usage on schema auth to anon, authenticated;
 create schema storage; create table storage.buckets(id text primary key,name text,public boolean); create table storage.objects(bucket_id text); alter table storage.objects enable row level security;
 alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
await db.exec(fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
await db.exec(`insert into admins values('${ADMIN}'); insert into lives(title) values('t');
 insert into products(live_id,no,name,price,cost,vendor) values(1,1,'니트',59000,30000,'업체'),(1,2,'코트',99000,null,null);
 insert into variants(product_id,name,stock) values(1,'FREE',2),(2,'M',null); insert into coupons values('HANNA2000',2000);`);
await db.exec(`update settings set value = value || '{"mode":"catalog"}' where key='shop'`);
const as = async (role, uid, sql, args = []) => { await db.exec(`reset role; select set_config('app.uid','${uid || ''}',false); set role ${role};`); try { return (await db.query(sql, args)).rows; } finally { await db.exec('reset role'); } };
const base = { nickname: '닉', recipient: '김하나', phone: '010-1234-5678', zip: '06236', addr1: '서울', agree: true };
let seq = 0; const place = (x, role = 'anon', uid) => as(role, uid, 'select place_order($1::jsonb) r', [JSON.stringify({ request_id: crypto.randomUUID(), ...base, addr1: '서울 ' + ++seq, ...x })]).then(r => r[0].r);
const fails = (p, re) => assert.rejects(p, e => re.test(e.message));
const one = v => [{ variant_id: v, qty: 1 }];

const shop = (await as('anon', '', 'select get_shop() r'))[0].r;
assert.equal(shop.products.length, 2); assert(!JSON.stringify(shop).match(/cost|업체"|vendor/));
for (const t of ['orders', 'products', 'settings', 'admins']) await fails(as('anon', '', `select * from ${t}`), /permission/);
assert.equal((await place({ items: one(1) })).total, 63000);
assert.equal((await place({ items: one(2), zip: '63100' })).total, 106000);
await fails(place({ items: one(1), expected_total: 100 }), /PRICE_CHANGED/);
await fails(place({ items: one(1), agree: false }), /NEED_AGREE/);
await fails(place({ items: [{ variant_id: 1, qty: -1 }] }), /BAD_QTY/);
await fails(place({ items: [{ variant_id: 1, qty: 2 }] }), /SOLD_OUT/);
assert.equal((await place({ items: one(2), coupon: 'hanna2000' })).total, 101000);
assert.equal((await place({ items: one(2) })).total, 103000);
const rid = crypto.randomUUID(), a = await place({ items: [{ variant_id: 2, qty: 2 }], request_id: rid }), b = await place({ items: [{ variant_id: 2, qty: 2 }], request_id: rid });
assert.equal(a.id, b.id); assert.equal(a.total, 198000);
// 조회
let l = (await as('anon', '', "select lookup_order('01012345678','김하나') r"))[0].r; assert(l.length === 5 && !JSON.stringify(l).includes('서울'));
assert.equal((await as('anon', '', "select lookup_order('01012345678','다른이') r"))[0].r.length, 0);
// 권한
await fails(as('anon', '', 'select mark_paid($1,$2)', [a.id, 'manual']), /permission|FORBIDDEN/);
await fails(as('authenticated', OTHER, 'select mark_paid($1,$2)', [a.id, 'manual']), /permission|FORBIDDEN/);
await fails(as('authenticated', OTHER, 'select cancel_order($1)', [a.id]), /FORBIDDEN/);
assert.equal((await as('authenticated', OTHER, 'select * from orders')).length, 0);
assert.equal((await as('authenticated', ADMIN, 'select * from orders')).length, 5);
// 직접 입금확인
const st = async id => (await db.query('select * from orders where id=$1', [id])).rows[0];
// 입금 연결과 취소
const o = await place({ items: one(1) }); await fails(place({ items: one(1) }), /SOLD_OUT/);
await db.query("insert into bank_txns(bank,txn_at,name,amount,dedupe) values('kakao',now(),'닉',63000,'x')");
await as('authenticated', ADMIN, 'select link_deposit(1,$1)', [[o.id]]); assert.equal((await st(o.id)).pay_status, 'paid'); assert.equal((await st(o.id)).needs_check, null);
await fails(as('authenticated', ADMIN, 'select link_deposit(1,$1)', [[o.id]]), /TXN_USED/);
await as('authenticated', ADMIN, 'select cancel_order($1)', [o.id]); assert.equal((await st(o.id)).pay_status, 'refunded');
assert.equal((await db.query('select stock from variants where id=1')).rows[0].stock, 1);
const sms = await place({ items: one(2), source: 'sms', agree: false, phone: '01099998888' }, 'authenticated', ADMIN); assert.equal((await st(sms.id)).source, 'sms');
await db.query("insert into benefits(nickname,credit) values('닉',10000000)"); const adj = (c, cr, sh, u = ADMIN) => as('authenticated', u, 'select adjust_order($1,$2,$3,$4,$5) r', [sms.id, c, cr, sh, 'manual']).then(r => r[0].r);
assert.equal(await adj('HANNA2000', 5000, 4000), 99000 + 4000 - 7000); assert.equal(await adj('', 0, 4000), 103000); assert.equal(await adj('', 0, 0), 99000);
await fails(adj('없는쿠폰', 0, 0), /BAD_COUPON/); await fails(adj('', 999999, 0), /total_ok/); await fails(adj('', -1, 0), /NO_CREDIT/); await fails(adj('', 0, 0, OTHER), /FORBIDDEN/);
await as('authenticated', ADMIN, "select mark_paid($1,'manual')", [sms.id]); await fails(adj('', 0, 0), /NOT_PENDING/);
// 호명 주문
await db.exec(`update settings set value = value || '{"mode":"claim"}' where key='shop'; insert into claims(live_id,variant_id,nickname,qty) values(1,2,'봄 이',1),(1,1,'봄이',1),(1,2,'봄_이',1)`);
const mine = n => as('anon', '', 'select get_claims($1) r', [n]).then(r => r[0].r), ph = { phone: '01077776666' };
assert.equal((await as('anon', '', 'select get_shop() r'))[0].r.products.length, 0);
let cs = await mine('@봄이'); assert.equal(cs.length, 2); assert.equal((await mine('봄_이')).length, 1); assert(!JSON.stringify(cs).match(/cost|vendor/));
await fails(place({ ...ph, items: one(2) }), /NEED_CLAIM/); await fails(place({ ...ph, claim_ids: cs.map(c => c.id), nickname: '다른이' }), /CLAIM_CHANGED/); await fails(place({ ...ph, claim_ids: [] }), /CLAIM_CHANGED/);
const co = await place({ ...ph, nickname: '봄이', claim_ids: cs.map(c => c.id), items: [{ variant_id: 2, qty: 9 }], expected_total: 158000 }); assert.equal(co.total, 158000);
assert.equal((await mine('봄이')).length, 0); await fails(place({ ...ph, nickname: '봄이', claim_ids: [cs[0].id] }), /CLAIM_CHANGED/);
await fails(as('anon', '', 'select * from claims'), /permission/); await fails(as('authenticated', ADMIN, "insert into claims(live_id,variant_id,nickname) values(1,2,'봄_이')"), /claims_live_id/);
// 합배송
await db.exec(`update settings set value = value || '{"mode":"catalog"}' where key='shop'; update variants set stock = null; reset role`);
const J = { items: one(1), phone: '01055554444', addr1: '서울 합배송로 1', addr2: '101호' }, s1 = await place(J), s2 = await place({ ...J, addr1: '서울  합배송로1' }), s3 = await place({ ...J, addr2: '102호' });
assert.deepEqual([s1.total, s2.total, s3.total], [63000, 59000, 63000]); assert.equal((await st(s2.id)).combined_with, s1.id);
const s4 = await place(J); assert.equal((await st(s4.id)).combined_with, s1.id);
const ic = a => as('anon', '', 'select is_combined($1,$2,$3,$4) r', ['010-5555-4444', '김하나', '06236', a]).then(r => r[0].r); assert.equal(await ic('서울 합배송로 1 101호'), true); assert.equal(await ic('서울 다른로'), false);
await as('authenticated', ADMIN, 'select cancel_order($1)', [s4.id]); assert.equal((await st(s2.id)).needs_check, null);
await as('authenticated', ADMIN, 'select cancel_order($1)', [s1.id]); assert.match((await st(s2.id)).needs_check, /합배송/);
await as('authenticated', ADMIN, "update order_items set ship_status='shipped' where order_id=$1", [s3.id]); assert.equal((await place({ ...J, addr2: '102호' })).total, 63000);
await fails(as('anon', '', "select parcel_of(1,'a','b','c','d')"), /permission/);
// 배송비 선택
const sh = async x => { const r = await place({ items: one(1), phone: '0108888777' + seq % 10, request: '선물포장', ...x }), o = await st(r.id); assert.equal(o.request, '선물포장'); return [o.ship_type, o.shipping_fee]; };
assert.deepEqual(await sh({}), ['normal', 4000]); assert.deepEqual(await sh({ ship_type: 'island' }), ['island', 7000]); assert.deepEqual(await sh({ zip: '63100', ship_type: 'normal' }), ['island', 7000]);
assert.deepEqual(await sh({ items: [{ variant_id: 1, qty: 2 }], ship_type: 'island' }), ['free', 0]); assert.equal((await st(s2.id)).ship_type, 'combined');
await as('authenticated', ADMIN, "insert into purchase_extras(vendor,name,qty) values('라릴라','니트',2)"); await fails(as('anon', '', 'select * from purchase_extras'), /permission/); assert.equal((await as('authenticated', OTHER, 'select * from purchase_extras')).length, 0);
// 혜택: 확인된 닉네임만
await db.query("insert into benefits(nickname,phone,welcome,credit) values('확인님','01012121212',true,5000),('번호없음','',true,70000)");
const B = { items: one(1), nickname: '확인님', phone: '010-1212-1212' }, bn = async n => (await db.query('select * from benefits where nickname=$1', [n])).rows[0], gb = (n, p) => as('anon', '', 'select get_benefit($1,$2) r', [n, p]).then(r => r[0]?.r);
assert.deepEqual(await gb('확인님', '01012121212'), { credit: 5000, welcome: true }); assert.equal(await gb('확인님', '01000000000') ?? null, null); assert.equal(await gb('모르는님', '01012121212') ?? null, null);
for (const x of [{ nickname: '모르는님', use_welcome: true }, { nickname: '모르는님', use_credit: 100 }, { phone: '01099990000', use_credit: 100 }]) await fails(place({ ...B, ...x }), /NO_BENEFIT/);
await fails(place({ ...B, use_credit: 5001 }), /NO_CREDIT/); await fails(place({ ...B, use_credit: -5 }), /NO_CREDIT/);
const b1 = await place({ ...B, use_welcome: true, use_credit: 2000, expected_total: 57000 }), o1 = await st(b1.id); assert.deepEqual([o1.ship_type, o1.shipping_fee, o1.total, o1.needs_check], ['welcome', 0, 57000, null]);
let bb = await bn('확인님'); assert.deepEqual([bb.welcome, bb.credit], [false, 3000]); await fails(place({ ...B, use_welcome: true }), /NO_BENEFIT/);
await as('authenticated', ADMIN, 'select cancel_order($1)', [b1.id]); await as('authenticated', ADMIN, 'select cancel_order($1)', [b1.id]); bb = await bn('확인님'); assert.deepEqual([bb.welcome, bb.credit], [true, 5000]);
await place({ ...B, items: one(2), use_welcome: true }).then(async r => assert.equal((await st(r.id)).shipping_fee, 0)); assert.equal((await bn('확인님')).welcome, false);
const b2 = await place({ ...B, nickname: '번호없음', phone: '01013131313', use_credit: 70000, use_welcome: true }), o2 = await st(b2.id); assert.deepEqual([o2.total, o2.pay_status, o2.paid_via], [0, 'paid', 'credit']); assert.match(o2.needs_check, /본인 확인/); assert.equal((await bn('번호없음')).credit, 11000);
const b3 = await place({ ...B, nickname: '모르는님', phone: '01014141414' }), a5 = (cr, ty) => as('authenticated', ADMIN, 'select adjust_order($1,$2,$3,$4,$5) r', [b3.id, '', cr, 0, ty]); await fails(a5(100, 'normal'), /NO_BENEFIT/); await fails(a5(0, 'welcome'), /NO_BENEFIT/);
await db.query("insert into benefits(nickname,welcome,credit) values('모르는님',true,1000)"); await a5(400, 'welcome'); bb = await bn('모르는님'); assert.deepEqual([bb.welcome, bb.credit], [false, 600]); await a5(100, 'manual'); bb = await bn('모르는님'); assert.deepEqual([bb.welcome, bb.credit], [true, 900]);
await fails(as('anon', '', 'select grant_credit(1,1)'), /permission/); await fails(as('authenticated', OTHER, 'select grant_credit(1,1)'), /FORBIDDEN/); await fails(as('anon', '', 'select * from benefits'), /permission/);
// 제품 이름과 컬러를 직접 적는 상품
await db.exec("insert into products(live_id,no,name,price,needs_note) values(1,20,'2만원',20000,true); insert into variants(product_id,name) select id,'직접 적기' from products where no=20");
{ const nv = (await db.query("select v.id from variants v join products p on p.id=v.product_id where p.no=20")).rows[0].id, w = { phone: '010-9999-0000' };
  await fails(place({ ...w, items: one(nv) }), /NEED_NOTE/); await fails(place({ ...w, items: [{ variant_id: nv, qty: 1, note: '   ' }] }), /NEED_NOTE/);
  const r = await place({ ...w, items: [{ variant_id: nv, qty: 1, note: '물결  원피스 / 블랙' }, { variant_id: nv, qty: 2, note: '니트 / 화이트' }] }); assert.equal(r.total, 64000);
  assert.deepEqual((await db.query('select option, qty from order_items where order_id=$1 order by qty', [r.id])).rows, [{ option: '물결 원피스 / 블랙', qty: 1 }, { option: '니트 / 화이트', qty: 2 }]); }

// 지난번 배송지: 결제완료 주문만, 닉네임과 연락처가 모두 맞을 때만, 가려서
{ const L1 = { nickname: '지난 손님', recipient: '김하나', phone: '01077778888', zip: '10110', addr1: '경기도 김포시 걸포1로 11', addr2: '101동 202호', memo: '문앞' }, get = (n, p) => as('anon', '', 'select get_last_address($1,$2) r', [n, p]).then(r => r[0].r);
  const last = x => as('anon', '', 'select place_order_last($1::jsonb) r', [JSON.stringify({ request_id: crypto.randomUUID(), nickname: '지난손님', phone: '010-7777-8888', agree: true, items: one(2), ...x })]).then(r => r[0].r);
  const o = await place({ ...L1, items: one(2) }); assert.equal(await get('지난손님', '01077778888'), null, '입금 전 주문은 쓰지 않음'); await fails(last({}), /NO_LAST/);
  await db.query("update orders set pay_status='paid' where id=$1", [o.id]); const g = await get('지난손님', '010-7777-8888');
  assert.equal(g.name, '김*나'); assert.equal(g.addr, '경기도 김포시 걸포○○'); assert.equal(g.combined, true); assert(!/101동|202|걸포1로|문앞|10110/.test(JSON.stringify(g)));
  assert.equal(await get('다른사람', '01077778888'), null); assert.equal(await get('지난손님', '01000000000'), null); assert.equal(await get('', '01077778888'), null);
  const n = await last({ expected_total: 99000 }), r = (await db.query('select * from orders where id=$1', [n.id])).rows[0]; assert.equal(r.addr2, '101동 202호'); assert.equal(r.memo, '문앞'); assert.equal(r.recipient, '김하나'); assert.equal(r.ship_type, 'combined'); assert(!/addr|recipient/.test(JSON.stringify(n)));
  await fails(last({ agree: false }), /NEED_AGREE/); await fails(as('anon', '', "select last_dest('지난손님','01077778888')"), /permission/); }
console.log('DB 테스트 통과');
