{
const $ = i => document.getElementById(i), A = window.HPApi, L = window.HP, won = n => Number(n).toLocaleString('ko-KR') + '원';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const img = (u, c) => u ? `<img class="${c}" src="${esc(u)}" alt="" loading="lazy">` : `<span class="${c}"></span>`;
const store = { get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
let S, shop, claim = false, combined = false, island = false, ben = null, useW = false, useC = 0, mine = [], skip = new Set(), cart = [], coupon = null, rid = A.uuid(), tt;
// 담은 상품을 이 휴대폰에 적어 두어, 방송으로 돌아갔다 와도 그대로 있게 함 (같은 라이브 동안만)
let kept = false;
const keep = () => { if (kept && !claim) store.set('hp-cart', S.live && cart.length ? { live: S.live.id, items: cart.map(c => ({ v: c.v.id, qty: c.qty, note: c.note || '' })) } : null); };
function restore() {
  const k = store.get('hp-cart'); if (!kept && !claim && k?.live === S.live?.id && Array.isArray(k?.items)) { let lost = 0; k.items.forEach(x => { const p = S.products.find(p => p.variants.some(v => v.id === x.v)), v = p?.variants.find(v => v.id === x.v), qty = Math.min(x.qty, 30, v?.stock ?? 30); if (!v || !(qty > 0) || (p.needs_note && !x.note)) return lost++; cart.push({ p, v, qty, note: x.note || '' }); }); if (lost) toast('담아 둔 상품 중 품절된 것이 있어 뺐어요.'); }
  kept = true;
}
const toast = m => { const t = $('toast'); t.textContent = m; if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); clearTimeout(tt); tt = setTimeout(() => t.hidePopover(), 2400); };
const soldOut = p => p.variants.length === 0 || p.variants.every(v => v.stock === 0);

// 방금 소개한 상품이 맨 앞에 오고, 많을 때는 24개씩 보여줌
let shown = 24;
const drawGrid = () => { const cards = S.products.filter(p => p.needs_note && !soldOut(p)).sort((a, b) => a.price - b.price); $('money').hidden = !cards.length; $('mchips').innerHTML = cards.map(p => `<button type="button" class="num" data-p="${p.id}">${won(p.price)}</button>`).join(''); const all = S.products.filter(p => !p.needs_note).sort((a, b) => b.no - a.no); $('more').hidden = all.length <= shown; $('more').textContent = `상품 더 보기 (${all.length - shown}개 남음)`; $('keep').hidden = !S.live || !all.length; $('grid').innerHTML = all.slice(0, shown).map(p => `<button class="card${soldOut(p) ? ' out' : ''}" data-p="${p.id}">${img(p.image_url, 'ph')}<span class="no num">${p.no}</span><b>${esc(p.name)}</b><span class="num">${soldOut(p) ? '품절' : won(p.price)}</span></button>`).join('') || '<p>아직 올라온 상품이 없어요.</p>'; };
async function load() {
  S = await A.rpc('get_shop'); shop = S.settings;
  $('name').textContent = shop.name; $('intro').textContent = S.live ? shop.intro : '지금은 주문을 받지 않아요. 다음 라이브에서 만나요!';
  if (/^https:\/\//.test(shop.contact_url)) { $('contact').href = shop.contact_url; $('contact').hidden = false; }
  $('notices').innerHTML = shop.notices.filter(n => n.body.trim() && n.title !== '교환·반품').map(n => `<details><summary>${esc(n.title)}</summary><p>${esc(n.body)}</p></details>`).join('');
  const rule = shop.notices.find(n => n.title === '교환·반품')?.body.trim(); $('before').hidden = !rule; $('before').querySelector('p').textContent = rule || '';
  $('privacy').textContent = shop.privacy; $('biz').textContent = shop.business; $('bizbox').hidden = !shop.business.trim();
  claim = shop.mode !== 'catalog'; $('nicksec').hidden = !claim; $('picksec').hidden = claim; $('carth').textContent = claim ? '호명된 상품' : '담은 상품'; $('nickname').readOnly = claim;
  if (claim) { if (A.demo) $('mynick').placeholder = '연습용: 한나팬'; if (!$('mynick').value && $('nickname').value) $('mynick').value = $('nickname').value; if ($('mynick').value) await loadMine(); }
  drawGrid(); restore();
  draw(); checkParcel().catch(() => {});
}
// 호명 주문: 닉네임으로 내 상품을 불러와 담아 둠
async function loadMine(tell) {
  const nick = $('mynick').value.trim(); if (!nick) return;
  const r = await A.rpc('get_claims', { p_nick: nick }), before = JSON.stringify(mine); mine = r; $('nickname').value = nick;
  if (before !== JSON.stringify(mine)) rid = A.uuid();
  $('nmsg').textContent = mine.length ? `${L.nim(nick)}, 호명된 상품이 ${mine.length}개 있어요. 나눠서 주문해도 받는 곳이 같으면 배송비는 한 번만 받아요.` : `'${nick}' 닉네임으로 호명된 상품이 아직 없어요. 라이브에서 쓰는 닉네임과 똑같이 적었는지 확인해 주세요.`;
  pickMine(); if (tell && mine.length) $('cartsec').scrollIntoView({ behavior: 'smooth' });
}
const pickMine = () => { cart = mine.filter(c => !skip.has(c.id)).map(c => ({ p: c, v: { name: c.option }, qty: c.qty, claim: c.id })); draw(); };
// 지난번 배송지: 서버가 일부를 가려서 알려주고, 주문할 때 전체 주소는 서버가 채움
let past = null, usePast = false, pastKey = '';
const isl = () => usePast ? past.island || island : island;
function drawPast() {
  const typed = $('zip').value || $('addr1').value; if (!past) usePast = false; $('lastbox').hidden = !past || (!usePast && !!typed); $('newaddr').hidden = usePast; $('remrow').hidden = usePast; $('memo').placeholder = usePast && past.memo ? '비워두면 지난번 메모 그대로' : '예) 문 앞에 놓아주세요';
  if (past) $('lastbox').innerHTML = `<b>${usePast ? '지난번 배송지로 보내드려요' : '지난번 배송지가 있어요'}</b><p>${esc(past.name)} · ${esc(past.addr)}</p><p class="sub">개인정보 보호를 위해 일부만 보여드려요.</p><div class="acts">${usePast ? '<button type="button" data-past="0">다른 주소로 바꾸기</button>' : '<button type="button" class="pri" data-past="1">지난번 배송지로 보내기</button>'}</div>`;
}
$('lastbox').onclick = e => { const b = e.target.closest('[data-past]'); if (!b) return; usePast = b.dataset.past === '1'; combined = usePast && past.combined; rid = A.uuid(); drawPast(); draw(); if (!usePast) { checkParcel().catch(() => {}); $('recipient').focus(); } };
async function checkPast(force) {
  const n = $('nickname').value.trim(), p = L.digits($('phone').value), key = n && /^0\d{8,11}$/.test(p) ? n + '|' + p : ''; if (key === pastKey && !force) return; pastKey = key;
  const r = key ? await A.rpc('get_last_address', { p_nick: n, p_phone: p }) : null; if (key !== pastKey) return; past = r; drawPast(); draw();
}
const goods = () => cart.reduce((s, c) => s + c.p.price * c.qty, 0);
function draw() {
  const q = L.quote(shop, goods(), usePast ? '' : $('zip').value, coupon, combined, isl(), useW, useC), n = cart.reduce((s, c) => s + c.qty, 0);
  $('cart').innerHTML = claim ? mine.map(c => `<div class="line">${img(c.image_url, '')}<div><b>${c.no}번 ${esc(c.name)}</b><br><span class="sub num">${esc(c.option)} · ${c.qty}개 · ${won(c.price * c.qty)}</span></div><label class="ck"><input type="checkbox" data-c="${c.id}" ${skip.has(c.id) ? '' : 'checked'}>주문</label></div>`).join('') || '<p class="sub" style="padding-top:8px">닉네임을 적으면 여기에 보여요.</p>' : cart.map((c, i) => `<div class="line">${img(c.p.image_url, '')}<div><b>${c.p.needs_note ? '' : c.p.no + '번 '}${esc(c.p.name)}</b><br><span class="sub num">${esc(c.note || c.v.name)} · ${won(c.p.price * c.qty)}</span></div><div class="qty"><button type="button" data-q="${i},-1" aria-label="${c.qty === 1 ? '빼기' : '하나 줄이기'}">−</button><span class="num">${c.qty}</span><button type="button" data-q="${i},1" aria-label="하나 늘리기">+</button></div></div>`).join('') || '<p class="sub" style="padding-top:8px">위에서 상품 번호를 골라주세요.</p>';
  $('sum').innerHTML = `<span>상품</span><span>${won(q.goods)}</span><span>배송비 <small>${L.SHIP_TYPE[q.type]}</small></span><span>${q.shipping ? won(q.shipping) : won(0)}</span>${q.discount ? `<span>쿠폰</span><span>−${won(q.discount)}</span>` : ''}${q.credit ? `<span>적립금</span><span>−${won(q.credit)}</span>` : ''}<b>합계</b><b>${won(q.total)}</b>`;
  // 배송비: 주소와 금액에 맞는 것만 고를 수 있음
  const forced = usePast ? past.island : L.isIsland(shop, $('zip').value), zero = ['free', 'combined', 'welcome'].includes(q.type), rows = [['normal', '기본 배송', shop.fee, !zero && !forced], ['island', '제주·도서산간', shop.fee_island, !zero], q.type === 'welcome' ? ['welcome', '웰컴무배', 0, false] : q.type === 'free' ? ['free', '무료배송', 0, false] : ['combined', '오늘 합배송', 0, false]];
  $('ships').innerHTML = rows.map(([k, t, f, on]) => `<label class="ck"><input type="radio" name="ship" value="${k}" ${q.type === k ? 'checked' : ''} ${on ? '' : 'disabled'}>${t}<b>${won(f)}</b></label>`).join('');
  drawBen(q); $('shipmsg').textContent = q.type === 'welcome' ? '웰컴무배가 적용됐어요.' : combined ? '같은 라이브에서 같은 곳으로 주문하셔서 배송비를 받지 않아요.' : q.type === 'free' ? '무료배송이 적용됐어요.' : forced ? '주소가 도서산간이라 자동으로 골랐어요.' : n && q.goods < shop.free_over ? `${won(shop.free_over - q.goods)} 더 담으면 무료배송이에요. 오늘 같은 곳으로 먼저 주문하셨다면 합배송이 자동으로 선택돼요.` : `상품 금액 ${won(shop.free_over)} 이상은 무료배송이에요.`;
  $('bar').hidden = !n || $('order').hidden; $('bartot').textContent = won(q.total); $('barsub').textContent = `${n}개 · ${q.shipping ? '배송비 ' + won(q.shipping) + ' 포함' : combined ? '먼저 하신 주문과 합배송' : '무료배송'}`;
  keep(); return q;
}
const dlg = h => { $('dlg').innerHTML = h; if (!$('dlg').open) $('dlg').showModal(); $('dlg').scrollTop = 0; };
function openProduct(p) {
  if (soldOut(p)) return toast('품절된 상품이에요.');
  const only = p.variants.filter(v => v.stock !== 0), tidy = s => s.replace(/\s+/g, ' ').trim(); let vid = only.length === 1 ? only[0].id : null;
  // 옵션이 '블랙 / M' 모양이면 컬러와 사이즈를 따로 고르게 함
  const cut = v => v.name.split(' / '), pair = p.variants.length > 1 && p.variants.every(v => cut(v).length === 2), left = v => v.stock === 0 ? ' 품절' : v.stock != null && v.stock <= 3 ? ` ${v.stock}개 남음` : ''; let col = '', siz = '';
  const cols = pair ? [...new Set(p.variants.map(v => cut(v)[0]))] : [], sizes = pair ? [...new Set(p.variants.map(v => cut(v)[1]))] : [], at = (c, s) => p.variants.find(v => v.name === `${c} / ${s}`); if (cols.length === 1) col = cols[0]; if (sizes.length === 1) siz = sizes[0];
  const drawTwo = () => { const v = at(col, siz); vid = v && v.stock !== 0 ? v.id : null; $('two').innerHTML = `<p class="optl">컬러</p><div class="opts">${cols.map((c, i) => `<button type="button" data-c="${i}" aria-pressed="${c === col}" ${p.variants.some(v => cut(v)[0] === c && v.stock !== 0) ? '' : 'disabled'}>${esc(c)}</button>`).join('')}</div><p class="optl">사이즈</p><div class="opts">${sizes.map((s, i) => { const v = col ? at(col, s) : null, off = col ? !v || v.stock === 0 : !p.variants.some(v => cut(v)[1] === s && v.stock !== 0); return `<button type="button" data-s="${i}" aria-pressed="${s === siz}" ${off ? 'disabled' : ''}>${esc(s)}${v ? left(v) : off ? ' 품절' : ''}</button>`; }).join('')}</div>`; };
  dlg(`<h2>${p.needs_note ? '' : `<span class="num">${p.no}번</span> `}${esc(p.name)}</h2><p class="num"><b>${won(p.price)}</b></p>${p.info ? `<p class="sub">${esc(p.info)}</p>` : ''}${p.needs_note ? '<label>제품 이름<input id="n_n" maxlength="28" placeholder="방송에서 부른 이름 (예: 물결 원피스)" autocomplete="off"></label><div class="two"><label>컬러<input id="n_c" maxlength="14" placeholder="예: 블랙" autocomplete="off"></label><label>사이즈<input id="n_s" maxlength="10" placeholder="예: M (없으면 FREE)" autocomplete="off"></label></div>' : ''}${pair ? '<div id="two"></div>' : `<div class="opts" ${p.needs_note && only.length === 1 ? 'hidden' : ''}>${p.variants.map(v => `<button type="button" data-o="${v.id}" aria-pressed="${v.id === vid}" ${v.stock === 0 ? 'disabled' : ''}>${esc(v.name)}${v.stock === 0 ? ' 품절' : v.stock != null && v.stock <= 3 ? ` ${v.stock}개 남음` : ''}</button>`).join('')}</div>`}<div class="acts"><button type="button" data-x>닫기</button><button type="button" class="pri" id="add">담기</button></div>`);
  if (pair) drawTwo();
  $('dlg').onclick = e => {
    const tc = e.target.closest('[data-c]'), ts = e.target.closest('[data-s]'); if (pair && (tc || ts)) { if (tc) { col = cols[+tc.dataset.c]; if (siz && !(at(col, siz)?.stock !== 0 && at(col, siz))) siz = ''; } else siz = sizes[+ts.dataset.s]; drawTwo(); }
    const o = e.target.closest('[data-o]'); if (o) { vid = +o.dataset.o; $('dlg').querySelectorAll('[data-o]').forEach(b => b.setAttribute('aria-pressed', b === o)); }
    if (e.target.closest('#add')) { if (!vid) return toast(!pair ? '옵션을 골라주세요.' : !col ? '컬러를 골라주세요.' : '사이즈를 골라주세요.'); let note = ''; if (p.needs_note) { const n = tidy($('n_n').value), k = tidy($('n_c').value), z = tidy($('n_s').value); if (!n) { $('n_n').focus(); return toast('제품 이름을 적어주세요.'); } if (!k) { $('n_c').focus(); return toast('컬러를 적어주세요.'); } if (!z) { $('n_s').focus(); return toast('사이즈를 적어주세요. 없으면 FREE라고 적어주세요.'); } note = `${n} / ${k} / ${z}`; } const v = p.variants.find(v => v.id === vid), c = cart.find(c => c.v.id === vid && (c.note || '') === note); if (change(c || { p, v, qty: 0, note }, 1)) { $('dlg').close(); toast('담았어요. 방송으로 돌아가셔도 돼요.'); $('pick').value = ''; } }
  };
}
function change(c, by) { const n = c.qty + by; if (by > 0 && (n > 30 || (c.v.stock != null && n > c.v.stock))) { toast('담을 수 있는 수량을 넘었어요.'); return false; } if (!cart.includes(c)) cart.push(c); c.qty = n; cart = cart.filter(c => c.qty > 0); rid = A.uuid(); draw(); return true; }
$('dlg').addEventListener('click', e => { if (e.target.closest('[data-x]')) $('dlg').close(); });
$('more').onclick = () => { shown += 24; drawGrid(); };
$('grid').onclick = $('mchips').onclick = e => { const b = e.target.closest('[data-p]'); if (b) openProduct(S.products.find(p => p.id === +b.dataset.p)); };
$('cart').onchange = e => { const i = +e.target.dataset.c; if (i) { e.target.checked ? skip.delete(i) : skip.add(i); rid = A.uuid(); pickMine(); } };
$('nform').onsubmit = e => { e.preventDefault(); skip.clear(); loadMine(true).catch(x => toast(x.message)); };
setInterval(() => { if (claim && !document.hidden && !$('order').hidden && !$('dlg').open && !$('go').disabled && $('mynick').value.trim() === $('nickname').value && $('nickname').value) loadMine().catch(() => {}); }, 20000);
// 상품 목록 방식: 방송 중에 올린 상품과 재고를 저절로 불러옴. 담아 둔 상품은 그대로 두고, 라이브나 주문 방식이 바뀌면 처음부터 다시 불러옴
let syncing = false;
async function sync() {
  if (!S || syncing || document.hidden || $('order').hidden || $('dlg').open || $('go').disabled) return; syncing = true;
  try {
    const was = S, r = await A.rpc('get_shop'); if (was !== S || $('dlg').open || $('go').disabled) return;
    if (r.settings.mode !== shop.mode || r.live?.id !== S.live?.id) { cart = []; mine = []; kept = false; shown = 24; rid = A.uuid(); return await load(); }
    if (claim || JSON.stringify(r.products) === JSON.stringify(S.products)) return;
    // 담아 둔 상품이 가리키는 객체를 그대로 고쳐서 가격과 재고가 함께 바뀌게 함
    const money = goods(), old = S.products, fresh = r.products.filter(p => !p.needs_note && !old.some(o => o.id === p.id));
    S.products = r.products.map(p => { const o = old.find(o => o.id === p.id); return o ? Object.assign(o, p, { variants: p.variants.map(v => { const w = o.variants.find(w => w.id === v.id); return w ? Object.assign(w, v) : v; }) }) : p; });
    if (goods() !== money) rid = A.uuid(); drawGrid(); draw(); if (fresh.length) toast(`${fresh.map(p => p.no + '번').join(', ')} 상품이 새로 올라왔어요.`);
  } finally { syncing = false; }
}
setInterval(() => sync().catch(() => {}), 15000);
$('cart').onclick = e => { const b = e.target.closest('[data-q]'); if (b) { const [i, n] = b.dataset.q.split(',').map(Number); change(cart[i], n); } };
let pt; $('pick').oninput = () => { clearTimeout(pt); $('pick').value = L.digits($('pick').value); const v = $('pick').value; if (!v || !S) return $('pickmsg').textContent = '번호를 적으면 바로 찾아드려요';
  const p = S.products.find(p => p.no === +v); $('pickmsg').textContent = p ? `${p.name} · ${won(p.price)}` : `${v}번 상품은 아직 없어요`; if (p) pt = setTimeout(() => { $('pick').blur(); openProduct(p); }, 800); else pt = setTimeout(() => sync().then(() => { if ($('pick').value === v && S.products.some(p => p.no === +v)) $('pick').oninput(); }).catch(() => {}), 900); };
// 웰컴무배·적립금: 관리자가 확인한 닉네임에게만 보임
let benKey = '';
function drawBen(q) {
  const key = JSON.stringify([ben, combined, q.goods >= shop.free_over]); if (key === benKey) { if ($('usec') && document.activeElement !== $('usec')) $('usec').value = useC || ''; return; } benKey = key;
  $('ben').innerHTML = ben ? `<b>관리자 확인된 내 혜택</b>${ben.welcome ? `<label class="ck"><input type="checkbox" id="usew" ${useW ? 'checked' : ''}>웰컴무배 쓰기 (1회)</label>` : ''}${ben.credit ? `<div class="zip"><label>확인된 적립금 <small>${won(ben.credit)}까지</small><input id="usec" inputmode="numeric" maxlength="7" value="${useC || ''}" placeholder="0"></label><button type="button" id="allc">모두 쓰기</button></div>` : ''}` : '<span class="sub">웰컴무배와 적립금은 관리자가 닉네임과 금액을 확인한 분만 쓸 수 있어요. 등록된 분은 닉네임과 연락처를 적으면 여기에 보여요.</span>';
  if ($('usew')) $('usew').onchange = e => { useW = e.target.checked; draw(); }; const set = v => { useC = Math.max(0, Math.min(ben.credit, v)); draw(); };
  if ($('usec')) { $('usec').oninput = e => set(+L.digits(e.target.value)); $('usec').onblur = () => { $('usec').value = useC || ''; }; $('allc').onclick = () => { set(ben.credit); $('usec').value = useC; }; }
}
async function checkBen() {
  const n = $('nickname').value.trim(), p = $('phone').value, r = n && /^0\d{8,11}$/.test(L.digits(p)) ? await A.rpc('get_benefit', { p_nick: n, p_phone: p }) : null;
  if (JSON.stringify(r) !== JSON.stringify(ben)) { ben = r; if (!ben?.welcome) useW = false; useC = Math.min(useC, ben?.credit || 0); draw(); }
}
// 같은 라이브에서 같은 곳으로 먼저 주문했는지 확인
async function checkParcel() {
  await checkBen(); await checkPast(usePast); if (usePast) { if (combined !== past.combined) { combined = past.combined; draw(); } return; }
  const g = k => $(k).value.trim(), ready = /^0\d{8,11}$/.test(L.digits(g('phone'))) && /^\d{5}$/.test(g('zip')) && g('recipient') && g('addr1');
  const r = ready ? await A.rpc('is_combined', { p_phone: g('phone'), p_name: g('recipient'), p_zip: g('zip'), p_addr: g('addr1') + g('addr2') }) : false; if (r !== combined) { combined = r; draw(); }
}
let ct; $('form').addEventListener('input', () => { clearTimeout(ct); ct = setTimeout(() => checkParcel().catch(() => {}), 600); });
$('ships').onchange = e => { island = e.target.value === 'island'; draw(); $('ships').querySelector(':checked')?.focus(); };
$('zip').oninput = () => { $('zip').value = L.digits($('zip').value); shop && draw(); };
$('form').addEventListener('input', () => rid = A.uuid());
// 주소 찾기: 카카오 우편번호 서비스. 앱 안 브라우저는 새 창을 막는 경우가 있어 화면 안에 띄움
const POSTCODE = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
let pcLoad = null;
const loadPostcode = () => window.kakao?.Postcode ? Promise.resolve() : pcLoad ||= new Promise((ok, no) => { const s = document.createElement('script'), bad = () => { pcLoad = null; s.remove(); no(); }; s.src = POSTCODE; s.onload = () => window.kakao?.Postcode ? ok() : bad(); s.onerror = bad; document.head.append(s); });
$('findzip').onclick = async () => {
  $('findzip').disabled = true;
  try { await loadPostcode(); } catch { say(A.demo ? '이 미리보기에서는 주소 찾기가 열리지 않아요. 실제 사이트에서는 열려요. 지금은 직접 적어주세요.' : '주소 찾기를 열지 못했어요. 인터넷 연결을 확인하거나 직접 적어주세요.', 'zip'); return; } finally { $('findzip').disabled = false; }
  dlg('<h2>주소 찾기</h2><div id="pc" style="height:min(480px,60vh)"></div><div class="acts"><button type="button" data-x>닫기</button></div>'); $('dlg').onclick = null;
  new kakao.Postcode({ width: '100%', height: '100%', oncomplete: r => { const road = r.userSelectedType !== 'J'; $('zip').value = r.zonecode; $('addr1').value = (road ? r.roadAddress : r.jibunAddress || r.roadAddress) + (road && r.buildingName ? ` (${r.buildingName})` : ''); $('dlg').close(); say(''); rid = A.uuid(); draw(); checkParcel().catch(() => {}); $('addr2').focus(); } }).embed($('pc'), { autoClose: false });
};
$('usecoupon').onclick = async () => { const c = $('coupon').value.trim(); $('couponmsg').hidden = false; try { coupon = c ? await A.rpc('check_coupon', { p_code: c }) : null; $('couponmsg').textContent = coupon ? `${won(coupon.amount)} 할인이 적용됐어요.` : c ? '쓸 수 없는 쿠폰이에요.' : ''; } catch (e) { $('couponmsg').textContent = e.message; } draw(); };
const F = ['nickname', 'depositor', 'recipient', 'phone', 'zip', 'addr1', 'addr2', 'memo'], REQ = { nickname: '라이브 닉네임을 적어주세요.', recipient: '받는분 이름을 적어주세요.', phone: '연락처를 적어주세요.', zip: '우편번호를 적어주세요.', addr1: '주소를 적어주세요.' };
const say = (m, id) => { $('err').textContent = m; if (m) { toast(m); if (id) { $(id).focus(); $(id).scrollIntoView({ block: 'center' }); } } };
$('form').onsubmit = e => { e.preventDefault(); submit(); }; $('go').onclick = submit;
async function submit() {
  say(''); if (!cart.length) return say(claim ? '호명된 상품이 없어요. 닉네임을 확인해 주세요.' : '상품을 담아주세요.', claim ? 'mynick' : 'pick'); const miss = Object.keys(REQ).find(k => (!usePast || k === 'nickname' || k === 'phone') && !$(k).value.trim()); if (miss) return say(REQ[miss], miss);
  if (!/^0\d{8,11}$/.test(L.digits($('phone').value))) return say('연락처를 확인해 주세요.', 'phone'); if (!usePast && !/^\d{5}$/.test($('zip').value)) return say('우편번호 5자리를 확인해 주세요.', 'zip');
  if ($('coupon').value.trim() && coupon?.code.toUpperCase() !== $('coupon').value.trim().toUpperCase()) return say('쿠폰의 적용 버튼을 누르거나 칸을 비워주세요.', 'coupon');
  if (!$('agree').checked) return say('개인정보 수집에 동의해 주세요.', 'agree');
  const v = Object.fromEntries(F.map(k => [k, $(k).value.trim()])); $('go').disabled = true;
  try {
    const was = draw().total, chose = usePast; await checkParcel(); if (chose && !usePast) return say('지난번 배송지를 찾지 못했어요. 주소를 새로 적어주세요.', 'recipient'); if (draw().total !== was) { rid = A.uuid(); return say(combined ? '먼저 하신 주문과 함께 보내드려서 배송비를 뺐어요. 금액을 확인하고 다시 눌러주세요.' : '금액이 바뀌었어요. 금액을 확인하고 다시 눌러주세요.'); }
    const o = await A.rpc(usePast ? 'place_order_last' : 'place_order', { p: { ...(usePast ? { nickname: v.nickname, depositor: v.depositor, phone: v.phone, memo: v.memo } : v), ship_type: isl() ? 'island' : 'normal', use_welcome: useW, use_credit: useC, request: $('request').value.trim(), request_id: rid, coupon: coupon?.code || '', agree: true, expected_total: draw().total, ...(claim ? { claim_ids: cart.map(c => c.claim) } : { items: cart.map(c => ({ variant_id: c.v.id, qty: c.qty, ...(c.note ? { note: c.note } : {}) })) }) } });
    if (!usePast) store.set('hp-addr', $('remember').checked ? v : null); cart = []; mine = []; coupon = null; useW = false; useC = 0; benKey = ''; $('request').value = ''; $('coupon').value = ''; $('couponmsg').hidden = true; $('agree').checked = false; checkParcel().catch(() => {}); rid = A.uuid(); draw();
    showBank(o, v.depositor || v.nickname); load();
  } catch (e) { say(e.message); if (claim) loadMine().catch(() => {}); } finally { $('go').disabled = false; }
}
function showBank(o, who) {
  if (!o.total) { dlg(`<h2>주문이 접수됐어요</h2><p>주문번호 ${esc(o.order_no)}</p><p>적립금으로 모두 결제돼서 입금하실 금액이 없어요.</p><div class="acts"><button class="pri" data-x>확인</button></div>`); $('dlg').onclick = null; return; }
  dlg(`<h2>주문이 접수됐어요</h2><p>주문번호 ${esc(o.order_no)}</p><div class="done num">${esc(shop.bank)} ${esc(shop.holder)}<b>${esc(shop.account || '계좌는 라이브 공지를 확인해 주세요')}</b><b style="margin-top:12px">${won(o.total)}</b></div><p>입금자명을 <strong>${esc(who)}</strong>(으)로 보내고, 지금 라이브 방송으로 돌아가 댓글에 <strong>"입완"</strong>이라고 남겨주세요.</p><p class="sub">라이브가 끝난 뒤 입금되지 않은 주문은 취소돼요.</p><div class="acts">${shop.account ? '<button id="cp">계좌 복사</button>' : ''}<button class="pri" data-x>확인</button></div>`); $('dlg').onclick = null;
  if ($('cp')) $('cp').onclick = async () => { try { await navigator.clipboard.writeText(`${shop.bank} ${shop.account}`); toast('복사했어요.'); } catch { toast('복사가 안 되면 계좌번호를 길게 눌러주세요.'); } };
}
const TRACK = { '한진택배': n => `https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=${n}`, 'CJ대한통운': n => `https://trace.cjlogistics.com/next/tracking.html?wblNo=${n}` };
let last = [];
async function find() {
  try { last = await A.rpc('lookup_order', { p_phone: $('lphone').value, p_name: $('lname').value }); } catch (e) { return toast(e.message); }
  const PS = o => ({ pending: '입금 대기', paid: '결제 완료', cancelled: '주문 취소', refunded: '환불' })[o.pay_status];
  $('lres').innerHTML = last.map(o => `<article class="ord"><span class="st${/cancel|refund/.test(o.pay_status) ? ' x' : ''}">${PS(o)}</span> <span class="sub num">${esc(o.order_no)} · ${new Date(o.created_at).toLocaleDateString('ko-KR')}</span><ul>${o.items.map(t => `<li>${t.no ? `${t.no}번 ` : ''}${esc(t.name)} · ${esc(t.option)} · ${t.qty}개${o.pay_status === 'paid' ? `<br><span class="sub">${t.ship_status === 'shipped' ? `출고 완료 ${esc(t.courier)} ${TRACK[t.courier] && t.tracking_no ? `<a target="_blank" rel="noopener" href="${esc(TRACK[t.courier](encodeURIComponent(t.tracking_no)))}">${esc(t.tracking_no)}</a>` : esc(t.tracking_no)}` : t.ship_status === 'hold' ? '킵 보관 중' : t.ship_status === 'backorder' ? '상품 입고를 기다리는 중' : '배송 준비 중'}</span>` : ''}</li>`).join('')}</ul><p class="sub num">배송비 ${won(o.shipping_fee)} (${L.SHIP_TYPE[o.ship_type]})</p>${o.discount || o.credit_used ? `<p class="sub num">${[o.discount && `쿠폰 −${won(o.discount)}`, o.credit_used && `적립금 −${won(o.credit_used)}`].filter(Boolean).join(' · ')}</p>` : ''}<b class="num">${won(o.total)}</b>${o.pay_status === 'pending' ? `<p class="sub">${esc(shop.bank)} ${esc(shop.account)} ${esc(shop.holder)}</p>` : ''}</article>`).join('') || '<p style="margin-top:16px">맞는 주문이 없어요. 주문할 때 적은 연락처와 받는분 이름인지 확인해 주세요.</p>';
}
$('lform').onsubmit = e => { e.preventDefault(); find(); };
function view(v) { for (const k of ['order', 'lookup']) $(k).hidden = k !== v; document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v)); shop && draw(); }
document.querySelector('nav').onclick = e => { const v = e.target.dataset.v; if (v) { view(v); history.replaceState(null, '', v === 'lookup' ? '#lookup' : '#order'); scrollTo(0, 0); } };
$('demo').hidden = !A.demo; const saved = store.get('hp-addr'); if (saved) { F.forEach(k => $(k).value = saved[k] || ''); $('remember').checked = true; }
if (location.hash === '#lookup') view('lookup');
window.reloadData = load; load().catch(e => $('grid').textContent = e.message);
}
