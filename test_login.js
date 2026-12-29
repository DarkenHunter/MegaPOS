/* Used by the test suites that were written before logins existed (node -r ./test_login.js test_x.js).
   It signs in as the owner first, so those suites keep testing the real app: every request still passes the
   permission checks. fetch() and Playwright pages get the owner's cookie; nothing in the app is switched off. */
const Module = require('module');
const LOGIN = process.env.TEST_LOGIN || '01700000001', PASS = process.env.TEST_PASS || 'test-owner-1';
process.env.MEGAPOS_OWNER_CODE = process.env.MEGAPOS_OWNER_CODE || 'TEST-OWNER-CODE'; // servers started by a suite accept this for their first owner
const jar = {}; // origin → "name=value"

const plain = globalThis.fetch;
async function ready(origin) {
  if (jar[origin] !== undefined) return jar[origin];
  const post = (p, body) => plain(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let info; try { const a = await plain(origin + '/api/auth'); if (!a.ok) return ''; info = await a.json(); } catch { return ''; } // not started, or not ready for sign-in: try again with the next request
  const r = await post(info.setup ? '/api/auth/setup' : '/api/auth/login', { name: 'Test Owner', login: LOGIN, password: PASS, code: process.env.MEGAPOS_OWNER_CODE });
  if (!r.ok) throw new Error('test_login: ' + r.status + ' ' + await r.text());
  return jar[origin] = r.headers.getSetCookie().find(c => /^mp_s_/.test(c)).split(';')[0];
}
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url || url);
  if (!/^(localhost|127\.0\.0\.1)$/.test(u.hostname) || o.plain) return plain(url, o);
  const send = c => { const h = new Headers(o.headers); if (c && !/mp_s_/.test(h.get('cookie'))) h.set('cookie', [h.get('cookie'), c].filter(Boolean).join('; ')); return plain(url, { ...o, headers: h }); };
  const c = await ready(u.origin), r = await send(c);
  if (r.status !== 401 || !c) return r;
  delete jar[u.origin]; return send(await ready(u.origin)); // the suite put a different database in place
};
/* Playwright: every new page starts signed in */
const load = Module._load;
Module._load = function (id, ...rest) {
  const m = load.call(this, id, ...rest);
  if (!/playwright/.test(id) || !m.chromium || m._signedIn) return m;
  const launch = m.chromium.launch.bind(m.chromium); m._signedIn = true;
  m.chromium.launch = async o => {
    const b = await launch(o), nc = b.newContext.bind(b);
    b.newContext = async x => {
      const ctx = await nc(x), np = ctx.newPage.bind(ctx);
      ctx.newPage = async () => {
        const p = await np(), go = p.goto.bind(p);
        p.goto = async (url, y) => { const u = new URL(url); if (/^https?:/.test(url)) { const c = await ready(u.origin); if (c) { const [name, ...v] = c.split('='); await ctx.addCookies([{ name, value: v.join('='), url: u.origin }]); } } return go(url, y); };
        return p;
      };
      return ctx;
    };
    b.newPage = async x => (await b.newContext(x)).newPage();
    return b;
  };
  return m;
};
module.exports = { ready, LOGIN, PASS };
