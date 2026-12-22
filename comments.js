// 라이브 댓글: 유튜브는 자동 등록(공식 API), 틱톡은 문구를 복사해 직접 붙여넣기
window.HPComments = function ({ demo, clientId, templates, changed }) {
  const L = window.HP, MAX = { yt: 200, tt: 150 }, WAIT = 6000, q = { yt: [], tt: [] };
  const yt = { on: false, title: '', who: '', msg: '', url: '', log: [] }; let token = '', chatId = '', timer = null, busy = false, client = null;
  const api = async (path, body) => {
    const r = await fetch('https://www.googleapis.com/youtube/v3/' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw { status: r.status, reason: d.error?.errors?.[0]?.reason || '' }; return d;
  };
  const load = () => new Promise((ok, no) => { if (window.google?.accounts?.oauth2) return ok(); const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = ok; s.onerror = () => no(new Error('구글 로그인을 불러오지 못했어요.')); document.head.append(s); });
  if (clientId && !demo) load().catch(() => {});
  const signIn = () => new Promise((ok, no) => {
    client = google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: 'https://www.googleapis.com/auth/youtube.force-ssl', prompt: 'select_account', callback: r => r.access_token ? ok(r.access_token) : no(new Error('유튜브 연결이 취소됐어요.')), error_callback: () => no(new Error('유튜브 연결이 취소됐어요.')) }); client.requestAccessToken();
  });
  const WHY = { liveChatEnded: '라이브 채팅이 끝났어요.', liveChatDisabled: '채팅이 꺼져 있는 라이브예요.', quotaExceeded: '오늘 유튜브 자동 댓글 한도를 다 썼어요. 직접 달아주세요.' };
  async function connect(url) {
    const id = L.youtubeId(url); if (!id) throw new Error('유튜브 라이브 주소를 확인해 주세요.'); yt.url = url;
    if (demo) Object.assign(yt, { on: true, title: '연습용 라이브', who: '한나픽 매니저', msg: '' });
    else {
      if (!clientId) throw new Error('설치 안내의 유튜브 연결을 먼저 해주세요.'); await load(); token = await signIn();
      let v; try { v = (await api(`videos?part=snippet,liveStreamingDetails&id=${id}`)).items?.[0]; } catch { throw new Error('유튜브에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'); }
      chatId = v?.liveStreamingDetails?.activeLiveChatId; if (!chatId) throw new Error('지금 진행 중인 라이브가 아니거나 채팅이 꺼져 있어요.');
      // 어느 채널 이름으로 댓글이 달리는지 보여줌
      let who = ''; try { who = (await api('channels?part=snippet&mine=true')).items?.[0]?.snippet?.title || ''; } catch {}
      Object.assign(yt, { on: true, title: v.snippet.title, who, msg: '' });
    }
    changed(); arm(0);
  }
  const arm = ms => { clearTimeout(timer); if (yt.on && q.yt.length) timer = setTimeout(flush, ms); };
  async function flush() {
    if (busy || !yt.on || !q.yt.length) return; busy = true; let next = 3000;
    const c = L.commentChunk(q.yt, templates(), MAX.yt);
    try {
      if (demo) yt.log.unshift(c.text); else { await api('liveChat/messages?part=snippet', { snippet: { liveChatId: chatId, type: 'textMessageEvent', textMessageDetails: { messageText: c.text } } }); yt.log.unshift(c.text); }
      yt.log.length = Math.min(yt.log.length, 5); q.yt = q.yt.filter(x => !c.used.includes(x)); yt.msg = '';
    } catch (e) {
      if (/rateLimit/.test(e.reason)) { next = 30000; yt.msg = '유튜브가 잠시 막아서 30초 뒤에 다시 달게요.'; }
      else if (e.status) { yt.on = false; yt.msg = e.status === 401 ? '연결 시간이 끝났어요. 다시 연결하면 남은 댓글을 이어서 달아요.' : WHY[e.reason] || '유튜브가 댓글을 받지 않았어요. 다시 연결해 주세요.'; }
      else { next = 15000; yt.msg = '인터넷 연결을 확인하고 있어요.'; }
    }
    busy = false; changed(); arm(next);
  }
  return {
    yt, q, connect, disconnect() { yt.on = false; token = ''; clearTimeout(timer); changed(); },
    // 6초 동안 모았다가 한 댓글로 묶어 올림. 그 사이 호명을 취소하면 빠짐
    add(kind, item, to = 'both') { const x = { kind, ...item }; if (to !== 'tt') q.yt.push(x); if (to !== 'yt') q.tt.push(x); if (!busy) arm(WAIT); changed(); },
    drop(id) { for (const k in q) q[k] = q[k].filter(x => x.id !== id); changed(); },
    set(id, qty) { for (const k in q) q[k].forEach(x => { if (x.id === id) x.qty = qty; }); changed(); },
    peek: () => q.tt.length ? L.commentChunk(q.tt, templates(), MAX.tt) : null,
    done(c) { q.tt = q.tt.filter(x => !c.used.includes(x)); changed(); }, clear() { q.tt = []; changed(); }
  };
};
