/* MegaPOS v0.2 — records are never lost, every delete asks twice, menu sits in the middle.
   Self-contained: starts its own server on a free port with its own temporary data folder,
   so it never touches data/db.json or a running MegaPOS.
   Run it with the test sign-in:  node -r ./test_login.js test_v02.js */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), zlib = require('zlib');
const { spawn } = require('child_process');
const SHOT = process.env.MEGAPOS_SHOT_DIR;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v02-'));
const dir = n => { const d = path.join(ROOT, n); fs.mkdirSync(d, { recursive: true }); return d; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 86400000;
delete process.env.DATABASE_URL; delete process.env.MEGAPOS_SETUP;
console.error = () => {}; // the recovery messages below are expected

/* a separate copy of the storage layer for one data folder */
function loadStore(env) {
  for (const k of ['MEGAPOS_DATA_DIR', 'DATABASE_URL']) { if (env[k]) process.env[k] = env[k]; else delete process.env[k]; }
  delete require.cache[require.resolve('./store')];
  return require('./store');
}
const core = require('./core');
const at = (d, f = 'db.json') => path.join(d, f);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const threw = async p => { try { await p; return null; } catch (e) { return e; } };

/* ---------- 1. local storage ---------- */
async function yearTest() {
  console.log('A year of bills');
  const d = dir('year'), db = core.seed(); core.migrateTo14 && core.migrateTo14(db);
  db.menuVer = 14; delete db.trash; // exactly what the previous version leaves on disk
  const proto = db.orders.find(o => o.status === 'paid');
  let expected = 0;
  db.orders = db.orders.filter(o => o.status !== 'paid'); db.expenses = []; db.cashEntries = [];
  for (let i = 1; i <= 400; i++) for (let b = 0; b < 55; b++) {
    const t = Date.now() - i * DAY;
    db.orders.push({ ...proto, id: 'y' + i + '_' + b, no: i * 100 + b, createdAt: t, paidAt: t, items: proto.items.map(x => ({ ...x })) }); expected += proto.total;
  }
  db.settings.openingBalance = 5000;
  fs.writeFileSync(at(d), JSON.stringify(db));
  const s = loadStore({ MEGAPOS_DATA_DIR: d }), size = fs.statSync(at(d)).size;
  const bal = x => core.account(x, { range: 'day' }).totals.closing;
  const before = bal(db);
  let now = await s.read();
  const paid = x => x.orders.filter(o => o.status === 'paid').length;
  ok(now.menuVer === core.DB_VERSION && Array.isArray(now.trash), 'old data is upgraded');
  ok((await s.listBackups()).some(b => b.reason === 'upgrade'), 'a backup is made before the upgrade');
  let slow = 0;
  for (let i = 0; i < 5; i++) { const t = Date.now(); await s.mutate(x => { x.settings.seq++; }); slow = Math.max(slow, Date.now() - t); }
  now = await s.read();
  ok(paid(now) === 400 * 55, `all ${(400 * 55).toLocaleString('en-IN')} bills are still there after more changes (they used to vanish after 60 days)`);
  ok(bal(now) === before && before === 5000 + expected, 'the account balance is exactly the same');
  const t = Date.now(); await s.read(); const rd = Date.now() - t;
  ok(slow < 1500 && rd < 800, `still quick with ${(size / 1048576).toFixed(0)} MB: slowest save ${slow} ms, read ${rd} ms`);
  await s.mutate(x => { x.trash = [{ id: 'old', at: Date.now() - 121 * DAY }, { id: 'new', at: Date.now() - 119 * DAY }]; });
  await s.mutate(() => null);
  ok((await s.read()).trash.map(x => x.id).join() === 'new', 'only the trash is emptied, after 120 days');
}

async function damageTest() {
  console.log('Damaged files');
  const d = dir('damage'); let s = loadStore({ MEGAPOS_DATA_DIR: d });
  await s.read(); await s.mutate(x => { x.settings.addr = 'one'; }); await s.mutate(x => { x.settings.addr = 'two'; });
  const nBills = (await s.read()).orders.length;
  for (const [what, make] of [
    ['cut off halfway', () => fs.writeFileSync(at(d), fs.readFileSync(at(d)).subarray(0, 5000))],
    ['empty', () => fs.writeFileSync(at(d), '')],
    ['filled with zeros', () => fs.writeFileSync(at(d), Buffer.alloc(4096))],
    ['valid JSON but not MegaPOS data', () => fs.writeFileSync(at(d), '{"a":1}')],
    ['gone', () => fs.rmSync(at(d))],
  ]) {
    make(); s = loadStore({ MEGAPOS_DATA_DIR: d });
    const x = await s.read();
    ok(x.orders.length === nBills && x.recoveries.length && !!readJson(at(d)).settings, `file ${what}: recovered from the last good copy`);
    await s.mutate(() => null); await s.mutate(y => { y.settings.addr = 'two'; });
  }
  ok(fs.readdirSync(d).filter(n => n.startsWith('db.damaged-')).length === 4, 'each damaged file is kept, not thrown away');
  /* newest copies bad too: falls back to the backup */
  fs.writeFileSync(at(d), 'x'); fs.writeFileSync(at(d, 'db.prev.json'), 'x'); s = loadStore({ MEGAPOS_DATA_DIR: d });
  ok((await s.read()).recoveries[0].from.endsWith('.gz'), 'when both recent copies are bad, the newest backup is used');
  /* nothing readable at all: stop, never start with sample data */
  const e = dir('hopeless'); fs.writeFileSync(at(e), 'broken'); s = loadStore({ MEGAPOS_DATA_DIR: e });
  const r = await threw(s.read()), w = await threw(s.mutate(() => null));
  ok(r && r.status === 503 && w && w.status === 503 && fs.readFileSync(at(e), 'utf8') === 'broken', 'nothing readable: MegaPOS stops and overwrites nothing');
  const n = dir('first'); s = loadStore({ MEGAPOS_DATA_DIR: n });
  ok((await s.read()).orders.length > 100, 'a true first run still starts with sample data');
}

async function killTest() {
  console.log('Power cut during saving');
  const d = dir('kill'); await loadStore({ MEGAPOS_DATA_DIR: d }).read();
  const code = `const s=require(${JSON.stringify(path.join(__dirname, 'store.js'))});(async()=>{for(let i=0;;i++){await s.mutate(x=>{x.settings.n=(x.settings.n||0)+1});const x=await s.read();process.stdout.write(x.settings.n+'\\n')}})()`;
  let lost = 0, bad = 0, n = 0;
  for (let i = 0; i < 12; i++) {
    const c = spawn(process.execPath, ['-e', code], { env: { ...process.env, MEGAPOS_DATA_DIR: d } });
    let out = ''; c.stdout.on('data', x => { out += x; });
    await sleep(350 + i * 37); c.kill('SIGKILL'); await new Promise(r => c.on('close', r));
    const said = Math.max(0, ...out.split('\n').slice(0, -1).map(Number)); n += out.split('\n').length - 1;
    let x; try { x = await loadStore({ MEGAPOS_DATA_DIR: d }).read(); } catch { bad++; continue; }
    if ((x.recoveries || []).length) bad++;
    if (said && x.settings.n < said) lost++;
  }
  ok(n > 12 && !bad && !lost, `12 sudden stops during ${n} saves: no damage, and nothing already saved was lost`);
  const s = loadStore({ MEGAPOS_DATA_DIR: d }), n0 = (await s.read()).settings.n;
  await Promise.all(Array.from({ length: 25 }, () => s.mutate(x => { x.settings.n++; })));
  ok((await s.read()).settings.n === n0 + 25, '25 changes at the same moment are all kept');
}

async function backupTest() {
  console.log('Backups');
  const d = dir('backup'); let s = loadStore({ MEGAPOS_DATA_DIR: d });
  await s.read(); const file = at(d);
  const x = readJson(file); x.lastBackupDay = '2020-01-01'; fs.writeFileSync(file, JSON.stringify(x));
  await s.mutate(() => null); await s.mutate(() => null);
  ok((await s.listBackups()).filter(b => b.reason === 'daily').length === 1, 'one automatic backup a day');
  const bdir = at(d, 'backups'), one = fs.readFileSync(path.join(bdir, fs.readdirSync(bdir)[0]));
  for (let i = 1; i < 200; i++) fs.writeFileSync(path.join(bdir, new Date(Date.now() - i * DAY).toISOString().slice(0, 10).replace(/-/g, '') + '-120000000-daily.json.gz'), one);
  await s.backupNow();
  const left = await s.listBackups(), age = left.map(b => (Date.now() - b.at) / DAY);
  ok(age.filter(a => a < 29).length >= 29 && age.every(a => a <= 121) && age.filter(a => a > 31).length <= 14 && age.filter(a => a > 31).length >= 12, `old backups thin out: ${left.length} kept from 200 (daily for 30 days, then weekly to 120)`);
  /* a full disk must not stop a sale */
  const f = dir('full'); s = loadStore({ MEGAPOS_DATA_DIR: f }); await s.read();
  const y = readJson(at(f)); y.lastBackupDay = '2020-01-01'; fs.writeFileSync(at(f), JSON.stringify(y));
  fs.rmSync(at(f, 'backups'), { recursive: true, force: true }); fs.writeFileSync(at(f, 'backups'), 'a file, so the folder cannot be made');
  await s.mutate(z => { z.settings.addr = 'sold'; });
  ok((await s.read()).settings.addr === 'sold' && !!s.status().backupError, 'when the automatic backup fails the sale is still saved, and the failure is reported');
}

/* ---------- 2. the running app ---------- */
let B, server, DATA;
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function start() {
  DATA = DATA || dir('app'); const port = await freePort(); B = 'http://127.0.0.1:' + port;
  const env = { ...process.env, PORT: port, HOST: '127.0.0.1', MEGAPOS_DATA_DIR: DATA }; delete env.DATABASE_URL;
  server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(B + '/api/auth')).ok) return; } catch {} await sleep(100); }
  throw new Error('server did not start');
}
let JAR = {};
const cookieHeader = () => Object.entries(JAR).map(([k, v]) => k + '=' + v).join('; ');
const keepCookies = r => { (r.headers.getSetCookie ? r.headers.getSetCookie() : []).forEach(c => { const [k, ...v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) delete JAR[k]; else JAR[k] = v.join('='); }); };
const raw = (p, method = 'GET', body, headers = {}) => fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie: cookieHeader(), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
  .then(async r => { keepCookies(r); return { code: r.status, body: await r.json().catch(() => null), headers: r.headers }; });
async function signIn() {
  const a = (await raw('/api/auth')).body;
  if (a.setup) await raw('/api/auth/setup', 'POST', { name: 'Rahim Uddin', login: '01711000000', password: 'owner-pass-1' });
  else if (!a.me) await raw('/api/auth/login', 'POST', { login: '01711000000', password: 'owner-pass-1' });
}
const YES = { 'X-Confirm': '1' };
const post = (p, b) => raw(p, 'POST', b || {}), del = p => raw(p, 'DELETE', undefined, YES);
const state = async () => (await raw('/api/state')).body;
const recov = async () => (await raw('/api/recovery')).body;
const undo = id => post('/api/recovery/restore', { id });
const fileHash = () => { const x = readJson(at(DATA)); delete x.lastBackupDay; return JSON.stringify(x); };

async function apiTest() {
  console.log('Deletes need a confirmation, and can be restored');
  let s = await state();
  const freeT = () => s.tables.filter(t => t.status === 'free' && !s.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
  const plain = s.menu.filter(m => !(m.opts || []).length);
  const newOrder = async (tableId, n = 2) => { let o = (await post('/api/orders', { tableId })).body; for (let i = 0; i < n; i++) o = (await post(`/api/orders/${o.id}/items`, { menuId: plain[i].id, qty: i + 1 })).body; return o; };
  const item = (await post('/api/menu', { name: 'V2 Soup', price: 120, cat: s.cats[0][0] })).body;
  const exp = (await post('/api/expenses', { details: 'V2 gas', amount: 900, cat: s.expCats[0][0] })).body;
  const cash = (await post('/api/cash-entries', { label: 'V2 owner', amount: 500, dir: 'in' })).body;
  await post('/api/tables', { floor: 'V2 Roof', name: 'R1', seats: 4 }); await post('/api/tables', { floor: 'V2 Roof', name: 'R2', seats: 2 });
  await post('/api/categories', { op: 'create', type: 'menu', name: 'V2 Cat', color: '#112233' });
  const inCat = (await post('/api/menu', { name: 'V2 Pie', price: 80, cat: 'V2 Cat' })).body;
  s = await state();
  const o = await newOrder(freeT()[0].id), r1 = s.tables.find(t => t.name === 'R1');
  ok(!!item.id && !!exp.id && !!cash.id && !!r1, 'test records made');

  const before = fileHash();
  const tries = [
    raw('/api/menu/' + item.id, 'DELETE'), raw('/api/expenses/' + exp.id, 'DELETE'), raw('/api/cash-entries/' + cash.id, 'DELETE'), raw('/api/tables/' + r1.id, 'DELETE'),
    raw('/api/orders/' + o.id, 'DELETE'), raw(`/api/orders/${o.id}/items/${o.items[0].id}`, 'DELETE'), raw(`/api/orders/${o.id}/items/${o.items[0].id}`, 'PATCH', { qty: 0 }),
    post('/api/floors', { from: 'V2 Roof', op: 'delete' }), post('/api/categories', { op: 'delete', type: 'menu', name: 'V2 Cat', count: 1, mode: 'delete' }), post('/api/demo', { op: 'clear', name: s.settings.name }), post('/api/demo', { op: 'seed', name: s.settings.name })];
  const codes = (await Promise.all(tries)).map(r => r.code);
  ok(codes.every(c => c === 428) && fileHash() === before, `all ${codes.length} kinds of delete are refused without the confirmation, and nothing changed`);

  const total0 = (await state()).orders.find(x => x.id === o.id).total;
  const orig = JSON.stringify(readJson(at(DATA)).menu);
  const checks = [
    ['menu item', () => del('/api/menu/' + item.id), x => x.menu.some(m => m.id === item.id)],
    ['expense', () => del('/api/expenses/' + exp.id), x => x.expenses.some(m => m.id === exp.id)],
    ['cash entry', () => del('/api/cash-entries/' + cash.id), x => x.cashEntries.some(m => m.id === cash.id)],
    ['table', () => del('/api/tables/' + r1.id), x => x.tables.some(m => m.id === r1.id)],
    ['floor with its tables', () => raw('/api/floors', 'POST', { from: 'V2 Roof', op: 'delete' }, YES), x => x.tables.filter(t => t.floor === 'V2 Roof').length === 2],
    ['category with its items', () => raw('/api/categories', 'POST', { op: 'delete', type: 'menu', name: 'V2 Cat', count: 1, mode: 'delete' }, YES), x => x.cats.some(c => c[0] === 'V2 Cat') && x.menu.some(m => m.id === inCat.id && m.cat === 'V2 Cat')],
    ['category whose items were moved', () => raw('/api/categories', 'POST', { op: 'delete', type: 'menu', name: 'V2 Cat', count: 1, mode: 'move', to: 'Uncategorized' }, YES), x => x.cats.some(c => c[0] === 'V2 Cat') && x.menu.some(m => m.id === inCat.id && m.cat === 'V2 Cat')],
    ['order item', () => del(`/api/orders/${o.id}/items/${o.items[0].id}`), x => { const y = x.orders.find(z => z.id === o.id); return y && y.items.length === 2 && y.items[0].id === o.items[0].id && y.total === total0; }],
    ['whole order', () => del('/api/orders/' + o.id), x => x.orders.some(z => z.id === o.id && z.total === total0)],
  ];
  for (const [name, go, there] of checks) {
    const r = await go(), gone = !there(readJson(at(DATA))), t = (await recov()).trash[0], u = await undo(t.id);
    ok(r.code === 200 && gone && t.left === 120 && u.code === 200 && there(readJson(at(DATA))), `${name}: deleted, listed in Recovery (“${t.name}”), restored`);
  }
  ok(JSON.stringify(readJson(at(DATA)).menu) === orig, 'the menu is exactly as before, in the same order');
  ok((await recov()).trash.length === 0 && (await undo('x_nope')).code === 409, 'restored things leave the list; restoring twice is refused');

  console.log('Restores that would clash say why');
  await del('/api/tables/' + r1.id); await post('/api/tables', { floor: 'V2 Roof', name: 'R1', seats: 4 });
  let t = (await recov()).trash[0], u = await undo(t.id);
  ok(u.code === 409 && /already a table named R1/.test(u.body.error), 'table: ' + u.body.error);
  await del('/api/orders/' + o.id); const o2 = await newOrder(o.tableId, 1);
  t = (await recov()).trash[0]; u = await undo(t.id);
  ok(u.code === 409 && /has another order now/.test(u.body.error), 'order: ' + u.body.error);
  ok((await del(`/api/orders/${o2.id}/items/${o2.items[0].id}`)).body.removed === 1, 'removing the only item closes the order');
  ok((await undo(t.id)).code === 200, 'once the table is free again the first order can come back');
  await raw('/api/categories', 'POST', { op: 'delete', type: 'menu', name: 'V2 Cat', count: 1, mode: 'delete' }, YES);
  await post('/api/categories', { op: 'create', type: 'menu', name: 'v2 cat', color: '#112233' });
  t = (await recov()).trash[0]; u = await undo(t.id);
  ok(u.code === 409 && /already a category/.test(u.body.error), 'category: ' + u.body.error);
  await del('/api/menu/' + item.id); await raw('/api/categories', 'POST', { op: 'delete', type: 'menu', name: s.cats[0][0], count: (await state()).menu.filter(m => m.cat === s.cats[0][0]).length, mode: 'move', to: 'Uncategorized' }, YES);
  const it = (await recov()).trash.find(x => x.kind === 'item' && x.name === 'V2 Soup'); await undo(it.id);
  ok(readJson(at(DATA)).menu.find(m => m.id === item.id).cat === 'Uncategorized', 'an item whose category is gone comes back under Uncategorized');

  console.log('Payments');
  s = await state();
  const p = await newOrder(freeT()[0].id); await post(`/api/orders/${p.id}/send`);
  await raw('/api/orders/' + p.id, 'PATCH', { discType: 'amt', discVal: 10 });
  const two = await Promise.all([post(`/api/orders/${p.id}/pay`, { method: 'Cash', paid: 9999 }), post(`/api/orders/${p.id}/pay`, { method: 'Card' })]);
  ok(two.map(r => r.code).sort().join() === '200,409', 'paying twice at the same moment: one payment, one “already paid”');
  const saved = () => readJson(at(DATA)).orders.find(x => x.id === p.id), snap = JSON.stringify(saved());
  const late = await Promise.all([post(`/api/orders/${p.id}/send`), post(`/api/orders/${p.id}/bill`), post(`/api/orders/${p.id}/served`), post(`/api/orders/${p.id}/ready`), post(`/api/orders/${p.id}/items`, { menuId: plain[0].id, qty: 1 }), del(`/api/orders/${p.id}/items/${p.items[0].id}`), raw(`/api/orders/${p.id}/items/${p.items[0].id}`, 'PATCH', { qty: 9 }), raw('/api/orders/' + p.id, 'PATCH', { discVal: 500, discType: 'amt' })]);
  ok(late.every(r => r.code === 409) && JSON.stringify(saved()) === snap, 'an old screen on another tablet cannot reopen or change a paid bill');
  const tk = await newOrder(null); const early = await post(`/api/orders/${tk.id}/payfirst`, { method: 'bKash' });
  const again = [(await post(`/api/orders/${tk.id}/payfirst`)).code, (await post(`/api/orders/${tk.id}/pay`)).code, (await post(`/api/orders/${tk.id}/items`, { menuId: plain[0].id })).code].join();
  const col = await post(`/api/orders/${tk.id}/collect`);
  ok(early.code === 200 && again === '409,409,409' && col.code === 200 && col.body.status === 'paid' && col.body.method === 'bKash' && col.body.paidAt === early.body.earlyPayAt, 'pay-first takeaway: paid once, then collected and closed');

  console.log('Damaged requests');
  const h = fileHash();
  const badReq = await Promise.all([raw('/api/settings', 'POST', '{"name":"Half'), raw('/api/settings', 'POST', '[1]'), raw('/api/settings', 'POST', '"text"'), raw('/api/orders', 'POST', '{"tableId":')]);
  ok(badReq.every(r => r.code === 400) && fileHash() === h, 'half-received requests are refused and change nothing');

  console.log('Backups in the app');
  ok((await post('/api/backups')).code === 200, 'Back up now works');
  const b = (await recov()).backups[0], info = (await raw('/api/backups/' + b.id)).body, dl = await fetch(B + `/api/backups/${b.id}?download=1`, { headers: { cookie: cookieHeader() } });
  ok(info.bills > 0 && /attachment; filename="megapos-/.test(dl.headers.get('content-disposition')) && (await dl.json()).menu.length === info.items, 'a backup shows what is inside and downloads as a file');
  await post('/api/expenses', { details: 'After backup', amount: 1, cat: 'Uncategorized' });
  const name = (await state()).settings.name;
  ok((await raw(`/api/backups/${b.id}/restore`, 'POST', { name })).code === 428 && (await raw(`/api/backups/${b.id}/restore`, 'POST', { name: 'wrong' }, YES)).code === 400, 'restoring needs the confirmation and the restaurant name');
  ok((await raw(`/api/backups/${b.id}/restore`, 'POST', { name }, YES)).code === 200 && !readJson(at(DATA)).expenses.some(e => e.details === 'After backup'), 'restore brings back that moment');
  const was = (await recov()).backups.find(x => x.reason === 'restore');
  await raw(`/api/backups/${was.id}/restore`, 'POST', { name }, YES);
  ok(readJson(at(DATA)).expenses.some(e => e.details === 'After backup'), 'and it can be undone');
  ok((await raw('/api/backups/..%2F..%2Fdb')).code === 404, 'backup names cannot reach other files');
  const gone = await raw('/api/backups/20200101-000000000-daily/restore', 'POST', { name }, YES);
  fs.renameSync(at(DATA), at(DATA, 'kept')); fs.mkdirSync(at(DATA)); // the data file cannot be read or written now
  const stuck = await post('/api/expenses', { details: 'x', amount: 1, cat: 'Uncategorized' });
  fs.rmdirSync(at(DATA)); fs.renameSync(at(DATA, 'kept'), at(DATA));
  ok(gone.code === 404 && stuck.code >= 500 && (await raw('/api/state')).code === 200, 'a failed save or restore gives an error message; the server keeps running');
}

async function uiTest() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const uctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lr = await uctx.request.post(B + '/api/auth/login', { data: { login: '01711000000', password: 'owner-pass-1' } });
  if (!lr.ok()) throw new Error('ui sign-in failed: ' + lr.status());
  const page = await uctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = n => SHOT ? page.screenshot({ path: path.join(SHOT, 'v02-' + n + '.png') }) : null;
  const go = async h => { await page.goto(B + '/#' + h); await page.reload(); await page.waitForSelector('.nav'); await page.waitForTimeout(450); };
  try {
    console.log('Every delete button asks a second time');
    let s = await state();
    const plain = s.menu.filter(m => !(m.opts || []).length), free = s.tables.filter(t => !s.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
    const mk = async (tableId, n, sent) => { let o = (await post('/api/orders', { tableId, waiter: 'Karim' })).body; for (let i = 0; i < n; i++) o = (await post(`/api/orders/${o.id}/items`, { menuId: plain[i].id, qty: 1 })).body; if (sent) await post(`/api/orders/${o.id}/send`); return o; };
    const a = await mk(free[0].id, 2), v = await mk(free[1].id, 2, true); await post(`/api/orders/${v.id}/bill`);
    await post('/api/expenses', { details: 'V2 UI rent', amount: 700, cat: 'Uncategorized' }); await post('/api/cash-entries', { label: 'V2 UI cash', amount: 50, dir: 'out' });
    await post('/api/tables', { floor: 'V2 UI Floor', name: 'UI1', seats: 4 });
    const nOrd = async () => readJson(at(DATA));
    /* try No, Enter, Escape and clicking outside — nothing may change; then Yes */
    const each = async (name, route, press, done, prep) => {
      const again = async () => { await go(route); if (prep) await prep(); };
      let same = true, focus = true;
      for (const how of ['no', 'enter', 'escape', 'outside']) {
        await again(); const before = fileHash(); await press();
        await page.waitForSelector('#ask'); focus = focus && await page.evaluate(() => document.activeElement.id === 'ask-no');
        if (how === 'no') { await shot('ask-' + name.replace(/\W+/g, '-')); await page.click('#ask-no'); }
        if (how === 'enter') await page.keyboard.press('Enter');
        if (how === 'escape') await page.keyboard.press('Escape');
        if (how === 'outside') { await page.mouse.click(5, 5); same = same && await page.locator('#ask .again').isVisible(); await page.mouse.click(5, 5); } // once only warns
        await page.waitForTimeout(150);
        same = same && fileHash() === before && await page.locator('#ask').count() === 0;
      }
      await again(); await press(); await page.click('#ask-yes'); await page.waitForTimeout(500);
      const res = await done();
      ok(same && focus && res, `${name}: No, Enter, Escape and clicking outside keep it; Yes removes it` + (same && focus && res ? '' : ` [same ${same} focus ${focus} done ${res}]`));
    };
    await each('waiter on an order', '/t/' + a.id, () => page.locator('.wb-chip button').first().click(), async () => !(await nOrd()).orders.find(o => o.id === a.id).waiter);
    await each('order item (✕)', '/t/' + a.id, () => page.locator('button.del').first().click(), async () => (await nOrd()).orders.find(o => o.id === a.id).items.length === 1);
    await post(`/api/orders/${a.id}/items`, { menuId: plain[2].id, qty: 1 });
    await each('order item (lowered to 0)', '/t/' + a.id, () => page.locator('[onclick*="A.qty("]').first().click(), async () => (await nOrd()).orders.find(o => o.id === a.id).items.length === 1);
    await each('cancel order', '/t/' + a.id, () => page.evaluate(id => A.cancelOrder(id), a.id), async () => !(await nOrd()).orders.some(o => o.id === a.id));
    await each('bill item', '/t/' + v.id, () => page.locator('#modal-root button.del').first().click(), async () => (await nOrd()).orders.find(o => o.id === v.id).items.length === 1, () => page.evaluate(id => A_modals.billReview(id), v.id));
    await each('void bill', '/t/' + v.id, () => page.evaluate(id => A.voidOrder(id), v.id), async () => !(await nOrd()).orders.some(o => o.id === v.id));
    const mid = plain[plain.length - 1].id;
    await each('menu item', '/admin/menu', () => page.locator(`[onclick*="A.delItem('${mid}')"]`).click(), async () => !(await nOrd()).menu.some(m => m.id === mid), () => page.evaluate(id => A.itemModal(id), mid));
    await each('expense', '/admin/expenses', () => page.locator('tr', { hasText: 'V2 UI rent' }).locator('[onclick*="delExpense"]').click(), async () => !(await nOrd()).expenses.some(e => e.details === 'V2 UI rent'));
    await each('cash entry', '/admin/account', () => page.locator('.fin-cash-row', { hasText: 'V2 UI cash' }).locator('button').click(), async () => !(await nOrd()).cashEntries.some(e => e.label === 'V2 UI cash'));
    await each('table', '/admin/settings', () => page.locator('#modal-root .btn', { hasText: 'Delete' }).click(), async () => !(await nOrd()).tables.some(t => t.name === 'UI1'), () => page.locator('.tchip', { hasText: 'UI1' }).click());
    await post('/api/tables', { floor: 'V2 UI Floor', name: 'UI2', seats: 4 });
    await each('floor', '/admin/settings', () => page.locator('.floorblk', { has: page.locator('input[value="V2 UI Floor"]') }).locator('.fdel').click(), async () => !(await nOrd()).tables.some(t => t.floor === 'V2 UI Floor'));
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    ok((await post('/api/settings', { logo: PNG })).code === 200 && (await post('/api/settings', { logo: '' })).code === 428, 'removing the logo is refused without the confirmation');
    await go('/admin/settings'); await page.locator('button', { hasText: 'Remove' }).first().click(); await page.click('#ask-yes'); await page.locator('button', { hasText: 'Save settings' }).click(); await page.waitForTimeout(500);
    ok(!(await state()).settings.logo, 'the logo is removed after confirming and saving');
    /* rows inside the item editor: the typed text survives a "No" */
    await go('/admin/menu'); await page.click('text=Add item'); await page.fill('#m-name', 'Typed name');
    await page.evaluate(() => { OPTEDIT.push({ g: 'Spice', r: true, x: '' }); document.getElementById('optedit').innerHTML = optEditHTML(); });
    await page.locator('button', { hasText: 'Remove group' }).click(); await page.click('#ask-no');
    const kept = await page.inputValue('#m-name') === 'Typed name' && await page.evaluate(() => OPTEDIT.length === 1);
    await page.locator('button', { hasText: 'Remove group' }).click(); await page.click('#ask-yes');
    ok(kept && await page.inputValue('#m-name') === 'Typed name' && await page.evaluate(() => OPTEDIT.length === 0), 'option group: asks on top of the editor, and what you typed stays');
    await page.evaluate(() => A.close());

    console.log('Recovery page');
    await go('/admin/recovery'); await page.waitForSelector('.recrow'); await shot('recovery');
    const n = (await recov()).trash.length;
    ok(n > 5 && await page.locator('#rec-trash .recrow').count() === Math.min(25, n), `lists all ${n} deleted things`);
    await page.locator('#rec-trash .recrow', { hasText: 'V2 UI rent' }).locator('button').click(); await page.waitForTimeout(500);
    ok((await nOrd()).expenses.some(e => e.details === 'V2 UI rent') && await page.locator('#rec-trash .recrow', { hasText: 'V2 UI rent' }).count() === 0, 'Restore puts it back');
    await page.locator('#rec-backups button', { hasText: 'Back up now' }).click(); await page.waitForTimeout(600);
    await page.locator('#rec-backups .recrow').first().locator('button').click(); await page.waitForSelector('#ask');
    ok(await page.isDisabled('#ask-yes'), 'restoring a backup stays locked until the name is typed'); await shot('restore-backup');
    await page.fill('#ask-in', 'wrong'); const still = await page.isDisabled('#ask-yes'); await page.fill('#ask-in', s.settings.name);
    ok(still && await page.isEnabled('#ask-yes'), 'the wrong name keeps it locked, the right one opens it'); await page.click('#ask-no');
    await go('/admin/settings');
    ok(new RegExp(core.VERSION.replace(/\./g, '\\.')).test(await page.locator('#s-data').textContent()), 'Settings shows the version ' + core.VERSION);

    console.log('A double tap on Pay');
    s = await state(); const t3 = s.tables.find(t => !s.orders.some(o => o.tableId === t.id && o.status !== 'paid')), d = await mk(t3.id, 1, true);
    await go('/t/' + d.id); let pays = 0; page.on('request', r => { if (r.url().endsWith(d.id + '/pay')) pays++; });
    await page.evaluate(async id => { window.print = () => {}; await Promise.all([A.pay(id, 'Cash', 5000), A.pay(id, 'Cash', 5000)]); }, d.id);
    ok(pays === 1, 'sends one payment');

    console.log('The menu is in the middle');
    for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1100, 800], [1024, 768], [820, 1180], [768, 1024], [390, 844], [320, 640]]) {
      await page.setViewportSize({ width: w, height: h }); let good = true, why = '';
      for (const r of ['/tables', '/admin', '/admin/staff', '/admin/settings', '/admin/recovery']) {
        await go(r);
        const m = await page.evaluate(() => {
          const R = e => e.getBoundingClientRect(), nav = R(document.querySelector('.nav')), box = document.querySelector('.nav .tabs'), tabs = [...box.children].map(R), side = [...document.querySelectorAll('.navl > *, .nav .icons > *')].map(R);
          const l = tabs[0].left, r2 = tabs[tabs.length - 1].right, hit = tabs.some(t => side.some(b => t.left < b.right - .5 && t.right > b.left + .5 && t.top < b.bottom - .5 && t.bottom > b.top + .5));
          const scrolls = box.scrollWidth > box.clientWidth + 1;
          return { off: Math.abs((l + r2) / 2 - (nav.left + nav.right) / 2), hit, scrolls, seen: !scrolls || (() => { const o = R(box.querySelector('.on')), c = R(box); return o.left >= c.left - 1 && o.right <= c.right + 1; })(), page: document.documentElement.scrollWidth - innerWidth, lines: new Set(tabs.map(t => Math.round(t.top))).size };
        });
        if (m.hit || m.page > 0 || m.lines !== 1 || !m.seen || (!m.scrolls && m.off > 2)) { good = false; why += ` ${r} ${JSON.stringify(m)}`; }
        if (r === '/tables' || r === '/admin' || r === '/admin/recovery') await shot(`nav-${w}-${r.replace(/\W+/g, '')}`);
      }
      ok(good, `${w}×${h}: POS and Admin menus are centred, on one line, nothing overlaps` + why);
    }
    await page.setViewportSize({ width: 390, height: 844 }); await go('/admin/menu');
    await page.evaluate(id => A.itemModal(id), plain[0].id); await page.locator('[onclick*="A.delItem("]').first().click(); await shot('ask-phone');
    ok(await page.locator('#ask .sheet').evaluate(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), 'the question fits on a phone'); await page.click('#ask-no');

    console.log('Start with real data');
    await page.setViewportSize({ width: 1440, height: 900 }); await go('/admin/settings');
    await page.locator('button', { hasText: 'Start with real data' }).click(); await page.waitForSelector('#ask'); await shot('golive');
    ok(await page.isDisabled('#ask-yes'), 'locked until the restaurant name is typed');
    await page.fill('#ask-in', s.settings.name); await page.click('#ask-yes'); await page.waitForTimeout(1200);
    const g = await nOrd(), st = await state();
    ok(g.settings.live && !g.orders.length && !g.expenses.length && !g.cashEntries.length && g.menu.length > 10 && g.tables.length > 5 && g.slEmployees.length > 0, 'sample sales are gone; menu, tables and staff stay');
    ok((await recov()).backups.some(b => b.reason === 'golive'), 'a backup was made first');
    ok((await raw('/api/demo', 'POST', { op: 'seed', name: st.settings.name }, YES)).code === 403 && (await raw('/api/demo', 'POST', { op: 'clear', name: st.settings.name }, YES)).code === 403, 'after that, the sample data tools are refused');
    await go('/admin/settings'); await shot('live');
    ok(await page.locator('button', { hasText: /sample data|Start with real/ }).count() === 0, 'and their buttons are gone');
    ok(!errors.length, 'no page errors ' + errors.join(' | '));
  } finally { await browser.close(); }
}

(async () => {
  let fatal;
  const only = process.env.V02_ONLY;
  try {
    if (!only || only === 'store') { await yearTest(); await damageTest(); await killTest(); await backupTest(); }
    if (only !== 'store') {
      await start(); await signIn(); if (only !== 'ui') await apiTest();
      server.kill(); await start(); await signIn(); // everything must survive a restart
      await uiTest();
    }
  } catch (e) { fatal = e; }
  if (server) server.kill();
  await sleep(200);
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
  if (fatal) console.log('FATAL ' + (fatal.stack || fatal));
  process.exit(fatal ? 2 : fail ? 1 : 0);
})();
