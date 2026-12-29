/* MegaPOS v0.2-b — the free version: the day and night cycle of the online database, little traffic, and copies outside of it.
   Self-contained: starts a private, temporary Postgres, its own servers and a main computer. It never uses DATABASE_URL or pos-app/data.
   It signs in by itself:  node test_v07.js
   Needs once:  npm install --no-save embedded-postgres     (without it these checks are skipped) */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execFileSync } = require('child_process');
let Embedded; try { Embedded = require('embedded-postgres'); Embedded = Embedded.default || Embedded; } catch { console.log('embedded-postgres is not installed: day and night checks skipped\n\nRESULT: 0 pass, 0 fail'); process.exit(0); }
const { Client } = require('pg');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_DATA_DIR', 'MEGAPOS_OWNER_CODE', 'MEGAPOS_TEAM_CODE', 'MEGAPOS_NEON', 'CRON_SECRET', 'MEGAPOS_COPY_URL', 'MEGAPOS_COPY_KEY', 'MEGAPOS_COPY_SECRET', 'MEGAPOS_MUST_LINK', 'MEGAPOS_CLOUD', 'MEGAPOS_APP', 'MEGAPOS_ROOT']) delete process.env[k];
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)), SHOT = process.env.MEGAPOS_SHOT_DIR;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v07-'));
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
const { flatten, travels } = require('./rows');
const url_ = p => `http://127.0.0.1:${p}`;
const free = s => s.tables.find(t => t.status === 'free').id, simple = s => s.menu.find(m => m.available && !(m.opts || []).length && !(m.components || []).length);

/* ---------- the internet between a restaurant and the cloud ---------- */
/* mode: ok | cut (nothing gets through) | lost (it arrives, but the answer does not) | mad (any of these, by chance) */
async function internet(to) {
  const port = await freePort(), net_ = { mode: 'ok', port, to, seen: 0, bytes: 0, log: [] };
  http.createServer((q, s) => {
    const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => {
      const m = net_.mode === 'mad' ? ['ok', 'ok', 'cut', 'lost', 'half'][Math.floor(Math.random() * 5)] : net_.mode, body = Buffer.concat(parts); net_.seen++; net_.bytes += body.length;
      if (m === 'cut') return s.destroy();
      const r = http.request({ host: '127.0.0.1', port: net_.to, path: q.url, method: q.method, headers: q.headers }, a => { const out = []; a.on('data', d => out.push(d)); a.on('end', () => { const b = Buffer.concat(out); if (m === 'lost') return s.destroy(); s.writeHead(a.statusCode, a.headers); if (m === 'half') { s.write(b.subarray(0, b.length >> 1)); return setTimeout(() => s.destroy(), 5); } s.end(b); }); });
      r.on('error', () => s.destroy()); r.end(body);
    });
  }).listen(port, '127.0.0.1');
  return net_;
}

/* ---------- a main computer ---------- */
async function computer(name, env = {}) {
  const dir = path.join(ROOT, name), port = await freePort(), pc = { dir, port, name, said: '' };
  pc.start = async () => {
    const c = pc.child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, MEGAPOS_DATA_DIR: dir, PORT: port, HOST: '127.0.0.1', MEGAPOS_TEST_CLOCK: '1', ...env } });
    c.stderr.on('data', x => { pc.said += x; }); c.said = ''; web.push(c);
    for (let i = 0; i < 120; i++) { try { await fetch(url_(port) + '/api/auth'); return pc; } catch { await sleep(60); } } throw new Error(name + ' did not start ' + pc.said);
  };
  pc.kill = () => new Promise(done => { pc.child.once('exit', done); pc.child.kill('SIGKILL'); });
  pc.db = () => JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
  pc.file = (k, v) => v === undefined ? JSON.parse(fs.readFileSync(path.join(dir, k + '.json'), 'utf8')) : fs.writeFileSync(path.join(dir, k + '.json'), JSON.stringify(v));
  pc.b = browser(port); pc.sync = () => pc.b.post('/api/link/now');
  pc.state = async () => must(await pc.b.get('/api/state'));
  return pc.start();
}
const cloudDb = async rid => { const rows = await sql('SELECT kind, key, pos, data::text AS text FROM mp_records WHERE restaurant_id = $1', [rid]); return rows; };
/* the same records on both sides, letter for letter, and in the same order */
async function same(pc, rid) {
  const db = pc.db(), A = new Map(), B = new Map(), order = {}, orderB = {};
  for (const [k, m] of flatten(db)) for (const r of m.values()) if (travels(k, r.key)) { A.set(k + '/' + r.key, r.text); (order[k] = order[k] || []).push(r.key); }
  const rows = (await cloudDb(rid)).filter(r => travels(r.kind, r.key)); rows.forEach(r => B.set(r.kind + '/' + r.key, r.text));
  rows.sort((a, b) => a.pos - b.pos).forEach(r => (orderB[r.kind] = orderB[r.kind] || []).push(r.key));
  const bad = []; for (const k of new Set([...A.keys(), ...B.keys()])) if (A.get(k) !== B.get(k)) bad.push(k + ': ' + String(A.get(k)).slice(0, 90) + ' ≠ ' + String(B.get(k)).slice(0, 90));
  for (const k of ['orders', 'menu', 'tables', 'expenses', 'people', 'roles']) if (!bad.length && String(order[k]) !== String(orderB[k])) bad.push('order of ' + k);
  return bad;
}
const settled = async (pc, rid, tries = 8) => { let bad; for (let i = 0; i < tries; i++) { must(await pc.sync()); bad = await same(pc, rid); if (!bad.length) return bad; await sleep(150); } return bad; };
const equal = async (pc, rid, msg) => { const bad = await settled(pc, rid); ok(!bad.length, msg + (bad.length ? ` [${bad.length}: ${bad.slice(0, 3).join(' | ')}]` : '')); };

const OWN = { name: 'Rahim', login: '01711000000', password: 'owner-pass-1' }, OWN2 = { name: 'Farhana', login: '01811000000', password: 'owner-pass-2' };
let cloud, WEB, on, on2, pc, wire; // on = the owner of Choros, online

/* one order from start to payment at the restaurant. Returns its id */
async function sell(p = pc, pay = true) {
  const s = await p.state(), o = must(await p.b.post('/api/orders', { tableId: free(s), guests: 2, waiter: 'Karim' })), m = simple(s);
  must(await p.b.post(`/api/orders/${o.id}/items`, { menuId: m.id, qty: 2, sel: [] })); must(await p.b.post(`/api/orders/${o.id}/send`));
  if (pay) must(await p.b.post(`/api/orders/${o.id}/pay`, { method: 'cash', amount: 100000 })); return o.id;
}
const crypto = require('crypto'), K = '/api/console', sha = s => crypto.createHash('sha256').update(s).digest('hex');
/* someone of the MegaPOS team who is already signed in (signing in itself is tested in test_v05.js) */
async function member(role, port = PORT) {
  const id = 't_' + role, t = crypto.randomBytes(32).toString('base64url'); await sql("INSERT INTO mp_team (id, name, email, role) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [id, role === 'admin' ? 'Mizan' : 'Sumi', role + '@mega.pos', role]);
  await sql("INSERT INTO mp_team_sessions (h, member_id, until) VALUES ($1, $2, now() + interval '2 hours')", [sha(t), id]); const b = browser(port); b.jar[`mp_team_${port}`] = { v: t, path: K }; return b;
}
const pace = require('./pace'), zlib = require('zlib'), MIN = 60000, HOUR = 60 * MIN;
const row = async (kind, key, rid = 'choros', db = 'main') => { const r = (await sql('SELECT data FROM mp_records WHERE restaurant_id = $1 AND kind = $2 AND key = $3', [rid, kind, key], db))[0]; return r && r.data; };
const dhaka = s => Date.parse(s + '+06:00');

/* ---------- the rules ---------- */
function rules() {
  console.log('The rules of day and night');
  const P = { every: 10, night: [2, 8] };
  ok(pace.next(dhaka('2026-12-10T14:03:20'), P) === dhaka('2026-12-10T14:10:00') && pace.next(dhaka('2026-12-10T14:10:00'), P) === dhaka('2026-12-10T14:20:00'), 'every restaurant calls at the same marks of the clock');
  ok(pace.next(dhaka('2026-12-10T01:55:00'), P) === dhaka('2026-12-10T08:00:00') && pace.next(dhaka('2026-12-10T03:00:00'), P) === dhaka('2026-12-10T08:00:00'), 'at night nobody calls');
  ok(pace.next(dhaka('2026-12-10T03:01:00'), P, true) === dhaka('2026-12-10T03:10:00'), 'unless a sale is waiting');
  ok(pace.next(5000, { every: 1, night: null }) === 65000 && pace.next(5000, null) === 65000, 'on the paid plan every minute');
  const N = { every: 30, night: [22, 6] }; ok(pace.next(dhaka('2026-12-10T21:45:00'), N) === dhaka('2026-12-11T06:00:00') && pace.isNight(dhaka('2026-12-10T23:00:00'), [22, 6]) && !pace.isNight(dhaka('2026-12-10T12:00:00'), [22, 6]), 'a night over midnight works too');
  ok(!pace.isNight(Date.now(), null) && !pace.isNight(Date.now(), [5, 5]), 'no night means no night');
  /* a whole month, simulated: it chooses again and again and must not pass the free hours */
  const month = night => { let t = Date.UTC(2027, 0, 1), used = 0, steps = new Set(); const end = pace.monthEnd(t); while (t < end) { const e = pace.choose(used, t, night); steps.add(e); used += (pace.cost(e, night) + pace.PEOPLE) / 24; t += HOUR; } return { used, steps: [...steps] }; };
  const a = month([2, 8]), b = month(null); ok(a.used <= 400 && a.used > 300, `a month with the night: ${Math.round(a.used)} of 400 hours, sending every ${a.steps.join(', ')} minutes`); ok(b.used <= 400, `a month without a night: ${Math.round(b.used)} hours, every ${b.steps.join(', ')} minutes`);
  ok(pace.choose(395, Date.UTC(2027, 0, 20)) === 60, 'nearly used up: once an hour');
  ok(!pace.late(dhaka('2026-12-10T14:00:00'), dhaka('2026-12-10T14:20:00'), P) && pace.late(dhaka('2026-12-10T14:00:00'), dhaka('2026-12-10T14:25:00'), P), 'a computer is late after it missed two marks');
  ok(!pace.late(dhaka('2026-12-10T01:50:00'), dhaka('2026-12-10T05:00:00'), P) && !pace.late(dhaka('2026-12-10T01:50:00'), dhaka('2026-12-10T08:10:00'), P) && pace.late(dhaka('2026-12-10T01:50:00'), dhaka('2026-12-10T08:40:00'), P), 'the night does not count as late');
}

/* ---------- a restaurant on the free plan ---------- */
/* everything Postgres sends to the program passes here and is counted: Neon counts it too */
async function meter() { const port = await freePort(), m = { port, out: 0 }; net.createServer(a => { const b = net.connect(PGPORT, '127.0.0.1'); b.on('data', d => { m.out += d.length; }); a.pipe(b); b.pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()); a.on('close', () => b.destroy()); }).listen(port, '127.0.0.1'); return m; }
let gauge, boss, sup, extra = {};
const online = async (db = 'main') => { const c = await serve({ DATABASE_URL: url(db).replace(':' + PGPORT, ':' + gauge.port), MEGAPOS_OWNER_CODE: 'TEST-OWNER-CODE', ...extra }); return c; };
/* the online program starts again with nothing in memory, at the same address for the computer and the browsers */
async function cold(db = 'main') { const said = cloud.said; cloud.kill(); await sleep(200); const old = PORT; cloud = await online(db); PORT = cloud.port; wire.to = PORT; cloud.said = said; const move = b => { for (const k of Object.keys(b.jar)) if (k.endsWith('_' + old)) { b.jar[k.replace('_' + old, '_' + PORT)] = b.jar[k]; } return Object.assign(browser(PORT), {}); }; for (const [n, b] of [['on', on], ['boss', boss], ['sup', sup]]) if (b) { const x = move(b), jar = b.jar; Object.assign(x.jar, jar); if (n === 'on') on = x; else if (n === 'boss') boss = x; else sup = x; } }
const bytes = async job => { await sleep(150); const a = gauge.out; await job(); await sleep(150); return gauge.out - a; };
const link = async () => (await pc.state()).meta.link;
async function linking() {
  console.log('A restaurant on the free plan');
  gauge = await meter(); process.env.DATABASE_URL = url('main'); const s = require('./store-pg'); await s.setup(true); await s.createRestaurant({ name: 'Choros' }); await s.createRestaurant({ name: 'Nodi Kitchen' }); await s.close(); delete process.env.DATABASE_URL;
  cloud = await online(); PORT = cloud.port; on = browser(PORT); must(await on.post('/api/auth/setup', { ...OWN, code: 'TEST-OWNER-CODE' })); boss = await member('admin'); sup = await member('support');
  wire = await internet(PORT); pc = await computer('pc1'); const code = must(await on.post('/api/link/code')).code;
  must(await pc.b.post('/api/link/connect', { url: url_(wire.port), code, name: 'Counter PC' })); must(await pc.b.post('/api/auth/login', OWN)); await equal(pc, 'choros', 'connected, with the same records on both sides');
  const d = must(await boss.get(K + '/database')); ok(d.plan === 'free' && d.own === 0 && [10, 15, 30, 60].includes(d.every) && String(d.night) === '2,8' && d.pcs === 1 && d.total === 2 && d.bytes > 1e6, `the console shows the free plan, sending every ${d.every} minutes by itself`);
  ok((await sup.get(K + '/database')).code === 403 && (await sup.patch(K + '/database', { plan: 'paid' })).code === 403 && (await sup.get(K + '/database/copy')).code === 403 && (await on.get(K + '/database')).code === 401, 'only an admin of MegaPOS gets there');
  ok((await boss.patch(K + '/database', { every: 7 })).code === 400 && (await boss.patch(K + '/database', { night: [3, 3] })).code === 400 && (await boss.patch(K + '/database', { night: [1, 99] })).code === 400 && (await boss.patch(K + '/database', { plan: 'gold' })).code === 400, 'wrong settings are refused');
  must(await boss.patch(K + '/database', { night: false })); must(await boss.patch(K + '/database', { every: 10 }));
}
async function rhythm() {
  console.log('Sending at the marks');
  await sql('UPDATE mp_links SET watched_at = NULL'); must(await pc.sync()); let l = await link(), into = l.next % (10 * MIN);
  ok(l.every === 10 && l.next > Date.now() && l.next < Date.now() + 10.6 * MIN && into < 26000, 'the next call is at the next mark, a few seconds apart from others'); const seen = wire.seen;
  const id = await sell(); await sleep(4500); l = await link(); ok(wire.seen === seen && !(await row('orders', id)), 'a sale does not wake the database'); ok(l.waiting >= 1 && l.next > Date.now() && l.level === 'ok' && !l.off, 'the screen counts it and says when it goes');
  must(await pc.sync()); ok((await row('orders', id)).status === 'paid', '“Send now” sends it at once');
  /* somebody looks online */
  let v = must(await on.get('/api/state')); ok(v.meta.link.every === 10 && v.meta.link.late === false && (await sql('SELECT watched_at FROM mp_links'))[0].watched_at, 'a look from outside is remembered');
  must(await pc.sync()); ok((await link()).next === 0, 'at the next call the computer hears about it'); const b = await sell(); await sleep(3500); ok((await row('orders', b) || {}).status === 'paid', 'then sales arrive within seconds');
  await sql("UPDATE mp_links SET watched_at = now() - interval '10 minutes'"); must(await pc.sync()); ok((await link()).next > 0, 'and it goes back to the marks when nobody looks any more');
  /* night */
  const h = Math.floor((Date.now() / HOUR + 6) % 24), end = (h + 3) % 24; must(await boss.patch(K + '/database', { night: [h, end] })); must(await pc.sync()); l = await link(); const at = new Date(l.next + 6 * HOUR).getUTCHours(); ok(at === end, 'at night with nothing to send, it calls again in the morning');
  await sell(); await sleep(2500); l = await link(); ok(l.next < Date.now() + 10.6 * MIN, 'a late sale is still sent at the next mark'); must(await pc.sync()); must(await boss.patch(K + '/database', { night: false }));
  /* late */
  await sql("UPDATE mp_links SET seen_at = now() - interval '20 minutes'"); ok(must(await on.get('/api/state')).meta.link.late === false, '20 minutes without a call is normal'); await sql("UPDATE mp_links SET seen_at = now() - interval '26 minutes'"); ok(must(await on.get('/api/state')).meta.link.late === true, '26 minutes is late'); await sql('UPDATE mp_links SET watched_at = NULL');
  must(await pc.sync()); const text = JSON.stringify(must(await on.get('/api/activity')).rows || []); ok(!/Changed at the restaurant and online/.test(text), 'nothing was merged or lost on the way');
  /* paid */
  must(await boss.patch(K + '/database', { plan: 'paid' })); must(await pc.sync()); const c = await sell(); await sleep(3500); ok((await row('orders', c) || {}).status === 'paid' && (await link()).next === 0, 'on the paid plan every sale is sent at once'); ok(must(await on.get('/api/state')).meta.rest === null, 'and pages never rest');
  must(await boss.patch(K + '/database', { plan: 'free' })); must(await pc.sync()); const log = (await sql('SELECT text FROM mp_team_log ORDER BY id DESC LIMIT 3')).map(x => x.text).join(); ok(/Database plan: free/.test(log), 'the team log says who changed it');
}
async function traffic() {
  console.log('Little traffic');
  const raw = Number((await sql("SELECT sum(octet_length(data::text)) s FROM mp_records WHERE restaurant_id = 'choros'"))[0].s);
  let v = must(await on.get('/api/state')), r = await on.call('/api/state', 'GET', undefined, { 'x-have': v.have }); ok(r.body.same === true && r.body.link.name === 'Counter PC' && r.text.length < 300, `an unchanged screen costs ${r.text.length} bytes`);
  const zip = await fetch(url_(PORT) + '/api/state', { headers: { cookie: Object.entries(on.jar).map(([k, c]) => k + '=' + c.v).join('; '), 'accept-encoding': 'gzip' } }), plain = await zip.text(); ok(zip.headers.get('content-encoding') === 'gzip' && JSON.parse(plain).have === v.have, 'a full screen goes out compressed');
  must(await on.patch('/api/menu/' + v.menu[0].id, { price: v.menu[0].price + 1 })); r = await on.call('/api/state', 'GET', undefined, { 'x-have': v.have }); ok(!r.body.same && r.body.menu[0].price === v.menu[0].price + 1, 'after a change everything comes'); must(await pc.sync());
  await cold(); must(await on.get('/api/state')); const first = await bytes(async () => { await cold(); v = must(await on.get('/api/state')); }); ok(first < raw / 4, `the first look after a restart takes ${Math.round(first / 1024)} KB instead of ${Math.round(raw / 1024)} KB`); ok(v.orders.length > 5 && v.menu.length > 5, 'and shows everything');
  /* the pack is old, wrong or broken */
  const m = v.menu[5]; must(await on.del('/api/menu/' + m.id)); await sql("UPDATE mp_packs SET rev = rev"); await cold(); v = must(await on.get('/api/state')); ok(!v.menu.some(x => x.id === m.id), 'what was deleted after the pack does not come back');
  await sql("DELETE FROM mp_records WHERE restaurant_id = 'choros' AND kind = 'expenses' AND key = (SELECT min(key) FROM mp_records WHERE restaurant_id = 'choros' AND kind = 'expenses')"); await cold(); const want = Number((await sql("SELECT count(*) n FROM mp_records WHERE restaurant_id = 'choros' AND kind = 'expenses'"))[0].n);
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg'); ok((await s.open('choros').read()).expenses.length === want, 'a pack that does not add up is not used'); await s.close();
  await sql("UPDATE mp_packs SET data = 'x'"); ok((await s.open('choros').read()).expenses.length === want, 'nor a broken one'); await s.close(); delete process.env.DATABASE_URL; cloud.said = cloud.said.replace(/The packed records.*\n/g, '');
  must(await pc.sync()); await cold(); await sell(); const one = await bytes(async () => { must(await pc.sync()); }); ok(one < 40000, `a sale sent after a restart takes ${Math.round(one / 1024)} KB, without reading the whole restaurant`);
  const none = await bytes(async () => { for (let i = 0; i < 10; i++) must(await pc.sync()); }); ok(none / 10 < 4000, `a call with nothing new takes ${(none / 10240).toFixed(1)} KB`);
  const u = (await sql('SELECT month, seconds FROM mp_usage'))[0]; ok(u && u.month === new Date().toISOString().slice(0, 7) && u.seconds >= 330 && u.seconds < 1500, `the hours are counted: ${Math.round(u.seconds)} seconds until now`);
  let shut = 0; for (const t of ['mp_options', 'mp_usage']) try { await sql(`SET ROLE megapos_app; SELECT * FROM ${t}`); } catch { shut++; } const packs = await sql("BEGIN; SET LOCAL ROLE megapos_app; SET LOCAL megapos.restaurant = 'nodi-kitchen'; SELECT 1").then(() => 0); const c = new Client({ connectionString: url('main', 'postgres') }); await c.connect(); await c.query("BEGIN; SET LOCAL ROLE megapos_app; SET LOCAL megapos.restaurant = 'nodi-kitchen'"); const n = (await c.query("SELECT count(*)::int n FROM mp_packs WHERE restaurant_id = 'choros'")).rows[0].n; await c.end(); ok(shut === 2 && n === 0 && !packs, 'a restaurant cannot read the settings, nor the pack of another one');
}

/* ---------- copies outside ---------- */
/* a small store that checks signatures by the rules of Amazon, written separately from outside.js */
async function bucket() {
  const port = await freePort(), b = { port, files: {}, bad: 0 }, H = (k, d) => crypto.createHmac('sha256', k).update(d).digest(), S = d => crypto.createHash('sha256').update(d).digest('hex');
  http.createServer((q, s) => { const l = []; q.on('data', d => l.push(d)); q.on('end', () => {
    const body = Buffer.concat(l), m = String(q.headers.authorization).match(/^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/); if (!m || m[1] !== 'KEYID') { b.bad++; s.writeHead(403); return s.end('no'); }
    const canon = q.method + '\n' + q.url + '\n\n' + m[4].split(';').map(h => h + ':' + q.headers[h].trim() + '\n').join('') + '\n' + m[4] + '\n' + q.headers['x-amz-content-sha256'], scope = `${m[2]}/${m[3]}/s3/aws4_request`, sts = 'AWS4-HMAC-SHA256\n' + q.headers['x-amz-date'] + '\n' + scope + '\n' + S(canon);
    const want = H(H(H(H(H('AWS4SECRET', m[2]), m[3]), 's3'), 'aws4_request'), sts).toString('hex'); if (want !== m[5] || S(body) !== q.headers['x-amz-content-sha256']) { b.bad++; s.writeHead(403); return s.end('signature'); }
    b.files[q.url] = body; s.writeHead(200); s.end(); }); }).listen(port, '127.0.0.1'); return b;
}
const manage = (args, db) => { try { return { out: execFileSync(process.execPath, ['manage.js', ...args], { cwd: __dirname, env: { ...process.env, DATABASE_URL: url(db) }, stdio: ['ignore', 'pipe', 'pipe'] }).toString(), ok: true }; } catch (e) { return { out: String(e.stderr), ok: false }; } };
async function copies() {
  console.log('Copies outside the database');
  must(await pc.sync()); const dir = path.join(ROOT, 'copies'), a = manage(['copy-to', dir], 'main'), file = path.join(dir, fs.readdirSync(dir)[0]); ok(a.ok && /^megapos-copy-\d{4}-\d\d-\d\d\.gz$/.test(path.basename(file)) && fs.readdirSync(dir).length === 1, 'one file holds everything');
  const http_ = await fetch(url_(PORT) + K + '/database/copy', { headers: { cookie: Object.entries(boss.jar).filter(([k]) => k.endsWith('_' + PORT)).map(([k, c]) => k + '=' + c.v).join('; ') } }), got = Buffer.from(await http_.arrayBuffer()), lines = zlib.gunzipSync(got).toString().trim().split('\n'); ok(http_.status === 200 && /attachment; filename="megapos-copy-/.test(http_.headers.get('content-disposition')) && lines[lines.length - 1].startsWith('end\t'), 'the console downloads the same file'); await sleep(300);
  ok(must(await boss.get(K + '/database')).copy.where === 'download' && !lines.some(l => /^mp_(team_sessions|org_sessions|team_codes|link_codes|packs)\t/.test(l)), 'the console knows when, and open sign-ins are not in it');
  const no = manage(['copy-back', file], 'main'); ok(!no.ok && /already has restaurants/.test(no.out), 'it is never put over existing restaurants');
  for (const n of ['second', 'third']) await sql(`CREATE DATABASE ${n} OWNER neon`, [], 'postgres');
  const half = path.join(ROOT, 'half.gz'); fs.writeFileSync(half, fs.readFileSync(file).subarray(0, 60000)); const h = manage(['copy-back', half], 'second'); ok(!h.ok && /damaged/.test(h.out) && !(await sql('SELECT 1 FROM mp_restaurants', [], 'second')).length, 'a damaged file changes nothing');
  const cut = path.join(ROOT, 'cut.gz'); fs.writeFileSync(cut, zlib.gzipSync(zlib.gunzipSync(fs.readFileSync(file)).toString().split('\n').slice(0, -300).join('\n') + '\n')); ok(!manage(['copy-back', cut], 'second').ok && !(await sql('SELECT 1 FROM mp_restaurants', [], 'second')).length, 'nor one that ends too early');
  const sum = "SELECT md5(string_agg(restaurant_id||kind||key||pos||rev||coalesce(src,'')||at||data::text, '|' ORDER BY restaurant_id, kind, key)) m, count(*) n FROM mp_records", other = "SELECT md5(string_agg(t::text, '|' ORDER BY id)) m FROM", back = manage(['copy-back', file], 'second');
  const same_ = async t => (await sql(`${other} ${t} t`))[0].m === (await sql(`${other} ${t} t`, [], 'second'))[0].m; ok(back.ok && JSON.stringify(await sql(sum)) === JSON.stringify(await sql(sum, [], 'second')), 'put into an empty database, every record is the same, letter for letter'); ok(await same_('mp_restaurants') && await same_('mp_team'), 'also the restaurants and the team');
  ok((await sql("INSERT INTO mp_team_log (who, text) VALUES ('x', 'y') RETURNING id", [], 'second'))[0].id > 0, 'and new lines can be added');

  /* the database is lost: everything sold since the copy is only on the main computer */
  console.log('The database goes back to an earlier day');
  const s = await pc.state(), gone = s.menu[2], sold = await sell(), open = await sell(pc, false); must(await pc.b.patch('/api/menu/' + s.menu[0].id, { price: 777 })); must(await pc.b.del('/api/menu/' + gone.id)); must(await pc.sync()); must(await pc.sync()); const notes = pc.db().activity.length, bills = pc.db().orders.length;
  await cold('second'); ok((await sql("SELECT 1 FROM mp_records WHERE key = $1", [sold], 'second')).length === 0, 'the older database does not know the last bill'); must(await pc.sync()); await sleep(200); must(await pc.sync());
  const eq = async db => { const l = pc.db(), A = new Map(), bad = []; for (const [k, m] of flatten(l)) for (const r of m.values()) if (travels(k, r.key)) A.set(k + '/' + r.key, r.text); const B = await sql("SELECT kind, key, data::text AS text FROM mp_records WHERE restaurant_id = 'choros'", [], db); for (const r of B) if (travels(r.kind, r.key)) { if (A.get(r.kind + '/' + r.key) !== r.text) bad.push(r.kind + '/' + r.key); A.delete(r.kind + '/' + r.key); } return [...bad, ...A.keys()]; };
  let bad = await eq('second'); ok(!bad.length, 'the main computer notices, and both sides are the same again', bad.slice(0, 5)); ok((await row('orders', sold, 'choros', 'second')).status === 'paid' && (await row('orders', open, 'choros', 'second')).status !== 'paid' && (await row('menu', s.menu[0].id, 'choros', 'second')).price === 777, 'with the last bills and prices from the restaurant');
  ok(!(await row('menu', gone.id, 'choros', 'second')) && !pc.db().menu.some(x => x.id === gone.id), 'what was deleted since then stays deleted'); ok(pc.db().orders.length === bills && pc.db().activity.length === notes, 'nothing is doubled, and Activity is not filled with notes');
  /* the same, but the older database was used for a while and its count is already higher */
  await sql("UPDATE mp_restaurants SET rev = rev + 5000 WHERE id = 'choros'; UPDATE mp_records SET data = to_json(1) WHERE restaurant_id = 'choros' AND kind = 'settings' AND key = 'seq'; UPDATE mp_links SET seen_at = now() - interval '3 hours'", undefined, 'second'); await sql("DELETE FROM mp_records WHERE kind = 'orders' AND key = $1", [sold], 'second'); must(await pc.sync()); must(await pc.sync()); bad = await eq('second');
  ok(!bad.length && (await row('orders', sold, 'choros', 'second')).status === 'paid', 'it is also noticed when the count alone does not show it', bad.slice(0, 5)); ok(+(await row('settings', 'seq', 'choros', 'second')) === pc.db().settings.seq && pc.db().settings.seq > 1, 'a bill number is never used twice');

  console.log('A copy every night');
  const no1 = await browser(PORT).get('/api/cron/copy'); const b = await bucket(); extra = { CRON_SECRET: 'night-secret-1', MEGAPOS_COPY_URL: `http://127.0.0.1:${b.port}/mega`, MEGAPOS_COPY_KEY: 'KEYID', MEGAPOS_COPY_SECRET: 'SECRET' }; await cold('second');
  const cron = k => browser(PORT).call('/api/cron/copy', 'GET', undefined, k ? { authorization: 'Bearer ' + k } : {}); ok(no1.code === 403 && (await cron()).code === 403 && (await cron('wrong')).code === 403 && !Object.keys(b.files).length, 'nobody else can start it');
  const r = await cron('night-secret-1'), names = Object.keys(b.files); ok(r.code === 200 && names.length === 2 && /^\/mega\/day-\d\d\.gz$/.test(names[0]) && /^\/mega\/month-\d{4}-\d\d\.gz$/.test(names[1]) && !b.bad, 'at night a signed copy goes to the outside store'); const f2 = path.join(ROOT, 'r2.gz'); fs.writeFileSync(f2, b.files[names[0]]); ok(manage(['copy-back', f2], 'third').ok && (await sql('SELECT count(*)::int n FROM mp_restaurants', [], 'third'))[0].n === 2, 'and it can be put back');
  boss = await member2('second'); const d = must(await boss.get(K + '/database')); ok(d.store && d.copy.where === 'store', 'the console shows it'); ok((await boss.post(K + '/database/copy')).code === 200, 'or sends one with a button');
  extra = { ...extra, MEGAPOS_COPY_SECRET: 'WRONG' }; await cold('second'); boss = await member2('second'); const w = await boss.post(K + '/database/copy'); ok(w.code === 502 && /refused/.test(w.body.error), 'a wrong key is said clearly'); cloud.said = cloud.said.replace(/Copy outside:.*\n/g, '').replace(/API error.*[\s\S]*?refused[\s\S]*?(\n\s+at .*)+\n?/g, ''); extra = {}; await cold('main'); boss = await member('admin', PORT);
}
async function member2(db) { const t = crypto.randomBytes(32).toString('base64url'); await sql("INSERT INTO mp_team_sessions (h, member_id, until) VALUES ($1, 't_admin', now() + interval '2 hours')", [sha(t)], db); const b = browser(PORT); b.jar['mp_team_' + PORT] = { v: t, path: K }; return b; }

/* ---------- on screen ---------- */
async function screens() {
  let chromium; try { ({ chromium } = require('playwright')); } catch { return console.log('Playwright is not installed: screens skipped'); }
  console.log('Screens'); const b = await chromium.launch(), bad = [], wide = []; must(await pc.sync());
  const page = async (w, h, who, t) => { const c = await b.newContext({ viewport: { width: w, height: h } }); await c.addCookies(Object.entries(who.jar).map(([name, v]) => ({ name, value: v.v, domain: 'localhost', path: v.path }))); const p = await c.newPage(); if (t) await p.clock.install(); p.on('pageerror', e => bad.push(e.message)); return p; };
  const look = async (p, n) => { await p.waitForTimeout(200); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(n); if (SHOT) await p.screenshot({ path: path.join(SHOT, n + '.png'), fullPage: true }); };
  try {
    on = browser(PORT); must(await on.post('/api/auth/login', OWN)); const here = `http://localhost:${PORT}/`;
    for (const [n, w, h] of [['d', 1280, 900], ['t', 834, 1100], ['p', 390, 844]]) {
      const m = await page(w, h, boss); await m.goto(here + 'console#/database'); await m.waitForSelector('.big'); await look(m, n + '-db'); if (n === 'd') {
        await m.click('.opt:has-text("Paid")'); await m.waitForSelector('#ask-yes'); await look(m, 'd-db-ask'); await m.click('text=Cancel'); await m.selectOption('#d-every', '30'); await m.waitForFunction(() => /Main computers follow/.test(document.querySelector('#toast').textContent)); ok(must(await boss.get(K + '/database')).every === 30, 'the console changes how often'); await m.click('[aria-label="Rest at night"]'); await m.waitForSelector('#d-from'); await m.selectOption('#d-from', '1'); await m.waitForTimeout(500); ok(String(must(await boss.get(K + '/database')).night) === '1,8', 'and the hours of the night'); must(await boss.patch(K + '/database', { every: 10 })); must(await boss.patch(K + '/database', { night: false }));
        const [dl] = await Promise.all([m.waitForEvent('download'), (async () => { await m.click('text=Download a copy'); await m.click('#ask-yes'); })()]); ok(/^megapos-copy-.*\.gz$/.test(dl.suggestedFilename()) && fs.statSync(await dl.path()).size > 50000, 'a copy is downloaded with a button');
      } await m.context().close();
      const c = await page(w, h, on); await c.goto(here + '#/admin'); await c.waitForSelector('.pcbar'); if (n === 'd') ok(/sends every 10 minutes/.test(await c.textContent('.pcbar')), 'online a bar says how often sales arrive'); await look(c, n + '-online'); await c.context().close();
      const p = await page(w, h, pc.b); await p.goto(`http://localhost:${pc.port}/#/admin/internet`); await p.waitForSelector('.lk-kv'); if (n === 'd') ok(await p.$('.lk-qr svg') || !(await p.$('.lk-addr')), 'tablets can scan the address'); await look(p, n + '-net'); await p.context().close();
    }
    /* a page nobody touches */
    const q = await page(1280, 860, on, true); await q.goto(here + '#/admin'); await q.waitForSelector('.pcbar'); let asked = 0; q.on('request', r => { if (/\/api\/state/.test(r.url())) asked++; });
    const pass_ = async n => { for (let i = 0; i < n * 6; i++) { await q.clock.runFor(10000); await sleep(40); } }; await pass_(4); const busy = asked; ok(busy >= 6 && busy <= 9, `an open page asks every 30 seconds (${busy} times in 4 minutes)`); await pass_(2); ok(await q.isVisible('#resting'), 'after 5 minutes without a touch it pauses'); await look(q, 'd-paused'); const at = asked; await pass_(8); ok(asked === at, 'and asks nothing any more'); await q.mouse.move(300, 300); await sleep(600); ok(asked === at + 1 && !await q.isVisible('#resting'), 'any touch wakes it at once');
    await q.context().close();
  } finally { await b.close(); }
  ok(!wide.length, 'no screen is wider than the desktop, tablet or phone' + (wide.length ? ' [' + wide.join() + ']' : '')); ok(!bad.length, 'no errors on any page' + (bad.length ? ' [' + [...new Set(bad)].slice(0, 4).join(' | ') + ']' : ''));
}

(async () => {
  let fatal; const stop = setTimeout(() => { console.log('TOO SLOW'); process.exit(3); }, 560000);
  try {
    PGPORT = await freePort(); pg = new Embedded({ databaseDir: path.join(ROOT, 'pg'), user: 'postgres', password: 'x', port: PGPORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog() {}, onError() {} });
    rules(); await pg.initialise(); await pg.start();
    await sql("CREATE ROLE neon LOGIN PASSWORD 'x' CREATEROLE BYPASSRLS", [], 'postgres'); await sql('CREATE DATABASE main OWNER neon', [], 'postgres');
    const all = { linking, rhythm, traffic, copies, screens }, only = (process.env.ONLY || '').split(',').filter(Boolean);
    for (const [n, f] of Object.entries(all)) if (!only.length || n === 'linking' || only.includes(n)) await f();
    ok(!cloud.said, 'MegaPOS online had no errors' + (cloud.said ? ': ' + cloud.said.slice(0, 900) : ''));
  } catch (e) { fatal = e; }
  web.forEach(c => c.kill()); if (pg) await pg.stop().catch(() => {});
  await sleep(300); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  if (fatal) { fail++; console.log('  ✗ FATAL ' + (fatal.stack || fatal) + '\n' + (cloud ? cloud.said.slice(0, 1500) : '') + '\n' + (pc ? pc.said.slice(-1500) : '')); }
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); clearTimeout(stop); process.exit(fail ? 1 : 0);
})();
