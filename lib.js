// 화면과 테스트가 함께 쓰는 계산 규칙
(function (root) {
  const DEFAULT_SHOP = {
    name: 'HANNA PICK', intro: '라이브에서 호명된 상품을 확인하고 주문해 주세요', mode: 'claim',
    bank: '카카오뱅크', account: '', holder: '이한나', contact_url: '',
    fee: 4000, fee_island: 7000, free_over: 100000,
    notices: [
      { title: '주문 방법', body: '1. 라이브에서 호명되면 이 페이지에 닉네임을 적어주세요.\n2. 내 상품을 확인하고 배송지를 적은 뒤 주문해 주세요.\n3. 계좌이체는 닉네임으로 입금한 뒤 "입완"을 남겨주세요.' },
      { title: '입금 안내', body: '입금자명은 닉네임과 똑같이 적어주세요.\n라이브가 끝난 뒤 입금되지 않은 주문은 자동으로 취소됩니다.' },
      { title: '배송 안내', body: '10만원 미만 주문은 배송비 4,000원, 도서산간은 7,000원입니다.\n10만원 이상은 무료배송입니다.\n같은 라이브에서 같은 곳으로 나눠 주문하면 배송비는 한 번만 받습니다.' },
      { title: '교환·반품', body: '' }
    ],
    business: '', privacy: '수집 항목: 닉네임, 입금자명, 받는분 이름, 연락처, 주소\n이용 목적: 주문 확인, 결제, 배송, 고객 문의 응대\n제공: 배송을 위해 택배사와 직접 발송하는 업체에 이름, 연락처, 주소를 전달합니다.\n보관: 관련 법령이 정한 기간 동안 보관 후 삭제합니다.\n동의하지 않으면 주문할 수 없습니다.',
    islands: [[22386,22388],[23004,23010],[23100,23116],[23124,23136],[32133,32133],[33411,33411],[40200,40240],[46768,46771],[52570,52571],[53031,53033],[53089,53104],[54000,54000],[56347,56349],[57068,57069],[58760,58762],[58800,58810],[58816,58818],[58826,58826],[58832,58832],[58839,58841],[58843,58866],[58953,58958],[59102,59103],[59106,59106],[59127,59127],[59129,59129],[59137,59145],[59149,59170],[59421,59421],[59531,59531],[59551,59551],[59563,59563],[59568,59568],[59650,59650],[59766,59766],[59781,59790],[63000,63644]]
  };
  const COLS = '받는분성명=recipient\n받는분전화번호=phone\n받는분우편번호=zip\n받는분주소=address\n품목명=goods\n수량=qty\n배송메시지=memo\n주문번호=order_no';
  const COLS_CJ = '닉네임=nickname\n받는분성명=recipient\n받는분전화번호=phone\n받는분주소(전체, 분할)=address\n배송메세지1=memo\n운송장번호=';   // 한나픽 CJ 택배 양식
  const DEFAULT_ADMIN = { vendor_opts: { '라릴라': { format: 'list', rate: 70 } }, vendors: ['라릴라', '마리노블', '제평'], tpl_call: '{목록} 주문확인됐어요💙 프로필 링크에서 닉네임 적고 주문서 작성해 주세요', tpl_order: '{목록} 주문 접수됐어요💙 닉네임으로 입금하고 "입완" 남겨주세요', tpl_paid: '{목록} 입금확인 완료💙 예쁘게 보내드릴게요', cols_hanjin: COLS, cols_cj: COLS_CJ };

  const youtubeId = u => (String(u).trim().match(/(?:youtu\.be\/|[?&]v=|\/live\/|\/shorts\/)([\w-]{11})/) || String(u).trim().match(/^([\w-]{11})$/) || [])[1] || '';
  // 같은 종류의 알림을 글자 수 안에서 한 댓글로 묶음 (이름, 연락처, 금액은 넣지 않음)
  function commentChunk(list, tpl, max) {
    const kind = list[0].kind, t = (kind === 'paid' ? tpl.tpl_paid : kind === 'order' ? tpl.tpl_order || DEFAULT_ADMIN.tpl_order : tpl.tpl_call), used = [], parts = [], len = s => [...s].length; let text = '';
    for (const x of list) { if (x.kind !== kind) continue; const nick = x.nick.replace(/\s+/g, ' ').replace(/^@/, '').slice(0, 40), p = kind === 'paid' ? nim(nick) : `${nim(nick)} ${x.no}번${x.option && x.option !== 'FREE' ? ' ' + x.option.slice(0, 30) : ''}${x.qty > 1 ? ` ${x.qty}개` : ''}`;
      if (parts.includes(p)) { used.push(x); continue; } const next = t.includes('{목록}') ? t.replace('{목록}', () => [...parts, p].join(', ')) : `${[...parts, p].join(', ')} ${t}`; if (used.length && len(next) > max) break; parts.push(p); used.push(x); text = [...next].slice(0, max).join(''); }
    return { text, used };
  }

  // 닉네임 비교: 띄어쓰기, 대소문자, 앞의 @만 무시 (점과 밑줄은 다른 사람일 수 있어 그대로 비교)
  const nickKey = s => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s/g, '').replace(/^@/, '');
  const nim = s => /님$/.test(s) ? s : s + '님';
  const digits = s => String(s ?? '').replace(/\D/g, '');
  const isIsland = (shop, zip) => /^\d{5}$/.test(zip || '') && shop.islands.some(([a, b]) => +zip >= a && +zip <= b);
  const SHIP_TYPE = { normal: '일반', island: '도서산간', free: '무료배송', combined: '합배송', welcome: '웰컴무배', manual: '직접 입력' };
  function quote(shop, goods, zip, coupon, combined, island, welcome, credit) {
    const discount = coupon ? Math.min(coupon.amount, goods) : 0;
    const free = combined || goods >= shop.free_over;
    const base = !goods || free ? 0 : island || isIsland(shop, zip) ? shop.fee_island : shop.fee, useW = !!welcome && base > 0, shipping = useW ? 0 : base, type = useW ? 'welcome' : combined ? 'combined' : goods && free ? 'free' : island || isIsland(shop, zip) ? 'island' : 'normal';
    return { goods, discount, shipping, type, credit: Math.max(0, Math.min(credit || 0, goods + shipping - discount)), get total() { return this.goods + this.shipping - this.discount - this.credit; } };
  }
  const phoneFmt = p => { const d = digits(p); return d.length === 11 ? d.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3') : d.length === 10 ? d.replace(/^(02|\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3') : d; };

  // ── 은행 엑셀 읽기: 제목 줄을 찾아 입금만 골라냄
  const num = v => typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^\d.-]/g, '')) || 0;
  function toDate(v) {
    if (v instanceof Date) return v;
    const m = String(v ?? '').match(/(\d{4})[.\-\/년 ]+(\d{1,2})[.\-\/월 ]+(\d{1,2})[일 T]*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    return m ? new Date(`${m[1]}-${m[2].padStart(2, 0)}-${m[3].padStart(2, 0)}T${(m[4] || '0').padStart(2, 0)}:${m[5] || '00'}:${m[6] || '00'}+09:00`) : null;
  }
  function parseBank(rows, bank) {
    const find = (r, ...ks) => { for (const k of ks) { const i = r.findIndex(c => String(c ?? '').replace(/\s/g, '').includes(k)); if (i >= 0) return i; } return -1; };
    for (let h = 0; h < Math.min(rows.length, 40); h++) {
      const r = rows[h] || [];
      const d = find(r, '거래일시', '거래일자', '거래일', '일시'), inn = find(r, '입금금액', '입금액', '입금'), amt = inn >= 0 ? inn : find(r, '거래금액', '금액');
      const name = find(r, '보낸분', '입금자', '상대예금주', '예금주', '내용', '적요', '기재내용');
      if (d < 0 || amt < 0 || name < 0) continue;
      const bal = find(r, '잔액'), kind = find(r, '구분');
      return rows.slice(h + 1).map(x => ({ x: x || [], at: toDate((x || [])[d]), amount: num((x || [])[amt]) }))
        .filter(t => t.at && t.amount > 0 && !(kind >= 0 && kind !== amt && /출금|취소/.test(String(t.x[kind] ?? ''))))
        .map(t => { const nm = String(t.x[name] ?? '').trim();
          return { bank, txn_at: t.at.toISOString(), name: nm, amount: t.amount, dedupe: [bank, t.at.toISOString(), t.amount, nm, bal >= 0 ? num(t.x[bal]) : ''].join('|') }; });
    }
    return null;
  }

  // ── 입금 대조: 닉네임(또는 입금자명)과 금액이 모두 같고, 후보가 딱 하나일 때만 자동 처리
  const norm = s => String(s ?? '').normalize('NFC').toLowerCase().replace(/[\s._\-]/g, '');
  function matchDeposits(txns, orders) {
    const DAY = 864e5, pend = orders.filter(o => o.pay_status === 'pending');
    const names = o => [o.nickname, o.depositor].map(norm).filter(Boolean);
    const near = (t, o) => { const d = new Date(t.txn_at) - new Date(o.created_at); return d > -DAY && d < 14 * DAY; };
    const exact = txns.map(t => pend.filter(o => names(o).includes(norm(t.name)) && o.total === t.amount && near(t, o)));
    const used = {}; exact.flat().forEach(o => used[o.id] = (used[o.id] || 0) + 1);
    return txns.map((t, i) => {
      if (exact[i].length === 1 && used[exact[i][0].id] === 1) return { txn: t, auto: exact[i][0], hints: [] };
      const hints = [], n = norm(t.name), add = (os, why) => { if (os.length && !hints.some(h => h.orders.length === os.length && h.orders.every(o => os.includes(o)))) hints.push({ orders: os, why }); };
      exact[i].forEach(o => add([o], '이름·금액 같음, 후보가 여럿'));
      const same = pend.filter(o => names(o).includes(n));
      if (same.length > 1 && same.reduce((s, o) => s + o.total, 0) === t.amount) add(same, '같은 이름 주문 합계와 일치');
      same.forEach(o => add([o], o.total === t.amount ? '이름·금액 같음, 날짜 확인' : '이름 같음, 금액 다름'));
      pend.filter(o => o.total === t.amount).forEach(o => add([o], names(o).some(x => x.length > 1 && n.length > 1 && (x.includes(n) || n.includes(x))) ? '금액 같음, 이름 비슷' : '금액만 같음'));
      return { txn: t, auto: null, hints: hints.slice(0, 5) };
    });
  }

  // ── 출고 엑셀
  const parseCols = s => String(s).split('\n').map(l => { const i = l.lastIndexOf('='); return i < 0 ? [l.trim(), ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }).filter(c => c[0]);
  const readyItems = (o, route) => o.order_items.filter(i => i.route === route && i.ship_status === 'ready');
  // 합배송으로 묶인 주문은 한 상자로 모음 (주소를 따로 고쳤으면 나눔)
  function parcels(orders, route) {
    const g = new Map();
    for (const o of orders) if (o.pay_status === 'paid' && readyItems(o, route).length) { const k = [o.combined_with || o.id, o.recipient, o.phone, o.zip, (o.addr1 + o.addr2).replace(/\s/g, '')].join('|'); g.set(k, [...(g.get(k) || []), o]); }
    return [...g.values()].map(os => os.sort((a, b) => a.order_no < b.order_no ? -1 : 1));
  }
  function shipRows(orders, route, cols) {
    const c = parseCols(cols), list = parcels(orders.filter(o => !o.needs_check), route);
    return [c.map(x => x[0]), ...list.map(os => { const o = os[0], it = os.flatMap(o => readyItems(o, route)), v = {
      recipient: o.recipient, phone: phoneFmt(o.phone), zip: o.zip, addr1: o.addr1, addr2: o.addr2, address: `${o.addr1} ${o.addr2}`.trim(), memo: [...new Set(os.map(o => o.memo).filter(Boolean))].join(' / '), order_no: os.map(o => o.order_no).join(', '), nickname: [...new Set(os.map(o => o.nickname))].join(', '),
      goods: it.map(i => `${i.no}번 ${i.name} ${i.option}${i.qty > 1 ? ' x' + i.qty : ''}`).join(' / '), qty: it.reduce((s, i) => s + i.qty, 0), one: 1 };
      return c.map(x => x[1] ? v[x[1]] ?? '' : ''); })];
  }
  function guessCols(headers) {
    const rules = [[/닉네임|^기타1$/, 'nickname'], [/주문번호|고객주문|관리번호/, 'order_no'], [/보내|송하|발송인|운임|박스|타입/, ''], [/우편/, 'zip'], [/상세주소/, 'addr2'], [/주소/, 'address'], [/전화|연락|휴대|핸드폰/, 'phone'], [/메시지|메세지|메모|요청|특기/, 'memo'], [/품목|상품|품명|내품|물품명/, 'goods'], [/수량/, 'qty'], [/받는|수하|수취|성명|고객명/, 'recipient']];
    const seen = new Set();
    return headers.filter(h => String(h ?? '').trim()).map(h => { const f = (rules.find(r => r[0].test(h)) || [0, ''])[1]; const use = f && !seen.has(f) ? f : ''; seen.add(use); return `${String(h).trim()}=${use}`; }).join('\n');
  }

  // ── 송장 파일 → 주문 연결. 주문번호 우선, 없으면 이름+연락처가 한 건일 때만
  function matchTracking(rows, orders, route) {
    const h = rows.findIndex(r => (r || []).some(c => /운송장|송장번호/.test(String(c ?? '').replace(/\s/g, ''))));
    if (h < 0) return null;
    const head = rows[h].map(c => String(c ?? '').replace(/\s/g, '')), col = re => head.findIndex(c => re.test(c));
    const tc = col(/운송장번호|송장번호|운송장/), nc = col(/^(받는|수하|수취)(분|사람|인)?(성명|이름|명)?$/), pcs = head.map((c, i) => /전화|연락|휴대|핸드폰/.test(c) && !/보내|송하/.test(c) ? i : -1).filter(i => i >= 0);
    const boxes = parcels(orders, route), open = boxes.flat(), ok = [], bad = [];
    for (const r of rows.slice(h + 1)) {
      const no = digits(r?.[tc]); if (!no) continue;
      let c = open.filter(o => r.some(x => String(x ?? '').split(/[,\s]+/).includes(o.order_no)));
      if (!c.length) c = open.filter(o => String(r[nc] ?? '').trim() === o.recipient && pcs.some(i => digits(r[i]) === o.phone));
      if (c.length && boxes.some(b => c.every(o => b.includes(o))) && !ok.some(x => c.includes(x.order))) c.forEach(order => ok.push({ order, tracking: no }));
      else bad.push({ tracking: no, name: String(r[nc] ?? '') });
    }
    return { ok, bad };
  }

  // 발주 대상: 결제완료·미출고 상품 + 직접 추가한 상품. 고객 정보는 업체 직송일 때만 넣음
  function purchaseItems(orders, vendor, extras = []) {
    const out = [];
    orders.filter(o => o.pay_status === 'paid').forEach(o => o.order_items.filter(i => i.vendor === vendor && i.ship_status !== 'shipped' && !(i.route === 'vendor' && (i.ship_status === 'hold' || o.needs_check))).forEach(i => { const d = i.route === 'vendor';
      out.push({ item: i, row: [d ? '고객 직송' : '한나픽 입고', o.order_no, i.no, i.name, i.option, i.qty, ...(d ? [o.recipient, phoneFmt(o.phone), o.zip, `${o.addr1} ${o.addr2}`.trim(), o.memo] : ['', '', '', '', ''])] }); }));
    extras.filter(x => x.vendor === vendor).forEach(x => out.push({ extra: x, row: [x.direct ? '고객 직송' : '한나픽 입고', '직접 추가', '', x.name, x.option, x.qty, ...(x.direct ? [x.recipient, phoneFmt(x.phone), x.zip, x.address] : ['', '', '', '']), x.memo] }));
    return out;
  }
  // '블랙 M' → 컬러 블랙, 사이즈 M. 사이즈가 없거나 FREE면 F
  function splitOption(opt) {
    const t = String(opt || '').trim().split(/[\s\/,]+/).filter(Boolean), z = t.length && /^(F|FREE|프리|XXS|XS|S|M|L|XL|XXL|XXXL|[2-5]XL|\d{2,3})$/i.test(t.at(-1)) ? t.pop().toUpperCase() : 'F';
    return { color: t.join(' '), size: /^(FREE|프리)$/.test(z) ? 'F' : z };
  }
  // 구매목록 양식(라릴라): 결제완료 상품을 코드·컬러·사이즈별로 합침. 최종 정산용이라 출고한 것도 포함하고 고객 정보는 없음
  function purchaseList(orders, vendor, extras, products, rate) {
    const m = new Map(), add = (x, ref) => { const k = JSON.stringify([x.code || '#' + x.pid, x.color, x.size, x.price, x.cost, x.back]); const l = m.get(k) || { ...x, qty: 0, refs: [] }; l.qty += x.qty; l.refs.push(ref); m.set(k, l); }, unit = (p, c) => c ?? Math.round((p || 0) * (rate || 0) / 100);
    orders.filter(o => o.pay_status === 'paid').forEach(o => o.order_items.filter(i => i.vendor === vendor).forEach(i => { const p = products.find(p => p.id === i.product_id), name = p?.name || i.name; add({ pid: i.product_id ?? i.name, code: p?.code || '', name: name === '라이브 상품' ? '' : name, ...splitOption(i.option), price: i.price, cost: unit(i.price, i.cost), qty: i.qty, back: i.ship_status === 'backorder' }, { order: o, item: i }); }));
    extras.filter(x => x.vendor === vendor).forEach(x => add({ pid: 'x' + x.name, code: x.code || '', name: x.name, ...splitOption(x.option), price: x.price || 0, cost: unit(x.price, null), qty: x.qty, back: !!x.backorder }, { extra: x }));
    return [...m.values()].sort((a, b) => a.back - b.back);
  }
  const PURCHASE_HEAD = ['발송', '주문번호', '상품번호', '상품명', '옵션', '수량', '받는분', '연락처', '우편번호', '주소', '메모'];
  const purchaseRows = (orders, vendor, extras) => [PURCHASE_HEAD, ...purchaseItems(orders, vendor, extras).map(x => x.row)];

  function settle(orders) {
    const s = { count: 0, sales: 0, shipping: 0, discount: 0, credit: 0, cost: 0, noCost: 0, pending: 0, pendingSum: 0, cancelled: 0, refunded: 0, qty: 0, ship: {} };
    for (const o of orders) {
      if (o.pay_status === 'pending') { s.pending++; s.pendingSum += o.total; continue; }
      if (o.pay_status !== 'paid') { s[o.pay_status]++; continue; }
      s.count++; s.sales += o.total; s.shipping += o.shipping_fee; const g = s.ship[o.ship_type || 'normal'] ||= { n: 0, sum: 0 }; g.n++; g.sum += o.shipping_fee; s.discount += o.discount; s.credit += o.credit_used;
      for (const i of o.order_items) { s.qty += i.qty; if (i.cost == null) s.noCost += i.qty; else s.cost += i.cost * i.qty; }
    }
    s.margin = s.sales - s.cost;
    return s;
  }
  const api = { DEFAULT_SHOP, DEFAULT_ADMIN, youtubeId, commentChunk, SHIP_TYPE, nickKey, nim, digits, isIsland, quote, phoneFmt, parseBank, matchDeposits, parseCols, parcels, shipRows, guessCols, matchTracking, splitOption, purchaseList, purchaseItems, purchaseRows, settle, readyItems };
  if (typeof module !== 'undefined') module.exports = api; else root.HP = api;
})(typeof window !== 'undefined' ? window : globalThis);
