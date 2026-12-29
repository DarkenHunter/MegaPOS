/* MegaPOS v0.2-b phase 4 — the main computer: syncing, no internet, the lock, unlock codes, moving to another computer, updates.
   Self-contained: starts a private, temporary Postgres, MegaPOS online, main computers with their own folders, and a
   "bad internet" in between that refuses, cuts and forgets answers. It never uses DATABASE_URL or pos-app/data.
   It signs in by itself:  node test_v04.js
   Needs once:  npm install --no-save embedded-postgres     (without it these checks are skipped) */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execFileSync } = require('child_process');
let Embedded; try { Embedded = require('embedded-postgres'); Embedded = Embedded.default || Embedded; } catch { console.log('embedded-postgres is not installed: main computer checks skipped\n\nRESULT: 0 pass, 0 fail'); process.exit(0); }
const { Client } = require('pg');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_DATA_DIR', 'MEGAPOS_OWNER_CODE', 'MEGAPOS_TEAM_CODE', 'MEGAPOS_MUST_LINK', 'MEGAPOS_CLOUD', 'MEGAPOS_APP', 'MEGAPOS_ROOT']) delete process.env[k];
process.env.MEGAPOS_NEON = 'paid'; // everything is sent at once; the day and night cycle has its own checks in test_v07.js
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)), SHOT = process.env.MEGAPOS_SHOT_DIR;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v04-'));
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
const { flatten, travels, merge } = require('./rows');
const url_ = p => `http://127.0.0.1:${p}`;
const free = s => s.tables.find(t => t.status === 'free').id, simple = s => s.menu.find(m => m.available && !(m.opts || []).length && !(m.components || []).length);

/* ---------- the internet between a restaurant and the cloud ---------- */
/* mode: ok | cut (nothing gets through) | lost (it arrives, but the answer does not) | mad (any of these, by chance) */
async function internet(to) {
  const port = await freePort(), net_ = { mode: 'ok', port, seen: 0, bytes: 0, log: [] };
  http.createServer((q, s) => {
    const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => {
      const m = net_.mode === 'mad' ? ['ok', 'ok', 'cut', 'lost', 'half'][Math.floor(Math.random() * 5)] : net_.mode, body = Buffer.concat(parts); net_.seen++; net_.bytes += body.length;
      if (m === 'cut') return s.destroy();
      const r = http.request({ host: '127.0.0.1', port: to, path: q.url, method: q.method, headers: q.headers }, a => { const out = []; a.on('data', d => out.push(d)); a.on('end', () => { const b = Buffer.concat(out); if (m === 'lost') return s.destroy(); s.writeHead(a.statusCode, a.headers); if (m === 'half') { s.write(b.subarray(0, b.length >> 1)); return setTimeout(() => s.destroy(), 5); } s.end(b); }); });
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

/* ---------- 1 ---------- */
async function linking() {
  console.log('Connecting the main computer');
  process.env.DATABASE_URL = url('main'); const s = require('./store-pg'); await s.setup(true); await s.createRestaurant({ name: 'Choros' }); await s.createRestaurant({ name: 'Nodi Kitchen' }); await s.close(); delete process.env.DATABASE_URL;
  /* back to version 2 */
  await sql('DROP TABLE mp_org_people, mp_org_codes, mp_org_sessions, mp_org_visits, mp_org_log CASCADE'); await sql('DROP POLICY own ON mp_org_restaurants'); await sql('DROP POLICY own ON mp_organisations'); await sql('ALTER TABLE mp_org_restaurants DROP show'); await sql('ALTER TABLE mp_organisations DROP deleted_at');
  await sql('DROP TABLE mp_links, mp_link_codes, mp_emergency CASCADE'); await sql('ALTER TABLE mp_records DROP src, DROP at'); await sql('DELETE FROM mp_schema WHERE v > 2');
  const all = "SELECT md5(string_agg(restaurant_id||kind||key||pos||rev||data::text, '|' ORDER BY restaurant_id, kind, key)) m FROM mp_records", before = (await sql(all))[0].m;
  cloud = await serve({ MEGAPOS_OWNER_CODE: 'TEST-OWNER-CODE' }); PORT = cloud.port; const b = browser(); await b.get('/api/auth');
  ok((await sql('SELECT max(v)::int v FROM mp_schema'))[0].v === 5 && (await sql(all))[0].m === before, 'an older database is updated, with every record unchanged');
  WEB = browser(PORT); must(await WEB.post('/api/auth/setup', { ...OWN, code: 'TEST-OWNER-CODE' })); on = WEB;
  await sql("INSERT INTO mp_features (id, stage) VALUES ('takeaway', 'everyone')");
  wire = await internet(PORT); pc = await computer('pc1');
  const code = must(await on.post('/api/link/code')).code, at = url_(wire.port);
  ok((await browser(pc.port).post('/api/link/connect', { url: at, code: 'AAAA-BBBB-CCCC' })).code === 403, 'a wrong code is refused');
  ok((await browser(pc.port).call('/api/link/connect', 'POST', { url: at, code }, { host: '192.168.0.9:' + pc.port })).code === 401, 'a new computer can only be connected by someone sitting at it');
  const look = must(await pc.b.post('/api/link/connect', { url: at, code, look: true })); ok(look.restaurant === 'Choros' && look.orders > 100, 'the code shows which restaurant it is for, before anything happens');
  ok((await pc.b.call('/api/link/connect', 'POST', { url: at, code }, { 'x-confirm': '' })).code === 428, 'connecting needs the second question');
  const r = must(await pc.b.post('/api/link/connect', { url: at, code, name: 'Counter PC' })); ok(!r.first && r.restaurant === 'Choros', 'the computer is connected and has everything');
  ok((await pc.b.post('/api/link/connect', { url: at, code })).code === 401, 'after that nobody can connect it without signing in');
  must(await pc.b.post('/api/auth/login', OWN)); ok((await pc.b.post('/api/link/connect', { url: at, code })).code === 403, 'a code works only once');
  await equal(pc, 'choros', 'both sides have the same records, letter for letter');
  ok(fs.readdirSync(path.join(pc.dir, 'backups')).some(f => /-link\./.test(f)) && (await sql("SELECT 1 FROM mp_backups WHERE restaurant_id = 'choros' AND id LIKE '%-link'")).length === 1, 'both sides made a backup first');
  const st = must(await on.get('/api/state')); ok(st.meta.link && st.meta.link.name === 'Counter PC' && !st.me.perms.includes('bills.pay') && !st.me.perms.includes('orders.take') && st.me.perms.includes('menu.price'), 'online the owner sees the main computer, and orders and payment are off there');
  const no = await on.post('/api/orders', { tableId: free(st), waiter: 'Karim' }); ok(no.code === 409 && /main computer/.test(no.body.error), 'online a new order is refused with the reason');
}
/* one order from start to payment at the restaurant. Returns its id */
async function sell(p = pc, pay = true) {
  const s = await p.state(), o = must(await p.b.post('/api/orders', { tableId: free(s), guests: 2, waiter: 'Karim' })), m = simple(s);
  must(await p.b.post(`/api/orders/${o.id}/items`, { menuId: m.id, qty: 2, sel: [] })); must(await p.b.post(`/api/orders/${o.id}/send`));
  if (pay) must(await p.b.post(`/api/orders/${o.id}/pay`, { method: 'cash', amount: 100000 })); return o.id;
}
/* pays everything that is still open, so there are free tables */
const clear = async p => { for (const o of p.db().orders.filter(x => x.status !== 'paid')) await p.b.post(`/api/orders/${o.id}/pay`, { method: 'cash', amount: 1e6 }); };
const row = async (kind, key, rid = 'choros') => { const r = (await sql('SELECT data FROM mp_records WHERE restaurant_id = $1 AND kind = $2 AND key = $3', [rid, kind, key]))[0]; return r && r.data; };

async function both() {
  console.log('Changes on both sides');
  const id = await sell(); await sleep(3500); const o = await row('orders', id); ok(o && o.status === 'paid', 'a paid bill reaches the cloud by itself within seconds');
  const s = await pc.state(), [a, b, c, d] = s.menu;
  must(await on.patch('/api/menu/' + a.id, { price: a.price + 25 })); must(await pc.sync()); ok(pc.db().menu.find(m => m.id === a.id).price === a.price + 25, 'a price changed online arrives at the restaurant');
  ok(pc.db().activity.some(x => x.text.includes(a.name)) && (await row('settings', 'seq')) === pc.db().settings.seq, 'with its line in Activity, and the bill number is the same on both sides');
  const seen = wire.bytes; for (let i = 0; i < 5; i++) must(await pc.sync()); ok(wire.bytes - seen < 1500, 'nothing new costs almost nothing');

  wire.mode = 'cut'; ok((await pc.sync()).code === 503, 'without internet it says so');
  must(await pc.b.patch('/api/menu/' + b.id, { price: 111 })); must(await on.patch('/api/menu/' + b.id, { name: 'New name' })); // different fields
  must(await pc.b.patch('/api/menu/' + c.id, { price: 222 })); await pc.sync(); await sleep(1100); must(await on.patch('/api/menu/' + c.id, { price: 333 })); // the same field, online later
  must(await on.patch('/api/menu/' + d.id, { price: 444 })); await sleep(1100); must(await pc.b.patch('/api/menu/' + d.id, { price: 555 })); await pc.sync(); // the same field, here later
  const e = s.menu[4], f = s.menu[5]; must(await pc.b.del('/api/menu/' + e.id)); must(await on.patch('/api/menu/' + e.id, { price: 777 })); must(await on.del('/api/menu/' + f.id)); // deleted here, changed there · deleted there
  const x1 = must(await pc.b.post('/api/expenses', { amount: 501, details: 'Here' })), x2 = must(await on.post('/api/expenses', { amount: 502, details: 'There' })), kept = await sell();
  must(await on.post('/api/categories', { op: 'create', type: 'menu', name: 'Online cat', color: '#123456' })); must(await pc.b.post('/api/categories', { op: 'create', type: 'menu', name: 'Local cat', color: '#654321' }));
  await pc.sync(); const v = await pc.state(); ok(v.meta.link.off && v.meta.link.waiting >= 6, `the restaurant sees that it is offline, with ${v.meta.link.waiting} changes waiting`); const w = must(await on.get('/api/state')); ok(w.meta.link.waiting >= 5, 'and online the changes made there are shown as waiting');
  wire.mode = 'ok'; await equal(pc, 'choros', 'back online both sides are the same again');
  const m = Object.fromEntries(pc.db().menu.map(x => [x.id, x])); ok(m[b.id].price === 111 && m[b.id].name === 'New name', 'two different details of one item: both changes stay');
  ok(m[c.id].price === 333 && m[d.id].price === 555, 'the same price changed twice: the later change is used'); const t = pc.db().activity.filter(x => /at the restaurant and online/.test(x.text)); ok(t.some(x => x.from === '222') && t.some(x => x.from === '444'), 'and the other price is written in Activity');
  ok(m[e.id] && m[e.id].price === 777 && !m[f.id], 'deleted on one side and changed on the other: it stays. Only deleted: it goes'); const ex = pc.db().expenses.map(x => x.id); ok(ex.includes(x1.id) && ex.includes(x2.id) && (await row('orders', kept)).status === 'paid', 'expenses of both sides and the bills are all there');
  const cats = pc.db().cats.map(x => x[0]); ok(cats.includes('Online cat') && cats.includes('Local cat'), 'and so are both new categories');

  /* salaries: both sides may make the page of a new month */
  wire.mode = 'cut'; const emp = pc.db().slEmployees[0].id; must(await on.get('/api/staff/payroll?period=2027-03')); must(await pc.b.get('/api/staff/payroll?period=2027-03'));
  const day = '2027-03-04', cell = { employeeId: emp, date: day, preset: 'morning' }; await on.post('/api/staff/schedule/cell', cell); await pc.b.post('/api/staff/schedule/cell', cell); wire.mode = 'ok'; await equal(pc, 'choros', 'staff changes on both sides come together');
  const twice = (l, k) => { const x = l.map(k); return x.length !== new Set(x).size; }; ok(!twice(pc.db().slPayroll, r => r.employeeId + r.period) && !twice(pc.db().slShifts, r => r.employeeId + r.date), 'nobody has two salaries for one month or two shifts on one day');
}

/* ---------- 3: anything can go wrong at any moment ---------- */
/* only numbers made by this test; the sample data itself uses a few numbers twice */
const twiceNo = db => { const l = db.orders.map(o => o.no).filter(n => n > START); return l.length - new Set(l).size; };
let START = 0;
async function chaos() {
  console.log('Internet and power fail at random moments'); START = pc.db().settings.seq;
  const made = new Set(), paid = new Set(), spent = new Set(), online = new Set(), R = n => Math.floor(Math.random() * n), pick = l => l[R(l.length)]; let kills = 0, errors = 0;
  const run = [setInterval(() => {}, 1e6)]; wire.mode = 'mad';
  for (let i = 0; i < 90; i++) {
    if (i % 30 === 29) { wire.mode = 'cut'; } else if (i % 30 === 5) wire.mode = 'mad';
    const what = R(10);
    try {
      if (what < 4) { const s = await pc.state(); if (s.tables.some(t => t.status === 'free')) { const o = must(await pc.b.post('/api/orders', { tableId: free(s), waiter: 'Karim' })); made.add(o.id); must(await pc.b.post(`/api/orders/${o.id}/items`, { menuId: simple(s).id, qty: 1 + R(3), sel: [] })); if (R(3)) { must(await pc.b.post(`/api/orders/${o.id}/send`)); must(await pc.b.post(`/api/orders/${o.id}/pay`, { method: 'cash', amount: 1e5 })); paid.add(o.id); } } }
      else if (what < 5) spent.add(must(await pc.b.post('/api/expenses', { amount: 1 + R(900), details: 'pc ' + i })).id);
      else if (what < 6) online.add(must(await on.post('/api/expenses', { amount: 1 + R(900), details: 'web ' + i })).id);
      else if (what < 7) { const m = pick(must(await on.get('/api/state')).menu); await on.patch('/api/menu/' + m.id, { price: 100 + R(900) }); }
      else if (what < 8) { const m = pick((await pc.state()).menu); await pc.b.patch('/api/menu/' + m.id, { price: 100 + R(900), desc: 'd' + i }); }
      else if (what < 9) pc.sync().catch(() => {}); // not waited for: something else happens in the middle
      else { pc.sync().catch(() => {}); await sleep(R(60)); await pc.kill(); kills++; await pc.start(); }
    } catch (e) { errors++; if (pc.child.exitCode !== null || pc.child.signalCode) await pc.start(); }
  }
  clearInterval(run[0]); wire.mode = 'ok'; await equal(pc, 'choros', `after 90 random steps, ${kills} power cuts and bad internet, both sides are the same (${made.size} orders, ${paid.size} paid)`);
  const db = pc.db(), n = (l, id) => l.filter(x => x.id === id).length, web_ = (await cloudDb('choros')).filter(r => r.kind === 'orders').map(r => JSON.parse(r.text));
  ok(!errors, 'no step at the restaurant failed because of the internet' + (errors ? ` [${errors}]` : '')); ok([...made].every(id => n(db.orders, id) === 1 && n(web_, id) === 1) && [...paid].every(id => web_.find(o => o.id === id).status === 'paid'), 'every order is there exactly once, and paid bills are paid');
  ok([...spent, ...online].every(id => n(db.expenses, id) === 1), 'every expense of both sides is there exactly once'); ok(!twiceNo(db), 'no bill number is used twice');
}

/* ---------- 4: the file of the main computer is lost or old ---------- */
async function repair() {
  console.log('When the records on the main computer are damaged'); await clear(pc);
  const old = fs.readFileSync(path.join(pc.dir, 'db.json')), a = await sell(), item = (await pc.state()).menu[7]; must(await pc.b.patch('/api/menu/' + item.id, { price: 919 })); must(await pc.b.del('/api/menu/' + pc.db().menu[9].id)); const gone = pc.db().trash[0].data.row.id; await equal(pc, 'choros', 'a bill, a price and a delete are sent');
  await pc.kill(); fs.writeFileSync(path.join(pc.dir, 'db.json'), old); wire.mode = 'cut'; await pc.start(); const b = await sell(); wire.mode = 'ok';
  await equal(pc, 'choros', 'an older copy of the file is put in place: both sides are the same again'); const db = pc.db(); ok(db.orders.some(o => o.id === a && o.status === 'paid') && db.menu.find(m => m.id === item.id).price === 919, 'the newer bill and price came back from the cloud');
  ok(db.orders.some(o => o.id === b) && (await row('orders', b)) && !db.menu.some(m => m.id === gone), 'the bill made in between is kept, and the deleted item stays deleted'); ok(twiceNo(db) <= 1, 'at most the bill made in between has a number that was used before');
  await pc.kill(); for (const f of ['sync.json', 'sync.json.prev']) fs.rmSync(path.join(pc.dir, f), { force: true }); await pc.start(); const n = pc.db().orders.length; const c = await sell(); await equal(pc, 'choros', 'the list of what was sent is lost: everything is compared again'); ok(pc.db().orders.length === n + 1 && !!(await row('orders', c)), 'and nothing is lost or doubled');
  const s = must(await pc.b.get('/api/recovery')).backups; ok(s.length > 1, 'backups were made on the way');
}

/* ---------- 5: 3 days, 5 days, codes ---------- */
const DAY = 86400000, shift = async (days, run = 0) => { await pc.kill(); const c = pc.file('offline'); c.wall = Date.now() - days * DAY; c.run = run * DAY; pc.file('offline', c); await pc.start(); };
async function lock() {
  console.log('Without internet for days');
  wire.mode = 'cut'; await clear(pc); const open = await sell(pc, false); await shift(2.9); let v = (await pc.state()).meta.link; ok(v.level !== 'warn' && v.level !== 'lock', 'almost 3 days: only the Offline label');
  await shift(3.1); v = (await pc.state()).meta.link; ok(v.level === 'warn' && v.left > 1.8 * DAY && v.left < 2 * DAY, 'after 3 days: a warning, 2 days left'); must(await pc.b.post('/api/orders', { tableId: free(await pc.state()), waiter: 'Karim' }));
  await shift(5.01); v = (await pc.state()).meta.link; const s = await pc.state(), r = await pc.b.post('/api/orders', { tableId: free(s), waiter: 'Karim' }); ok(v.level === 'lock' && r.code === 423 && /^\d{8}$/.test(v.number), 'after 5 days: locked, no new orders');
  must(await pc.b.post(`/api/orders/${open}/pay`, { method: 'cash', amount: 1e5 })); must(await pc.b.get('/api/summary')); ok(true, 'the open bill can be paid, and records can be seen');
  await shift(-3, 5.1); ok((await pc.state()).meta.link.level === 'lock', 'setting the clock of the computer back does not open it');
  const T = require('./store-common'), key = pc.file('link').secret, num = (await pc.state()).meta.link.number;
  for (let i = 0; i < 5; i++) await pc.b.post('/api/link/unlock', { code: '1234567' + i }); ok((await pc.b.post('/api/link/unlock', { code: T.unlockAnswer(key, num) })).code === 429, 'wrong codes have to wait'); await pc.kill(); const c = pc.file('offline'); delete c.until; pc.file('offline', c); await pc.start();
  const u = must(await pc.b.post('/api/link/unlock', { code: T.unlockAnswer(key, num) })); v = (await pc.state()).meta.link; ok(u.days === 3 && v.level === 'warn' && v.left > 2.9 * DAY, 'the unlock code gives 3 more days'); await sell();
  await shift(8.5); const v2 = (await pc.state()).meta.link; ok(v2.level === 'lock' && v2.number !== num && (await pc.b.post('/api/link/unlock', { code: T.unlockAnswer(key, num) })).code === 403, 'then it locks again, and the same code does not work twice');
  /* the emergency code, made while the restaurant has no internet */
  const team = require('crypto').randomBytes(4).toString('hex'); process.env.DATABASE_URL = url('main'); const code = JSON.parse(execFileSync(process.execPath, ['-e', "require('./sync-cloud').emergency('Test').then(c=>{console.log(JSON.stringify(c));process.exit()})"], { cwd: __dirname, env: { ...process.env } }).toString()); delete process.env.DATABASE_URL;
  await pc.kill(); const st = pc.file('sync'), was = st.meta.paid_until; st.meta = { ...st.meta, status: 'active', paid_until: plan.addDays(core.dayKey(), -30) }; pc.file('sync', st); await pc.start(); ok((await pc.b.post('/api/link/unlock', { code })).code === 402, 'the emergency code needs a subscription' + (team ? '' : ''));
  const ended = await pc.b.post('/api/orders', { tableId: free(await pc.state()), waiter: 'Karim' }); ok([402, 423].includes(ended.code), 'an ended subscription also stops new orders without internet'); await pc.kill(); st.meta.paid_until = was; pc.file('sync', st); await pc.start();
  const g = must(await pc.b.post('/api/link/unlock', { code: code.toLowerCase().replace(/-/g, ' ') })); v = (await pc.state()).meta.link; ok(g.days === 5 && v.level === 'warn' && v.left > 4.9 * DAY, 'the emergency code gives 5 more days, however it is typed'); await shift(14); ok((await pc.b.post('/api/link/unlock', { code })).code === 403, 'and works once per restaurant');
  wire.mode = 'ok'; await equal(pc, 'choros', 'connected again: everything is sent'); v = (await pc.state()).meta.link; ok(v.level === 'ok' && !v.off, 'and MegaPOS opens by itself'); await sell();
  ok(pc.db().activity.filter(x => /more days without internet/.test(x.text)).length === 2, 'both codes are written in Activity'); await pc.kill(); pc.file('sync', { ...pc.file('sync') }); await sleep(10500); await pc.start(); must(await pc.sync()); await pc.kill(); ok(!pc.file('sync').marks.includes(require('crypto').createHash('sha256').update(code.replace(/-/g, '')).digest('hex')), 'a given code is withdrawn from computers that connect'); await pc.start();
  await sql('UPDATE mp_restaurants SET paid_until = $1 WHERE id = $2', [plan.addDays(core.dayKey(), -20), 'choros']); must(await pc.sync()); const x = await pc.b.post('/api/orders', { tableId: free(await pc.state()), waiter: 'Karim' }); ok(x.code === 402, 'connected without a subscription: the data is sent, new orders stay off'); await sql('UPDATE mp_restaurants SET paid_until = NULL WHERE id = $1', ['choros']); must(await pc.sync()); await sell();
}

/* ---------- 6 ---------- */
async function moving() {
  console.log('Another computer, and walls between restaurants');
  await clear(pc); await pc.sync(); wire.mode = 'cut'; const late = await sell(); wire.mode = 'ok'; await pc.kill(); const pc2 = await computer('pc2'), code = must(await on.post('/api/link/code')).code; must(await pc2.b.post('/api/link/connect', { url: url_(wire.port), code, name: 'New PC' })); must(await pc2.b.post('/api/auth/login', OWN)); await equal(pc2, 'choros', 'a new computer has everything up to the last connection');
  await pc.start(); await pc.sync(); const v = (await pc.state()).meta.link, r = await pc.b.post('/api/orders', { tableId: free(await pc.state()), waiter: 'Karim' }); ok(v.ended === 'moved' && r.code === 423 && /Another computer/.test(r.body.error), 'the old computer takes no new orders'); ok(!(await row('orders', late)), 'its last bill was not sent yet');
  const back = must(await on.post('/api/link/code')).code; must(await pc.b.post('/api/link/connect', { url: url_(wire.port), code: back, name: 'Counter PC' })); await equal(pc, 'choros', 'the old computer connected again goes on where it was'); ok(!!(await row('orders', late)), 'and its last bill arrives'); await pc2.sync(); ok((await pc2.state()).meta.link.ended === 'moved', 'now the other one is replaced'); await pc2.kill();

  /* categories dragged to another place on one side while the other side was working */
  { const c = (...l) => l.map(x => x.split('=')).map(([n, v]) => [n, v || 'red']), m = (us, them, ours = true) => merge(c('a', 'b', 'c', 'd'), us, them, ours, () => {}).map(x => x.join('=')).join();
    ok(m(c('c', 'a', 'b', 'd'), c('a', 'b=blue', 'c', 'd', 'e')) === 'c=red,a=red,b=blue,d=red,e=red' && m(c('a', 'b=blue', 'c', 'd', 'e'), c('c', 'a', 'b', 'd')) === 'c=red,a=red,b=blue,d=red,e=red', 'the new order stays, with the color and category the other side changed');
    ok(m(c('c', 'a', 'b', 'd'), c('a', 'b', 'c')) === 'c=red,a=red,b=red' && m(c('d', 'a', 'b', 'c'), c('b', 'a', 'c', 'd')) === 'd=red,a=red,b=red,c=red' && m(c('d', 'a', 'b', 'c'), c('b', 'a', 'c', 'd'), false) === 'b=red,a=red,c=red,d=red', 'a removed one stays removed, and moved on both sides one order wins'); }

  /* keys and rows of another restaurant */
  const key = pc.file('link').key, send = (k, body) => fetch(url_(PORT) + '/api/sync/rows', { method: 'POST', headers: { authorization: 'Bearer ' + k }, body: JSON.stringify({ v: core.DB_VERSION, since: 0, last: true, ...body }) }).then(async r => ({ code: r.status, body: await r.json() }));
  ok((await send('x'.repeat(43), {})).code === 401 && (await send('', {})).code === 401, 'without the key of a main computer nothing comes out'); const before = (await sql("SELECT rev::int FROM mp_restaurants WHERE id = 'nodi-kitchen'"))[0].rev;
  for (const [ups, why] of [[[['sessions', 's_x', 1, '{}']], 'a sign-in'], [[['logins', '_code', 1, '{}']], 'an owner code'], [[['mp_team', 'x', 1, '{}']], 'an unknown kind'], [[['orders', 'o_x', 1, '{bad']], 'broken text'], [[['orders', 'o_x', 'a', '{}']], 'a wrong place']]) ok((await send(key, { ups })).code === 400, `${why} is refused`);
  const db = await send(key, { full: true }); ok(db.code === 200 && db.body.rows.every(x => x[0] !== 'sessions') && (await sql("SELECT rev::int FROM mp_restaurants WHERE id = 'nodi-kitchen'"))[0].rev === before, 'a key only reaches its own restaurant, and sign-ins never leave');
  let closed = 0; for (const t of ['mp_link_codes', 'mp_emergency']) try { await sql(`SET ROLE megapos_app; SELECT * FROM ${t}`); } catch { closed++; } try { await sql("SET ROLE megapos_app; SELECT secret FROM mp_links"); } catch { closed++; } ok(closed === 3, 'a restaurant cannot read codes, keys or emergency codes in the database');
  ok((await send(key, { v: core.DB_VERSION - 1, ups: [['orders', 'o_zz', 1, '{}']] })).body.update === 1 && !(await row('orders', 'o_zz')), 'an older program is asked to update first, nothing is mixed');

  must(await on.del('/api/link')); await pc.sync(); ok((await pc.state()).meta.link.ended === 'removed', 'disconnected online: the computer stops'); const o = await on.post('/api/orders', { tableId: free(must(await on.get('/api/state'))), waiter: 'Karim' }); ok(o.code === 200, 'and orders can be taken online again');
  const c3 = must(await on.post('/api/link/code')).code; must(await pc.b.post('/api/link/connect', { url: url_(wire.port), code: c3, name: 'Counter PC' })); await equal(pc, 'choros', 'connected again, with the order made online'); ok(pc.db().orders.some(x => x.id === o.body.id), 'it can be finished at the restaurant');
}
/* a restaurant that already used MegaPOS without the cloud brings its own records */
async function bring() {
  console.log('Bringing records from a computer to the cloud');
  const own = await computer('own'); must(await own.b.post('/api/auth/setup', OWN2)); must(await own.b.post('/api/settings', { name: 'Purano Dhaka' })); await sell(own); const text = own.db(), some = text.orders[5];
  await own.kill(); for (let i = 0; i < 9000; i++) text.orders.push({ ...some, id: 'o_big' + i, no: 5000 + i, items: some.items.map((x, j) => ({ ...x, id: `i_${i}_${j}` })) }); text.settings.seq = 14001; fs.writeFileSync(path.join(own.dir, 'db.json'), JSON.stringify(text)); await own.start();
  process.env.DATABASE_URL = url('main'); const out = execFileSync(process.execPath, ['-e', "require('./sync-cloud').makeCode('nodi-kitchen','Test').then(c=>{console.log(c);process.exit()})"], { cwd: __dirname, env: { ...process.env } }).toString().trim(); delete process.env.DATABASE_URL;
  const t = Date.now(); must(await own.b.post('/api/link/connect', { url: url_(wire.port), code: out, keep: 'here', name: 'Own PC' })); await equal(own, 'nodi-kitchen', `${text.orders.length} orders are sent in ${Math.round((Date.now() - t) / 100) / 10} seconds`);
  const n = (await sql("SELECT name FROM mp_restaurants WHERE id = 'nodi-kitchen'"))[0].name, w = browser(PORT).in('nodi-kitchen'); ok(n === 'Purano Dhaka' && (await w.post('/api/auth/login', OWN2)).code === 200, 'its name and its people work online too'); on2 = w; const s = Date.now(); await sell(own); must(await own.sync()); ok(Date.now() - s < 9000, `and a sale with so many records takes ${Date.now() - s} ms, sent`); await own.kill();
}

/* the installer as a person uses it: it asks for the address and the code, finds a free number, starts, and can be removed */
async function install() {
  const node = process.env.MEGAPOS_NODE_EXE; if (!node || process.platform !== 'win32') return console.log('Installing by hand: skipped, MEGAPOS_NODE_EXE is not set');
  console.log('Installing by hand'); const dir = path.join(ROOT, "hand's program"), at = f => path.join(dir, f), read = f => JSON.parse(fs.readFileSync(at(f), 'utf8')), first = await freePort(), busy = http.createServer((q, s) => s.end('another program')).listen(first, '127.0.0.1');
  fs.mkdirSync(dir); fs.copyFileSync(node, at('node.exe')); const text = await (await fetch(url_(PORT) + '/api/sync/setup.bat')).text(), bat = path.join(ROOT, 'MegaPOS-Setup.bat'); fs.writeFileSync(bat, text.replace(url_(PORT), '')); ok(!/code = '[A-Z0-9]/.test(text), 'one file for every restaurant, without a code in it');
  const code = must(await on2.post('/api/link/code')).code, env = { ...process.env, MEGAPOS_INSTALL_DIR: dir, MEGAPOS_INSTALL_RUN: '1', MEGAPOS_FIRST_PORT: String(first), HOST: '127.0.0.1' };
  const go = input => new Promise(done => { const c = spawn('cmd.exe', ['/d', '/c', bat], { cwd: ROOT, env }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('exit', () => done(out)); setTimeout(() => done(out + ' TOO SLOW'), 120000); c.stdin.end(input.join('\r\n') + '\r\n\r\n'); });
  const say = await go(['127.0.0.1:' + PORT, 'AAAA-BBBB-CCCC', code.toLowerCase()]), port = fs.existsSync(at('port.json')) ? read('port.json').port : 0; ok(/This code is not right/.test(say) && /Done\./.test(say) && !/did not work/.test(say), 'it asks for the address and the code, and again when the code is wrong', say.slice(-900));
  ok(port > first && port < first + 50 && fs.readFileSync(at('test-Desktop/MegaPOS.url'), 'utf8').includes(':' + port), 'the number was used by another program, so it takes the next free one, also in the icon');
  const b = browser(port), up = async () => { for (let i = 0; i < 100; i++) { try { const a = await (await fetch(url_(port) + '/api/auth')).json(); if (a.link && a.link.pc && !a.link.first) return true; } catch {} await sleep(200); } return false; }; ok(await up() && (await b.post('/api/auth/login', OWN2)).code === 200, 'it runs, with the records of the restaurant');
  const ps = q => execFileSync('powershell', ['-NoProfile', '-Command', q], { env }).toString().trim(), mine = "Get-CimInstance Win32_Process -Filter \"name='node.exe'\" | Where-Object { $_.ExecutablePath -eq (Join-Path $env:MEGAPOS_INSTALL_DIR 'node.exe') }";
  ps("Start-Process (Join-Path $env:MEGAPOS_INSTALL_DIR 'test-Startup\\MegaPOS.lnk')"); await sleep(2500); ok(ps(`(${mine} | Measure-Object).Count`) === '2', 'started a second time from the icon, there is still only one');
  ps(`${mine} | Where-Object { $_.CommandLine -match 'start.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`); await sleep(1500); ok(ps(`(${mine} | Measure-Object).Count`) === '0', 'when the starter is stopped, the program stops too');
  ps("Start-Process (Join-Path $env:MEGAPOS_INSTALL_DIR 'test-Startup\\MegaPOS.lnk')"); ok(await up() && read('port.json').port === port, 'started from the icon it has the same address again');
  const n = JSON.parse(fs.readFileSync(at('data/db.json'), 'utf8')).orders.length, fix = await go(['127.0.0.1:' + PORT]); ok(/It is repaired now/.test(fix) && /Done\./.test(fix) && await up() && JSON.parse(fs.readFileSync(at('data/db.json'), 'utf8')).orders.length === n, 'run again it repairs the program and keeps the records', fix.slice(-600));
  const remove = l => { try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', at('remove.ps1')], { env, input: l.join('\r\n') + '\r\n' }).toString(); } catch (e) { return String(e.stdout) + e.stderr; } };
  remove(['no']); remove(['YES', 'no']); ok(fs.existsSync(at('node.exe')) && await up(), 'removing asks twice, and one no is enough'); const r = remove(['YES', 'REMOVE']), docs = path.join(ROOT, 'documents'), kept = fs.existsSync(docs) ? fs.readdirSync(docs)[0] : ''; ok(!fs.existsSync(at('node.exe')) && !fs.existsSync(at('test-Startup/MegaPOS.lnk')) && !fs.existsSync(at('data')) && JSON.parse(fs.readFileSync(path.join(docs, kept, 'db.json'), 'utf8')).orders.length === n, 'then the program is gone and the records are in Documents', r);
  busy.close();
}

/* ---------- 8. the console ---------- */
const crypto = require('crypto'), K = '/api/console', sha = s => crypto.createHash('sha256').update(s).digest('hex');
/* someone of the MegaPOS team who is already signed in (signing in itself is tested in test_v05.js) */
async function member(role, port = PORT) {
  const id = 't_' + role, t = crypto.randomBytes(32).toString('base64url'); await sql("INSERT INTO mp_team (id, name, email, role) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [id, role === 'admin' ? 'Mizan' : 'Sumi', role + '@mega.pos', role]);
  await sql("INSERT INTO mp_team_sessions (h, member_id, until) VALUES ($1, $2, now() + interval '2 hours')", [sha(t), id]); const b = browser(port); b.jar[`mp_team_${port}`] = { v: t, path: K }; return b;
}
async function office() {
  console.log('The console'); const boss = await member('admin'), sup = await member('support'), C = require('./store-common'); must(await pc.sync());
  const r = must(await sup.get(K + '/restaurants')).rows.find(x => x.id === 'choros'); ok(r.link.name === 'Counter PC' && Date.now() - new Date(r.link.at) < 9e4 && !('secret' in r.link) && !('key' in r.link), 'the list says when a main computer was last connected, without its keys');
  await pc.b.post('/api/link/pretend', { name: 'd5' }); const n = (await pc.state()).meta.link.number, u = must(await sup.post(K + '/restaurants/choros/unlock', { number: n.slice(0, 4) + ' ' + n.slice(4) })); ok(u.code === C.unlockAnswer(pc.file('link').secret, n) && must(await pc.b.post('/api/link/unlock', { code: u.code })).days === 3, 'support reads back a code, and it opens that computer'); await pc.b.post('/api/link/pretend', { name: 'on' });
  ok((await sup.post(K + '/restaurants/choros/unlock', { number: '12' })).code === 400 && (await sup.post(K + '/restaurants/nodi-kitchen/unlock', { number: n })).code !== 500, 'a wrong number is refused');
  ok((await sup.post(K + '/emergency')).code === 403 && (await sup.get(K + '/emergency')).code === 403, 'only an admin makes emergency codes'); ok((await boss.call(K + '/emergency', 'POST', {}, { 'x-confirm': '' })).code === 428, 'and is asked a second time');
  const e = must(await boss.post(K + '/emergency')); ok(must(await boss.get(K + '/emergency')).rows[0].code === e.code, 'the emergency code stays in a list');
  ok((await sup.call(K + '/restaurants/choros/link', 'DELETE', undefined, { 'x-confirm': '' })).code === 428, 'disconnecting asks a second time'); must(await sup.del(K + '/restaurants/choros/link')); await pc.sync(); ok((await pc.state()).meta.link.ended === 'removed', 'the team can disconnect a computer');
  const c = must(await sup.post(K + '/restaurants/choros/link')); must(await pc.b.post('/api/link/connect', { url: url_(wire.port), code: c.code, name: 'Counter PC' })); ok((await fetch(url_(PORT) + c.setup)).status === 403, 'its installer link works until the code is used'); await equal(pc, 'choros', 'and connect one with a code from the console');
  const log = must(await boss.get(K + '/log?part=console')).rows.map(x => x.text).join('\n'); ok(/unlock code for 3 more days/.test(log) && /emergency unlock code/.test(log) && /Disconnected the main computer/.test(log) && /code to connect/.test(log), 'all of it is in the console log');
}

/* ---------- 9. installing and updating ---------- */
const tree = p => { try { if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); else p.kill('SIGKILL'); } catch {} };
async function updates() {
  console.log('Installing and updating'); const { keep, print } = require('./start'), bundle = require('./bundle'), dir = path.join(ROOT, 'my program'), port = await freePort(), at = f => path.join(dir, f), read = f => JSON.parse(fs.readFileSync(at(f), 'utf8')); fs.mkdirSync(dir, { recursive: true });
  const code = async () => must(await on2.post('/api/link/code')).code, b = browser(port), c1 = await code(); let run;
  const bat = await fetch(url_(PORT) + '/api/sync/setup.bat?code=' + c1), text = await bat.text(); ok(bat.status === 200 && /filename="MegaPOS-Setup.bat"/.test(bat.headers.get('content-disposition')) && text.includes(c1) && text.includes(url_(PORT)), 'the installer is made for this restaurant'); ok((await fetch(url_(PORT) + '/api/sync/setup.bat?code=AAAA-BBBB-CCCC')).status === 403 && (await fetch(url_(PORT) + '/api/sync/app')).status === 401, 'without a good code nothing can be downloaded');
  const node = process.env.MEGAPOS_NODE_EXE; // the Node program for new computers, already downloaded
  if (node && process.platform === 'win32') {
    fs.copyFileSync(node, at('node.exe')); fs.writeFileSync(at('MegaPOS-Setup.bat'), text); const say = execFileSync('cmd.exe', ['/d', '/c', at('MegaPOS-Setup.bat')], { cwd: dir, input: '\r\n', timeout: 120000, env: { ...process.env, MEGAPOS_INSTALL_DIR: dir } }).toString();
    ok(/Done\./.test(say) && !/did not work/.test(say) && read('setup.json').code === c1 && read('icons.json').length === 2 && fs.existsSync(at('test-Startup/MegaPOS.lnk')) && fs.readFileSync(at('start.js')).equals(fs.readFileSync(path.join(__dirname, 'start.js'))), 'the installer runs on Windows and puts everything in its place, also with a space in the folder name');
  } else { fs.writeFileSync(at('start.js'), bundle.starter()); fs.writeFileSync(at('setup.json'), JSON.stringify({ url: url_(PORT), code: c1, name: 'New PC' })); }
  const begin = async (more = {}) => { run = spawn(fs.existsSync(at('node.exe')) ? at('node.exe') : process.execPath, [at('start.js')], { cwd: dir, stdio: 'ignore', env: { ...process.env, PORT: port, HOST: '127.0.0.1', MEGAPOS_TEST_CLOCK: '1', MEGAPOS_TRIAL_MS: '9000', ...more } }); web.push({ kill: () => tree(run) }); await up(); };
  const up = async (want = () => true) => { for (let i = 0; i < 300; i++) { try { const a = await (await fetch(url_(port) + '/api/auth')).json(); if (a.version && await want(a)) return; } catch {} await sleep(150); } throw new Error('it did not start: ' + fs.readFileSync(at('megapos.log'), 'utf8').slice(-900)); };
  await begin(); await up(a => a.link && a.link.pc && !a.link.first); must(await b.post('/api/auth/login', OWN2)); const s = must(await b.get('/api/state')); ok(s.settings.name === 'Purano Dhaka' && s.meta.link.pc, 'started for the first time it gets the program and all records by itself'); ok(!fs.existsSync(at('setup.json')), 'and the code is not left on the computer');
  const now = read('current.json').id; ok(now === bundle.id() && !must(await b.get('/api/link')).update, 'it is up to date');

  /* the same program with an older version number, as if installed last month */
  const old = JSON.parse(require('zlib').gunzipSync(bundle.pack())); old.files['core.js'] = Buffer.from(fs.readFileSync(path.join(__dirname, 'core.js'), 'utf8').replace(core.VERSION, 'v0.1-old')).toString('base64'); old.id = print(old.files);
  const zip = o => require('zlib').gzipSync(JSON.stringify(o)); keep(dir, zip(old)); tree(run); await sleep(400); fs.writeFileSync(at('current.json'), JSON.stringify({ id: old.id })); await begin(); must(await b.post('/api/link/now')); const p = must(await b.get('/api/link')); ok(p.version === 'v0.1-old' && p.update, 'an older computer sees that there is a new version');
  await sell({ state: async () => must(await b.get('/api/state')), b }); const orders = JSON.parse(fs.readFileSync(at('data/db.json'), 'utf8')).orders.length; const t = Date.now(), r = must(await b.post('/api/link/update')); ok(r.restarting, 'Update now downloads it'); await up(a => a.version === core.VERSION && read('current.json').id === now); ok(true, `it runs the new version after ${Math.round((Date.now() - t) / 100) / 10} seconds`); await sleep(300); ok(must(await b.get('/api/state')).me.name === 'Farhana' && JSON.parse(fs.readFileSync(at('data/db.json'), 'utf8')).orders.length === orders, 'people stay signed in and every order is still there');

  /* a new version that spoils the records and then does not work */
  const broken = { files: { ...old.files, 'server.js': Buffer.from("require('fs').writeFileSync(process.env.MEGAPOS_DATA_DIR + '/db.json', '{\"broken\":1}'); setTimeout(() => process.exit(1), 500);").toString('base64') } }; broken.id = print(broken.files); keep(dir, zip(broken)); tree(run); await sleep(400); const was = fs.readFileSync(at('data/db.json'), 'utf8'); fs.writeFileSync(at('next.json'), JSON.stringify({ id: broken.id })); await begin(); await up(a => a.version === core.VERSION);
  ok(read('current.json').id === now && read('bad.json').includes(broken.id) && JSON.parse(fs.readFileSync(at('data/db.json'), 'utf8')).orders.length === JSON.parse(was).orders.length, 'a version that does not work is thrown away: the old one and the records come back'); must(await b.post('/api/link/now')); ok(!must(await b.get('/api/state')).meta.link.ended, 'and it goes on syncing');
  let refused = 0; for (const x of [{ ...old, id: 'x' }, { files: { ...old.files, 'server.js': 'AAAA' }, id: old.id }, (f => ({ files: f, id: print(f) }))({ 'server.js': 'AAAA', '../out.js': 'AAAA' })]) try { keep(dir, zip(x)); } catch { refused++; } ok(refused === 3 && !fs.existsSync(path.join(ROOT, 'out.js')), 'damaged or strange downloads are refused');
  /* killed by a power cut: it starts again with the same records */
  tree(run); await sleep(300); await begin(); ok(must(await b.get('/api/state')).settings.name === 'Purano Dhaka', 'after a power cut it just starts again'); tree(run);
}

/* ---------- 10. screens ---------- */
async function screens() {
  console.log('Screens'); let pw; try { pw = require('playwright'); } catch { return console.log('  (playwright is not installed: skipped)'); }
  const b = await pw.chromium.launch(), bad = [], wide = [], jar = (x, path_) => Object.entries(x.jar).map(([name, c]) => ({ name, value: c.v, domain: 'localhost', path: c.path || path_ }));
  const page = async (w, h, who) => { const c = await b.newContext({ viewport: { width: w, height: h } }); if (who) await c.addCookies(jar(who, '/')); const p = await c.newPage(); p.on('pageerror', e => bad.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/status of (4\d\d|503)|CONNECTION_REFUSED/.test(m.text())) bad.push(m.text()); }); return p; };
  const look = async (p, name) => { await p.waitForTimeout(300); if (SHOT) await p.screenshot({ path: path.join(SHOT, name + '.png') }); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) wide.push(name); };
  const here = 'http://localhost:' + pc.port + '/', cloud_ = 'http://localhost:' + PORT + '/', set = name => pc.b.post('/api/link/pretend', { name }), show = async (p, u, sel) => { await p.goto('about:blank'); await p.goto(u); await p.waitForSelector(sel); };
  try {
    await clear(pc); await set('on'); await pc.sync(); await sell(pc, false); const boss = await member('admin'), fresh = await computer('new', { MEGAPOS_MUST_LINK: '1', MEGAPOS_CLOUD: url_(wire.port) });
    for (const [w, h, n] of [[1280, 860, 'd'], [820, 1180, 't'], [390, 844, 'p']]) {
      await set('on'); await pc.sync(); const p = await page(w, h, pc.b);
      await show(p, here + '#/tables', '.netp'); await look(p, n + '-on');
      await set('evening'); await show(p, here + '#/tables', '.sheet'); if (n === 'd') ok(/before you close/.test(await p.textContent('.sheet')), 'in the evening without internet a reminder opens by itself'); await look(p, n + '-evening'); await p.click('text=Later'); await p.reload(); await p.waitForSelector('.netp.off'); await p.waitForTimeout(400); if (n === 'd') ok(!await p.$('.sheet'), 'once every evening');
      await set('d3'); await show(p, here + '#/tables', '.subbar'); if (n === 'd') ok(/Connect within/.test(await p.textContent('.subbar')), 'after 3 days there is a warning above every page'); await look(p, n + '-d3');
      await set('d5'); await show(p, here + '#/tables', '.lk'); if (n === 'd') ok(/locked/.test(await p.textContent('.lk h1')), 'after 5 days the tables are replaced by the lock'); await look(p, n + '-d5'); await p.click('.lk >> text=Enter unlock code'); await p.waitForSelector('#ul-code'); await look(p, n + '-unlock');
      if (n === 'd') { await p.fill('#ul-code', '11111111'); await p.click('.sheet .btn:not(.light)'); await p.waitForSelector('#ul-err:visible'); const num = (await p.textContent('.lk-num')).replace(/\D/g, ''); await p.fill('#ul-code', require('./store-common').unlockAnswer(pc.file('link').secret, num)); await p.click('.sheet .btn:not(.light)'); await p.waitForSelector('.tc'); ok(true, 'the code typed on screen opens the tables again'); await set('d5'); }
      await show(p, here + '#/orders', '.subbar.stop'); if (n === 'd') ok(/Open bills can still be paid/.test(await p.textContent('.subbar')), 'bills stay reachable while locked');
      await show(p, here + '#/admin/internet', '.lk-kv'); await look(p, n + '-net-lock'); await set('on'); await pc.sync(); await show(p, here + '#/admin/internet', '.lk-big.g'); await look(p, n + '-net');
      if (n === 'd') { await set('off'); await show(p, here + '#/tables', '.netp.off'); await p.click('.testbar >> text=Internet on'); await p.waitForSelector('.netp:not(.off)'); ok(true, 'the test bar switches the internet off and on'); }

      const q = await page(w, h, fresh.b); await show(q, 'http://localhost:' + fresh.port + '/', '#lk-code'); await look(q, n + '-connect');
      const c = await page(w, h, WEB); await show(c, cloud_ + '#/tables', '.pcbar'); if (n === 'd') ok(await c.evaluate(() => { const l = [...document.querySelectorAll('.tc.free')]; return l.length > 0 && l.every(x => x.disabled); }), 'online no order can be started, and a bar says why'); await look(c, n + '-c-tables');
      await show(c, cloud_ + '#/admin/internet', '.lk-kv'); await look(c, n + '-c-net'); await c.click('text=Use another computer'); await c.waitForSelector('.sheet'); await look(c, n + '-c-ask'); await c.click('text=Make a code'); await c.waitForSelector('.lk-num'); await look(c, n + '-c-code'); await c.keyboard.press('Escape');

      const m = await page(w, h, boss), M = cloud_ + 'console#/'; await show(m, M, 'tbody .lnk'); await look(m, n + '-m-list'); await show(m, M + 'r/choros/computer', '.kv'); await look(m, n + '-m-pc');
      await m.click('text=Make unlock code'); await m.fill('#u-num', '48217706'); await m.click('.sheet .btn:not(.light)'); await m.waitForSelector('.code'); await look(m, n + '-m-unlock'); await m.keyboard.press('Escape'); await show(m, M + 'r/nodi-kitchen/computer', '.card'); await look(m, n + '-m-none'); await show(m, M + 'emergency', '.card'); await look(m, n + '-m-emerg');
      if (n === 'd') { await m.click('text=Make emergency code'); await m.waitForSelector('#ask-yes'); await look(m, 'd-m-emask'); ok(await m.evaluate(() => /Cancel/.test(document.activeElement.textContent)), 'the emergency code asks first, with Cancel selected'); await m.click('#ask-yes'); await m.waitForSelector('.code'); await look(m, 'd-m-emcode'); await m.click('text=Done'); await m.waitForSelector('.row .num'); }
      for (const x of [p, q, c, m]) await x.context().close();
    }
    /* the whole way on a new computer, with the mouse and keyboard only */
    const q = await page(1280, 860); await show(q, 'http://localhost:' + fresh.port + '/', '#lk-code'); const code = must(await on2.post('/api/link/code')).code; await q.fill('#lk-code', 'AAAA-BBBB-CCCC'); await q.click('#au-go'); await q.waitForSelector('#au-err:visible'); await q.fill('#lk-code', code.toLowerCase()); await q.click('#au-go'); await q.waitForSelector('.sheet'); await look(q, 'd-connect-ask'); await q.click('.sheet .btn:not(.light)'); await q.waitForSelector('#au-login', { timeout: 60000 }); await look(q, 'd-connect-done');
    await q.fill('#au-login', OWN2.login); await q.fill('#au-pass', OWN2.password); await q.click('#au-go'); await q.waitForSelector('.netp'); ok(/Purano Dhaka/.test(await q.evaluate(() => ST.settings.name)), 'a new computer is connected on screen, then people sign in as usual'); await fresh.kill();
    /* a computer that already has records, not connected yet */
    const solo = await computer('solo'); must(await solo.b.post('/api/auth/setup', { ...OWN2, login: '01899000000' })); const z = await page(1280, 860, solo.b), c2 = must(await on2.post('/api/link/code')).code; await show(z, 'http://localhost:' + solo.port + '/#/admin/internet', '#lk-code'); await look(z, 'd-solo'); await z.fill('#lk-code', c2); await z.fill('#lk-url', url_(wire.port)); await z.click('#au-go'); await z.waitForSelector('.lk-opt'); await look(z, 'd-solo-ask'); await z.click('text=Continue >> nth=-1'); await z.waitForSelector('#ask .ask-keep'); await look(z, 'd-solo-sure'); ok(/Replace the records on this computer/.test(await z.textContent('#ask')), 'replacing records is asked a second time'); await z.click('#ask .btn:not(.light)'); await z.waitForSelector('#au-login', { timeout: 60000 }); ok(solo.db().settings.name === 'Purano Dhaka', 'then the online records are on it'); await solo.kill();
  } finally { await b.close(); }
  ok(!wide.length, 'no screen is wider than the desktop, tablet or phone' + (wide.length ? ' [' + wide.join() + ']' : '')); ok(!bad.length, 'no errors on any page' + (bad.length ? ' [' + [...new Set(bad)].slice(0, 4).join(' | ') + ']' : ''));
}

(async () => {
  let fatal; const stop = setTimeout(() => { console.log('TOO SLOW'); process.exit(3); }, 1100000);
  try {
    PGPORT = await freePort(); pg = new Embedded({ databaseDir: path.join(ROOT, 'pg'), user: 'postgres', password: 'x', port: PGPORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog() {}, onError() {} });
    await pg.initialise(); await pg.start();
    await sql("CREATE ROLE neon LOGIN PASSWORD 'x' CREATEROLE BYPASSRLS", [], 'postgres'); await sql('CREATE DATABASE main OWNER neon', [], 'postgres');
    const all = { linking, both, chaos, repair, lock, moving, bring, office, updates, install, screens }, only = (process.env.ONLY || '').split(',').filter(Boolean);
    for (const [n, f] of Object.entries(all)) if (!only.length || n === 'linking' || only.includes(n)) await f();
    ok(!cloud.said, 'MegaPOS online had no errors' + (cloud.said ? ': ' + cloud.said.slice(0, 600) : ''));
  } catch (e) { fatal = e; }
  web.forEach(c => c.kill()); if (pg) await pg.stop().catch(() => {});
  await sleep(300); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  if (fatal) { fail++; console.log('  ✗ FATAL ' + (fatal.stack || fatal) + '\n' + (cloud ? cloud.said.slice(0, 1500) : '') + '\n' + (pc ? pc.said.slice(-1500) : '')); }
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); clearTimeout(stop); process.exit(fail ? 1 : 0);
})();
