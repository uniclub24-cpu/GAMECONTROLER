// 아이 그림 살리기 — Supabase 함수(RPC) 호출 공용 모듈
// 관제(index.html)와 같은 방식: /rest/v1/rpc/<함수이름> 으로 POST
(function (root) {
  const DEF_URL = 'https://zxehyxjjiruxgqkthotn.supabase.co';
  function make(url, key, token) {
    const base = String(url || DEF_URL).replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
    return async function rpc(fn, args) {
      const h = { apikey: key, 'Content-Type': 'application/json' };
      if (token) h.Authorization = 'Bearer ' + token;
      else if (key && !/^sb_/.test(key)) h.Authorization = 'Bearer ' + key;
      const r = await fetch(base + '/rest/v1/rpc/' + fn, { method: 'POST', headers: h, body: JSON.stringify(args || {}) });
      const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (_) { j = txt; }
      if (!r.ok) { const e = new Error((j && (j.message || j.hint || j.error_description)) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
      return j;
    };
  }
  // 주소의 # 뒤 값 읽기:  #q=QR토큰&t=3&k=공개키[&u=서버주소]
  function hashParams() {
    const h = new URLSearchParams(location.hash.replace(/^#/, ''));
    const s = new URLSearchParams(location.search);
    const g = k => h.get(k) || s.get(k) || '';
    return { q: g('q'), t: parseInt(g('t'), 10) || 0, k: g('k'), u: g('u') || DEF_URL };
  }
  root.KD = { make, hashParams, DEF_URL };
})(window);
