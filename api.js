// 데이터 연결. config.js가 채워져 있으면 Supabase, 비어 있으면 연습 모드(예시 데이터)
(function () {
  const cfg = window.HP_CONFIG || {}, uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (+c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> +c / 4).toString(16));
  const MSG = { BAD_PHONE: '연락처를 확인해 주세요.', BAD_ZIP: '우편번호 5자리를 확인해 주세요.', MISSING: '닉네임, 받는분, 주소를 모두 적어주세요.', NO_LAST: '지난번 배송지를 찾지 못했어요. 주소를 새로 적어주세요.', NEED_AGREE: '개인정보 수집에 동의해 주세요.', TOO_MANY: '짧은 시간에 주문이 너무 많아요. 잠시 후 다시 시도해 주세요.', CLOSED: '지금은 주문을 받지 않아요.', EMPTY: '상품을 담아주세요.', NEED_NOTE: '제품 이름과 컬러를 적어주세요.', NO_BENEFIT: '관리자가 확인한 닉네임만 웰컴무배와 적립금을 쓸 수 있어요.', NO_CREDIT: '남은 적립금보다 많이 쓸 수 없어요.', benefits_nick_key: '이미 등록한 닉네임이에요.', CLAIM_CHANGED: '호명 내용이 바뀌었어요. 내 상품을 다시 확인해 주세요.', NEED_CLAIM: '라이브에서 호명된 상품만 주문할 수 있어요.', claims_live_id: '이미 호명한 분이에요. 목록에서 수량을 바꿔주세요.', claims_variant_id_fkey: '호명된 옵션은 지울 수 없어요.', GONE: '판매가 끝난 상품이 있어요. 새로고침 후 다시 담아주세요.', BAD_QTY: '한 옵션은 30개까지 주문할 수 있어요.', BAD_COUPON: '쓸 수 없는 쿠폰이에요.', PRICE_CHANGED: '금액이 바뀌었어요. 새로고침 후 다시 확인해 주세요.', NOT_PENDING: '이미 결제되었거나 취소된 주문이에요.', TXN_USED: '이미 처리한 입금이에요.', FORBIDDEN: '관리자 권한이 없어요.', total_ok: '차감 금액이 주문 금액보다 커요.', products_live_id_no_key: '같은 라이브에 이미 있는 상품번호예요.', 'Invalid login credentials': '이메일이나 비밀번호가 맞지 않아요.', 'Email not confirmed': '아직 승인 전인 계정이에요.', 'Password should': '비밀번호를 더 길고 복잡하게 정해주세요.', 'rate limit': '잠시 후 다시 시도해 주세요.', 'Signups not allowed': '지금은 새 계정을 만들 수 없어요.', 'Failed to fetch': '인터넷 연결을 확인해 주세요.' };
  const fail = e => { const m = String(e?.message || e); if (m.includes('SOLD_OUT')) return new Error((m.split('SOLD_OUT:')[1] || '선택한 상품') + ' 재고가 부족해요.'); const k = Object.keys(MSG).find(k => m.includes(k)); console.error(e); return new Error(k ? MSG[k] : '처리하지 못했어요. 잠시 후 다시 시도해 주세요.'); };

  function live() {
    const db = supabase.createClient(cfg.url, cfg.key), un = ({ data, error }) => { if (error) throw fail(error); return data; };
    const rpc = async (n, a) => un(await db.rpc(n, a));
    const where = (q, m) => { for (const k in m) q = Array.isArray(m[k]) ? q.in(k, m[k]) : m[k] === null ? q.is(k, null) : q.eq(k, m[k]); return q; };
    return {
      rpc,
      async login(email, password) { un(await db.auth.signInWithPassword({ email, password })); },
      // 계정 신청: 관리자 표에 등록되기 전에는 아무 자료도 볼 수 없음
      async signup(email, password) { un(await db.auth.signUp({ email, password })); await db.auth.signOut(); },
      logout: () => db.auth.signOut(),
      async isAdmin() { const { data } = await db.auth.getSession(); return data.session ? await rpc('is_admin') : false; },
      async list(table, { select = '*', since, order = 'id' } = {}) { const out = []; for (let i = 0; ; i += 1000) { let q = db.from(table).select(select).order(order).range(i, i + 999); if (since) q = q.gte('created_at', since); const r = un(await q); out.push(...r); if (r.length < 1000) return out; } },
      async insert(table, rows, dedupe) { return un(await (dedupe ? db.from(table).upsert(rows, { onConflict: dedupe, ignoreDuplicates: true }) : db.from(table).insert(rows)).select()); },
      async update(table, match, patch) { return un(await where(db.from(table).update(patch), match).select()); },
      async remove(table, match) { un(await where(db.from(table).delete(), match)); },
      async upload(blob) { const p = uuid() + '.jpg'; un(await db.storage.from('products').upload(p, blob, { contentType: 'image/jpeg' })); return db.storage.from('products').getPublicUrl(p).data.publicUrl; }
    };
  }
  window.HPApi = { demo: !cfg.url, uuid, ...(cfg.url ? live() : window.HPDemo(uuid, fail)) };
})();
