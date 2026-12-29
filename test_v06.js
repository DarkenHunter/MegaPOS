/* MegaPOS v0.2-b phase 6 — organisations: branches of one owner and food courts, at /o/<id>.
   Self-contained: starts a private, temporary Postgres and its own servers. It never uses DATABASE_URL.
   It signs in by itself:  node test_v06.js
   Needs once:  npm install --no-save embedded-postgres     (without it these checks are skipped) */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execFileSync } = require('child_process');
let Embedded; try { Embedded = require('embedded-postgres'); Embedded = Embedded.default || Embedded; } catch { console.log('embedded-postgres is not installed: organisation checks skipped\n\nRESULT: 0 pass, 0 fail'); process.exit(0); }
const { Client } = require('pg');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_DATA_DIR', 'MEGAPOS_OWNER_CODE', 'MEGAPOS_TEAM_CODE']) delete process.env[k];
process.env.MEGAPOS_NEON = 'paid'; // everything is sent at once; the day and night cycle has its own checks in test_v07.js
let pass = 0, fail = 0;
const ok = (cond, msg, why) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg + (why === undefined ? '' : ' [' + String(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 700) + ']')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)), SHOT = process.env.MEGAPOS_SHOT_DIR;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v06-'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const core = require('./core'), roles = require('./roles');
let pg, PGPORT, PORT, T;
const url = (db, user = 'neon') => `postgres://${user}:x@127.0.0.1:${PGPORT}/${db}`;
async function sql(text, params, db = 'main') { const c = new Client({ connectionString: url(db, 'postgres') }); await c.connect(); try { return (await c.query(text, params)).rows; } finally { await c.end(); } }
const web = [];
async function serve(env = {}) {
  const port = await freePort(), c = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DATABASE_URL: url('main'), PORT: port, HOST: '127.0.0.1', ...env } });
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
  const make = way => ({ jar, call: (p, ...a) => call(way(p), ...a), get: p => call(way(p)), post: (p, b) => call(way(p), 'POST', b || {}), patch: (p, b) => call(way(p), 'PATCH', b), del: (p, b) => call(way(p), 'DELETE', b), in: rid => make(p => '/api/r/' + rid + p.slice(4)), org: id => make(p => '/api/o/' + id + p) });
  return make(p => p);
}
const must = r => { if (r.code !== 200) throw new Error(r.code + ' ' + r.text.slice(0, 300)); return r.body; };
const K = '/api/console', manage = (...a) => execFileSync(process.execPath, ['manage.js', ...a], { cwd: __dirname, env: { ...process.env, DATABASE_URL: url('main') } }).toString();
const codeIn = t => t.match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0], otp = secret => T.digits(secret.replace(/ /g, ''), T.stepNow());
const free = s => s.tables.find(t => t.status === 'free').id, simple = s => s.menu.find(m => m.available && !(m.opts || []).length && !(m.components || []).length);
const showOf = async (org, r) => (await sql('SELECT show FROM mp_org_restaurants WHERE org_id = $1 AND restaurant_id = $2', [org, r]))[0].show;
const on = show => Object.keys(show).filter(k => show[k] === 'on').join();

const R = {}, OWN = {}; let admin, G, F, boss, court; // R = restaurants by short name · OWN = their owners, signed in · G = the group of branches · F = the food court · boss, court = their owners
const PW = 'office-pass-1';
/* somebody uses the link they got */
async function enter(org, p, password = PW) { const b = browser().org(org); must(await b.post('/auth/finish', { code: p.code, password })); return b; }

/* ---------- 1 ---------- */
async function older() {
  console.log('Updating a database of the previous version');
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg');
  await s.setup(true); await s.createRestaurant({ name: 'Choros' }); await s.createRestaurant({ name: 'Nodi Kitchen' });
  const a = await s.createOrganisation({ name: 'Old Group', kind: 'branches' }), b = await s.createOrganisation({ name: 'Old Hall', kind: 'foodcourt' }); await s.link('choros', a); await s.link('choros', b); await s.link('nodi-kitchen', b); await s.close();
  /* back to version 3 */
  await sql('DROP TABLE mp_org_people, mp_org_codes, mp_org_sessions, mp_org_visits, mp_org_log CASCADE'); await sql('DROP POLICY own ON mp_org_restaurants'); await sql('DROP POLICY own ON mp_organisations'); await sql('ALTER TABLE mp_org_restaurants DROP show'); await sql('ALTER TABLE mp_organisations DROP deleted_at'); await sql('DELETE FROM mp_schema WHERE v > 3');
  const all = "SELECT md5(string_agg(restaurant_id||kind||key||pos||rev||data::text, '|' ORDER BY restaurant_id, kind, key)) m FROM mp_records", before = (await sql(all))[0].m;
  await s.setup(); ok((await sql(all))[0].m === before && (await sql('SELECT max(v)::int v FROM mp_schema'))[0].v === 5, 'every record is unchanged, and the new tables are there');
  ok(on(await showOf(a, 'choros')) === 'sales,bills,exp,menu,pay,edit' && on(await showOf(b, 'choros')) === 'sales,exp,menu' && on(await showOf(b, 'nodi-kitchen')) === 'sales,exp,menu', 'organisations made before start with the same sharing as new ones');
  T = require('./team')._test; await s.close(); delete process.env.DATABASE_URL;
}

/* ---------- 2. the console makes them ---------- */
async function consoleTest() {
  console.log('Organisations in the console');
  admin = browser(); const code = codeIn(manage('team-code')), st = must(await admin.post(K + '/auth/start', { code, name: 'Mahin', email: 'm@mega.pos', password: 'console-pass-1' })); must(await admin.post(K + '/auth/finish', { code, otp: otp(st.secret) }));
  const bad = await Promise.all([{ name: ' ' }, { kind: 'club' }, { owner_name: '' }, { owner_login: 'x' }].map(b => admin.post(K + '/organisations', { name: 'X', kind: 'branches', owner_name: 'A', owner_login: '01711000009', ...b })));
  ok(bad.every(r => r.code === 400) && must(await admin.get(K + '/organisations')).rows.length === 2, 'a mistake in the form adds nothing', bad.map(r => r.body));
  G = must(await admin.post(K + '/organisations', { name: 'Rahim Group', kind: 'branches', owner_name: 'Rahim', owner_login: '01711 000 000' })); F = must(await admin.post(K + '/organisations', { name: 'City Food Hall', kind: 'foodcourt', owner_name: 'Salma', owner_login: 'Salma@city.bd' }));
  ok(G.id === 'rahim-group' && /^[A-Z0-9]{4}-/.test(G.person.code) && G.person.login === '01711000000' && F.person.login === 'salma@city.bd', 'an organisation gets its own address, and its owner a link', [G, F]);
  const mk = async (k, name, start, org, owner) => { const r = must(await admin.post(K + '/restaurants', { name, start, area: 'Gulshan', owner_name: owner, trial: 30, org })); R[k] = r.id; OWN[k] = browser().in(r.id); must(await OWN[k].post('/api/auth/setup', { name: owner, login: '01799000001', password: 'owner-pass-1', code: r.code })); };
  await mk('a', 'Choros Gulshan', 'sample', G.id, 'Rahim'); await mk('b', 'Choros Dhanmondi', 'sample', G.id, 'Rahim'); await mk('c', 'Burger Lab', 'sample', F.id, 'Imran'); await mk('d', 'Cha Corner', 'sample', F.id, 'Nila'); await mk('x', 'Lal Morich', 'sample', undefined, 'Kamal');
  let o = must(await admin.get(K + '/organisations/' + G.id)), f = must(await admin.get(K + '/organisations/' + F.id));
  ok(o.restaurants.map(r => r.name).join() === 'Choros Dhanmondi,Choros Gulshan' && o.restaurants.every(r => on(r.show) === 'sales,bills,exp,menu,pay,edit') && f.restaurants.every(r => on(r.show) === 'sales,exp,menu'), 'branches share everything from the start, a stall shares sales, expenses and menu');
  ok(must(await admin.get(K + '/restaurants')).rows.find(r => r.id === R.a).organisations[0].name === 'Rahim Group', 'the list of restaurants shows the organisation');
  ok((await admin.post(`${K}/organisations/${G.id}/restaurants`, { restaurant: R.a })).code === 409 && (await admin.post(`${K}/organisations/${G.id}/restaurants`, { restaurant: 'nobody' })).code === 404, 'a restaurant is added once');
  ok((await admin.patch(K + '/organisations/' + G.id, { name: 'Rahim Group', kind: 'foodcourt' })).code === 409, 'the kind cannot change while restaurants share things');
  must(await admin.patch(K + '/organisations/' + G.id, { name: 'Rahim & Sons', kind: 'branches' })); must(await admin.patch(K + '/organisations/' + G.id, { name: 'Rahim Group', kind: 'branches' }));
  const seen = must(await OWN.c.get('/api/activity')).rows; ok(seen.some(a => /City Food Hall can now see: Sales, Expenses, Menu/.test(a.text) && a.role === 'MegaPOS support'), 'the stall owner reads in Activity what the food court can see now', seen.map(a => a.text));
}

/* ---------- 3. signing in ---------- */
async function signInTest() {
  console.log('Signing in');
  const x = browser().org(G.id), O = require('./org')._test;
  const doors = await Promise.all(O.ROUTES.map(([m, re]) => x.call(re.source.slice(1, -1).replace(/\\\//g, '/').replace(/\((expenses)[^)]*\)/, '$1').replace(/\([^)]*\)/g, R.a), m, m === 'GET' ? undefined : {})));
  ok(doors.every(d => d.code === 401 && Object.keys(d.body).join() === 'error,signIn'), `all ${doors.length} requests are refused without signing in`, doors.map(d => d.code));
  const a = must(await x.get('/auth')); ok(!a.signedIn && a.name === 'Rahim Group' && !JSON.stringify(a).includes('Choros'), 'the sign-in page only tells the name of the organisation');
  ok((await browser().org('nobody').get('/auth')).code === 404 && (await x.post('/auth/code', { code: 'AAAA-BBBB-CCCC' })).code === 403 && (await browser().org(F.id).post('/auth/finish', { code: G.person.code, password: PW })).code === 403, 'a wrong link, or the link of another organisation, does not work');
  ok(must(await x.post('/auth/code', { code: G.person.code.toLowerCase() })).name === 'Rahim' && (await x.post('/auth/finish', { code: G.person.code, password: 'short' })).code === 400, 'the link shows whose it is, and asks for a good password');
  const r = await x.post('/auth/finish', { code: G.person.code, password: PW }), c = String(r.headers['set-cookie']); boss = x;
  ok(r.code === 200 && /HttpOnly/.test(c) && /SameSite=Strict/.test(c) && c.includes(`Path=/api/o/${G.id};`), 'the owner is signed in, with a cookie only this organisation gets', c);
  ok((await browser().org(G.id).post('/auth/finish', { code: G.person.code, password: PW })).code === 403, 'the link works once');
  court = await enter(F.id, F.person);
  const jar = Object.entries(boss.jar).map(([k, v]) => k.replace(G.id, F.id) + '=' + v.v).join('; '), plain = Object.entries(boss.jar).map(([k, v]) => k + '=' + v.v).join('; ');
  const cross = await Promise.all([jar, plain].flatMap(cookie => ['/home', '/overview', '/access', `/restaurants/${R.c}/expenses`].map(p => browser().org(F.id).call(p, 'GET', undefined, { cookie })))); ok(cross.every(q => q.code === 401), 'the cookie of one organisation opens nothing in another, also renamed');
  const walls = await Promise.all([[boss, R.c], [boss, R.x], [court, R.a], [court, R.x], [boss, 'choros']].flatMap(([b, id]) => ['GET /restaurants/' + id + '/expenses', 'GET /restaurants/' + id + '/bills', 'GET /overview?one=' + id, 'GET /download?one=' + id, 'POST /restaurants/' + id + '/open', 'POST /restaurants/' + id + '/share'].map(w => { const [m, p] = w.split(' '); return b.call(p, m, m === 'POST' ? { part: 'sales', on: true } : undefined); })));
  ok(walls.every(q => q.code === 404), `${walls.length} tries to reach a restaurant outside the organisation are refused`, walls.map(q => q.code));
  ok((await OWN.a.raw || await boss.in(R.a).get('/api/state')).code === 401, 'being signed in at the organisation alone does not open a restaurant');
  const y = browser().org(G.id), login = (b, more) => b.post('/auth/login', { login: '01711-000000', password: PW, ...more });
  const e1 = await login(y, { password: 'wrong-pass-1' }), e2 = await login(y, { login: '01999999999' }); ok(e1.code === 401 && e2.code === 401 && e1.body.error === e2.body.error, 'the message does not tell which part was wrong');
  ok((await login(y)).code === 200 && must(await y.get('/home')).me.owner, 'phone and password sign in, also typed with a dash');
  let w; for (let i = 0; i < 5; i++) w = await login(y, { password: 'bad-guess-' + i }); ok(/Wait 30 seconds/.test(w.body.error) && (await login(browser().org(G.id))).code === 429, 'after 5 wrong tries there is a wait, also with the right password', w.body); await sql('UPDATE mp_org_people SET tries = 0, wait_until = NULL');
  ok((await boss.post('/password', { current: 'nope-nope-1', password: 'other-pass-2' })).code === 400, 'changing the password needs the current one'); must(await boss.post('/password', { current: PW, password: 'other-pass-2' }));
  ok((await y.get('/home')).code === 401 && (await boss.get('/home')).code === 200 && (await login(browser().org(G.id))).code === 401, 'a new password signs the other devices out');
  const dump = JSON.stringify([await sql('SELECT * FROM mp_org_sessions'), await sql('SELECT pw FROM mp_org_people'), await sql('SELECT * FROM mp_org_codes')]); ok(!dump.includes(PW) && !dump.includes('other-pass-2') && !Object.values(boss.jar).some(z => dump.includes(z.v)), 'passwords and sign-in keys are not readable in the database');
  ok((await boss.call('/people', 'POST', { name: 'Evil', login: '01700000099', can: ['sales'] }, { 'sec-fetch-site': 'cross-site' })).code === 403, 'another website cannot use a signed-in organisation');
}

/* ---------- 4. the numbers ---------- */
const MONTH = core.monthKey(), LAST = (() => { const [y, m] = MONTH.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; })();
async function work() { // a normal day in all of them, so every kind of bill is in the numbers
  for (const k of ['a', 'b', 'c', 'd', 'x']) {
    const o = OWN[k], s = must(await o.get('/api/state')), m = simple(s), mk = async (body, n) => { const x = must(await o.post('/api/orders', body)); must(await o.post(`/api/orders/${x.id}/items`, { menuId: m.id, qty: n })); return x.id; };
    const p1 = await mk({ tableId: free(s) }, 3); must(await o.patch('/api/orders/' + p1, { discType: 'flat', discVal: 7 })); must(await o.post(`/api/orders/${p1}/pay`, { method: 'bKash', paid: 99999 }));
    const p2 = await mk({ takeaway: true, customerName: 'SECRET-CUSTOMER', phone: '01999888777' }, 2); must(await o.patch('/api/orders/' + p2, { customerName: 'SECRET-CUSTOMER', customerPhone: '01999888777' })); must(await o.post(`/api/orders/${p2}/payfirst`, { method: 'Cash' }));
    const p3 = await mk({ takeaway: true }, 1); must(await o.post(`/api/orders/${p3}/payfirst`, { method: 'Card' })); must(await o.del(`/api/orders/${p3}?force=1`)); await mk({ takeaway: true }, 5);
    must(await o.post('/api/expenses', { amount: 1234, cat: 'Uncategorized', details: 'SECRET-EXPENSE ' + k })); must(await o.post('/api/menu', { name: 'SECRET-DISH ' + k, price: 77, cat: 'Uncategorized' })); must(await o.post('/api/staff/employees', { fullName: 'SECRET-STAFF ' + k, roleTitle: 'Waiter', department: 'Service', baseRate: 11111 }));
  }
}
/* what the restaurant itself shows for the same days */
async function own(k, per) {
  const o = OWN[k], d = core.dayKey(), q = per === 'today' ? 'range=day&date=' + d : 'range=month&month=' + (per === 'last' ? LAST : MONTH), s = must(await o.get('/api/sales?level=item&' + q)), a = must(await o.get('/api/account?' + q));
  return { sales: s.totals.amt === undefined ? 0 : a.totals.sell, orders: s.totals.billCount, exp: a.totals.cost, days: Object.fromEntries(a.rows.map(r => [r.day, r])), rows: s.rows };
}
async function numbersTest() {
  console.log('The numbers');
  await work();
  for (const [who, ks] of [[boss, ['a', 'b']], [court, ['c', 'd']]]) for (const per of ['today', 'month', 'last']) {
    const v = must(await who.get('/overview?period=' + per)), mine = await Promise.all(ks.map(k => own(k, per))), wrong = [];
    ks.forEach((k, i) => { const r = v.rows.find(x => x.id === R[k]); for (const f of ['sales', 'orders', 'exp']) if (r[f] !== mine[i][f]) wrong.push([k, per, f, r[f], mine[i][f]]); });
    const sum = f => mine.reduce((s, x) => s + x[f], 0); for (const f of ['sales', 'orders', 'exp']) if (v.total[f] !== sum(f)) wrong.push(['total', per, f, v.total[f], sum(f)]);
    if (v.total.left !== sum('sales') - sum('exp') || v.total.methods.reduce((s, x) => s + x[1], 0) !== v.total.sales) wrong.push(['left or methods', v.total]);
    ok(!wrong.length && v.total.sales > 0, `${who === boss ? 'branches' : 'food court'}, ${per}: every number is exactly what the restaurants show themselves`, wrong);
    if (per === 'month') {
      for (let i = 0; i < ks.length; i++) { const z = must(await who.get(`/overview?period=month&one=${R[ks[i]]}`)); if (!z.days.every(d => { const m = mine[i].days[d.day] || { sell: 0, cost: 0 }; return d.sales === m.sell && d.exp === m.cost; }) || z.days.length !== +core.dayKey().slice(8) || z.total.sales !== mine[i].sales) wrong.push(ks[i]); }
      ok(!wrong.length, 'and every single day of the month too', wrong);
      const b = v.total.best[0], name = n => n.trim().toLowerCase(), all = mine.flatMap((x, i) => x.rows.map(r => ({ ...r, k: ks[i] }))), same = all.filter(r => name(r.name) === name(b.name) && (who === boss || b.at[0] === (r.k === 'c' ? 'Burger Lab' : 'Cha Corner')));
      ok(b.qty === same.reduce((s, r) => s + r.qty, 0) && b.amt === same.reduce((s, r) => s + r.amt, 0) && (who === boss ? b.at.length === 2 : b.at.length === 1), who === boss ? 'the same dish of two branches is counted together in best sellers' : 'stalls are never mixed in best sellers', b);
    }
  }
  const week = must(await boss.get('/overview?period=week')), days = Object.keys((await own('a', 'month')).days); ok(week.period.from === core.dayKey(Date.now() - 6 * 864e5) && week.period.to === core.dayKey() && days.length > 0, 'the 7 days end today'); 
  const e = must(await boss.get(`/restaurants/${R.a}/expenses?period=month`)), ea = must(await OWN.a.get(`/api/expenses?from=${MONTH}-01&to=${MONTH}-31`)); ok(e.total === ea.total && e.rows.length + e.more === ea.rows.length && e.rows[0].details !== undefined, 'the list of expenses is the same as in the restaurant');
  const b = must(await boss.get(`/restaurants/${R.a}/bills?period=month`)), tot = await own('a', 'month'); ok(b.count === tot.orders && b.total === tot.sales && b.rows.reduce((s, x) => s + x.total, 0) + (b.more ? b.total : 0) >= b.total, 'the bills add up to the sales'); ok(!/SECRET-CUSTOMER|01999888777/.test(JSON.stringify(b)), 'names and phone numbers of customers are left out');
  const m = must(await boss.get(`/restaurants/${R.a}/menu`)); ok(m.rows.length === must(await OWN.a.get('/api/state')).menu.length && m.rows.some(x => x.name === 'SECRET-DISH a'), 'the menu is complete');
  const p = must(await boss.get(`/restaurants/${R.a}/pay?period=month`)), pa = must(await OWN.a.get('/api/staff/payroll?period=' + MONTH)); ok(p.rows.length === pa.rows.length && p.rows.reduce((s, x) => s + x.net, 0) === pa.rows.reduce((s, x) => s + x.netPay, 0) && p.rows.length > 2, 'staff pay is the same as on the payroll page', [p.rows.length, pa.rows.length]);
  const revs = "SELECT md5(string_agg(restaurant_id||kind||key||rev||data::text, '|' ORDER BY restaurant_id, kind, key)) m FROM mp_records", was = (await sql(revs))[0].m; for (const q of ['/overview?period=last', `/restaurants/${R.b}/pay?period=last`, `/restaurants/${R.b}/bills?period=month`, '/download?period=month', '/access']) await boss.get(q); ok((await sql(revs))[0].m === was, 'looking never changes anything in a restaurant');
  const none = await Promise.all(['', '&one=' + R.c].map(q => court.get('/overview?period=nonsense' + q))); ok(none.every(r => r.code === 200 && r.body.period.key === 'today'), 'an unknown period shows today');
  ok((await court.get(`/restaurants/${R.c}/logins`)).code === 404 && (await court.get('/restaurants/' + R.c + '/bills')).code === 403 && (await court.get('/restaurants/' + R.c + '/pay')).code === 403, 'a food court does not get bills or salaries that were not shared');
}

/* ---------- 5. sharing in a food court ---------- */
const everything = async b => (await Promise.all(['/home', '/overview?period=month', '/overview?period=month&one=' + R.c, '/download?period=month', '/download?period=month&one=' + R.c, '/access', ...['expenses', 'bills', 'menu', 'pay'].map(p => `/restaurants/${R.c}/${p}?period=month`)].map(p => b.get(p)))).map(r => r.text).join('\n');
const share = (b, r, part, v) => b.post(`/restaurants/${r}/share`, { part, on: v }), answer = (b, part, v, org = F.id) => b.post('/api/org/answer', { org, part, on: v });
async function shareTest() {
  console.log('What a stall shares');
  must(await share(court, R.c, 'pay', true)); ok((await showOf(F.id, R.c)).pay === 'ask' && (await court.get(`/restaurants/${R.c}/pay`)).code === 403 && !/SECRET-STAFF/.test(await everything(court)), 'asking for more gives nothing yet');
  const st = must(await OWN.c.get('/api/state')); ok(st.meta.orgs.length === 1 && st.meta.orgs[0].show.pay === 'ask' && st.meta.orgs[0].name === 'City Food Hall' && !must(await OWN.x.get('/api/state')).meta.orgs.length, 'the stall owner sees the question, others do not');
  /* who may answer: only the owner of that stall */
  must(await OWN.c.post('/api/people', { name: 'Manager', role: 'manager', login: '01788000001', password: 'manager-pass-1' })); const mgr = browser().in(R.c); must(await mgr.post('/api/auth/login', { login: '01788000001', password: 'manager-pass-1' }));
  must(await admin.post(`${K}/restaurants/${R.c}/open`)); const who = [await answer(mgr, 'pay', true), await answer(admin.in(R.c), 'pay', true), await answer(OWN.d, 'edit', true, G.id), await answer(OWN.x, 'pay', true), await answer(browser().in(R.c), 'pay', true)]; must(await admin.in(R.c).post('/api/auth/leave'));
  ok(who.map(r => r.code).join() === '403,403,409,404,401' && (await showOf(F.id, R.c)).pay === 'ask', 'a manager, MegaPOS, another owner or a stranger cannot answer', who.map(r => [r.code, r.body])); ok(!must(await mgr.get('/api/state')).meta.orgs.length, 'and the manager does not get the question');
  must(await answer(OWN.c, 'pay', true)); ok(/SECRET-STAFF c/.test(must(await court.get(`/restaurants/${R.c}/pay`)) && (await court.get(`/restaurants/${R.c}/pay`)).text) && !(await showOf(F.id, R.d)).pay, 'after the owner agrees it is visible, for this stall only');
  ok(must(await OWN.c.get('/api/activity')).rows.some(a => a.text === 'City Food Hall can now see: Staff pay' && a.who === 'Imran') && must(await court.get('/access')).log.some(l => /Burger Lab: can now see: Staff pay/.test(l.text) && l.who === 'Imran, Burger Lab'), 'both sides can read later who decided it');
  must(await answer(OWN.c, 'pay', false)); ok((await court.get(`/restaurants/${R.c}/pay`)).code === 403 && !/SECRET-STAFF/.test(await everything(court)), 'the owner takes it back, and it is gone at once');
  must(await share(court, R.c, 'bills', true)); must(await answer(OWN.c, 'bills', false)); ok((await showOf(F.id, R.c)).bills === undefined, 'the owner can say no'); must(await share(court, R.c, 'bills', true)); must(await share(court, R.c, 'bills', false)); ok((await showOf(F.id, R.c)).bills === undefined, 'the food court can stop asking');
  must(await answer(OWN.c, 'exp', false)); let v = must(await court.get('/overview?period=month')), c = v.rows.find(r => r.id === R.c), d = v.rows.find(r => r.id === R.d), txt = await everything(court);
  ok(c.exp === null && c.sales > 0 && v.total.exp === d.exp && v.total.left === d.sales - d.exp && v.total.of.exp === 1 && !/SECRET-EXPENSE c/.test(txt), 'without expenses, the totals count only the stall that shares both', v.total);
  must(await share(court, R.c, 'exp', true)); ok((await showOf(F.id, R.c)).exp === 'ask', 'once taken back, the food court has to ask again'); must(await answer(OWN.c, 'exp', false));
  must(await answer(OWN.c, 'sales', false)); must(await answer(OWN.c, 'menu', false)); txt = await everything(court); v = must(await court.get('/overview?period=month')); c = v.rows.find(r => r.id === R.c); const mine = await own('c', 'month');
  ok(c.sales === null && c.orders === null && c.exp === null && !/SECRET-(EXPENSE|DISH|STAFF|CUSTOMER) c/.test(txt) && !txt.includes(String(mine.sales)) && !v.total.best.some(b => b.at.includes('Burger Lab')) && (await court.get(`/restaurants/${R.c}/menu`)).code === 403, 'a stall that shares nothing shows nothing at all, anywhere');
  for (const p of ['sales', 'exp', 'menu']) must(await answer(OWN.c, p, true)); ok(must(await court.get('/overview?period=month')).total.of.sales === 2, 'the owner can also switch parts on again without being asked');
  ok((await share(court, R.c, 'nope', true)).code === 400 && (await share(court, R.c, 'sales', 'yes')).code === 400 && (await answer(OWN.c, 'nope', true)).code === 400, 'only real parts can be shared');
  ok((await answer(OWN.a, 'sales', false, G.id)).code === 409, 'for branches it is decided in the organisation'); must(await share(boss, R.b, 'pay', false)); ok((await boss.get(`/restaurants/${R.b}/pay`)).code === 403 && (await boss.get(`/restaurants/${R.a}/pay`)).code === 200, 'there a change works at once, for one branch'); must(await share(boss, R.b, 'pay', true)); ok((await boss.get(`/restaurants/${R.b}/pay`)).code === 200, 'and back');
}

/* ---------- 6. people ---------- */
async function peopleTest() {
  console.log('People of an organisation');
  const add = (b, x) => b.post('/people', { login: '01700' + String(Math.random()).slice(2, 8), title: '', ...x });
  const acc = must(await add(boss, { name: 'Tania', title: 'Accountant', can: ['sales', 'exp'], login: '01733000001' })), tania = await enter(G.id, acc); let v = must(await tania.get('/overview?period=month'));
  ok(v.rows.length === 2 && v.total.sales > 0 && (await Promise.all(['bills', 'menu', 'pay'].map(p => tania.get(`/restaurants/${R.a}/${p}`)))).every(r => r.code === 403), 'an accountant sees sales and expenses, and nothing else');
  ok((await Promise.all([tania.get('/access'), tania.post('/people', { name: 'X' }), share(tania, R.a, 'sales', false), tania.del('/people/' + acc.id), tania.patch('/people/' + acc.id, { can: ['pay'] })])).every(r => r.code === 403) && (await tania.post(`/restaurants/${R.a}/open`)).code === 403, 'and cannot manage anything or open a restaurant');
  const only = must(await add(boss, { name: 'Rafi', can: ['sales'], only: [R.b], login: '01733000002' })), rafi = await enter(G.id, only); v = must(await rafi.get('/overview?period=month'));
  ok(v.rows.length === 1 && v.rows[0].id === R.b && v.rows[0].exp === null && v.total.exp === null && must(await rafi.get('/home')).rests.length === 1 && (await rafi.get('/overview?one=' + R.a)).code === 404 && !(await rafi.get('/download?period=month')).text.includes('Gulshan'), 'someone for one branch sees that branch only');
  const man = must(await add(boss, { name: 'Dina', title: 'Area manager', can: ['sales', 'exp', 'edit'], manage: true, only: [R.a], login: '01733000003' })), dina = await enter(G.id, man), a = must(await dina.get('/access'));
  ok(a.rests.length === 1 && a.people.find(p => p.name === 'Rahim').edit === false && a.people.find(p => p.name === 'Tania').edit === false && a.people.find(p => p.self).edit === false, 'a manager of people can only change those below them');
  const tries = [await add(dina, { name: 'Y', can: ['pay'] }), await add(dina, { name: 'Y', can: ['sales'], only: null }), await add(dina, { name: 'Y', can: ['sales'], only: [R.b] }), await share(dina, R.a, 'pay', false), await share(dina, R.b, 'sales', false), await dina.patch('/people/' + man.id, { can: ['pay'] }), await dina.patch('/people/' + only.id, { can: ['sales'] }), await dina.del('/people/' + G.person.id), await dina.post(`/people/${G.person.id}/code`)];
  ok(tries.map(r => r.code).join() === '403,403,400,403,404,403,403,403,403', 'nobody can give more than they have, or touch themselves or an owner', tries.map(r => [r.code, r.body.error]));
  const y = must(await add(dina, { name: 'Yusuf', can: ['sales'], login: '01733000004' })); ok(JSON.stringify((await sql('SELECT only_rests FROM mp_org_people WHERE id = $1', [y.id]))[0].only_rests) === JSON.stringify([R.a]), 'a new person gets the same restaurants when nothing is chosen');
  const bad = [await add(boss, { name: '', can: ['sales'] }), await add(boss, { name: 'Z', can: ['sales'], login: 'x' }), await add(boss, { name: 'Z', can: [] }), await add(boss, { name: 'Z', can: ['sales'], only: [] }), await add(boss, { name: 'Z', can: ['sales'], login: '01733000001' })]; ok(bad.map(r => r.code).join() === '400,400,400,400,409', 'mistakes in the form are explained', bad.map(r => r.body.error));
  const z = await add(boss, { name: 'Sly', can: ['sales'], owner: true, login: '01733000005' }); ok(!(await sql('SELECT owner FROM mp_org_people WHERE id = $1', [z.body.id]))[0].owner, 'nobody makes themselves another owner; only MegaPOS does');
  must(await boss.patch('/people/' + acc.id, { can: ['exp'] })); v = must(await tania.get('/overview?period=month')); ok(v.total.sales === null && v.total.exp > 0 && v.total.left === null && !v.total.best.length && !v.total.methods.length, 'a change works at once for someone who is signed in');
  must(await boss.patch('/people/' + acc.id, { active: false })); ok((await tania.get('/home')).code === 401 && (await browser().org(G.id).post('/auth/login', { login: '01733000001', password: PW })).code === 401, 'turned off means signed out'); must(await boss.patch('/people/' + acc.id, { active: true, can: ['sales', 'exp'] })); ok((await browser().org(G.id).post('/auth/login', { login: '01733000001', password: PW })).code === 200, 'and on again');
  const c1 = must(await boss.post(`/people/${acc.id}/code`)).code, c2 = must(await boss.post(`/people/${acc.id}/code`)).code, b = browser().org(G.id); ok((await b.post('/auth/finish', { code: c1, password: PW })).code === 403 && (await b.post('/auth/finish', { code: c2, password: 'fresh-pass-9' })).code === 200, 'a newer link replaces the older one');
  await sql("UPDATE mp_org_codes SET until = now() - interval '1 minute'"); const c3 = must(await boss.post(`/people/${acc.id}/code`)).code; await sql("UPDATE mp_org_codes SET until = now() - interval '1 minute'"); ok((await b.post('/auth/code', { code: c3 })).code === 403, 'after 24 hours it stops');
  ok((await boss.call('/people/' + only.id, 'DELETE', undefined, { 'x-confirm': '' })).code === 428, 'removing asks twice'); must(await boss.del('/people/' + only.id)); ok((await rafi.get('/home')).code === 401 && !must(await boss.get('/access')).people.some(p => p.name === 'Rafi'), 'then the person is out at once'); ok((await add(boss, { name: 'Rafi 2', can: ['sales'], login: '01733000002' })).code === 200, 'and the phone number can be used again');
  /* MegaPOS makes and removes owners */
  const o2 = must(await admin.post(`${K}/organisations/${G.id}/people`, { name: 'Selim', login: '01733000009' })), selim = await enter(G.id, o2); ok(must(await selim.get('/home')).me.owner && must(await selim.get('/access')).people.find(p => p.name === 'Rahim').edit === false, 'MegaPOS adds a second owner'); must(await admin.del(`${K}/organisations/${G.id}/people/${o2.id}`)); ok((await selim.get('/home')).code === 401, 'and removes one');
  const cmd = manage('org-owner', F.id, 'Second Owner', '01733000010'); ok(/#\/code\//.test(cmd) && (await browser().org(F.id).post('/auth/code', { code: codeIn(cmd) })).code === 200, 'this also works from the command line'); Object.assign(R, { man: man.id }); return { dina };
}

/* ---------- 7. opening a restaurant ---------- */
async function visitTest({ dina }) {
  console.log('Opening a restaurant from the organisation');
  const open = (b, r) => b.post(`/restaurants/${r}/open`), st = async (b, r) => b.in(r).get('/api/state'), backups = async () => must(await admin.get(`${K}/restaurants/${R.a}/backups`)).rows.filter(b => b.reason === 'org').length;
  must(await open(boss, R.a)); let s = must(await st(boss, R.a)); ok(s.me.owner && s.me.how === 'org' && s.me.role === 'Owner, Rahim Group' && s.meta.from.name === 'Rahim Group' && !s.meta.support && !s.meta.orgs.length && (await st(boss, R.b)).code === 401, 'the owner of the branches is inside with everything, in that branch only', s.me);
  const m = s.menu.find(x => /SECRET-DISH/.test(x.name)); must(await boss.in(R.a).patch('/api/menu/' + m.id, { price: 88 })); must(await boss.in(R.a).post('/api/settings', { addr: 'Road 9' })); ok(await backups() === 1, 'a backup is made before the first change, not before each');
  const act = must(await OWN.a.get('/api/activity?part=org')).rows; ok(act.length === 2 && act.every(a => a.org && !a.sup && a.who === 'Rahim' && a.role === 'Owner, Rahim Group') && act.some(a => a.from === '৳77' && a.to === '৳88') && !must(await OWN.a.get('/api/activity?part=support')).rows.some(a => a.org), 'the restaurant sees in Activity who came and what changed', act);
  must(await open(boss, R.a)); must(await boss.in(R.a).post('/api/settings', { addr: 'Road 10' })); ok(await backups() === 1, 'opening again the same day does not fill the list of backups');
  ok((await boss.in(R.a).post('/api/auth/password', { current: 'other-pass-2', password: 'x-pass-1234' })).code === 403 && (await answer(boss.in(R.a), 'sales', false, G.id)).code === 403, 'a visitor has no password there and does not answer for the restaurant');
  /* only what is shared */
  must(await open(dina, R.a)); s = must(await st(dina, R.a)); const t = JSON.stringify(s), d = dina.in(R.a), tries = await Promise.all([d.get('/api/staff/payroll'), d.get('/api/staff/dashboard'), d.get('/api/access'), d.get('/api/activity'), d.get('/api/recovery'), d.post('/api/people', { name: 'Evil', role: 'owner' }), d.patch('/api/menu/' + m.id, { price: 1 }), d.del('/api/menu/' + m.id), d.post('/api/orders', { takeaway: true }), d.post('/api/demo', { op: 'seed', name: 'Choros Gulshan' }), d.post('/api/roles', { name: 'X' }), d.post('/api/link/code'), d.del('/api/link')]);
  ok(!s.me.owner && tries.every(r => r.code === 403) && !/SECRET-STAFF|SECRET-CUSTOMER|01999888777/.test(t), 'someone with sales, expenses and “Can edit” gets only that; 13 other actions are refused', tries.map(r => r.code)); ok((await d.post('/api/expenses', { amount: 10, cat: 'Uncategorized', details: 'by dina' })).code === 200 && (await d.get('/api/sales?range=month&level=item')).code === 200, 'and what is shared works');
  must(await share(boss, R.a, 'exp', false)); ok((await d.get('/api/expenses?month=' + MONTH)).code === 403 && (await d.get('/api/sales?range=month')).code === 200, 'a part that is turned off closes at once, also while it is open'); s = must(await st(boss, R.a)); ok(!s.me.owner && s.me.how === 'org', 'without everything shared, the owner of the branches is no full owner either'); must(await share(boss, R.a, 'exp', true));
  must(await boss.patch('/people/' + R.man, { can: ['sales', 'exp'] })); ok((await st(dina, R.a)).code === 401 && (await open(dina, R.a)).code === 403, 'without “Can edit” the visit is over'); must(await boss.patch('/people/' + R.man, { can: ['sales', 'exp', 'edit'] })); must(await open(dina, R.a)); must(await boss.patch('/people/' + R.man, { active: false })); ok((await st(dina, R.a)).code === 401, 'also when the person is turned off');
  /* a stall */
  ok((await open(court, R.c)).code === 403, 'a food court cannot open a stall by itself'); must(await share(court, R.c, 'edit', true)); ok((await open(court, R.c)).code === 403, 'also not while it asks'); must(await answer(OWN.c, 'edit', true)); must(await open(court, R.c)); s = must(await st(court, R.c)); const c = court.in(R.c);
  const no = await Promise.all([c.get('/api/access'), c.get('/api/recovery'), c.get('/api/staff/payroll'), c.post('/api/orders', { takeaway: true }), c.get('/api/activity'), answer(c, 'pay', true), c.post('/api/roles', { name: 'X' })]); ok(!s.me.owner && no.every(r => r.code === 403) && (await c.patch('/api/menu/' + s.menu[0].id, { price: 555 })).code === 200, 'after the owner agreed it can change the menu, but never people, roles, backups or salaries', no.map(r => r.code));
  must(await answer(OWN.c, 'edit', false)); ok((await st(court, R.c)).code === 401 && (await c.patch('/api/menu/' + s.menu[0].id, { price: 1 })).code === 401, 'the stall owner closes the door while they are inside');
  /* cookies and ends */
  const copy = { ...boss.jar }; must(await open(boss, R.b)); const stay = { ...boss.jar }; must(await boss.in(R.b).post('/api/auth/leave')); ok((await st(boss, R.b)).code === 401 && (await boss.get('/home')).code === 200, 'Leave ends the visit, not the sign-in'); Object.assign(boss.jar, stay); ok((await st(boss, R.b)).code === 401, 'the old cookie is worthless'); void copy;
  const mix = browser(); Object.assign(mix.jar, admin.jar, boss.jar); must(await mix.org(G.id).post(`/restaurants/${R.b}/open`)); ok(must(await st(mix, R.b)).me.how === 'org', 'opened from the organisation'); must(await mix.post(`${K}/restaurants/${R.b}/open`)); ok(must(await st(mix, R.b)).me.how === 'support', 'and from the console: always as the last one that was chosen'); must(await mix.org(G.id).post(`/restaurants/${R.b}/open`)); ok(must(await st(mix, R.b)).me.how === 'org', 'in both directions'); must(await mix.in(R.b).post('/api/auth/leave'));
  must(await open(boss, R.a)); const out = browser(); Object.assign(out.jar, boss.jar); ok((await st(out, R.a)).code === 200, 'signing out…'); const again = browser().org(G.id); must(await again.post('/auth/login', { login: '01711000000', password: 'other-pass-2' })); must(await again.post(`/restaurants/${R.a}/open`)); must(await again.post('/auth/logout')); ok((await again.in(R.a).get('/api/state')).code === 401 && (await st(out, R.a)).code === 200, '…ends the restaurants opened with that sign-in, not those of another device');
  ok(must(await OWN.a.get('/api/state')).me.how === 'login' || must(await OWN.a.get('/api/state')).me.owner, 'the restaurant’s own people are not disturbed');
  /* MegaPOS inside the organisation */
  ok(must(await admin.post(`${K}/organisations/${F.id}/open`)).url === '/o/' + F.id, 'MegaPOS opens an organisation'); const mp = admin.org(F.id), h = must(await mp.get('/home')); ok(h.me.support && h.me.owner && h.rests.every(r => !r.open) && (await mp.get('/access')).code === 200 && (await mp.post(`/restaurants/${R.d}/open`)).code === 403 && (await mp.post('/password', { current: 'x', password: 'y-pass-1234' })).code === 403, 'it sees what the owner sees, and opens restaurants from the console only');
  must(await share(mp, R.d, 'pay', true)); ok((await showOf(F.id, R.d)).pay === 'ask', 'also MegaPOS has to wait for the stall owner'); must(await share(mp, R.d, 'pay', false)); ok(must(await admin.get(K + '/log?part=console')).rows.some(l => l.text === 'Opened the organisation City Food Hall'), 'and it is written in the access log'); must(await mp.post('/auth/logout')); ok((await mp.get('/home')).code === 401, 'leaving ends it');
}

/* ---------- 8. files, missing data, deleted things ---------- */
async function careTest() {
  console.log('Downloads, missing numbers, deleting');
  await sql("UPDATE mp_restaurants SET name = '=HYPERLINK(\"x\"), চা' WHERE id = $1", [R.b]);
  let f = await boss.get('/download?period=month'); const lines = f.text.trim().split('\r\n'), v = must(await boss.get('/overview?period=month')), days = +core.dayKey().slice(8), head = lines[0].replace('\ufeff', '');
  ok(f.headers['content-type'].includes('csv') && f.headers['content-disposition'].includes(`${G.id}-${MONTH}.csv`) && f.text.charCodeAt(0) === 0xfeff && head === '"Date","Restaurant","Sales","Orders","Expenses","Sales minus expenses"' && lines.length === 2 + days * 2, 'the download has one line for each restaurant and day', [head, lines.length, days]);
  const gul = lines.filter(l => l.includes('Choros Gulshan')).map(l => l.split(',')), row = v.rows.find(r => r.id === R.a); ok(gul.reduce((s, l) => s + +l[2], 0) === row.sales && gul.reduce((s, l) => s + +l[4], 0) === row.exp && lines[lines.length - 1] === `"Total","",${v.total.sales},${v.total.orders},${v.total.exp},${v.total.left}`, 'its lines add up to the page', lines[lines.length - 1]); ok(lines.some(l => l.includes(`"'=HYPERLINK(""x""), চা"`)), 'a name can never run as a formula in Excel');
  await sql("UPDATE mp_restaurants SET name = 'Choros Dhanmondi' WHERE id = $1", [R.b]);
  /* a main computer that has not connected */
  await sql("INSERT INTO mp_links (id, restaurant_id, name, h, secret, made_by, seen_at) VALUES ('l1', $1, 'Counter PC', 'h1', 's', 'Imran', now() - interval '40 minutes')", [R.c]);
  let c = must(await court.get('/overview?period=today')).rows.find(r => r.id === R.c); ok(c.pc.late === true && /Burger Lab last connected/.test((await court.get('/download?period=today')).text), 'when a main computer has not connected for 40 minutes, the page and the download say the numbers may miss something', c);
  c = must(await court.get('/overview?period=last')).rows.find(r => r.id === R.c); ok(c.pc.late === false, 'last month is complete, so no warning there'); await sql("UPDATE mp_links SET seen_at = now() WHERE id = 'l1'"); ok(must(await court.get('/overview?period=today')).rows.find(r => r.id === R.c).pc.late === false, 'and none after it connects');
  must(await share(court, R.c, 'edit', true)); must(await answer(OWN.c, 'edit', true)); must(await court.post(`/restaurants/${R.c}/open`)); ok((await court.in(R.c).patch('/api/menu/' + must(await court.in(R.c).get('/api/state')).menu[0].id, { price: 321 })).code === 200, 'the menu of a stall with a main computer can be changed from here too'); must(await answer(OWN.c, 'edit', false)); await sql("DELETE FROM mp_links WHERE id = 'l1'");
  /* one that cannot be read */
  const keep = (await sql("SELECT * FROM mp_records WHERE restaurant_id = $1 AND kind = 'orders' LIMIT 1", [R.d]))[0]; await sql("UPDATE mp_records SET data = ('{\"id\":\"broken\",\"status\":\"paid\",\"total\":5,\"paidAt\":' || (extract(epoch from now()) * 1000)::bigint || '}')::json, rev = rev + 1 WHERE restaurant_id = $1 AND kind = 'orders' AND key = $2", [R.d, keep.key]); await sql('UPDATE mp_restaurants SET rev = rev + 1 WHERE id = $1', [R.d]).catch(() => {});
  const srv = await serve(), cb = browser(srv.port); must(await cb.org(F.id).post('/auth/login', { login: 'salma@city.bd', password: PW })); const q = must(await cb.org(F.id).get('/overview?period=month')), dr = q.rows.find(r => r.id === R.d); ok(dr.trouble === true && dr.sales === null && q.total.sales === q.rows.find(r => r.id === R.c).sales, 'a restaurant that cannot be read is named, the others still show', dr); ok(/Cha Corner could not be read/.test((await cb.org(F.id).get('/download?period=month')).text), 'also in the download'); srv.kill(); srv.said = '';
  await sql("UPDATE mp_records SET data = $3::json WHERE restaurant_id = $1 AND kind = 'orders' AND key = $2", [R.d, keep.key, JSON.stringify(keep.data)]);
  /* taken out, deleted */
  must(await court.get('/home')); ok((await admin.call(`${K}/organisations/${F.id}/restaurants/${R.d}`, 'DELETE', undefined, { 'x-confirm': '' })).code === 428, 'taking a restaurant out asks twice'); must(await admin.del(`${K}/organisations/${F.id}/restaurants/${R.d}`)); ok(must(await court.get('/home')).rests.length === 1 && (await court.get(`/restaurants/${R.d}/menu`)).code === 404 && must(await OWN.d.get('/api/state')).meta.orgs.length === 0, 'then the food court sees nothing of it any more');
  must(await admin.post(`${K}/organisations/${F.id}/restaurants`, { restaurant: R.d })); ok(on(await showOf(F.id, R.d)) === 'sales,exp,menu', 'added again, sharing starts from the beginning');
  must(await admin.del(`${K}/restaurants/${R.b}`, { name: 'Choros Dhanmondi' })); ok(must(await boss.get('/overview?period=month')).rows.length === 1 && (await boss.get(`/restaurants/${R.b}/menu`)).code === 404, 'a deleted restaurant leaves the totals'); must(await admin.post(`${K}/restaurants/${R.b}/restore`)); ok(must(await boss.get('/home')).rests.length === 2, 'and comes back when it is restored');
  must(await boss.post(`/restaurants/${R.a}/open`)); ok((await admin.del(K + '/organisations/' + G.id, { name: 'Wrong' })).code === 400, 'deleting an organisation needs its exact name'); must(await admin.del(K + '/organisations/' + G.id, { name: 'Rahim Group' }));
  ok((await boss.get('/home')).code === 404 && (await boss.in(R.a).get('/api/state')).code === 401 && (await OWN.a.get('/api/state')).code === 200 && !must(await OWN.a.get('/api/state')).meta.orgs.length, 'then its people are out everywhere, and the restaurants work on'); must(await admin.post(`${K}/organisations/${G.id}/restore`)); ok((await boss.get('/home')).code === 401, 'after restoring they sign in again'); must(await boss.post('/auth/login', { login: '01711000000', password: 'other-pass-2' })); ok(must(await boss.get('/home')).rests.length === 2 && must(await boss.get('/access')).people.length > 3, 'and everything is as before');
  const sup = must(await admin.post(K + '/team', { name: 'Sumi', email: 's@mega.pos', role: 'support' })), sb = browser(), ss = must(await sb.post(K + '/auth/start', { code: sup.code, password: 'console-pass-2' })); must(await sb.post(K + '/auth/finish', { code: sup.code, otp: otp(ss.secret) })); ok((await sb.del(K + '/organisations/' + G.id, { name: 'Rahim Group' })).code === 403 && (await sb.get(K + '/organisations/' + G.id)).code === 200, 'only an admin of MegaPOS can delete one');
}

/* ---------- 9. walls in the database, other ways of running ---------- */
async function wallsTest() {
  console.log('Walls');
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg'); await s.setup(); let open = [];
  const run = (rid, q) => s._test.tx(rid, true, c => c.query(q));
  for (const t of ['mp_org_people', 'mp_org_codes', 'mp_org_sessions', 'mp_org_visits', 'mp_org_log']) for (const q of [`SELECT * FROM ${t}`, `DELETE FROM ${t}`]) try { await run(R.c, q); open.push(q); } catch {}
  for (const q of ["UPDATE mp_org_restaurants SET show = '{}'", 'DELETE FROM mp_org_restaurants', `INSERT INTO mp_org_restaurants (org_id, restaurant_id) VALUES ('${G.id}', '${R.c}')`, "UPDATE mp_organisations SET name = 'x'"]) try { await run(R.c, q); open.push(q); } catch {}
  ok(!open.length, 'inside the database a restaurant cannot read people of organisations or change what is shared', open);
  const a = (await run(R.c, 'SELECT org_id, restaurant_id FROM mp_org_restaurants')).rows, o = (await run(R.c, 'SELECT id FROM mp_organisations')).rows; ok(a.length === 1 && a[0].restaurant_id === R.c && o.length === 1 && o[0].id === F.id, 'and sees only its own organisation, not who else is in it', [a, o]); await s.close(); delete process.env.DATABASE_URL;
  const one = await serve({ MEGAPOS_RESTAURANT: R.a }), b = browser(one.port); ok((await b.org(G.id).get('/auth')).code === 404, 'an address of one restaurant has no organisations');
  const dir = path.join(ROOT, 'data'); fs.mkdirSync(dir); const loc = await serve({ DATABASE_URL: '', MEGAPOS_DATA_DIR: dir }), l = browser(loc.port); must(await l.post('/api/auth/setup', { name: 'Imran', login: '01711000000', password: 'owner-pass-1' })); ok((await l.org(G.id).get('/auth')).code === 404 && (await answer(l, 'sales', true)).code === 409 && Array.isArray(must(await l.get('/api/state')).meta.orgs), 'a restaurant’s own computer has none either, and says to answer online');
  const pages = await Promise.all(['/o/' + G.id, '/o/x/y'].map(p => browser().get(p))); ok(/org\.js/.test(pages[0].text) && /no-?(cache|store)|max-age=0/.test(pages[0].headers['cache-control'] || 'no-store') && pages[1].code === 404, 'the page opens at /o/<id>');
}

/* ---------- 10. screens ---------- */
async function screens() {
  console.log('Screens');
  let pw; try { pw = require('playwright'); } catch { return console.log('  (playwright is not installed: skipped)'); }
  const b = await pw.chromium.launch(), at = 'http://localhost:' + PORT, bad = [], wide = [], small = [];
  const page = async (w, h, jar) => { const c = await b.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(); if (jar) await c.addCookies(Object.entries(jar).map(([name, x]) => ({ name, value: x.v, domain: 'localhost', path: x.path }))); p.on('pageerror', e => bad.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/status of (4\d\d|503)/.test(m.text())) bad.push(m.text()); }); return p; };
  const look = async (p, name) => {
    await p.waitForTimeout(300); if (SHOT) await p.screenshot({ path: path.join(SHOT, name + '.png'), fullPage: !/ask|form/.test(name) });
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(name);
    small.push(...await p.evaluate(() => [...document.querySelectorAll('.btn, .pill, .o-seg button, .place, .phonebar button, .side a')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height < 30; }).map(e => e.textContent.trim().slice(0, 20))));
  };
  try {
    /* a stall owner, a food court, branches: everything with buttons */
    const lk = must(await admin.post(`${K}/organisations/${G.id}/people/${G.person.id}/code`)), p = await page(1280, 860);
    await p.goto(`${at}/o/${G.id}`); await p.waitForSelector('#li-login'); await look(p, 'o-login'); await p.fill('#li-login', '01711000000'); await p.fill('#li-pass', 'wrong-pass-1'); await p.click('.au-go'); await p.waitForSelector('#li-e:visible'); await p.click('text=Forgot password?'); await look(p, 'o-forgot-form'); await p.keyboard.press('Escape');
    await p.goto(`${at}/o/${G.id}#/code/${lk.code}`); await p.waitForSelector('#co-pass'); await look(p, 'o-code'); await p.fill('#co-pass', PW); await p.click('.au-go'); await p.waitForSelector('.place'); await look(p, 'o-go'); ok(await p.locator('.place').count() === 3, 'the link asks for a password, then where to go: everything together or one branch');
    await p.click('.place >> nth=0'); await p.waitForSelector('.o-stats'); await look(p, 'o-over'); const v = must(await boss.get('/overview?period=month').then(async r => r.code === 200 ? r : (must(await boss.post('/auth/login', { login: '01711000000', password: PW })), boss.get('/overview?period=month')))); const shown = (await p.textContent('.o-stats')).replace(/[^\d৳]/g, ' '); ok(shown.includes('৳' + String(v.total.sales.toLocaleString('en-IN')).replace(/,/g, ' ')), 'the total on screen is the total of the server', shown);
    const box = await p.locator('.tabs').boundingBox(), mid = box.x + box.width / 2; ok(Math.abs(mid - 640) < 60, 'its menu is in the middle, like in a restaurant', mid);
    await p.click('.o-seg button >> nth=0'); await p.waitForTimeout(400); await look(p, 'o-over-today'); await p.click('.o-seg button >> nth=2'); await p.waitForTimeout(300); await p.click('tbody .lnk >> nth=1'); await p.waitForSelector('.o-tabs'); await p.waitForTimeout(400); await look(p, 'o-one');
    for (const [i, n] of ['expenses', 'bills', 'menu', 'pay'].entries()) { await p.click(`.o-tabs a >> nth=${i + 1}`); await p.waitForTimeout(450); await look(p, 'o-one-' + n); if (n === 'menu') { await p.fill('#find', 'secret'); ok(await p.locator('#menu-list .o-row').count() === 1 && await p.evaluate(() => document.activeElement.id) === 'find', 'the menu can be searched while typing'); } }
    await p.click('text=Restaurants and access'); await p.waitForSelector('.sw'); await look(p, 'o-access'); await p.click('text=Add person');
    await p.mouse.click(8, 500); ok(await p.locator('.sheet').count() === 1 && await p.locator('.again').isVisible(), 'one click outside keeps an organisation popup'); await look(p, 'o-outside'); await p.mouse.click(8, 500); ok(await p.locator('.sheet').count() === 0, 'the second one closes it'); await p.click('text=Add person');
    await p.click('.o-pre .pill >> nth=0'); await p.fill('#p-name', 'Mitu'); await p.fill('#p-login', '01744000001'); await p.click('#p-all'); await look(p, 'o-person-form'); await p.click('.sheet .macts .btn:not(.light)'); await p.waitForSelector('#sh-e:visible'); ok(/at least one restaurant/.test(await p.textContent('#sh-e')), 'a mistake in the form is explained inside it'); await p.click('[name=p-r] >> nth=0'); await p.click('.sheet .macts .btn:not(.light)'); await p.waitForSelector('.o-code'); await look(p, 'o-link-form'); const link = (await p.textContent('.o-code span')).trim(); await p.click('text=Done');
    const mitu = await page(390, 844); await mitu.goto(link); await mitu.waitForSelector('#co-pass'); await mitu.fill('#co-pass', PW); await mitu.click('.au-go'); await mitu.waitForSelector('.o-stats'); await look(mitu, 'o-p-mitu'); ok(await mitu.locator('.tabs .tab').count() === 1 && !(await mitu.textContent('body')).includes('Switch'), 'a new person signs in with the link on a phone and sees only their part');
    const row = p.locator('.o-row', { hasText: 'Mitu' }); await row.locator('text=Remove').click(); await look(p, 'o-ask-remove'); ok(await p.evaluate(() => /No, keep/.test(document.activeElement.textContent)), 'removing asks again, with “No” selected first'); await p.click('text=Yes, remove'); await p.waitForTimeout(500); ok(!(await p.textContent('.frame')).includes('01744000001'), 'then the person is gone');
    const sw = p.locator('tbody tr >> nth=0').locator('.sw >> nth=4'); await sw.click(); await p.waitForTimeout(500); ok(await sw.getAttribute('aria-checked') === 'false', 'a branch stops sharing with one click'); await sw.click(); await p.waitForTimeout(400);
    await p.click('.navl .btn'); await p.waitForSelector('.place'); await p.click('.place >> nth=1'); await p.waitForSelector('.orgbar'); await p.waitForTimeout(500); await look(p, 'o-inside'); ok(/You opened Choros Dhanmondi from Rahim Group/.test(await p.textContent('.orgbar')), 'inside a branch a bar says where you came from'); await p.click('.orgbar .btn'); await p.waitForSelector('.place'); ok(p.url().includes('/o/' + G.id), 'Switch goes back to the choice');

    const f = await page(1280, 860, court.jar); await f.goto(`${at}/o/${F.id}#/access`); await f.waitForSelector('.sw'); await look(f, 'f-access'); const cell = f.locator('tbody tr', { hasText: 'Burger Lab' }).locator('.sw1 >> nth=4').locator('button'); await cell.click(); await look(f, 'f-ask-owner'); await f.click('.macts .btn >> nth=1'); await f.waitForSelector('.sw1 .o-tag'); await look(f, 'f-waiting'); ok((await showOf(F.id, R.c)).pay === 'ask', 'the food court asks a stall owner with a button');
    const s = await page(1280, 860, OWN.c.jar); await s.goto(`${at}/r/${R.c}#/admin`); await s.waitForSelector('.subbar.ask'); await look(s, 's-asks'); await s.click('.subbar.ask .lnk'); await s.waitForSelector('.og'); await look(s, 's-org'); await s.click('[aria-label^="Agree"]'); await s.waitForTimeout(600); ok((await showOf(F.id, R.c)).pay === 'on' && !await s.locator('.subbar.ask').count(), 'the stall owner sees the question on top and agrees'); await s.click('.og .sw >> nth=0'); await look(s, 's-ask-off'); ok(/Turn off sales/.test(await s.textContent('#ask-t')), 'turning a part off asks first'); await s.keyboard.press('Escape'); await s.goto(`${at}/r/${R.c}#/admin/activity`); await s.waitForTimeout(500); await look(s, 's-activity');
    await sql("UPDATE mp_org_restaurants SET show = '{\"sales\":\"on\"}' WHERE org_id = $1 AND restaurant_id = $2", [F.id, R.d]); await sql("INSERT INTO mp_links (id, restaurant_id, name, h, secret, made_by, seen_at) VALUES ('l2', $1, 'Counter PC', 'h2', 's', 'Imran', now() - interval '3 hours')", [R.c]); await f.goto(`${at}/o/${F.id}#/`); await f.waitForSelector('.o-stats'); await f.waitForTimeout(500); await look(f, 'f-over'); ok(/Cha Corner does not share everything/.test(await f.textContent('.frame')) && /Burger Lab last connected/.test(await f.textContent('.frame')), 'missing numbers are never shown as if they were complete');

    /* the console */
    const m = await page(1280, 860, admin.jar); await m.goto(at + '/console#/orgs'); await m.waitForSelector('tbody .lnk'); await look(m, 'c-orgs'); await m.click('text=Add organisation'); await m.fill('#o-name', 'Bijoy Mall'); await m.click('[value=foodcourt]'); await m.fill('#o-owner', 'Bijoy'); await m.fill('#o-login', '01755000001'); await look(m, 'c-org-form'); await m.click('.sheet .acts .btn:not(.light)'); await m.waitForSelector('.sheet .copy'); await look(m, 'c-org-link-form'); ok(/\/o\/bijoy-mall#\/code\//.test(await m.textContent('.sheet .copy')), 'an organisation is added in the console, with a link for its owner'); await m.click('text=Done'); await m.waitForSelector('text=No restaurants yet');
    await m.click('.card .head .btn >> nth=0'); await m.waitForSelector('#j-r'); await m.selectOption('#j-r', R.x); await look(m, 'c-join-form'); await m.click('.sheet .acts .btn:not(.light)'); await m.waitForSelector('text=Shares: Sales, Expenses, Menu'); await look(m, 'c-org'); ok(true, 'a restaurant is added to it'); await m.click('text=Take out'); await look(m, 'c-ask-out'); await m.click('text=Yes, take out'); await m.waitForSelector('text=No restaurants yet'); ok(true, 'and taken out, after a question');
    await m.click('.card .head .btn >> nth=0'); await m.waitForSelector('#j-r'); await m.click('text=It is a new restaurant'); await m.waitForSelector('#a-org'); ok(await m.inputValue('#a-org') === 'bijoy-mall', 'a new restaurant can be made right there'); await look(m, 'c-new-form'); await m.keyboard.press('Escape');
    await m.click('.card .btn.red >> nth=-1'); await m.waitForSelector('#ask-in'); ok(await m.isDisabled('#ask-yes'), 'deleting waits until the name is typed'); await m.fill('#ask-in', 'Bijoy Mall'); await m.click('#ask-yes'); await m.waitForSelector('.tag.r'); await m.goto(at + '/console#/o/bijoy-mall'); await m.waitForSelector('text=Restore organisation'); await look(m, 'c-org-gone'); await m.click('text=Restore organisation'); await m.waitForSelector('text=No restaurants yet'); ok(true, 'and it can be restored');
    await m.goto(at + '/console#/o/' + G.id); await m.waitForSelector('.row'); await look(m, 'c-org-full'); await m.click('text=Open organisation'); await m.waitForSelector('.supbar'); await m.waitForTimeout(400); await look(m, 'c-org-inside'); ok(/inside Rahim Group as MegaPOS/.test(await m.textContent('.supbar')), 'MegaPOS opens it, with the bar on top'); await m.goto(at + '/o/' + G.id + '#/access'); await m.waitForSelector('.sw'); await m.click('.icons .ava'); await look(m, 'c-org-me-form'); await m.keyboard.press('Escape'); await m.click('.supbar .btn'); await m.waitForSelector('.side'); ok(m.url().endsWith('/console#/o/' + G.id), 'Leave goes back to it in the console');
    await m.goto(at + '/console#/r/' + R.a); await m.waitForSelector('#pays'); await m.click('.kv a'); await m.waitForTimeout(400); ok(m.url().endsWith('#/o/' + G.id), 'a restaurant links to its organisation');

    for (const [w, h, n] of [[820, 1180, 't'], [390, 844, 'p']]) {
      const q = await page(w, h, court.jar); for (const [x, y] of [['', 'over'], ['access', 'access'], ['go', 'go'], ['r/' + R.c, 'one'], ['r/' + R.c + '/expenses', 'exp'], ['r/' + R.c + '/menu', 'menu'], ['r/' + R.c + '/pay', 'pay']]) { await q.goto(`${at}/o/${F.id}#/${x}`); await q.waitForTimeout(600); await look(q, `f-${n}-${y}`); }
      const g = await page(w, h, boss.jar); for (const [x, y] of [['', 'over'], ['go', 'go'], ['access', 'access'], ['r/' + R.a + '/bills', 'bills']]) { await g.goto(`${at}/o/${G.id}#/${x}`); await g.waitForTimeout(600); await look(g, `o-${n}-${y}`); } await g.goto(`${at}/o/${G.id}#/access`); await g.waitForSelector('.sw'); await g.click('text=Add person'); await look(g, `o-${n}-person-form`); await g.keyboard.press('Escape'); await g.goto(`${at}/o/${G.id}#/go`); await g.waitForSelector('.place'); await g.click('.place >> nth=2'); await g.waitForSelector('.orgbar'); await g.waitForTimeout(500); await look(g, `o-${n}-inside`);
      const z = await page(w, h, OWN.c.jar); await z.goto(`${at}/r/${R.c}#/admin/organisation`); await z.waitForSelector('.og'); await look(z, `s-${n}-org`); const k = await page(w, h, admin.jar); for (const [x, y] of [['orgs', 'orgs'], ['o/' + F.id, 'org']]) { await k.goto(at + '/console#/' + x); await k.waitForTimeout(500); await look(k, `c-${n}-${y}`); }
    }
  } finally { await b.close(); }
  ok(!wide.length, 'no screen is wider than the desktop, tablet or phone', wide); ok(!bad.length, 'no errors on any page', [...new Set(bad)].slice(0, 5)); ok(!small.length, 'buttons are big enough to touch', [...new Set(small)].slice(0, 8));
}

(async () => {
  let fatal; const stop = setTimeout(() => { console.log('TOO SLOW'); process.exit(3); }, 420000);
  try {
    PGPORT = await freePort(); pg = new Embedded({ databaseDir: path.join(ROOT, 'pg'), user: 'postgres', password: 'x', port: PGPORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog() {}, onError() {} });
    await pg.initialise(); await pg.start();
    await sql("CREATE ROLE neon LOGIN PASSWORD 'x' CREATEROLE BYPASSRLS", [], 'postgres'); await sql('CREATE DATABASE main OWNER neon', [], 'postgres');
    await older(); PORT = (await serve()).port; let last;
    for (const f of [consoleTest, signInTest, numbersTest, shareTest, peopleTest, visitTest, careTest, wallsTest, screens]) last = await f(last);
    const said = web.map(c => c.said).join(''); ok(!said, 'the server had no errors', said.slice(0, 600));
  } catch (e) { fatal = e; }
  web.forEach(c => c.kill()); if (pg) await pg.stop().catch(() => {});
  await sleep(300); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  if (fatal) { fail++; console.log('  ✗ FATAL ' + (fatal.stack || fatal) + '\n' + web.map(c => c.said).join('').slice(0, 1500)); }
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); clearTimeout(stop); process.exit(fail ? 1 : 0);
})();
