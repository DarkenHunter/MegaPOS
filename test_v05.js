/* MegaPOS v0.2-b phase 5 — the MegaPOS console: team sign-in, restaurants at /r/<id>, visits, payments, features.
   Self-contained: starts a private, temporary Postgres and its own servers. It never uses DATABASE_URL.
   It signs in by itself:  node test_v05.js
   Needs once:  npm install --no-save embedded-postgres     (without it these checks are skipped) */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execFileSync } = require('child_process');
let Embedded; try { Embedded = require('embedded-postgres'); Embedded = Embedded.default || Embedded; } catch { console.log('embedded-postgres is not installed: console checks skipped\n\nRESULT: 0 pass, 0 fail'); process.exit(0); }
const { Client } = require('pg');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_DATA_DIR', 'MEGAPOS_OWNER_CODE', 'MEGAPOS_TEAM_CODE']) delete process.env[k];
process.env.MEGAPOS_NEON = 'paid'; // everything is sent at once; the day and night cycle has its own checks in test_v07.js
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)), SHOT = process.env.MEGAPOS_SHOT_DIR;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v05-'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const core = require('./core'), plan = require('./plan');
let pg, PGPORT, PORT, T;
const url = (db, user = 'neon') => `postgres://${user}:x@127.0.0.1:${PGPORT}/${db}`;
async function sql(text, params, db = 'main') { const c = new Client({ connectionString: url(db, 'postgres') }); await c.connect(); try { return (await c.query(text, params)).rows; } finally { await c.end(); } }
const web = [];
async function serve(env = {}, db = 'main') {
  const port = await freePort(), c = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DATABASE_URL: url(db), PORT: port, HOST: '127.0.0.1', ...env } });
  c.said = ''; c.stderr.on('data', x => { c.said += x; }); web.push(c);
  for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/api/auth`); return Object.assign(c, { port }); } catch { await sleep(100); } }
  throw new Error('server did not start ' + c.said);
}
/* a browser that keeps its cookies and their paths, like a real one */
function browser(port = PORT) {
  const jar = {};
  const call = (p, method = 'GET', body, more = {}) => new Promise((done, bad) => {
    const cookie = Object.entries(jar).filter(([, c]) => p.startsWith(c.path)).map(([k, c]) => k + '=' + c.v).join('; ');
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: 'localhost:' + port, 'content-type': 'application/json', 'x-confirm': '1', cookie, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(JSON.stringify(body)) }), ...more } }, r => {
      const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => {
        (r.headers['set-cookie'] || []).forEach(c => { const [k, ...v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = { v: v.join('='), path: c.match(/Path=([^;]*)/)[1] }; });
        const text = Buffer.concat(parts).toString('utf8'); let b; try { b = JSON.parse(text); } catch { b = null; } done({ code: r.statusCode, body: b, text, headers: r.headers });
      });
    }); req.on('error', bad); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
  const make = (at = '') => ({ jar, call: (p, ...a) => call(at + p, ...a), get: p => call(at + p), post: (p, b) => call(at + p, 'POST', b || {}), patch: (p, b) => call(at + p, 'PATCH', b), del: (p, b) => call(at + p, 'DELETE', b), at: make, in: rid => { const x = make(); const w = p => '/api/r/' + rid + p.slice(4); return { jar, call: (p, ...a) => call(w(p), ...a), get: p => call(w(p)), post: (p, b) => call(w(p), 'POST', b || {}), patch: (p, b) => call(w(p), 'PATCH', b), del: p => call(w(p), 'DELETE'), raw: x }; } });
  return make();
}
const must = r => { if (r.code !== 200) throw new Error(r.code + ' ' + JSON.stringify(r.body)); return r.body; };
const K = '/api/console', manage = (...a) => execFileSync(process.execPath, ['manage.js', ...a], { cwd: __dirname, env: { ...process.env, DATABASE_URL: url('main') } }).toString();
const codeIn = t => t.match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0];
/* the phone. A used code cannot be used again, so the test lets the phone run ahead when needed */
const otp = (secret, plus = 0) => T.digits(secret.replace(/ /g, ''), T.stepNow() + plus);
const free = s => s.tables.find(t => t.status === 'free').id, simple = s => s.menu.find(m => m.available && !(m.opts || []).length && !(m.components || []).length);
const back = async (id, days) => sql('UPDATE mp_restaurants SET paid_until = $2 WHERE id = $1', [id, plan.addDays(core.dayKey(), -days)]);

const boss = [], A = {}, B = {}; let admin, helper, SECRET, HSECRET;
const PASS = 'console-pass-1', OWN = { name: 'Rahim', login: '01711000000', password: 'owner-pass-1' };

/* ---------- 1. an older database, then the first admin ---------- */
async function older() {
  console.log('Updating a database of the previous version');
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg');
  await s.setup(true); await s.createRestaurant({ name: 'Choros' }); await s.createRestaurant({ name: 'Nodi Kitchen' }); await s.close();
  /* back to version 1: everything version 2, 3 and 4 added is taken away again */
  await sql('DROP TABLE mp_org_people, mp_org_codes, mp_org_sessions, mp_org_visits, mp_org_log CASCADE'); await sql('DROP POLICY own ON mp_org_restaurants'); await sql('DROP POLICY own ON mp_organisations'); await sql('ALTER TABLE mp_org_restaurants DROP show'); await sql('ALTER TABLE mp_organisations DROP deleted_at');
  await sql('DROP TABLE mp_links, mp_link_codes, mp_emergency CASCADE'); await sql('ALTER TABLE mp_records DROP src, DROP at');
  await sql(`DROP TABLE mp_team_log, mp_payments, mp_visits, mp_team_sessions, mp_team_codes, mp_team, mp_features CASCADE`);
  await sql('ALTER TABLE mp_restaurants DROP area, DROP owner_name, DROP phone, DROP note, DROP price, DROP paid_until, DROP features, DROP main, DROP last_at, DROP deleted_at'); await sql('DELETE FROM mp_schema WHERE v > 1');
  const all = "SELECT md5(string_agg(restaurant_id||kind||key||pos||rev||data::text, '|' ORDER BY restaurant_id, kind, key)) m FROM mp_records", before = (await sql(all))[0].m;
  await s.setup(); ok((await sql(all))[0].m === before && (await s.list()).restaurants.length === 2, 'both restaurants keep every record exactly');
  ok((await sql('SELECT max(v) v FROM mp_schema'))[0].v === 5 && !(await sql('SELECT 1 FROM mp_restaurants WHERE main')).length, 'the new tables are there; with several restaurants none is chosen as the main one');
  T = require('./team')._test;
  await s.close();
}
async function signInTest() {
  console.log('Signing in to the console');
  const x = browser(); let r = await x.get(K + '/auth');
  ok(r.body.first && !r.body.me, 'a new console has nobody in it');
  const doors = await Promise.all(T.ROUTES.map(([m, re]) => x.call(re.source.slice(1, -1).replace(/\\\//g, '/').replace(/\([^)]*\)/g, 'choros'), m, m === 'GET' ? undefined : {})));
  ok(doors.every(d => d.code === 401 && Object.keys(d.body).length <= 2), `all ${doors.length} console requests are refused without signing in`);
  ok((await x.post(K + '/auth/code', { code: 'AAAA-BBBB-CCCC' })).code === 403 && (await x.post(K + '/auth/code', { code: '' })).code === 403, 'a wrong code does not start it');
  const code = codeIn(manage('team-code'));
  ok((await x.post(K + '/auth/start', { code, name: 'Mahin', email: 'nope', password: PASS })).code === 400 && (await x.post(K + '/auth/start', { code, name: 'Mahin', email: 'm@mega.pos', password: 'short' })).code === 400, 'it asks for a real email and a good password');
  const st = must(await x.post(K + '/auth/start', { code: code.toLowerCase(), name: 'Mahin', email: 'M@Mega.pos', password: PASS })); SECRET = st.secret;
  ok(/^<svg/.test(st.qr) && /^[A-Z2-7 ]+$/.test(st.secret), 'then shows a picture for the authenticator app');
  ok((await x.post(K + '/auth/finish', { code, otp: '000000' })).code === 401 && !(await x.get(K + '/auth')).body.me, 'without the right 6 digits nobody is made');
  r = await x.post(K + '/auth/finish', { code, otp: otp(SECRET) });
  const c = String(r.headers['set-cookie']); admin = x;
  ok(r.code === 200 && (await x.get(K + '/auth')).body.me.role === 'admin' && /HttpOnly/.test(c) && /SameSite=Strict/.test(c) && /Path=\/api\/console/.test(c), 'the first admin is signed in, with a cookie that only the console gets');
  ok((await browser().post(K + '/auth/finish', { code, otp: otp(SECRET) })).code === 403, 'the code works once');
  const y = browser(), login = (b, more) => b.post(K + '/auth/login', { email: 'm@mega.pos', password: PASS, code: otp(SECRET, 1), ...more });
  ok((await login(y, { code: otp(SECRET) })).code === 401, 'the 6 digits that were just used do not work a second time');
  const e1 = await login(y, { password: 'wrong-pass-1' }), e2 = await login(y, { code: '123456' }), e3 = await login(y, { email: 'who@mega.pos' });
  ok([e1, e2, e3].every(z => z.code === 401 && z.body.error === e1.body.error), 'the message does not tell which part was wrong');
  ok((await login(y)).code === 200, 'email, password and phone together sign in');
  for (let i = 0; i < 5; i++) r = await login(y, { password: 'bad-guess-' + i });
  ok(/Wait 30 seconds/.test(r.body.error) && (await login(browser(), { code: otp(SECRET, 1) })).code === 429, 'after 5 wrong tries there is a wait, also with the right password');
  await sql('UPDATE mp_team SET tries = 0, wait_until = NULL, totp_step = 0');
  const dump = JSON.stringify([await sql('SELECT * FROM mp_team_sessions'), await sql('SELECT pw FROM mp_team'), await sql('SELECT * FROM mp_team_codes')]);
  ok(!dump.includes(PASS) && !Object.values(x.jar).some(z => dump.includes(z.v)), 'passwords and sign-in keys are not readable in the database');
  ok((await x.call(K + '/restaurants', 'POST', { name: 'Evil', start: 'empty', trial: 7 }, { 'sec-fetch-site': 'cross-site' })).code === 403, 'another website cannot use a signed-in console');
}

/* ---------- 2. restaurants ---------- */
async function restaurantsTest() {
  console.log('Restaurants');
  let l = must(await admin.get(K + '/restaurants')).rows;
  ok(l.map(r => r.name).join() === 'Choros,Nodi Kitchen' && l.every(r => r.state === 'Active' && !r.paid_until), 'restaurants that were already there stay active with no end date');
  const mk = async (name, start) => must(await admin.post(K + '/restaurants', { name, start, area: 'Gulshan 1', phone: '01700', owner_name: 'Kamal', trial: 14 }));
  const e = await mk('Lal Morich', 'empty'), m = await mk('Lal Morich', 'menu'), s = await mk('চা বাড়ি', 'sample'); Object.assign(A, e); Object.assign(B, s);
  ok(e.id === 'lal-morich' && m.id === 'lal-morich-2' && /^restaurant/.test(s.id) && [e, m, s].every(r => /^[A-Z0-9]{4}-/.test(r.code)), 'each new restaurant gets its own address and owner code, also with a Bangla name');
  const bad = await Promise.all([{ name: ' ' }, { name: 'X', start: 'other' }, { name: 'X', start: 'empty', trial: 9999 }].map(b => admin.post(K + '/restaurants', { start: 'empty', trial: 7, ...b })));
  ok(bad.every(r => r.code === 400) && must(await admin.get(K + '/restaurants')).rows.length === 5, 'a mistake in the form adds nothing');
  const one = must(await admin.get(K + '/restaurants/' + A.id));
  ok(one.state === 'Trial' && one.paid_until === plan.addDays(core.dayKey(), 13) && one.area === 'Gulshan 1' && !one.counts.menu && !one.counts.tables && one.live && !one.ready, 'an empty one starts without menu, tables or sales, on a 14-day trial');
  ok(must(await admin.get(K + '/restaurants/' + m.id)).counts.menu > 10 && !must(await admin.get(K + '/restaurants/' + m.id)).counts.orders && must(await admin.get(K + '/restaurants/' + B.id)).counts.orders > 10, 'the other two start with the example menu, or with everything');

  const ra = browser().in(A.id), rb = browser().in(B.id);
  ok((await ra.get('/api/auth')).body.name === 'Lal Morich' && (await ra.get('/api/state')).code === 401, 'its address shows its name and a sign-in, nothing else');
  ok((await rb.post('/api/auth/setup', { ...OWN, code: A.code })).code === 403, 'the code of one restaurant does not work for another');
  must(await ra.post('/api/auth/setup', { ...OWN, code: A.code })); must(await rb.post('/api/auth/setup', { ...OWN, password: 'other-pass-1', code: B.code })); A.own = ra; B.own = rb;
  const sa = must(await ra.get('/api/state')), sb = must(await rb.get('/api/state'));
  ok(sa.settings.name === 'Lal Morich' && sb.settings.name === 'চা বাড়ি' && !sa.menu.length && sb.menu.length > 10, 'both owners sign in with the same phone number and each sees only their own');
  const dish = must(await ra.post('/api/menu', { name: 'Tea', price: 30, cat: 'Uncategorized' })), t = must(await ra.post('/api/tables', { cap: 4, floor: 'Ground' }));
  ok(dish.id && (t.tables || t.id || t.ok), 'an empty restaurant can add its first menu item and table');
  /* a's cookies, sent to b by hand */
  const jar = Object.entries(ra.jar).map(([k, c]) => k + '=' + c.v).join('; '), other = Object.entries(ra.jar).map(([k, c]) => k.replace(A.id, B.id) + '=' + c.v).join('; ');
  const cross = await Promise.all([jar, other, jar + '; ' + other].flatMap(cookie => ['/state', '/recovery', '/access', '/activity', '/orders/' + sb.orders[0].id].map(p => browser().call('/api/r/' + B.id + p, 'GET', undefined, { cookie }))));
  ok(cross.every(r => r.code === 401), `signed in at one restaurant, ${cross.length} requests to another are all refused, also with renamed cookies`);
  ok((await browser().get('/api/r/nobody/auth')).code === 404 && (await browser().get('/api/r/..%2Fx/auth')).code === 400 && (await browser().get('/api/r/A/auth')).code === 400, 'an address that does not exist says so');
  const root = await browser().get('/api/auth');
  ok(root.code === 503 && root.body.choose === 1 && !/choros|nodi/i.test(root.text), 'the plain address does not guess and names nobody');
  const pages = await Promise.all(['/r/' + A.id, '/console', '/r/x/y'].map(p => browser().get(p)));
  ok(/app\.js\?v=/.test(pages[0].text) && /console\.js\?v=/.test(pages[1].text) && pages[2].code === 404, 'the pages open at /r/<id> and /console');
  const c = String((await browser().in(A.id).post('/api/auth/login', OWN)).headers['set-cookie']);
  ok(c.includes('Path=/api/r/' + A.id + ';'), 'a restaurant cookie is only sent to that restaurant');
}

/* ---------- 3. visits ---------- */
async function visitTest() {
  console.log('Opening a restaurant');
  const inA = admin.in(A.id), inB = admin.in(B.id);
  ok((await inA.get('/api/state')).code === 401, 'being in the console alone does not open a restaurant');
  ok(must(await admin.post(`${K}/restaurants/${A.id}/open`)).url === '/r/' + A.id, 'Open restaurant gives its address');
  let s = must(await inA.get('/api/state'));
  ok(s.me.role === 'MegaPOS support' && s.me.owner && s.me.how === 'support' && s.meta.support && (await inB.get('/api/state')).code === 401, 'inside with full access, in that restaurant only');
  const before = must(await admin.get(`${K}/restaurants/${A.id}/backups`)).rows.length;
  must(await inA.patch('/api/menu/' + s.menu[0].id, { price: 45 })); must(await inA.post('/api/settings', { addr: 'Road 7' })); must(await inA.patch(`/api/tables/${s.tables[0].id}`, { cap: 6 }));
  const b = must(await admin.get(`${K}/restaurants/${A.id}/backups`)).rows;
  ok(b.filter(x => x.reason === 'support').length === 1 && b.length > before, 'a backup is made before the first change of the visit, not before each');
  const act = must(await A.own.get('/api/activity?part=support')).rows;
  ok(act.length === 3 && act.every(a => a.who === 'Mahin' && a.role === 'MegaPOS support' && a.sup) && act.some(a => a.from === '৳30' && a.to === '৳45'), 'the owner sees every change with who, from and to');
  const ord = must(await inA.post('/api/orders', { tableId: s.tables[0].id })); must(await inA.post(`/api/orders/${ord.id}/items`, { menuId: s.menu[0].id }));
  ok(must(await A.own.get('/api/activity?part=support')).rows.length === 5, 'also the small things, such as an order');
  const lg = must(await admin.get(K + '/log')).rows;
  ok(lg.length === 1 && lg[0].changes === 5 && lg[0].name === 'Lal Morich' && must(await admin.get(K + '/visits/' + lg[0].id)).rows.length === 5, 'the access log shows the visit and its changes');
  ok((await inA.post('/api/auth/password', { current: PASS, password: 'another-pass-1' })).code === 403, 'a visitor has no password of the restaurant to change');
  ok((await inA.call('/api/menu/' + s.menu[0].id, 'DELETE', undefined, { 'x-confirm': '' })).code === 428, 'deleting needs the second question here too');
  const last = (await sql('SELECT last_at FROM mp_restaurants WHERE id = $1', [A.id]))[0].last_at; await sleep(20); must(await inA.post('/api/settings', { addr: 'Road 8' }));
  ok(+(await sql('SELECT last_at FROM mp_restaurants WHERE id = $1', [A.id]))[0].last_at === +last, '“last used” counts the restaurant itself, not MegaPOS');
  const copy = { ...admin.jar }; must(await inA.post('/api/auth/leave')); ok((await inA.get('/api/state')).code === 401 && (await admin.get(K + '/restaurants')).code === 200, 'Leave ends it; the console stays open');
  Object.assign(admin.jar, copy); ok((await inA.get('/api/state')).code === 401, 'the old visit cookie is worthless'); 
  must(await admin.post(`${K}/restaurants/${B.id}/open`)); const only = Object.fromEntries(Object.entries(admin.jar).filter(([k]) => /_v_/.test(k))), y = browser(); Object.assign(y.jar, only);
  ok((await y.in(B.id).get('/api/state')).code === 200, 'a new visit works'); await sql("UPDATE mp_team_sessions SET until = now()");
  ok((await y.in(B.id).get('/api/state')).code === 401 && (await admin.get(K + '/restaurants')).code === 401, 'when the console sign-in ends, every visit ends');
  await sql('UPDATE mp_team SET totp_step = 0'); must(await admin.post(K + '/auth/login', { email: 'm@mega.pos', password: PASS, code: otp(SECRET) }));
}

/* ---------- 4. subscription ---------- */
async function moneyTest() {
  console.log('Subscription and payments');
  const s = must(await B.own.get('/api/state')), one = async () => must(await admin.get(K + '/restaurants/' + B.id)), today = core.dayKey();
  const open = must(await B.own.post('/api/orders', { tableId: free(s) })); must(await B.own.post(`/api/orders/${open.id}/items`, { menuId: simple(s).id }));
  await back(B.id, 0); ok((await one()).state === 'Trial' && must(await B.own.get('/api/state')).meta.sub.state === 'ok', 'on the last paid day nothing changes');
  await back(B.id, 1); let st = must(await B.own.get('/api/state'));
  ok((await one()).state === 'Payment due' && st.meta.sub.state === 'due' && st.meta.sub.stop === plan.addDays(today, 7) && (await B.own.post('/api/orders', { takeaway: true })).code === 200, 'after it: a reminder, and orders still work');
  await back(B.id, 7); ok((await B.own.post('/api/orders', { takeaway: true })).code === 200, 'also on the 7th day');
  await back(B.id, 8); const no = await B.own.post('/api/orders', { takeaway: true });
  ok(no.code === 402 && /ended/.test(no.body.error) && (await one()).state === 'Ended', 'from the 8th day new orders are refused');
  ok((await B.own.post(`/api/orders/${open.id}/items`, { menuId: simple(s).id })).code === 200 && (await B.own.post(`/api/orders/${open.id}/pay`, { method: 'Cash', paid: 99999 })).code === 200 && (await B.own.post('/api/expenses', { amount: 5, cat: 'Uncategorized' })).code === 200 && (await B.own.get('/api/recovery')).code === 200, 'open bills, expenses, viewing and backups still work');
  ok((await B.own.get('/api/state')).body.orders.length === (await B.own.get('/api/state')).body.orders.length && (await A.own.post('/api/orders', { takeaway: true })).code === 200, 'other restaurants do not notice');
  const pay = b => admin.post(`${K}/restaurants/${B.id}/payments`, { months: 1, amount: 3000, method: 'bKash', ...b });
  ok((await pay({ amount: '' })).code === 400 && (await pay({ months: 0 })).code === 400 && (await pay({ amount: -5 })).code === 400, 'a payment needs an amount and a length');
  const p1 = must(await pay()); let o = await one();
  ok(p1.until === plan.addMonths(plan.addDays(today, -1), 1) && o.state === 'Active' && (await B.own.post('/api/orders', { takeaway: true })).code === 200, 'after a long break a payment counts from today, and orders are on again at once');
  const p2 = must(await pay({ months: 2, method: 'Cash' })); o = await one();
  ok(p2.until === plan.addMonths(p1.until, 2) && o.payments.length === 2 && o.payments[0].amount === 3000, 'the next one is added to the end');
  const [n, f] = o.payments;
  ok((await admin.del(`${K}/payments/${f.id}`)).code === 409 && (await admin.call(`${K}/payments/${n.id}`, 'DELETE', undefined, { 'x-confirm': '' })).code === 428, 'only the newest can be removed, with a second question');
  must(await admin.del(`${K}/payments/${n.id}`)); o = await one(); ok(o.paid_until === p1.until && o.payments[0].undone_by === 'Mahin' && (await admin.del(`${K}/payments/${n.id}`)).code === 404, 'the date goes back and the payment stays, crossed out');
  await back(B.id, 3); const p3 = must(await pay()); ok(p3.until === plan.addMonths(plan.addDays(today, -3), 1), 'a payment that is a few days late continues from the last paid day');
  must(await admin.patch(K + '/restaurants/' + B.id, { status: 'paused' })); ok((await B.own.post('/api/orders', { takeaway: true })).code === 402, 'pausing stops new orders');
  must(await admin.patch(K + '/restaurants/' + B.id, { status: 'internal', paid_until: '2020-01-01' })); ok((await B.own.post('/api/orders', { takeaway: true })).code === 200, 'an internal restaurant never ends');
  must(await admin.patch(K + '/restaurants/' + B.id, { status: 'active', paid_until: null, price: 3000 })); ok((await admin.patch(K + '/restaurants/' + B.id, { paid_until: '2026-02-30' })).code === 400, 'a date that does not exist is refused');
  await Promise.all([pay(), pay(), pay()]); o = await one(); ok(o.paid_until === plan.addMonths(plan.addMonths(plan.addMonths(plan.addDays(today, -1), 1), 1), 1), 'three payments at the same moment are all counted');
  const live = o.payments.filter(p => !p.undone_at); ok(live[0].until_after === o.paid_until && live[1].until_after === live[0].until_before && live[2].until_after === live[1].until_before, 'and stand in the right order, so the newest can be removed');
}

/* ---------- 5. features ---------- */
async function featureTest() {
  console.log('Features');
  const f = b => admin.post(`${K}/restaurants/${B.id}/feature`, b), stage = (id, s) => admin.patch(K + '/features/' + id, { stage: s }), perms = async o => must(await o.get('/api/state')).me.perms;
  const all = await perms(B.own); ok(all.includes('takeaway') && all.includes('staff.pay') && all.includes('account.see'), 'everything is on to begin with');
  must(await B.own.post('/api/roles', { name: 'Desk' })); const role = must(await B.own.get('/api/access')).roles.find(r => r.name === 'Desk'); must(await B.own.patch('/api/roles/' + role.id, { perms: ['sales.see', 'account.see', 'staff.see'] }));
  must(await f({ id: 'account', on: false }));
  const r = await B.own.get('/api/account?range=day'), acc = must(await B.own.get('/api/access'));
  ok(r.code === 403 && /switched off/.test(r.body.error) && !(await perms(B.own)).includes('account.see') && (await A.own.get('/api/account?range=day')).code === 200, 'switched off for one restaurant: gone there, also for the owner; others keep it');
  ok(!JSON.stringify(acc.groups).includes('account.see') && !acc.roles.find(x => x.name === 'Desk').perms.includes('account.see'), 'and it disappears from the roles page');
  must(await B.own.patch('/api/roles/' + role.id, { perms: ['sales.see', 'staff.see', 'orders.take'] })); must(await f({ id: 'account', on: true }));
  ok(must(await B.own.get('/api/access')).roles.find(x => x.name === 'Desk').perms.includes('account.see'), 'switched on again, roles have it back, even when they were edited meanwhile');
  must(await f({ id: 'takeaway', on: false })); ok((await B.own.post('/api/orders', { takeaway: true })).code === 403, 'takeaway off: no takeaway orders'); must(await f({ id: 'takeaway', on: null }));
  must(await stage('staff', 'off')); ok(!(await perms(A.own)).includes('staff.see') && !must(await A.own.get('/api/state')).sl, 'off for everyone is off everywhere'); must(await f({ id: 'staff', on: true })); ok(!(await perms(B.own)).includes('staff.see'), 'also where it was chosen separately');
  must(await stage('staff', 'selected')); ok((await perms(B.own)).includes('staff.see') && !(await perms(A.own)).includes('staff.see'), 'selected: only the chosen ones');
  must(await stage('staff', 'test')); await sql("UPDATE mp_restaurants SET status = 'internal' WHERE id = $1", [A.id]); ok((await perms(A.own)).includes('staff.see'), 'test only: the internal ones'); await sql("UPDATE mp_restaurants SET status = 'trial' WHERE id = $1", [A.id]);
  const x = must(await admin.get(K + '/features')).rows.find(z => z.id === 'staff'); ok(x.stage === 'test' && x.on === 1 && x.own[0].id === B.id, 'the features page counts them'); must(await stage('staff', 'everyone'));
  ok((await stage('nothing', 'off')).code === 400 && (await stage('staff', 'maybe')).code === 400 && (await f({ id: 'staff', on: 'x' })).code === 400, 'unknown values are refused');
}

/* ---------- 6. history, backups, delete ---------- */
async function careTest() {
  console.log('Settings history, backups and deleting');
  const h = async () => must(await admin.get(`${K}/restaurants/${A.id}/history`)).rows, s0 = must(await A.own.get('/api/state')), item = s0.menu[0];
  must(await A.own.patch('/api/menu/' + item.id, { price: 99 })); must(await A.own.post('/api/settings', { vatRate: 7 }));
  let l = await h(), p = l.find(x => x.what === 'price'); ok(p.who === 'Rahim' && p.from === '৳45' && p.to === '৳99' && p.can && l[0].from === '5%', 'shows who changed what, from and to');
  must(await admin.post(`${K}/restaurants/${A.id}/history`, { rev: p.rev, n: p.n, field: p.field }));
  ok(must(await A.own.get('/api/state')).menu[0].price === 45 && must(await A.own.get('/api/activity?part=support')).rows[0].text === 'Put back price of Tea', 'one old value is put back, and the restaurant sees it');
  const again = (await h()).find(x => x.rev === p.rev && x.what === 'price'); ok(!again.can && (await admin.post(`${K}/restaurants/${A.id}/history`, { rev: p.rev, n: p.n, field: p.field })).code === 409, 'putting it back twice is refused');
  ok(!(await h()).some(x => /pw|pin|logins/i.test(JSON.stringify(x))), 'nothing about passwords is in the list');
  must(await admin.post(`${K}/restaurants/${A.id}/backups`)); const b = must(await admin.get(`${K}/restaurants/${A.id}/backups`)).rows[0];
  must(await A.own.post('/api/settings', { addr: 'Later' }));
  const rest = (name, more) => admin.call(`${K}/restaurants/${A.id}/backups/${b.id}`, 'POST', { name }, more);
  ok((await rest('Lal', {})).code === 400 && (await rest('Lal Morich', { 'x-confirm': '' })).code === 428, 'restoring a backup needs the name and the second question');
  must(await rest('Lal Morich', {})); const after = must(await A.own.get('/api/state'));
  ok(after.settings.addr === 'Road 8' && must(await B.own.get('/api/state')).orders.length > 10, 'the backup is back, the owner stays signed in, other restaurants are untouched');
  const file = await admin.get(`${K}/restaurants/${A.id}/backups/${b.id}`), raw = file.text; ok(/attachment/.test(file.headers['content-disposition']) && file.body.menu.length === 1 && !/"pw"|"pin"|"sessions":\[\{/.test(raw), 'a downloaded backup has no passwords or PINs in it');
  ok((await admin.get(`${K}/restaurants/${A.id}/backups/20200101-000000000-daily`)).code === 404, 'a backup that does not exist is not found');

  must(await admin.patch(K + '/restaurants/' + A.id, { name: 'Lal Morich Banani', note: 'Pays late' }));
  ok(must(await A.own.get('/api/state')).settings.name === 'Lal Morich Banani' && !(await A.own.get('/api/state')).text.includes('Pays late'), 'renaming changes the bills; the team note stays with the team');
  ok((await admin.del(K + '/restaurants/' + A.id, { name: 'Lal' })).code === 400 && (await admin.call(K + '/restaurants/' + A.id, 'DELETE', { name: 'Lal Morich Banani' }, { 'x-confirm': '' })).code === 428, 'deleting needs the exact name and the second question');
  must(await admin.del(K + '/restaurants/' + A.id, { name: 'Lal Morich Banani' }));
  const gone = await Promise.all([A.own.get('/api/state'), A.own.post('/api/expenses', { amount: 1, cat: 'Uncategorized' }), browser().in(A.id).get('/api/auth')]);
  ok(gone.every(r => r.code === 410) && (await admin.post(`${K}/restaurants/${A.id}/open`)).code === 410 && (await admin.post(`${K}/restaurants/${A.id}/payments`, { months: 1, amount: 1, method: 'Cash' })).code === 410, 'a deleted restaurant is closed for everyone');
  ok((await sql('SELECT count(*)::int n FROM mp_records WHERE restaurant_id = $1', [A.id]))[0].n > 5 && !!must(await admin.get(K + '/restaurants')).rows.find(r => r.id === A.id).deleted_at, 'its records are all still there');
  must(await admin.post(`${K}/restaurants/${A.id}/restore`)); ok(must(await A.own.get('/api/state')).menu[0].price === 45, 'restored: everything is back and people are still signed in');
  await sql("UPDATE mp_restaurants SET main = true WHERE id = 'choros'"); ok((await admin.del(K + '/restaurants/choros', { name: 'Choros' })).code === 409, 'the restaurant of the plain address cannot be deleted');
}

/* ---------- 7. the team ---------- */
async function teamTest() {
  console.log('The team');
  const inv = must(await admin.post(K + '/team', { name: 'Sadia', email: 'sadia@mega.pos', role: 'support' })); helper = browser();
  ok((await admin.post(K + '/team', { name: 'Twin', email: 'SADIA@mega.pos', role: 'support' })).code === 409 && (await admin.post(K + '/team', { name: 'X', email: 'x@y.zz', role: 'king' })).code === 400, 'one person per email, and only the two roles');
  const who = must(await helper.post(K + '/auth/code', { code: inv.code })); const st = must(await helper.post(K + '/auth/start', { code: inv.code, name: 'Queen', email: 'q@q.qq', password: 'sadia-pass-1' })); HSECRET = st.secret; must(await helper.post(K + '/auth/finish', { code: inv.code, otp: otp(HSECRET) }));
  const me = (await helper.get(K + '/auth')).body.me; ok(who.name === 'Sadia' && who.known && me.name === 'Sadia' && me.email === 'sadia@mega.pos' && me.role === 'support', 'an invitation makes exactly the person who was invited');
  const R = K + '/restaurants/' + B.id;
  const no = [['POST', R + '/payments', { months: 1, amount: 1, method: 'Cash' }], ['DELETE', K + '/payments/x'], ['DELETE', R, { name: 'চা বাড়ি' }], ['POST', R + '/restore'], ['PATCH', K + '/features/staff', { stage: 'off' }], ['POST', K + '/team', { name: 'Z', email: 'z@z.zz', role: 'admin' }], ['PATCH', K + '/team/' + me.id, { role: 'admin' }], ['DELETE', K + '/team/' + me.id], ['PATCH', R, { status: 'active' }], ['PATCH', R, { paid_until: '2099-01-01' }], ['PATCH', R, { price: 1 }]];
  await sql("UPDATE mp_restaurants SET status = 'trial' WHERE id = $1", [B.id]);
  const codes = await Promise.all(no.map(([m, p, b]) => helper.call(p, m, b || {}))); ok(codes.every(c => c.code === 403), `support cannot do ${no.length} admin things` + (codes.every(c => c.code === 403) ? '' : ' [' + codes.map(c => c.code) + ']'));
  const adminId = (await admin.get(K + '/auth')).body.me.id;
  ok((await helper.post(`${K}/team/${adminId}/code`)).code === 403, 'nor make a code for an admin');
  ok((await helper.patch(R, { note: 'Call after 5' })).code === 200 && (await helper.post(R + '/open')).code === 200 && (await helper.post(R + '/feature', { id: 'staff', on: null })).code === 200 && (await helper.get(R + '/history')).code === 200, 'but can open, edit details, switch features and see the history');
  ok((await helper.in(B.id).get('/api/state')).code === 200, 'and is inside'); const [m] = must(await admin.get(K + '/team')).rows.filter(x => x.name === 'Sadia');
  must(await admin.patch(K + '/team/' + m.id, { active: false })); ok((await helper.get(K + '/restaurants')).code === 401 && (await helper.in(B.id).get('/api/state')).code === 401, 'turned off: out of the console and out of the restaurant at once');
  must(await admin.patch(K + '/team/' + m.id, { active: true })); await sql('UPDATE mp_team SET totp_step = 0'); must(await helper.post(K + '/auth/login', { email: m.email, password: 'sadia-pass-1', code: otp(HSECRET) }));
  ok((await helper.post(`${K}/team/${m.id}/code`, { password: 'wrong' })).code === 400, 'a new phone for yourself needs your password first');
  const c = must(await helper.post(`${K}/team/${m.id}/code`, { password: 'sadia-pass-1' })).code, s2 = must(await helper.post(K + '/auth/start', { code: c, password: 'sadia-pass-2' })); must(await browser().post(K + '/auth/finish', { code: c, otp: otp(s2.secret) }));
  ok((await helper.get(K + '/restaurants')).code === 401 && (await browser().post(K + '/auth/login', { email: m.email, password: 'sadia-pass-1', code: otp(HSECRET, 1) })).code === 401, 'then the old password, phone and sign-ins stop');
  ok((await admin.del(K + '/team/' + adminId)).code === 403 && (await admin.patch(K + '/team/' + adminId, { role: 'support' })).code === 403, 'nobody can delete or demote themselves, so an admin always remains');
  must(await admin.del(K + '/team/' + m.id)); ok(!must(await admin.get(K + '/team')).rows.some(x => x.id === m.id) && must(await admin.get(K + '/log')).rows.some(v => v.who === 'Sadia'), 'a deleted person is gone, but stays in the access log');
  ok(must(await admin.get(K + '/log?part=console')).rows.length > 15, 'every change in the console is written down');
  const c2 = codeIn(manage('team-code')), z = browser(), s3 = must(await z.post(K + '/auth/start', { code: c2, name: 'Any', email: 'm@mega.pos', password: 'fresh-pass-1' })); must(await z.post(K + '/auth/finish', { code: c2, otp: otp(s3.secret) }));
  ok((await z.get(K + '/auth')).body.me.name === 'Mahin' && (await admin.get(K + '/restaurants')).code === 401, 'an admin who lost the phone gets back in with a code from the command line'); admin = z; SECRET = s3.secret;
}

/* ---------- 8. other ways to run it ---------- */
async function otherWays() {
  console.log('Other addresses');
  const one = await serve({ MEGAPOS_RESTAURANT: 'nodi-kitchen', MEGAPOS_TEAM_CODE: 'ENV-CODE-FOR-TEAM', MEGAPOS_OWNER_CODE: 'ENV-CODE-OWNER' }), x = browser(one.port);
  ok((await x.get('/api/auth')).body.name === 'Nodi Kitchen' && (await x.get(K + '/auth')).code === 404 && (await x.get('/api/r/choros/auth')).code === 404 && (await x.get('/api/r/nodi-kitchen/auth')).code === 404, 'an address of one restaurant has no console and no other restaurants');
  ok((await browser().get('/api/auth')).body.name === 'Choros', 'the shared address shows the main restaurant without /r/');
  const two = await serve({ MEGAPOS_TEAM_CODE: 'ENV-CODE-FOR-TEAM', MEGAPOS_OWNER_CODE: 'ENV-CODE-OWNER' }), y = browser(two.port);
  ok((await y.post(K + '/auth/code', { code: 'ENV-CODE-FOR-TEAM' })).code === 403, 'the code from the hosting settings stops working once there is an admin');
  ok((await y.in('nodi-kitchen').post('/api/auth/setup', { ...OWN, code: 'ENV-CODE-OWNER' })).code === 403 && (await y.post('/api/auth/setup', { ...OWN, code: 'ENV-CODE-OWNER' })).code === 200, 'the owner code from the hosting settings only works for the main restaurant');
  const dir = path.join(ROOT, 'data'); fs.mkdirSync(dir); const loc = await serve({ DATABASE_URL: '', MEGAPOS_DATA_DIR: dir }), z = browser(loc.port);
  ok((await z.get('/api/auth')).body.setup && (await z.get(K + '/auth')).code === 404 && (await z.get('/api/r/choros/auth')).code === 404, 'on a restaurant’s own computer there is no console either');
  /* the restaurants cannot reach the tables of the team, even with free SQL */
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg'); await s.setup(); let open = 0;
  for (const t of ['mp_team', 'mp_team_codes', 'mp_team_sessions', 'mp_visits', 'mp_payments', 'mp_team_log']) for (const q of [`SELECT * FROM ${t}`, `DELETE FROM ${t}`]) try { await s._test.tx('choros', true, c => c.query(q)); open++; } catch {}
  for (const q of ["UPDATE mp_restaurants SET paid_until = '2099-01-01'", "UPDATE mp_restaurants SET status = 'internal'", "UPDATE mp_restaurants SET features = '{}'", "UPDATE mp_restaurants SET deleted_at = NULL", "UPDATE mp_features SET stage = 'off'"]) try { await s._test.tx('choros', true, c => c.query(q)); open++; } catch {}
  ok(!open, 'inside the database a restaurant cannot read the team, or change its own subscription'); await s.close();
}

/* ---------- 9. screens ---------- */
async function screens() {
  console.log('Screens');
  let pw; try { pw = require('playwright'); } catch { return console.log('  (playwright is not installed: skipped)'); }
  const b = await pw.chromium.launch(), at = 'http://localhost:' + PORT, bad = [], wide = [], small = [];
  const page = async (w, h) => { const c = await b.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(); p.on('pageerror', e => bad.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/status of (4\d\d|503)/.test(m.text())) bad.push(m.text()); }); return p; };
  const look = async (p, name) => {
    await p.waitForTimeout(250); if (SHOT) await p.screenshot({ path: path.join(SHOT, name + '.png'), fullPage: !/ask|form|inside/.test(name) });
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(name);
    if (name.startsWith('c-') && !/inside/.test(name)) small.push(...await p.evaluate(() => [...document.querySelectorAll('.side a, .btn, .pill, .phonebar button')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height < 35; }).map(e => e.textContent.trim().slice(0, 20))));
  };
  const cookies = Object.entries(admin.jar).map(([name, c]) => ({ name, value: c.v, domain: 'localhost', path: c.path }));
  try {
    const p = await page(1280, 860); await sql('UPDATE mp_team SET totp_step = 0');
    await p.goto(at + '/console'); await p.fill('#li-mail', 'm@mega.pos'); await p.fill('#li-pass', 'fresh-pass-1'); await p.fill('#li-code', '000000'); await p.click('.lbox .btn'); await p.waitForSelector('#li-e:visible'); await look(p, 'c-login');
    await p.fill('#li-code', otp(SECRET)); await p.click('.lbox .btn'); await p.waitForSelector('tbody .lnk'); await look(p, 'c-list');
    const box = await p.locator('.side').boundingBox(); ok(box.x === 0 && box.width < 300 && box.height > 800, 'the console signs in on screen, and its menu is on the left');
    await p.click('text=Add restaurant'); await p.fill('#a-name', 'Shada Bhat'); await look(p, 'c-add-form');
    await p.mouse.click(1200, 400); ok(await p.locator('.sheet').count() === 1 && await p.textContent('.again') === 'Click outside again to close' && await p.inputValue('#a-name') === 'Shada Bhat', 'one click outside keeps a console popup'); await look(p, 'c-outside');
    await p.mouse.click(1200, 400); ok(await p.locator('.sheet').count() === 0, 'the second one closes it'); await p.click('text=Add restaurant'); await p.fill('#a-name', 'Shada Bhat'); await p.click('.sheet button.btn:not(.light)'); await p.waitForSelector('.code'); await look(p, 'c-code-form');
    const code = codeIn(await p.textContent('.code')); await p.click('text=Done'); await p.waitForSelector('#pays'); ok(p.url().endsWith('#/r/shada-bhat'), 'a restaurant is added with buttons, and its code is shown');
    await p.click('text=Record a payment'); await p.fill('#y-amount', '3000'); await p.selectOption('#y-months', '3'); const says = await p.textContent('#y-until b'); await look(p, 'c-pay-form'); await p.click('text=Save payment'); await p.waitForSelector('#pays .row'); 
    const real = must(await admin.get(K + '/restaurants/shada-bhat')).paid_until; ok(says === new Date(real + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }), 'the date shown before saving a payment is the date that is saved'); await look(p, 'c-one');
    await p.click('#pays .red'); await p.waitForSelector('.sheet'); await look(p, 'c-ask-pay'); ok(await p.evaluate(() => /No, keep it/.test(document.activeElement.textContent)), 'removing asks again, with “No” selected first'); await p.keyboard.press('Escape');
    await p.click('text=Delete restaurant'); await p.click('.card .btn.red >> nth=-1'); await p.waitForSelector('#ask-in'); ok(await p.isDisabled('#ask-yes'), 'deleting a restaurant waits until its name is typed'); await p.fill('#ask-in', 'Shada Bhat'); ok(!await p.isDisabled('#ask-yes'), 'then the button works'); await look(p, 'c-ask-delete'); await p.keyboard.press('Escape');
    for (const [h, n] of [[B.id, 'c-full'], [B.id + '/features', 'c-feat'], [A.id + '/history', 'c-hist'], [A.id + '/backups', 'c-backups']]) { await p.goto(at + '/console#/r/' + h); await p.waitForTimeout(500); await look(p, n); }
    for (const n of ['features', 'log', 'team']) { await p.goto(at + '/console#/' + n); await p.waitForTimeout(500); await look(p, 'c-' + n); }
    await p.goto(at + '/console#/r/' + B.id); await p.click('text=Open restaurant'); await p.waitForSelector('.supbar'); await look(p, 'c-inside'); ok(p.url().includes('/r/' + B.id) && /inside চা বাড়ি as MegaPOS/.test(await p.textContent('.supbar')), 'inside a restaurant a bar says so on every screen');
    await p.goto(at + '/r/' + B.id + '#/admin'); await p.waitForTimeout(600); await look(p, 'c-inside-admin'); await p.click('.supbar .btn'); await p.waitForSelector('.lay'); ok(p.url().includes('/console'), 'Leave goes back to the console');

    /* the new, empty restaurant: owner sets up, every screen opens without anything in it */
    const o = await page(1280, 860); await o.goto(at + '/r/shada-bhat'); await o.waitForSelector('#au-code'); await look(o, 'r-setup'); await o.fill('#au-code', code); await o.fill('#au-name', 'Kamal'); await o.fill('#au-login', '01712000000'); await o.fill('#au-pass', 'kamal-pass-1'); await o.click('#au-go'); await o.waitForSelector('.nav'); await o.goto(at + '/r/shada-bhat#/tables'); await o.waitForSelector('text=No tables yet'); await o.click('text=Add tables'); await o.waitForSelector('text=Floors & tables');
    const links = await o.evaluate(() => [...document.querySelectorAll('.nav .tab')].length); for (const h of ['tables', 'menu', 'orders', 'takeaway', 'kitchen', 'admin', 'admin/sales', 'admin/expenses', 'admin/account', 'admin/menu', 'admin/tables', 'admin/staff', 'admin/settings']) { await o.goto(at + '/r/shada-bhat#/' + h); await o.waitForTimeout(250); await look(o, 'r-' + h.replace('/', '-')); }
    ok(links > 1 && !bad.length, 'a new, empty restaurant opens on every screen without errors' + (bad.length ? ' [' + bad.slice(0, 3).join(' | ') + ']' : ''));
    await sql('UPDATE mp_restaurants SET paid_until = $1 WHERE id = $2', [plan.addDays(core.dayKey(), -2), 'shada-bhat']); await o.reload(); await o.waitForSelector('.subbar'); ok(/payment is due/.test(await o.textContent('.subbar')), 'the owner sees that payment is due'); await look(o, 'r-due');
    await sql('UPDATE mp_restaurants SET paid_until = $1 WHERE id = $2', [plan.addDays(core.dayKey(), -20), 'shada-bhat']); await o.reload(); await o.waitForSelector('.subbar.stop'); await look(o, 'r-ended'); ok(true, 'and when new orders are off');
    await sql('UPDATE mp_restaurants SET main = false'); const q = await page(390, 844), srv = await serve(); await q.goto('http://localhost:' + srv.port + '/'); await q.waitForSelector('#au-rest'); await look(q, 'r-choose'); await q.fill('#au-rest', `http://x/r/${B.id}`); await q.click('.au-go'); await q.waitForSelector('#au-login'); ok(q.url().endsWith('/r/' + B.id), 'the plain address asks for the restaurant and opens it');

    for (const [w, h, n] of [[820, 1180, 't'], [390, 844, 'p']]) {
      const s = await page(w, h); await s.context().addCookies(cookies); await s.goto(at + '/console'); await s.waitForSelector('tbody .lnk'); await look(s, `c-${n}-list`);
      for (const [x, y] of [['r/' + B.id, 'one'], [`r/${A.id}/history`, 'hist'], [`r/${A.id}/backups`, 'backups'], ['features', 'features'], ['log', 'log'], ['team', 'team']]) { await s.goto(at + '/console#/' + x); await s.waitForTimeout(450); await look(s, `c-${n}-${y}`); }
      if (n === 'p') { await s.click('.phonebar button'); await s.waitForTimeout(250); const m = await s.locator('.side').boundingBox(); ok(m.x === 0, 'on a phone the menu slides in from the left'); await look(s, 'c-p-menu-form'); await s.click('.side a >> nth=0'); await s.waitForSelector('tbody .lnk'); }
      await s.goto(at + '/console#/r/' + B.id); await s.waitForSelector('#pays'); await s.click('text=Record a payment'); await look(s, `c-${n}-pay-form`); await s.keyboard.press('Escape'); await s.click('text=Open restaurant'); await s.waitForSelector('.supbar'); await look(s, `c-${n}-inside`);
    }
  } finally { await b.close(); }
  ok(!wide.length, 'no screen is wider than the desktop, tablet or phone' + (wide.length ? ' [' + wide.join() + ']' : '')); ok(!bad.length, 'no errors on any page' + (bad.length ? ' [' + [...new Set(bad)].slice(0, 4).join(' | ') + ']' : '')); ok(!small.length, 'buttons are big enough to touch' + (small.length ? ' [' + [...new Set(small)].slice(0, 8).join(' | ') + ']' : ''));
}

(async () => {
  let fatal; const stop = setTimeout(() => { console.log('TOO SLOW'); process.exit(3); }, 420000);
  try {
    PGPORT = await freePort(); pg = new Embedded({ databaseDir: path.join(ROOT, 'pg'), user: 'postgres', password: 'x', port: PGPORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog() {}, onError() {} });
    await pg.initialise(); await pg.start();
    await sql("CREATE ROLE neon LOGIN PASSWORD 'x' CREATEROLE BYPASSRLS", [], 'postgres'); await sql('CREATE DATABASE main OWNER neon', [], 'postgres');
    await older(); delete process.env.DATABASE_URL; PORT = (await serve()).port;
    for (const f of [signInTest, restaurantsTest, visitTest, moneyTest, featureTest, careTest, teamTest, otherWays, screens]) await f();
    const said = web.map(c => c.said).join(''); ok(!said, 'the server had no errors' + (said ? ': ' + said.slice(0, 600) : ''));
  } catch (e) { fatal = e; }
  web.forEach(c => c.kill()); if (pg) await pg.stop().catch(() => {});
  await sleep(300); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  if (fatal) { fail++; console.log('  ✗ FATAL ' + (fatal.stack || fatal) + '\n' + web.map(c => c.said).join('').slice(0, 1500)); }
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); clearTimeout(stop); process.exit(fail ? 1 : 0);
})();
