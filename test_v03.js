/* MegaPOS v0.2-b phase 3 — sign-in, PINs, devices, roles and activity.
   Self-contained: starts its own server on a free port with its own temporary data folder,
   so it never touches data/db.json or a running MegaPOS. It signs in by itself: node test_v03.js */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn, execFileSync } = require('child_process');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_OWNER_CODE']) delete process.env[k];
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v03-')), DATA = path.join(ROOT, 'data'); fs.mkdirSync(DATA);
process.env.MEGAPOS_DATA_DIR = DATA;
const access = require('./access'), roles = require('./roles'), core = require('./core');
const SHOT = process.env.MEGAPOS_SHOT_DIR;
let pass = 0, fail = 0, server, B, PORT;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FILE = path.join(DATA, 'db.json'), disk = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function start(env = {}) {
  PORT = await freePort(); B = 'http://localhost:' + PORT;
  server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, PORT, HOST: '127.0.0.1', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/auth')).ok) return; } catch {} await sleep(100); }
  throw new Error('server did not start');
}
/* a browser: keeps its cookies like a real one. head() adds headers, so it can pretend to be somewhere else */
function browser(head = {}) {
  const jar = {};
  const call = (p, method = 'GET', body, more = {}) => new Promise((done, bad) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { host: 'localhost:' + PORT, 'content-type': 'application/json', 'x-confirm': '1', cookie: Object.entries(jar).map(c => c.join('=')).join('; '), ...head, ...more } }, r => {
      const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => {
        (r.headers['set-cookie'] || []).forEach(c => { const [k, ...v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = v.join('='); });
        let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { b = null; } done({ code: r.statusCode, body: b, headers: r.headers });
      });
    }); req.on('error', bad); if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body)); req.end();
  });
  return { jar, call, get: p => call(p), post: (p, b) => call(p, 'POST', b || {}), patch: (p, b) => call(p, 'PATCH', b), put: (p, b) => call(p, 'PUT', b), del: p => call(p, 'DELETE') };
}
const OWNER = { name: 'Rahim Uddin', login: '01711 000000', password: 'owner-pass-1' };
const owner = browser();
const must = r => { if (r.code !== 200) throw new Error(r.code + ' ' + JSON.stringify(r.body)); return r.body; };

/* ---------- 1. the first owner ---------- */
async function setupTest() {
  console.log('First owner');
  let a = (await owner.get('/api/auth')).body;
  ok(a.setup && a.here && !a.me && !a.people.length, 'a restaurant without an owner asks for one');
  const closed = await Promise.all(['/api/state', '/api/sales', '/api/recovery', '/api/access', '/api/activity', '/api/backups/x?download=1'].map(p => owner.get(p)));
  ok(closed.every(r => r.code === 401 && !r.body.orders), 'nothing can be read before signing in');
  ok((await owner.post('/api/orders', { tableId: 't1' })).code === 401, 'and nothing can be changed');
  const far = [browser({ host: 'pos.example.com' }), browser({ 'x-forwarded-for': '10.0.0.9' }), browser({ host: '192.168.0.5:' + PORT })];
  const tried = await Promise.all(far.map(b => b.post('/api/auth/setup', OWNER)));
  ok(tried.every(r => r.code === 403) && !disk().people.length, 'from another computer nobody can become the owner without a code');
  ok((await owner.post('/api/auth/setup', { ...OWNER, password: 'short' })).code === 400 && (await owner.post('/api/auth/setup', { ...OWNER, login: 'x' })).code === 400 && (await owner.post('/api/auth/setup', { ...OWNER, password: '11111111' })).code === 400, 'a weak password or a wrong phone number is refused');
  const code = execFileSync(process.execPath, ['manage.js', 'owner-code'], { cwd: __dirname, env: process.env }).toString().match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0];
  ok((await far[0].post('/api/auth/setup', { ...OWNER, code: 'AAAA-BBBB-CCCC' })).code === 403, 'a wrong code is refused');
  const r = await far[0].post('/api/auth/setup', { ...OWNER, code: code.toLowerCase().replace(/-/g, ' ') });
  ok(r.code === 200 && (await far[0].get('/api/state')).code === 200, 'with the one-time code the owner is set up and signed in');
  const c = String(r.headers['set-cookie']);
  ok(/HttpOnly/.test(c) && /SameSite=Strict/.test(c), 'the sign-in cookie cannot be read by scripts or used by other websites');
  ok((await far[1].post('/api/auth/setup', { ...OWNER, login: '01999999999', code })).code === 403 && (await owner.post('/api/auth/setup', { ...OWNER, login: '01999999999' })).code === 403 && disk().people.length === 1, 'the code works once, and there is no second first owner');
  a = await owner.post('/api/auth/login', { login: '+880 1711-000000', password: OWNER.password });
  ok(a.code === 200, 'the phone number works however it is written');
  const raw = fs.readFileSync(FILE, 'utf8');
  ok(!raw.includes(OWNER.password) && !Object.values(owner.jar).some(t => raw.includes(t)), 'passwords and sign-in keys are not readable in the data file');
}

/* ---------- 2. people, PINs, devices ---------- */
const P = {}, tablet = browser();
async function peopleTest() {
  console.log('People, PINs and devices');
  const add = async (key, body) => { const r = await owner.post('/api/people', body); P[key] = r.body.id; return r; };
  ok((await add('karim', { name: 'Karim', role: 'waiter', pin: '2580' })).code === 200 && (await add('nadia', { name: 'Nadia', role: 'cashier', pin: '7391' })).code === 200 && (await add('babul', { name: 'Babul', role: 'kitchen', pin: '4826' })).code === 200
    && (await add('farhana', { name: 'Farhana', role: 'manager', login: 'Farhana@Choros.com', password: 'manager-pass' })).code === 200, 'the owner adds people with a PIN or a password');
  const bad = await Promise.all([['1111', 'waiter'], ['1234', 'waiter'], ['12', 'waiter'], ['8362', 'nope']].map(([pin, role], i) => owner.post('/api/people', { name: 'Bad ' + i, role, pin })));
  ok(bad.every(r => r.code === 400) && (await owner.post('/api/people', { name: 'karim', role: 'waiter', pin: '8362' })).code === 409, 'easy PINs, unknown roles and double names are refused');
  ok((await owner.post('/api/people', { name: 'Two', role: 'waiter', login: '01711000000', password: 'something-9' })).code === 409, 'one phone number belongs to one person');
  ok((await owner.post('/api/people', { name: 'Boss', role: 'owner', pin: '8362' })).code === 400 && !disk().people.some(p => p.name === 'Boss'), 'an owner cannot have only a PIN');

  ok((await tablet.get('/api/auth')).body.people.length === 0 && (await tablet.post('/api/auth/pin', { person: P.karim, pin: '2580' })).code === 403, 'a device that is not connected shows no names and takes no PIN');
  await tablet.post('/api/auth/login', { login: OWNER.login, password: OWNER.password }); await tablet.post('/api/devices', { name: 'Front tablet' }); await tablet.post('/api/auth/logout');
  let a = (await tablet.get('/api/auth')).body;
  ok(!a.me && a.device.name === 'Front tablet' && a.people.map(p => p.name).join() === 'Karim,Nadia,Babul', 'a connected device shows who has a PIN');
  ok((await tablet.post('/api/auth/pin', { person: P.karim, pin: '2580' })).code === 200 && (await tablet.get('/api/auth')).body.me.name === 'Karim', 'the right PIN signs in');
  const stolen = browser(); Object.entries(tablet.jar).filter(([k]) => /_s_/.test(k)).forEach(([k, v]) => { stolen.jar[k] = v; });
  ok((await stolen.get('/api/state')).code === 401, 'a PIN sign-in copied to another device does not work');

  console.log('Wrong tries');
  await tablet.post('/api/auth/logout'); const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await tablet.post('/api/auth/pin', { person: P.nadia, pin: '000' + i })).code);
  const right = await tablet.post('/api/auth/pin', { person: P.nadia, pin: '7391' });
  ok(codes.join() === '401,401,401,401,401,429' && right.code === 429 && right.body.wait > 20 && right.body.wait <= 30, 'after 5 wrong PINs even the right one has to wait 30 seconds');
  ok((await tablet.post('/api/auth/pin', { person: P.karim, pin: '2580' })).code === 200, 'other people can still sign in');
  await owner.patch('/api/people/' + P.nadia, { pin: '7392' }); await tablet.post('/api/auth/logout');
  ok((await tablet.post('/api/auth/pin', { person: P.nadia, pin: '7392' })).code === 200, 'a new PIN from the owner works at once');
  const ghost = await browser().post('/api/auth/login', { login: '01999888777', password: 'whatever-1' }), miss = await browser().post('/api/auth/login', { login: OWNER.login, password: 'whatever-1' });
  ok(ghost.code === 401 && miss.code === 401 && ghost.body.error === miss.body.error, 'the message does not tell whether a phone number is known');
  await sleep(50); server.kill(); await sleep(200); await start(); // same data; the port is new, so the cookies get new names
  for (const b of [owner, tablet]) for (const k of Object.keys(b.jar)) { b.jar[k.replace(/\d+$/, PORT)] = b.jar[k]; delete b.jar[k]; }
  ok((await owner.get('/api/state')).code === 200 && (await tablet.get('/api/auth')).body.me.name === 'Nadia', 'people stay signed in when MegaPOS restarts');

  console.log('Signing people out');
  const m1 = browser(), m2 = browser(), login = { login: 'farhana@choros.com', password: 'manager-pass' };
  await m1.post('/api/auth/login', login); await m2.post('/api/auth/login', login);
  ok((await m1.post('/api/auth/password', { current: 'wrong-pass', password: 'manager-new1' })).code === 400 && (await m2.get('/api/state')).code === 200, 'changing my password needs the current one');
  ok((await m1.post('/api/auth/password', { current: 'manager-pass', password: 'manager-new1' })).code === 200 && (await m1.get('/api/state')).code === 200 && (await m2.get('/api/state')).code === 401, 'then my other devices are signed out');
  await owner.patch('/api/people/' + P.farhana, { on: false });
  ok((await m1.get('/api/state')).code === 401 && (await m1.post('/api/auth/login', { ...login, password: 'manager-new1' })).code === 401, 'someone who is turned off is signed out at once and cannot return');
  await owner.patch('/api/people/' + P.farhana, { on: true });
  ok((await m1.get('/api/state')).code === 401 && (await m1.post('/api/auth/login', { ...login, password: 'manager-new1' })).code === 200, 'turned on again, the old password works again');
  const copy = { ...m1.jar }; await m1.post('/api/auth/logout'); Object.assign(m1.jar, copy);
  ok((await m1.get('/api/state')).code === 401, 'after signing out the old cookie is worthless');
  const dev = (await owner.get('/api/access')).body.devices[0]; await owner.del('/api/devices/' + dev.id);
  ok((await tablet.get('/api/state')).code === 401 && !(await tablet.get('/api/auth')).body.device, 'disconnecting a tablet signs out everyone who used a PIN there');
  const me = disk().people[0].id;
  ok((await owner.del('/api/people/' + me)).code === 403 && (await owner.patch('/api/people/' + me, { on: false })).code === 403 && (await owner.patch('/api/people/' + me, { role: 'waiter' })).code === 403, 'the owner cannot delete, turn off or demote themselves');

  console.log('Other websites');
  const evil = await owner.call('/api/expenses', 'POST', { amount: 5, cat: 'Uncategorized' }, { 'sec-fetch-site': 'cross-site' }), evil2 = await owner.call('/api/expenses', 'POST', { amount: 5, cat: 'Uncategorized' }, { origin: 'https://evil.example' });
  ok(evil.code === 403 && evil2.code === 403, 'a request from another website is refused');
}

/* ---------- 3. every action, with and without its permission ---------- */
let ROLE; const probe = browser();
const give = async (perms, discMax = 100) => must(await owner.patch('/api/roles/' + ROLE, { perms, discMax }));
async function permissionTest() {
  console.log('Every action needs its permission');
  ROLE = must(await owner.post('/api/roles', { name: 'Probe' })).id;
  must(await owner.post('/api/people', { name: 'Probe', role: ROLE, login: 'probe@x.com', password: 'probe-pass' })); must(await probe.post('/api/auth/login', { login: 'probe@x.com', password: 'probe-pass' }));
  const S = must(await owner.get('/api/state')), plain = S.menu.filter(m => m.available && !(m.opts || []).length && !(m.components || []).length)[0], E = S.sl.employees.filter(e => e.status === 'active'), today = core.dayKey();
  const table = async () => must(await owner.get('/api/state')).tables.find(t => t.status === 'free').id;
  const mk = (path, body) => async () => must(await owner.post(path, body)).id;
  let n = 0; const nm = p => p + ' ' + ++n;
  const ord = async (o = {}) => { let x = must(await owner.post('/api/orders', o.tk ? { takeaway: true } : { tableId: await table(), waiter: 'Karim' })); if (o.empty) return x; x = must(await owner.post(`/api/orders/${x.id}/items`, { menuId: plain.id })); for (const s of o.do || []) x = must(await owner.post(`/api/orders/${x.id}/${s}`, { method: 'Cash', paid: 99999 })); return x; };
  const O = (method, tail, body, o) => async () => { const x = await ord(o); return [method, `/api/orders/${x.id}${tail.replace(':line', (x.items[0] || {}).id)}`, body]; };
  const at = (method, make, tail, body) => async () => [method, tail.replace(':id', await make()), typeof body === 'function' ? body() : body];
  const bin = async kind => { if (kind === 'person') { const none = await mk('/api/roles', { name: nm('Empty') })(), id = await mk('/api/people', { name: nm('Bin'), role: none, pin: '8362' })(); await owner.del('/api/people/' + id); } if (kind === 'role') { const id = await mk('/api/roles', { name: nm('BinRole') })(); await owner.del('/api/roles/' + id); }
    if (kind === 'expense') { const id = await mk('/api/expenses', { amount: 7, cat: 'Uncategorized' })(); await owner.del('/api/expenses/' + id); } return { id: must(await owner.get('/api/recovery')).trash.find(t => t.kind === kind).id }; };
  const backup = async () => must(await owner.get('/api/recovery')).backups[0].id, week = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); })();
  const payroll = async i => must(await owner.get('/api/staff/payroll?period=' + today.slice(0, 7))).rows[i];
  const lv = async () => { const b = must(await owner.post('/api/staff/leave', { employeeId: E[2].id, leaveType: 'Casual', fromDate: today, toDate: today, reason: 'x' })); return b.id; };
  const bkBody = (o = {}, days = 9) => ({ d: core.dayKey(Date.now() + days * 86400000), from: days ? 1080 : 0, to: 1440, kind: 'T', at: [S.tables[n % S.tables.length].id], guests: 2, name: 'Guest', phone: '0170', ...o });
  const bk = (method, tail, body, days = 9, o) => async () => [method, `/api/bookings/${must(await owner.post('/api/bookings', bkBody({ ...o, ...(days ? {} : { at: [await table()] }) }, days))).id}${tail}`, body];
  /* [what is needed, the request]; a function makes something fresh first. "a+b" = both, "" = everyone who is signed in */
  const T = [
    ['', ['GET', '/api/state']], ['sales.see+exp.see', ['GET', '/api/summary']], ['account.see', ['GET', '/api/account?range=day']], ['sales.see', ['GET', '/api/sales?range=day']],
    ['menu.cats', ['GET', '/api/categories?type=menu&name=Uncategorized']], ['exp.edit', ['GET', '/api/categories?type=expense&name=Uncategorized']],
    ['menu.cats', ['POST', '/api/categories', { op: 'move', type: 'menu', name: 'Drinks', before: null }]], ['exp.edit', ['POST', '/api/categories', { op: 'move', type: 'expense', name: 'Rent', before: null }]],
    ['menu.cats', () => ['POST', '/api/categories', { op: 'create', type: 'menu', name: nm('C'), color: '#112233' }]], ['exp.add', () => ['POST', '/api/categories', { op: 'create', type: 'expense', name: nm('C'), color: '#112233' }]],
    ['exp.edit', async () => { const name = nm('C'); must(await owner.post('/api/categories', { op: 'create', type: 'expense', name, color: '#112233' })); return ['POST', '/api/categories', { op: 'delete', type: 'expense', name, count: 0 }]; }],
    ['menu.cats+menu.delete', async () => { const name = nm('C'); must(await owner.post('/api/categories', { op: 'create', type: 'menu', name, color: '#112233' })); must(await owner.post('/api/menu', { name: nm('M'), price: 5, cat: name })); return ['POST', '/api/categories', { op: 'delete', type: 'menu', name, count: 1, mode: 'delete' }]; }],
    ['exp.see', ['GET', '/api/expenses?range=month']], ['exp.add', ['POST', '/api/expenses', { amount: 3, cat: 'Uncategorized' }]], ['exp.edit', at('DELETE', mk('/api/expenses', { amount: 4, cat: 'Uncategorized' }), '/api/expenses/:id')],
    ['cash.edit', ['POST', '/api/cash-entries', { label: 'Float', amount: 5, dir: 'in' }]], ['cash.edit', at('DELETE', mk('/api/cash-entries', { label: 'x', amount: 5 }), '/api/cash-entries/:id')],
    ['menu.edit', () => ['POST', '/api/menu', { name: nm('M'), price: 9, cat: 'Uncategorized' }]], ['menu.edit', at('PATCH', mk('/api/menu', { name: 'Tea', price: 9, cat: 'Uncategorized' }), '/api/menu/:id', { name: 'Tea 2', price: 9 })],
    ['menu.price', at('PATCH', mk('/api/menu', { name: 'Tea', price: 9, cat: 'Uncategorized' }), '/api/menu/:id', { name: 'Tea', price: 10 })], ['menu.price', at('PATCH', mk('/api/menu', { name: 'Tea', price: 9, cat: 'Uncategorized', parcelFee: 0 }), '/api/menu/:id', { parcelFee: 5 })],
    ['menu.delete', at('DELETE', mk('/api/menu', { name: 'Tea', price: 9, cat: 'Uncategorized' }), '/api/menu/:id')],
    ['menu.edit', ['POST', '/api/menu/import', { op: 'parse', filename: 't.csv', data: Buffer.from('Name,Price\nImp Probe,5\n').toString('base64') }]],
    ['menu.edit+menu.cats', ['POST', '/api/menu/import', { op: 'commit', items: [{ name: nm('Imp'), price: 5, cat: 'Uncategorized', opts: [] }], dupMode: 'skip', backup: false }]],
    ['settings.edit', () => ['POST', '/api/settings', { addr: nm('Road') }]], ['settings.print', () => ['POST', '/api/settings', { rollSize: ++n % 2 ? '80' : '57', billStyle: '2' }]],
    ['access.recovery', async () => ['POST', '/api/recovery/restore', await bin('expense')]], ['access.recovery+access.people', async () => ['POST', '/api/recovery/restore', await bin('person')]], ['access.recovery+access.roles', async () => ['POST', '/api/recovery/restore', await bin('role')]],
    ['access.recovery', ['POST', '/api/backups']], ['access.recovery', async () => ['GET', '/api/backups/' + await backup()]], ['access.download', async () => ['GET', `/api/backups/${await backup()}?download=1`]], ['access.recovery', ['POST', '/api/backups/20200101-000000000-daily/restore', { name: 'x' }], 404],
    ['settings.tables', () => ['POST', '/api/tables', { name: nm('Z'), floor: 'Roof' }]], ['settings.tables', async () => { const r = must(await owner.post('/api/tables', { name: nm('Z'), floor: 'Roof' })); return ['PATCH', '/api/tables/' + r.table.id, { seats: 6 }]; }],
    ['settings.tables', async () => { const r = must(await owner.post('/api/tables', { name: nm('Z'), floor: 'Roof' })); return ['DELETE', '/api/tables/' + r.table.id]; }], ['settings.tables', async () => { const f = nm('F'); must(await owner.post('/api/tables', { name: nm('Z'), floor: f })); return ['POST', '/api/floors', { op: 'rename', from: f, to: nm('F') }]; }],
    ['staff.see', ['GET', '/api/staff/dashboard']], ['staff.see', ['GET', '/api/staff/schedule?weekStart=' + week]], ['staff.see', ['GET', '/api/staff/presets']], ['staff.see', ['GET', '/api/staff/attendance?date=' + today]], ['staff.see', ['GET', '/api/staff/leave']], ['staff.see', ['GET', '/api/staff/rules']],
    ['staff.pay', ['PUT', '/api/staff/rules', { graceMinutes: 11 }]], ['staff.schedule', ['PUT', '/api/staff/presets', { presets: [] }]], ['staff.schedule', ['POST', '/api/staff/schedule/cell', { employeeId: E[0].id, date: today, preset: 'p_off' }], 400], ['staff.schedule', ['POST', '/api/staff/schedule/copy-week', { weekStart: week }], 400],
    ['staff.attendance', ['POST', '/api/staff/attendance/punch', { employeeId: E[1].id, type: 'in' }]], ['staff.attendance', async () => { const l = disk().slAttendance.slice(-1)[0]; return ['PATCH', '/api/staff/attendance/' + l.id, { note: 'checked', breakMin: 5 }]; }],
    ['staff.schedule', ['POST', '/api/staff/leave', { employeeId: E[3].id, leaveType: 'Casual', fromDate: today, toDate: today }], 400], ['staff.schedule', async () => { const l = disk().slLeave.find(x => x.status === 'Pending'); return ['PATCH', `/api/staff/leave/${l ? l.id : 'x'}/decide`, { status: 'Rejected' }]; }, 400],
    ['staff.pay', ['GET', '/api/staff/payroll?period=' + today.slice(0, 7)]], ['staff.pay', async () => ['POST', `/api/staff/payroll/${(await payroll(0)).id}/adjustment`, { category: 'bonus', type: 'BONUS', amount: 50, reason: 'x' }], 400], ['staff.pay', async () => ['POST', `/api/staff/payroll/${(await payroll(1)).id}/pay`, { method: 'Cash' }], 400], ['staff.pay', ['POST', '/api/staff/payroll/batch-pay', { period: today.slice(0, 7), method: 'Cash' }], 400],
    ['staff.edit', () => ['POST', '/api/staff/employees', { fullName: nm('Emp'), roleTitle: 'Waiter', department: 'Service' }]], ['staff.edit', ['PATCH', '/api/staff/employees/' + E[4].id, { phone: '0170', baseRate: E[4].baseRate }]], ['staff.pay', ['PATCH', '/api/staff/employees/' + E[4].id, { baseRate: E[4].baseRate + 100 }]],
    ['tables.see', O('GET', '')], ['takeaway', O('GET', '', undefined, { tk: 1 })], ['bills.reprint', O('GET', '', undefined, { do: ['send', 'pay'] })],
    ['orders.take', async () => ['POST', '/api/orders', { tableId: await table() }]], ['takeaway', ['POST', '/api/orders', { takeaway: true }]], ['orders.take', O('PATCH', '', { guests: 3 })], ['takeaway', O('PATCH', '', { customerName: 'A' }, { tk: 1 })], ['bills.discount', O('PATCH', '', { discType: 'pct', discVal: 5 })],
    ['orders.take', O('DELETE', '', undefined, { empty: 1 })], ['orders.cancel', O('DELETE', '?force=1', undefined, { do: ['send'] })], ['bills.delete', O('DELETE', '?force=1', undefined, { tk: 1, do: ['payfirst'] })],
    ['orders.take', O('POST', '/items', { menuId: plain.id })], ['takeaway', O('POST', '/items', { menuId: plain.id }, { tk: 1 })], ['orders.take', O('PATCH', '/items/:line', { qty: 2 })], ['orders.changeSent', O('PATCH', '/items/:line', { qty: 2 }, { do: ['send', 'bill'] })], ['orders.take', O('DELETE', '/items/:line')], ['orders.changeSent', O('DELETE', '/items/:line', undefined, { do: ['send', 'bill'] })],
    ['orders.take', O('POST', '/send')], ['takeaway', O('POST', '/send', {}, { tk: 1 })], ['kitchen.ready', O('POST', '/ready', {}, { do: ['send'] })], ['orders.take', O('POST', '/bill', {}, { do: ['send'] })], ['orders.take', O('POST', '/served', {}, { do: ['send', 'ready'] })], ['bills.pay', O('POST', '/pay', { method: 'Cash', paid: 99999 }, { do: ['send'] })], ['bills.pay', O('POST', '/payfirst', { method: 'Cash' }, { tk: 1 })],
    ['takeaway', O('POST', '/collect', {}, { tk: 1, do: ['payfirst'] })], ['kitchen.ready', O('POST', '/barista', { status: 'ready' }, { do: ['send'] })],
    ['access.people|access.roles', ['GET', '/api/access']], ['access.activity', ['GET', '/api/activity']], ['access.people', ['POST', '/api/people', { name: '', role: 'waiter' }], 400], ['access.people', async () => ['PATCH', '/api/people/' + P.karim, { name: 'Karim' }], 403], ['access.people', ['DELETE', '/api/people/nobody'], 404],
    ['access.roles', () => ['POST', '/api/roles', { name: nm('R') }]], ['access.roles', at('PATCH', () => mk('/api/roles', { name: nm('R') })(), '/api/roles/:id', () => ({ name: nm('R') }))], ['access.roles', at('DELETE', () => mk('/api/roles', { name: nm('R') })(), '/api/roles/:id')], ['access.people', ['DELETE', '/api/devices/nothing'], 404], ['access.people', ['POST', '/api/devices', { name: '' }], 400],
    ['book.see', ['GET', '/api/bookings']], ['book.edit', () => ['POST', '/api/bookings', bkBody()]], ['book.edit+bills.pay', () => ['POST', '/api/bookings', bkBody({ adv: 50 })]], ['book.edit', bk('PATCH', '', { guests: 5 })], ['book.edit', bk('POST', '/charge', { name: 'Cake', amount: 5 })], ['book.edit', bk('POST', '/here', {}, 0)],
    ['bills.pay', bk('POST', '/pay', { amount: 5 })], ['book.cancel', bk('POST', '/cancel', {})], ['book.cancel+bills.pay', bk('POST', '/cancel', { back: 50 }, 9, { adv: 50 })], ['book.cancel+bills.pay', bk('POST', '/giveback', { amount: 5 }, 9, { adv: 50 })],
    ['settings.tables', () => ['POST', '/api/lounges', { name: nm('L') }]], ['settings.tables', at('PATCH', () => mk('/api/lounges', { name: nm('L') })(), '/api/lounges/:id', { cap: 5 })], ['settings.tables', at('DELETE', () => mk('/api/lounges', { name: nm('L') })(), '/api/lounges/:id')], ['settings.tables', ['POST', '/api/bookset', { late: 20 }]],
    ['access.recovery|access.download', ['GET', '/api/recovery']], ['', ['POST', '/api/auth/password', { current: 'x' }], 400],
    /* v0.3: discounts report, coupons, stored money, paying a due expense */
    ['sales.see', ['GET', '/api/discounts?range=month']], ['bills.discount', ['GET', '/api/coupon-check?code=NOPE&sub=100']],
    ['settings.coupons', ['GET', '/api/coupons']],
    ['settings.coupons', () => ['POST', '/api/coupons', { code: nm('CP').replace(/\s/g, ''), type: 'pct', val: 5, channels: { Table: true } }]],
    ['settings.coupons', at('PATCH', mk('/api/coupons', { code: nm('CP').replace(/\s/g, ''), type: 'pct', val: 5, channels: { Table: true } }), '/api/coupons/:id', { val: 6, channels: { Table: true } })],
    ['settings.coupons', at('DELETE', mk('/api/coupons', { code: nm('CP').replace(/\s/g, ''), type: 'pct', val: 5, channels: { Table: true } }), '/api/coupons/:id')],
    ['acc.store', ['POST', '/api/stored', { person: nm('P'), method: 'Cash', amount: 5 }]],
    ['acc.store', at('POST', mk('/api/stored', { person: nm('P'), method: 'Cash', amount: 5 }), '/api/stored/:id/return', { back: 2 })],
    ['acc.store', at('DELETE', mk('/api/stored', { person: nm('P'), method: 'Cash', amount: 5 }), '/api/stored/:id')],
    ['exp.edit', at('POST', mk('/api/expenses', { amount: 4, cat: 'Uncategorized', due: true, dueDate: today }), '/api/expenses/:id/pay', { method: 'Cash' })],
    ['exp.add', () => ['POST', '/api/recurring', { label: nm('Rec'), cat: 'Rent', amount: 100, dom: 5 }]],
    ['exp.edit', at('PATCH', mk('/api/recurring', { label: nm('Rec'), cat: 'Rent', amount: 100, dom: 5 }), '/api/recurring/:id', { amount: 200 })],
    ['exp.edit', at('DELETE', mk('/api/recurring', { label: nm('Rec'), cat: 'Rent', amount: 100, dom: 5 }), '/api/recurring/:id')],
  ];
  /* instead of these, more than one permission opens the door */
  const OTHER = { 'orders.take': ['bills.pay', 'kitchen.ready', 'bills.discount'], takeaway: ['bills.pay', 'kitchen.ready', 'bills.discount', 'bills.see', 'kitchen.see', 'cafe.see', 'orders.take'], 'tables.see': ['bills.see', 'bills.pay', 'kitchen.see', 'cafe.see'], 'kitchen.ready': ['orders.take', 'takeaway', 'bills.pay'], 'menu.edit': ['menu.price'], 'staff.edit': ['staff.pay'] };
  const wrong = [], hit = new Set(); let refusedN = 0;
  for (const [want, make, least] of T) {
    const needs = want.split('+').filter(Boolean), either = want.includes('|'), [m, p, b] = typeof make === 'function' ? await make() : make, label = `${want}: ${m} ${p}`;
    const rule = access.ruleFor(m, p.split('?')[0]); hit.add(access._test.RULES.find(r => r[0] === m && r[1].test(p.split('?')[0])));
    const before = needs.length ? 1 : 0;
    if (before) {
      await give([]); let r = await probe.call(p, m, b); refusedN++;
      if (r.code !== 403) wrong.push(label + ' was allowed without any permission: ' + r.code);
      if (!either) for (const k of needs) { // everything except this one (and what depends on it)
        const alt = (OTHER[k] || []).filter(x => !(x === 'orders.take' && k === 'takeaway' && m === 'POST' && p === '/api/orders'));
        await give(roles.ALL.filter(x => x !== k && roles.SEE[x] !== k && !alt.includes(x) && !alt.includes(roles.SEE[x]))); r = await probe.call(p, m, b); refusedN++;
        if (r.code !== 403) wrong.push(label + ' was allowed without ' + k + ': ' + r.code);
      }
    }
    await give(either ? [want.split('|')[0]] : needs); const r = await probe.call(p, m, b);
    if (least ? r.code !== 200 && r.code !== least : r.code !== 200) wrong.push(`${label} with the permission: ${r.code} ${JSON.stringify(r.body).slice(0, 140)}`);
  }
  ok(!wrong.length, `${T.length} actions: ${refusedN} tries without the permission were refused, all worked with it` + (wrong.length ? '\n      ' + wrong.join('\n      ') : ''));
  const left = access._test.RULES.filter(r => !hit.has(r)).map(r => r[0] + ' ' + r[1].source.replace(/\\\//g, '/'));
  /* the main computer and the internet (what they do is tested in test_v04.js) */
  const L = '/api/link', code = async (m, p) => (await probe.call(p, m, m === 'POST' ? {} : undefined)).code; await give([]); const none = [await code('GET', L), await code('POST', L + '/update'), await code('POST', L + '/now'), await code('POST', L + '/unlock'), await code('POST', L + '/pretend')];
  await give(roles.ALL); const all = [await code('GET', L), await code('DELETE', L), await code('POST', L + '/code'), await code('POST', L + '/connect')];
  ok(none.join() === '403,403,409,409,404' && all.join() === '200,403,403,403', 'connecting and disconnecting a main computer is for the owner only; anybody may try to connect again or type an unlock code' + ` [${none} ${all}]`);
  while (left.some(x => x.includes('/api/link'))) left.splice(left.findIndex(x => x.includes('/api/link')), 1);
  /* organisations (test_v06.js): here only that it is for the owner, and only online */
  const ans = await probe.post('/api/org/answer', { org: 'x', part: 'sales', on: true }), oa = await owner.post('/api/org/answer', { org: 'x', part: 'sales', on: true });
  ok(ans.code === 403 && oa.code === (process.env.DATABASE_URL ? 404 : 409), 'what an organisation may see is only for the owner to answer, and only online' + ` [${ans.code} ${oa.code}]`); left.splice(left.findIndex(x => x.includes('/api/org/')), 1);
  ok(left.join() === 'POST ^/api/demo$', 'every route of the app is in this test' + (left.length > 1 ? ': ' + left : ''));
  await give(roles.ALL); const name = must(await owner.get('/api/state')).settings.name;
  ok((await probe.post('/api/demo', { op: 'seed', name })).code === 403, 'only the owner can reload the sample data, even with every permission');
  ok((await probe.get('/api/nothing')).code === 404 && access.ruleFor('POST', '/api/new-thing') === null, 'a route without a rule stays closed');

  console.log('Discount limit');
  const o = await ord(), D = b => probe.patch('/api/orders/' + o.id, b), sub = o.sub, cur = async () => must(await owner.get('/api/orders/' + o.id));
  await give(['orders.take', 'bills.discount'], 10);
  ok((await D({ discType: 'pct', discVal: 11 })).code === 403 && (await D({ discType: 'amt', discVal: Math.ceil(sub * .1) + 1 })).code === 403 && !(await cur()).disc, 'more than the limit is refused, in % and in ৳');
  ok((await D({ discType: 'pct', discVal: 10 })).code === 200 && (await cur()).disc === Math.round(sub * .1), 'the limit itself is allowed');
  await D({ discType: 'amt', discVal: 25 }); await D({ discType: 'pct' });
  ok((await cur()).disc <= Math.round(sub * .1), 'switching ৳ to % cannot turn ৳25 into 25%');
  await D({ discType: 'amt', discVal: Math.floor(sub * .1) }); const l2 = must(await owner.post(`/api/orders/${o.id}/items`, { menuId: S.menu.find(m => m.price > plain.price && m.available && !(m.opts || []).length).id })).items.slice(-1)[0];
  await D({ discType: 'amt', discVal: Math.floor((await cur()).sub * .1) }); await owner.del(`/api/orders/${o.id}/items/${l2.id}`);
  ok((await cur()).disc <= Math.round(sub * .1) + 1, 'a discount does not grow past the limit when items are removed afterwards');
  await give(['orders.take']); ok((await D({ discType: 'pct', discVal: 1 })).code === 403 && (await D({ guests: 4 })).code === 200, 'without the permission there is no discount, the rest still works');
  await owner.del('/api/orders/' + o.id);
}

/* ---------- 4. nobody gives away more than they have ---------- */
async function escalationTest() {
  console.log('Giving access');
  const BASE = ['access.people', 'access.roles', 'orders.take', 'takeaway', 'bills.discount', 'access.recovery']; await give(BASE, 10);
  const mine = disk().people.find(p => p.name === 'Probe').id, ow = disk().people[0].id, no403 = async list => { for (const [n, r] of list) { const x = await r(); if (x.code !== 403) return n + ' → ' + x.code + ' ' + JSON.stringify(x.body); } return ''; };
  const small = must(await owner.post('/api/roles', { name: 'Small' })).id; must(await owner.patch('/api/roles/' + small, { perms: ['tables.see'] }));
  const sumon = must(await owner.post('/api/people', { name: 'Sumon', role: small, pin: '9173' })).id;
  const bad = await no403([
    ['their own role', () => probe.patch('/api/roles/' + ROLE, { perms: roles.ALL })], ['delete own role', () => probe.del('/api/roles/' + ROLE + '?to=' + small)], ['become manager', () => probe.patch('/api/people/' + mine, { role: 'manager' })],
    ['a role with more', () => probe.post('/api/roles', { name: 'More', perms: ['sales.see'] })], ['a copy of the manager', () => probe.post('/api/roles', { name: 'More', copy: 'manager' })], ['a copy of the owner', () => probe.post('/api/roles', { name: 'More', copy: 'owner' })],
    ['a higher discount', () => probe.post('/api/roles', { name: 'More', perms: ['bills.discount'], discMax: 50 })], ['raise a small role', () => probe.patch('/api/roles/' + small, { perms: ['tables.see', 'sales.see'] })], ['the owner role', () => probe.patch('/api/roles/owner', { perms: [] })], ['delete the owner role', () => probe.del('/api/roles/owner')],
    ['change the manager role', () => probe.patch('/api/roles/manager', { name: 'x' })], ['a new owner', () => probe.post('/api/people', { name: 'Own', role: 'owner', login: '01888888888', password: 'something-9' })], ['a new manager', () => probe.post('/api/people', { name: 'Man', role: 'manager', pin: '8362' })],
    ['promote someone', () => probe.patch('/api/people/' + sumon, { role: 'manager' })], ['password of the owner', () => probe.patch('/api/people/' + ow, { password: 'hacked-123' })], ['turn off the owner', () => probe.patch('/api/people/' + ow, { on: false })], ['delete the owner', () => probe.del('/api/people/' + ow)], ['password of the manager', () => probe.patch('/api/people/' + P.farhana, { password: 'hacked-123' })],
  ]);
  ok(!bad, 'someone who manages people and roles cannot give, take over or remove more access than they have (18 ways tried)' + (bad ? ': ' + bad : ''));
  const seen = must(await probe.get('/api/access'));
  ok(!JSON.stringify(seen).includes('01711000000') && !/"(h|pw)":"/.test(JSON.stringify(seen)), 'they do not see the phone number of the owner, and never a password or key');
  ok((await probe.patch('/api/people/' + sumon, { pin: '6284' })).code === 200 && (await probe.post('/api/roles', { name: 'Same', perms: ['orders.take'] })).code === 200, 'they can manage people and roles with the same access or less');
  const fields = await probe.patch('/api/people/' + sumon, { id: 'x', at: 1, perms: ['sales.see'], on: true }); ok(fields.code === 200 && disk().people.find(p => p.id === sumon).name === 'Sumon' && !disk().people.find(p => p.id === sumon).perms, 'unknown fields are ignored');
  ok((await owner.del('/api/roles/' + small)).code === 409, 'a role that is in use needs a new role for its people first');
  await owner.del('/api/roles/' + small + '?to=waiter'); let d = disk();
  ok(d.people.find(p => p.id === sumon).role === 'waiter' && d.trash[0].kind === 'role', 'then its people move and the role goes to the trash');
  must(await owner.post('/api/recovery/restore', { id: d.trash[0].id })); ok(disk().people.find(p => p.id === sumon).role === small, 'restoring it gives those people their role back');
  await owner.del('/api/people/' + sumon); d = disk();
  ok(!d.logins.some(l => l.id === sumon) && !JSON.stringify(d.trash[0]).includes('s1$'), 'a deleted person leaves no PIN or password behind');
  must(await owner.post('/api/recovery/restore', { id: d.trash[0].id })); const back = disk().people.find(p => p.id === sumon);
  ok(back && back.on === false && (await owner.patch('/api/people/' + sumon, { on: true })).code === 400, 'restored people come back turned off and need a new PIN');
  await owner.del('/api/people/' + P.farhana); const t = disk().trash[0].id;
  ok((await probe.post('/api/recovery/restore', { id: t })).code === 403, 'someone with less access cannot bring a manager back'); await owner.post('/api/recovery/restore', { id: t });
}

/* ---------- 5. what each role gets to see ---------- */
async function viewTest() {
  console.log('What each role sees');
  const st = async () => must(await probe.get('/api/state'));
  await give(['kitchen.see', 'cafe.see', 'kitchen.ready']); let s = await st(), txt = JSON.stringify(s.orders);
  ok(s.orders.length && !/"(price|total|sub|vat|disc|paidAmt|customerPhone|method)"/.test(txt) && !s.menu.length && s.todayTotal === 0 && !s.todayPaid.length && s.sl === null, 'the kitchen gets dishes and notes, no prices, bills, phone numbers or staff');
  ok(!('openingBalance' in s.settings) && !JSON.stringify(s).includes('"h":'), 'and no balance or keys');
  await give(['orders.take']); s = await st(); ok(s.menu.length && s.orders[0].total != null && s.todayTotal === 0 && s.sl === null, 'a waiter sees menu and open orders, not the sales of today');
  await give(['staff.see', 'staff.edit']); s = await st(); const dash = must(await probe.get('/api/staff/dashboard')), rules = must(await probe.get('/api/staff/rules')), act = must(await probe.patch('/api/staff/employees/' + s.sl.employees[0].id, { phone: '0171' }));
  ok(s.sl.employees.length && !/baseRate|hourlyRate|latePenalty|netPay/.test(JSON.stringify([s.sl, rules, act, dash.punches])) && dash.netPayroll === null, 'staff pages without salaries when that is off');
  await give(['exp.see']); ok(must(await probe.get('/api/expenses?range=month')).salesNet === null, 'expenses without the sales figure');
  await give(['access.activity']); ok(!must(await probe.get('/api/activity')).rows.some(a => a.pay), 'activity without salary lines');
  const file = await owner.get(`/api/backups/${must(await owner.get('/api/recovery')).backups[0].id}?download=1`);
  ok(file.body.orders && !file.body.logins && !file.body.sessions && !file.body.devices, 'a downloaded file has no passwords, sign-ins or devices');
}

/* ---------- 6. activity ---------- */
async function activityTest() {
  console.log('Activity');
  const S = must(await owner.get('/api/state')), it = S.menu.find(m => m.available); await owner.patch('/api/menu/' + it.id, { price: it.price + 7 });
  const e = must(await owner.post('/api/expenses', { amount: 123, cat: 'Uncategorized', details: 'Ice blocks' })); await owner.del('/api/expenses/' + e.id);
  const all = must(await owner.get('/api/activity')), row = t => all.rows.find(a => a.text.includes(t));
  ok(row('Changed the price of ' + it.name).to === '৳' + (it.price + 7).toLocaleString('en-IN') && row('Changed the price').who === 'Rahim Uddin', 'a price change shows who, the old and the new price');
  const del = row('Deleted the expense'); ok(del && /Ice blocks/.test(del.text) && del.back, 'a deleted expense shows who deleted it and can be restored');
  ok(must(await owner.get('/api/recovery')).trash.find(t => t.id === del.trash).by === 'Rahim Uddin', 'the trash also shows who deleted it');
  must(await owner.post('/api/recovery/restore', { id: del.trash })); ok(disk().expenses.some(x => x.id === e.id) && !must(await owner.get('/api/activity')).rows.find(a => a.id === del.id).back, 'after restoring, the button is gone');
  const money = must(await owner.get('/api/activity?part=money')).rows, older = must(await owner.get('/api/activity?before=' + all.rows[all.rows.length - 1].at)).rows;
  ok(money.length && money.every(a => a.kind === 'money') && all.rows.length === 100 && all.more && !older.some(a => all.rows.some(b => b.id === a.id)), 'it can be filtered, and older lines load after the first 100');
  const D = 864e5, db = { activity: [{ kind: 'order', at: Date.now() - 8 * D }, { kind: 'order', at: Date.now() - 6 * D }, { kind: 'money', at: Date.now() - 100 * D }, { kind: 'money', at: Date.now() - 121 * D }], sessions: [{ until: 1 }] }; roles.prune(db);
  ok(db.activity.length === 2 && !db.sessions.length, 'orders are kept 7 days there, everything else 120 days');
  /* old backup: access stays as it is now */
  const b = must(await owner.get('/api/recovery')).backups.slice(-1)[0], people = disk().people.length; must(await owner.post(`/api/backups/${b.id}/restore`, { name: S.settings.name }));
  ok(disk().people.length === people && (await owner.get('/api/state')).code === 200 && disk().activity.length, 'going back to an old backup keeps people, roles and activity as they are');
  const code = execFileSync(process.execPath, ['manage.js', 'owner-code'], { cwd: __dirname, env: process.env }).toString().match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)[0], other = browser({ host: 'pos.example.com' });
  ok((await other.post('/api/auth/setup', { login: 'probe@x.com', password: 'taken-over-1', code })).code === 404, 'the one-time code only resets an owner');
  ok((await other.post('/api/auth/setup', { login: OWNER.login, password: 'owner-pass-2', code })).code === 200 && (await owner.get('/api/state')).code === 401, 'an owner who forgot the password sets a new one and is signed out elsewhere'); OWNER.password = 'owner-pass-2';
  const spam = browser(); let last; for (let i = 0; i < 45; i++) last = await spam.post('/api/auth/login', { login: '0190000' + (1000 + i), password: 'guess-' + i }); ok(last.code === 429, 'guessing many phone numbers from one place is stopped');
}

/* ---------- 7. the screens ---------- */
async function uiTest() {
  console.log('Screens');
  const { chromium } = require('playwright'), br = await chromium.launch(), ctx = await br.newContext({ viewport: { width: 1280, height: 860 } }), p = await ctx.newPage(), errors = []; p.on('pageerror', e => errors.push(e.message));
  try {
    const go = async h => { await p.goto(B + '/#' + h); await p.waitForTimeout(450); }, nav = () => p.locator('.nav .tab').allTextContents(), press = t => p.locator('#modal-root .macts .btn', { hasText: t }).click(), hash = () => new URL(p.url()).hash;
    const wide = async what => { const bad = []; for (const w of [1280, 820, 390]) { await p.setViewportSize({ width: w, height: 844 }); await p.waitForTimeout(80); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(what + ' ' + w); } await p.setViewportSize({ width: 1280, height: 860 }); return bad; }; const over = [];
    await p.goto(B); await p.waitForSelector('#au-login'); over.push(...await wide('sign in')); await p.fill('#au-login', OWNER.login); await p.fill('#au-pass', 'wrong-one-1'); await p.press('#au-pass', 'Enter'); await p.waitForSelector('#au-err:not([hidden])');
    ok(/not right/.test(await p.textContent('#au-err')) && await p.inputValue('#au-login') === OWNER.login, 'a wrong password shows a clear message and keeps the phone number');
    await p.fill('#au-pass', OWNER.password); await p.press('#au-pass', 'Enter'); await p.waitForSelector('.nav'); ok((await nav()).length >= 5, 'the owner signs in and sees the full menu');
    const mid = await p.evaluate(() => { const a = document.querySelector('.nav').getBoundingClientRect(), b = document.querySelector('.nav .tabs').getBoundingClientRect(); return Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2); }); ok(mid < 3, 'the menu is in the middle');
    await go('/admin/people'); await p.click('text=Connect this device'); await p.fill('#d-name', 'Kitchen screen'); await press('Connect'); await p.waitForSelector('text=This device');
    await p.click('.head >> text=Add person'); await p.fill('#p-name', 'Tania'); await p.selectOption('#p-role', 'waiter'); await p.fill('#p-pin', '1234'); await press('Add person'); await p.waitForSelector('#p-err:not([hidden])'); ok(/too easy/.test(await p.textContent('#p-err')), 'an easy PIN is explained in the form');
    await p.fill('#p-pin', '5297'); await press('Add person'); await p.waitForSelector('.ac-row:has-text("Tania")'); ok(true, 'a person is added'); over.push(...await wide('people'));
    const T = p.locator('.ac-row', { hasText: 'Tania' }); await T.locator('.ac-del').click(); await p.click('#ask-no'); ok(disk().people.some(x => x.name === 'Tania'), 'deleting a person asks first; "No" keeps them');
    await go('/admin/roles'); await p.click('.ac-rlist button:has-text("Waiter")'); over.push(...await wide('roles')); const sw = p.locator('#ac-role [aria-label="Waiter: See bills"]'); await sw.click(); await p.waitForTimeout(400);
    ok(disk().roles.find(r => r.id === 'waiter').perms.includes('bills.see') && await sw.getAttribute('aria-checked') === 'true', 'a switch on the Roles page is saved at once'); await sw.click(); await p.waitForTimeout(300);
    await go('/admin/activity'); await p.waitForSelector('.ac-day'); ok(/Waiter can no longer: See bills/.test(await p.textContent('#app')), 'Activity shows it'); over.push(...await wide('activity'));
    await p.click('.nav .ava'); await p.click('.ac-menu >> text=Sign out'); await p.waitForSelector('.au-pin'); over.push(...await wide('pin'));
    const keyTop = () => p.evaluate(() => document.querySelector('.au-keys').getBoundingClientRect().top); await p.click('.au-person:has-text("Tania")'); const y = await keyTop(); await p.keyboard.type('5290'); await p.waitForSelector('text=Wrong PIN'); ok(Math.abs(await keyTop() - y) < 1, 'after a wrong PIN the number keys stay in place');
    await p.keyboard.type('5297'); await p.waitForSelector('.nav'); ok((await nav()).join() === 'Tables,Takeaway,Bookings,Orders,Kitchen,Cafe' && !await p.locator('.modetoggle').count(), 'a waiter signs in with the keyboard and sees only their pages');
    await go('/admin/sales'); ok(hash() === '#/tables', 'typing the address of another page brings them back');
    const free = p.locator('.tc:not(.full)').first(); await free.click(); ok(await p.inputValue('#w-name') === 'Tania', 'a new order already has their name'); await p.locator('#modal-root .btn', { hasText: 'Open table' }).last().click(); await p.waitForSelector('.ogrid'); await p.waitForTimeout(300);
    await p.fill('input[placeholder*="Search the menu"]', 'Plain Rice'); await p.waitForTimeout(300); await p.locator('.ogrid [data-sc] button', { hasText: 'Plain Rice' }).first().click(); await p.waitForTimeout(400);
    const btns = (await p.locator('.ogrid button').allTextContents()).join('|'); ok(/Send/.test(btns) && !/Pay first|Cancel order/i.test(btns), 'they can send to the kitchen, not cancel'); await p.locator('.ogrid button', { hasText: 'Send' }).first().click(); await p.waitForTimeout(500);
    const made = disk().orders.slice(-1)[0]; ok(made.waiter === 'Tania' && made.sentAt, 'the order is sent under their name');
    ok(!errors.length && !over.length, 'no page errors, nothing wider than the screen on desktop, tablet and phone ' + [...errors, ...over].join(' | '));
    /* a role changed while the page is open */
    const waiter = disk().roles.find(r => r.id === 'waiter').perms; await owner.post('/api/auth/login', { login: OWNER.login, password: OWNER.password }); await owner.patch('/api/roles/waiter', { perms: ['kitchen.see'] }); await p.waitForFunction(() => location.hash === '#/kitchen', null, { timeout: 20000 }); ok((await nav()).join() === 'Kitchen', 'a changed role reaches an open screen by itself'); await owner.patch('/api/roles/waiter', { perms: waiter });
    await owner.patch('/api/people/' + disk().people.find(x => x.name === 'Tania').id, { on: false }); await p.waitForSelector('.au', { timeout: 20000 }); ok(!await p.locator('.au-person:has-text("Tania")').count(), 'turning someone off sends their screen back to sign-in');
    if (SHOT) await p.screenshot({ path: path.join(SHOT, 'v03.png') });
  } finally { await br.close(); }
}

(async () => {
  let fatal;
  try { await start(); await setupTest(); await peopleTest(); await permissionTest(); await escalationTest(); await viewTest(); await activityTest(); server.kill(); await sleep(200); await start(); for (const k of Object.keys(owner.jar)) delete owner.jar[k]; await uiTest(); } catch (e) { fatal = e; }
  if (server) server.kill();
  await sleep(200); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
  if (fatal) console.log('FATAL ' + String(fatal.stack || fatal).slice(0, 700));
  process.exit(fatal ? 2 : fail ? 1 : 0);
})();
