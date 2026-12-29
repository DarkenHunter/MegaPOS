/* MegaPOS v0.2-b — bookings (tables, lounges, whole floors), service charge, and a bill without VAT.
   Self-contained: starts its own server on a free port with its own temporary data folder,
   so it never touches data/db.json or a running MegaPOS. It signs in by itself: node test_v08.js */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn } = require('child_process');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_OWNER_CODE', 'MEGAPOS_MUST_LINK', 'MEGAPOS_CLOUD']) delete process.env[k];
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v08-')), DATA = path.join(ROOT, 'data'); fs.mkdirSync(DATA);
process.env.MEGAPOS_DATA_DIR = DATA;
const core = require('./core'), roles = require('./roles'), RL = require('./public/rules'), rows = require('./rows'), plan = require('./plan');
const SHOT = process.env.MEGAPOS_SHOT_DIR;
let pass = 0, fail = 0, server, B, PORT;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FILE = path.join(DATA, 'db.json'), disk = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function start(first = []) {
  PORT = await freePort(); B = 'http://localhost:' + PORT;
  server = spawn(process.execPath, [...first, path.join(__dirname, 'server.js')], { env: { ...process.env, PORT, HOST: '127.0.0.1' }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/auth')).ok) return; } catch {} await sleep(100); }
  throw new Error('server did not start');
}
function browser() {
  const jar = {};
  const call = (p, method = 'GET', body, more = {}) => new Promise((done, bad) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { host: 'localhost:' + PORT, 'content-type': 'application/json', 'x-confirm': '1', cookie: Object.entries(jar).map(c => c.join('=')).join('; '), ...more } }, r => {
      const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => {
        (r.headers['set-cookie'] || []).forEach(c => { const [k, ...v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = v.join('='); });
        let b; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { b = null; } done({ code: r.statusCode, body: b });
      });
    }); req.on('error', bad); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
  return { jar, call, get: p => call(p), post: (p, b, h) => call(p, 'POST', b || {}, h), patch: (p, b) => call(p, 'PATCH', b), del: p => call(p, 'DELETE') };
}
const must = r => { if (r.code !== 200) throw new Error(r.code + ' ' + JSON.stringify(r.body)); return r.body; };
const owner = browser(), waiter = browser(), cook = browser();
const day = n => core.dayKey(Date.now() + n * 86400000), TODAY = day(0), st = async (b = owner) => must(await b.get('/api/state'));
const GUEST = { name: 'Nusrat Jahan', phone: '01711-204050' };
const book = (o, b = owner) => b.post('/api/bookings', { d: day(3), from: 1080, to: 1380, guests: 30, ...GUEST, ...o });
const act = (id, a, body, b = owner) => b.post(`/api/bookings/${id}/${a}`, body);

/* ---------- 1. counting ---------- */
function counting() {
  console.log('What a bill comes to');
  const line = (price, qty, more) => ({ price, qty, sel: [], pf: 10, ...more }), o = { items: [line(500, 2), line(100, 1)] };
  let t = RL.totals(o, 5); ok(t.sub === 1100 && t.vat === 55 && t.total === 1155 && t.svc === 0, 'only a VAT rate still works, as before');
  t = RL.totals(o, { vatRate: 0, svcRate: 0 }); ok(t.vat === 0 && t.total === 1100, '0% VAT adds nothing');
  t = RL.totals(o, { vatRate: 5, svcRate: 10 }); ok(t.svc === 110 && t.vat === 61 && t.total === 1271, 'service charge is on the food, VAT also on the service charge');
  t = RL.totals({ ...o, discType: 'pct', discVal: 10 }, { vatRate: 0, svcRate: 10 }); ok(t.disc === 110 && t.svc === 99 && t.total === 1089, 'service charge is counted after the discount');
  t = RL.totals({ ...o, takeaway: true, parcelFlat: 20 }, { vatRate: 5, svcRate: 10 }); ok(t.svc === 0 && t.parcel === 50 && t.total === Math.round(1150 * 1.05), 'takeaway has no service charge');
  const b = { ...o, bookingId: 'x', rent: 8000, extras: [{ amount: 3000 }], freeAt: 0 };
  t = RL.totals(b, { vatRate: 5, svcRate: 10, rentVat: true }); ok(t.rentDue === 8000 && t.extra === 3000 && t.total === 1100 + 110 + 11000 + Math.round(12210 * .05), 'rent and extra charges are on the bill, without service charge');
  t = RL.totals(b, { vatRate: 5, svcRate: 0, rentVat: false }); ok(t.vat === Math.round(4100 * .05), 'VAT on rent can be switched off');
  t = RL.totals({ ...b, freeAt: 1100 }, { vatRate: 0 }); ok(t.rentDue === 0 && t.total === 4100, 'rent is free from the agreed amount of food'); t = RL.totals({ ...b, freeAt: 1101 }, { vatRate: 0 }); ok(t.rentDue === 8000, 'and not one taka before');
  ok(RL.rateOf({ status: 'paid', sub: 1000, vat: 50 }, 'vat', { vatRate: 0 }) === 5 && RL.rateOf({ status: 'paid', sub: 1000, vat: 0 }, 'vat', { vatRate: 5 }) === 0 && RL.rateOf({ status: 'paid', sub: 1000, vat: 50, vatRate: 7.5 }, 'vat', {}) === 7.5, 'an old bill keeps showing its own VAT percentage');
}
function places() {
  console.log('When a place is taken');
  const x = { tables: [{ id: 'a', name: 'T1', seats: 4, floor: 'First floor' }, { id: 'b', name: 'T2', seats: 6, floor: 'First floor' }, { id: 'c', name: 'T3', seats: 4, floor: 'Ground' }],
    lounges: [{ id: 'sky', name: 'Sky', cap: 40, floor: '', price: 'slot', lunch: 5000, dinner: 8000, extra: 1000, clean: 30 }, { id: 'cozy', name: 'Cozy', cap: 10, floor: 'First floor', price: 'hour', hour: 800, clean: 15 }], bk: { floors: { 'First floor': { on: true, lunch: 9000, dinner: 15000, extra: 3000, clean: 30 } } }, bookings: [] };
  const D = '2026-12-29', at = m => Date.parse(D + 'T00:00:00Z') - 6 * 3600000 + m * 60000, q = (kind, id, from, to) => ({ d: D, from, to, kind, at: [].concat(id) }), put = (o, k = {}) => { x.bookings = [].concat(o).map((b, i) => ({ id: 'b' + i, status: 'ok', ...b })); x.bk = { ...x.bk, lockT: false, lockF: false, lockMin: 120, ...k }; };
  ok(RL.today(at(5)) === D && RL.today(at(-5)) === '2026-12-28' && RL.minOn(D, at(1110)) === 1110, 'days are days in Dhaka');
  put(q('L', 'sky', 1080, 1380)); ok(RL.clash(x, q('L', 'sky', 1200, 1300)) && !RL.clash(x, q('L', 'sky', 600, 1050)) && RL.clash(x, q('L', 'sky', 600, 1060)), 'a lounge is never given twice, and the cleaning time counts');
  x.bookings[0].status = 'hold'; x.bookings[0].holdUntil = at(700); ok(RL.clash(x, q('L', 'sky', 1200, 1300), at(600)) && !RL.clash(x, q('L', 'sky', 1200, 1300), at(701)), 'on hold keeps the place, until the time is over');
  put(q('L', 'cozy', 1080, 1200)); ok(RL.clash(x, q('F', 'First floor', 1080, 1380)), 'a whole floor also takes the lounge on it');
  put(q('T', ['a', 'b'], 1080, 1200)); const f = q('F', 'First floor', 1100, 1300); ok(!RL.clash(x, f) && RL.soft(x, f).id === 'b0' && !RL.soft(x, q('T', 'c', 1080, 1200)), 'without locks a booked table is only a warning');
  put(q('T', ['a', 'b'], 1080, 1200), { lockT: true }); ok(RL.clash(x, q('T', 'b', 1100, 1300)) && !RL.clash(x, f), 'locked tables cannot be booked twice'); put(q('T', 'a', 1080, 1200), { lockF: true }); ok(RL.clash(x, f), 'with locked floors a floor needs all its tables');
  put(q('T', 'a', 1080, 1200)); ok(!RL.lockedBy(x, 'a', at(1000)), 'without locks other guests can sit there'); x.bk.lockT = true; ok(RL.lockedBy(x, 'a', at(960)) && !RL.lockedBy(x, 'a', at(959)) && !RL.lockedBy(x, 'b', at(1000)) && !RL.lockedBy(x, 'a', at(1201)), 'a locked table is kept from 2 hours before');
  put(q('F', 'First floor', 1080, 1200), { lockF: true, lockMin: 1440 }); ok(RL.lockedBy(x, 'b', at(1)) && !RL.lockedBy(x, 'c', at(1100)), 'a locked floor keeps all its tables, here for the whole day');
  const r = (kind, id, a, b) => RL.rentOf(x, kind, [id], a, b); ok(r('L', 'sky', 720, 960) === 5000 && r('L', 'sky', 1080, 1380) === 8000 && r('L', 'sky', 1080, 1440) === 9000 && r('L', 'sky', 720, 1380) === 13000 && r('L', 'cozy', 1080, 1230) === 2400 && r('F', 'First floor', 1080, 1380) === 15000 && r('T', 'a', 1080, 1380) === 0, 'rent for lunch, dinner, the whole day, extra hours, by the hour, and none for a table');
  ok(RL.titleOf(x, 'T', ['a', 'b']) === 'Table T1 + T2' && RL.titleOf(x, 'F', ['First floor']) === 'Whole first floor', 'names of places');
  const b = { status: 'ok', auto: true, d: D, from: 1080, to: 1380 }; ok(!RL.due(b, at(1034)) && RL.due(b, at(1035)) && !RL.due({ ...b, auto: false }, at(1040)) && !RL.due(b, at(1385)), 'food is due 45 minutes before the guests come');
}
/* ---------- 2. records of an older version ---------- */
function older() {
  console.log('Records of an older version');
  const db = core.seed(); db.menuVer = 4; core.migrateMenu(db); const was = JSON.stringify(db.orders);
  ['bookings', 'lounges', 'bk'].forEach(k => delete db[k]); ['svcRate', 'rentVat', 'bkSeq'].forEach(k => delete db.settings[k]); db.menuVer = 16; db.roles.forEach(r => { r.perms = r.perms.filter(p => !p.startsWith('book.')); });
  db.roles.push({ id: 'r_x', name: 'Money only', perms: ['sales.see'], discMax: 5 }); core.migrateMenu(db); const p = id => db.roles.find(r => r.id === id).perms;
  ok(db.menuVer === core.DB_VERSION && db.settings.svcRate === 0 && !db.bk.lockT && !db.bk.lockF && JSON.stringify(db.orders) === was, 'nothing changes by itself: no service charge, no locks, the same orders');
  ok(p('waiter').includes('book.edit') && !p('waiter').includes('book.cancel') && p('manager').includes('book.cancel') && !p('kitchen').includes('book.see') && p('r_x').length === 1, 'who takes orders may book, who cancels orders may cancel a booking');
  ok(rows.LISTS.includes('bookings') && rows.LISTS.includes('lounges') && plan.FEATURES.some(f => f.id === 'bookings'), 'bookings are saved one by one, and can be switched off per restaurant');
}

let S, dish, dear, sky, cozy;
async function setup() {
  await start(); must(await owner.post('/api/auth/setup', { name: 'Rahim Uddin', login: '01711 000000', password: 'owner-pass-1' }));
  must(await owner.post('/api/settings', { vatRate: 5, svcRate: 0 })); S = await st(); const plain = S.menu.filter(m => m.available && !(m.opts || []).length && !(m.components || []).length && m.station !== 'barista'); dish = plain.find(m => m.price >= 200); dear = plain.sort((a, b) => b.price - a.price)[0];
  for (const [n, role, pin, b] of [['Karim', 'waiter', '2580', waiter], ['Babul', 'kitchen', '4826', cook]]) { const r = must(await owner.post('/api/people', { name: n, role, pin, login: '018220000' + pin.slice(0, 2), password: 'pass-word-' + pin })); must(await b.post('/api/auth/login', { login: '018220000' + pin.slice(0, 2), password: 'pass-word-' + pin })); void r; }
}
const add = (o, qty = 1, m = dish) => owner.post(`/api/orders/${o}/items`, { menuId: m.id, qty });

async function lounges() {
  console.log('Lounges and rules');
  sky = must(await owner.post('/api/lounges', { name: 'Sky Lounge', cap: 40, price: 'slot', lunch: 5000, dinner: 8000, extra: 1000, clean: 30, freeAt: 0 })); cozy = must(await owner.post('/api/lounges', { name: 'Cozy Room', cap: 12, floor: 'First floor', price: 'hour', hour: 800, clean: 15 }));
  ok((await owner.post('/api/lounges', { name: 'sky lounge' })).code === 409 && (await owner.post('/api/lounges', { name: ' ' })).code === 400, 'a lounge needs its own name');
  ok((await waiter.post('/api/lounges', { name: 'X' })).code === 403 && (await waiter.post('/api/bookset', { lockT: true })).code === 403, 'a waiter cannot add lounges or change locks');
  S = await st(); ok(S.lounges.length === 2 && !S.bk.lockT && !S.bk.lockF && S.tables.length === 20, 'lounges are no tables; both locks are off');
  ok((await book({ kind: 'F', at: ['First floor'] })).code === 409, 'a floor cannot be booked before it is switched on');
  must(await owner.post('/api/bookset', { floor: { name: 'First floor', on: true, lunch: 10000, dinner: 15000, extra: 3000, clean: 30, freeAt: 60000 } }));
  ok((await owner.post('/api/bookset', { lunch: [900, 800] })).code === 400 && (await owner.post('/api/bookset', { floor: { name: 'Nowhere', on: true } })).code === 404, 'wrong times and floors are refused');
}
async function booking() {
  console.log('Booking a place');
  ok((await book({ kind: 'L', at: [sky.id], phone: '' })).code === 400 && (await book({ kind: 'L', at: [] })).code === 400 && (await book({ kind: 'L', at: ['nope'] })).code === 409 && (await book({ kind: 'L', at: [sky.id], d: day(-1) })).code === 400 && (await book({ kind: 'L', at: [sky.id], from: 1200, to: 1100 })).code === 400 && (await book({ kind: 'L', at: [sky.id], d: '2026-02-31' })).code === 400, 'a guest without phone, no place, an unknown place, a past day and wrong times are refused');
  const b = must(await book({ kind: 'L', at: [sky.id], what: 'Birthday', adv: 10000, method: 'bKash' })); S = await st(); let o = S.orders.find(x => x.id === b.orderId);
  ok(b.no === 101 && b.status === 'ok' && b.title === 'Sky Lounge' && b.rent === 8000 && b.adv === 10000, 'a lounge with its rent and an advance'); ok(o && o.waiting && o.no === null && o.total === 8400 && o.adv === 10000 && !o.takeaway, 'it has an order that waits, without a bill number yet');
  const two = await Promise.all([1, 2, 3].map(() => book({ kind: 'L', at: [sky.id], d: day(5) }))); ok(two.filter(r => r.code === 200).length === 1 && two.filter(r => r.code === 409).length === 2, 'three people press at the same moment: the lounge is given once');
  ok((await book({ kind: 'L', at: [sky.id], from: 1390, to: 1440 })).code === 409, 'not even while it is being cleaned');
  const t = S.tables[0], t2 = S.tables[1], a = must(await book({ kind: 'T', at: [t.id, t2.id], guests: 9 })), again = await book({ kind: 'T', at: [t.id] }); ok(a.title === `Table ${t.name} + ${t2.name}` && a.rent === 0 && again.code === 200, 'two tables together; without locks the same table can be booked again');
  must(await owner.post('/api/bookset', { lockT: true })); ok((await book({ kind: 'T', at: [t.id] })).code === 409, 'with locked tables it is refused'); must(await owner.post('/api/bookset', { lockT: false }));
  const h = must(await book({ kind: 'L', at: [cozy.id], hold: true, from: 1080, to: 1200 }, waiter)); ok(h.status === 'hold' && h.holdUntil > Date.now() + 23 * 3600000 && h.rent === 1600, 'on hold for 24 hours, by a waiter'); ok((await book({ kind: 'F', at: ['First floor'] })).code === 409, 'the whole floor is not free then: the lounge on it is taken');
  ok((await act(h.id, 'pay', { amount: 500 }, waiter)).code === 403 && (await book({ kind: 'L', at: [cozy.id], d: day(8), adv: 500 }, waiter)).code === 403, 'a waiter cannot take an advance'); ok(must(await act(h.id, 'pay', { amount: 500, method: 'Nagad' })).status === 'ok', 'an advance confirms it');
  ok((await cook.get('/api/bookings')).code === 403 && (await st(cook)).bookings.length === 0 && (await st(waiter)).bookings.length === (await st()).bookings.length, 'the kitchen does not see the list, a waiter does');
  const c = must(await owner.patch('/api/bookings/' + a.id, { guests: 14, from: 1110 })); o = (await st()).orders.find(x => x.id === a.orderId); ok(c.guests === 14 && o.guests === 14 && c.from === 1110, 'a change also changes its order');
  const l = must(await act(b.id, 'longer')); ok(l.to === 1440 && l.rent === 9000 && (await act(b.id, 'longer')).code === 409, 'an hour more costs the extra hour, and midnight is the end');
  must(await act(b.id, 'charge', { name: 'Balloons', amount: 3000 })); o = (await st()).orders.find(x => x.id === b.orderId); ok(o.extra === 3000 && o.total === 12600, 'another charge is on the bill');
  ok((await owner.post(`/api/bookings/${b.id}/uncharge`, { id: o.extras[0].id }, { 'x-confirm': '' })).code === 428, 'removing it asks first'); must(await act(b.id, 'uncharge', { id: o.extras[0].id })); const bin = must(await owner.get('/api/recovery')).trash[0]; must(await owner.post('/api/recovery/restore', { id: bin.id })); ok(bin.kind === 'charge' && (await st()).orders.find(x => x.id === b.orderId).total === 12600, 'and it can be put back');
  ok((await owner.del('/api/lounges/' + sky.id)).code === 409 && (await owner.del('/api/tables/' + t.id)).code === 409 && (await owner.post('/api/floors', { op: 'delete', from: t.floor })).code === 409, 'a booked lounge, table or floor cannot be deleted');
  must(await owner.patch('/api/tables/' + t.id, { name: 'Window' })); must(await owner.post('/api/floors', { op: 'rename', from: 'First floor', to: 'Upstairs' })); S = await st(); ok(S.bookings.find(x => x.id === a.id).title === `Table Window + ${t2.name}` && S.bk.floors.Upstairs.on && S.lounges.find(x => x.id === cozy.id).floor === 'Upstairs', 'a new name of a table or floor is used everywhere');
  must(await owner.patch('/api/tables/' + t.id, { name: t.name })); must(await owner.post('/api/floors', { op: 'rename', from: 'Upstairs', to: 'First floor' }));
  ok(must(await owner.get('/api/bookings?q=nusrat')).length >= 4 && must(await owner.get('/api/bookings?q=01711204')).length >= 4 && must(await owner.get('/api/bookings?q=B-101')).length === 1 && must(await owner.get(`/api/bookings?from=${day(3)}&to=${day(3)}`)).every(x => x.d === day(3)), 'found by name, phone, number and day');
}
async function theDay() {
  console.log('The day itself');
  const now = RL.minOn(TODAY), from = Math.max(0, now - 20), late = from > 1425 ? 1425 : from;
  const b = must(await book({ d: TODAY, from: late, to: 1440, kind: 'L', at: [sky.id], rent: 8000, adv: 10000, method: 'bKash', guests: 35 })), t0 = must(await owner.get('/api/summary')), acc0 = must(await owner.get('/api/account?range=day'));
  let r = await add(b.orderId, 35); ok(r.code === 200 && r.body.items[0].qty === 35 && r.body.waiting, 'food can be chosen before the guests come'); const kit = await st(cook), ko = kit.orders.find(o => o.id === b.orderId); ok(ko && ko.waiting && ko.book.d === TODAY && ko.items.length === 1 && ko.rent === undefined && ko.total === undefined && ko.adv === undefined, 'the kitchen sees what is coming, without money');
  ok((await owner.post(`/api/orders/${b.orderId}/pay`, { method: 'Cash' })).code === 409 && (await owner.del('/api/orders/' + b.orderId)).code === 409, 'it cannot be paid or removed as a normal order before that');
  must(await act(b.id, 'auto', { on: true })); const sent = await Promise.all([1, 2, 3].map(() => owner.post(`/api/orders/${b.orderId}/send`, { auto: 1 }))); ok(sent.filter(x => x.code === 200).length === 1 && sent.filter(x => x.body.auto || x.code === 400).length === 2, 'three tablets send it by itself: the kitchen gets one ticket');
  let o = sent.find(x => x.code === 200).body; ok(o.no > 0 && o.status === 'cooking' && o.items.every(i => i.batchNo === 1), 'with the ticket it gets a bill number');
  o = must(await add(b.orderId, 2)); ok((await owner.post(`/api/orders/${b.orderId}/send`, { auto: 1 })).code === 409, 'food added later is not sent by itself'); const mine = must(await act(b.id, 'here')); ok(mine.status === 'here' && mine.billNo === o.no, 'the guests are here');
  ok((await act(b.id, 'cancel')).code === 409 && (await act(b.id, 'back')).code === 409, 'after food was sent it can only be paid'); must(await owner.post(`/api/orders/${b.orderId}/send`)); must(await owner.post(`/api/orders/${b.orderId}/bill`)); o = must(await owner.get('/api/orders/' + b.orderId));
  const total = Math.round((37 * dish.price + 8000) * 1.05); ok(o.total === total && o.total - o.adv === total - 10000, 'the bill has food and rent, and the advance comes off');
  const m1 = must(await owner.get('/api/summary')); ok(m1.collected === t0.collected, 'nothing more came in yet');
  o = must(await owner.post(`/api/orders/${b.orderId}/pay`, { method: 'Cash', paid: total - 10000 + 500 })); S = await st(); const m2 = must(await owner.get('/api/summary')), acc = must(await owner.get('/api/account?range=day')), sales = must(await owner.get('/api/sales?range=day'));
  ok(o.change === 500 && S.bookings.find(x => x.id === b.id).status === 'done', 'change is counted on what was left to pay, and the booking is closed'); ok(m2.collected - t0.collected === total - 10000 && m2.byMethod.Cash - (t0.byMethod.Cash || 0) === total - 10000 && acc.totals.sell - acc0.totals.sell === total - 10000 && acc.totals.sell === m2.collected && sales.totals.amt === m2.collected && S.todayTotal === m2.collected, 'the advance is never counted twice: dashboard, account, sales and bills agree');
  ok(sales.rows.some(x => x.cat === 'Rent and extras' && x.amt === 8000) && core.figures(disk(), TODAY, TODAY).sales === m2.collected, 'sales shows the rent, and an organisation counts the same');
  ok((await book({ d: TODAY, from: Math.min(1425, now + 1), to: 1440, kind: 'L', at: [sky.id] })).code === 409, 'after they paid the lounge is cleaned first'); ok((await owner.patch('/api/bookings/' + b.id, { guests: 3 })).code === 409 && (await act(b.id, 'charge', { name: 'x', amount: 5 })).code === 409 && (await act(b.id, 'giveback', { amount: 5 })).code === 409, 'a paid booking does not change any more');

  console.log('Tables on the day');
  S = await st(); const free = S.tables.filter(x => x.status === 'free' && x.floor === 'Ground floor'), [t1, t2] = free, tb = must(await book({ d: TODAY, from: Math.max(0, now - 1), to: 1440, kind: 'T', at: [t1.id, t2.id], guests: 25 }));
  const walk = must(await owner.post('/api/orders', { tableId: t1.id, guests: 2 })); ok(walk.id && (await act(tb.id, 'here')).body.busy[0] === t1.name, 'without locks others can sit there; the booked guests are told who is in the way'); must(await owner.del('/api/orders/' + walk.id));
  must(await owner.post('/api/bookset', { lockT: true })); r = await owner.post('/api/orders', { tableId: t2.id, guests: 2 }); ok(r.code === 409 && r.body.booking === tb.id, 'with the lock nobody else can sit there'); must(await owner.post('/api/bookset', { lockT: false }));
  must(await act(tb.id, 'here')); S = await st(); ok([t1, t2].every(t => S.tables.find(x => x.id === t.id).orderId === tb.orderId) && (await owner.post('/api/orders', { tableId: t2.id })).code === 409 && (await owner.del('/api/tables/' + t2.id)).code === 409, 'one order holds both tables');
  must(await act(tb.id, 'back')); S = await st(); ok(S.tables.find(x => x.id === t1.id).status === 'free' && S.bookings.find(x => x.id === tb.id).status === 'ok', 'a wrong press can be taken back'); must(await act(tb.id, 'here'));
  o = must(await add(tb.orderId)); must(await owner.del(`/api/orders/${tb.orderId}/items/${o.items[0].id}`)); ok((await st()).orders.some(x => x.id === tb.orderId), 'removing the last dish does not remove the order of a booking'); must(await add(tb.orderId)); must(await owner.post(`/api/orders/${tb.orderId}/pay`, { method: 'Card' })); S = await st(); ok([t1, t2].every(t => S.tables.find(x => x.id === t.id).status === 'free'), 'both tables are free after the bill');

  console.log('A whole floor on the day'); const up = S.tables.filter(x => x.floor === 'First floor'), w = must(await owner.post('/api/orders', { tableId: up[0].id, guests: 2 })); must(await add(w.id));
  const fb = must(await book({ d: TODAY, from: Math.max(0, now - 1), to: 1440, kind: 'F', at: ['First floor'], guests: 28 })); ok((await act(fb.id, 'here')).body.busy.length === 1 && must(await act(fb.id, 'here', { anyway: 1 })).status === 'here', 'the floor opens while a table still eats'); S = await st(); ok(S.tables.find(x => x.id === up[0].id).orderId === w.id && S.orders.find(x => x.id === fb.orderId).tableId === null, 'those guests keep their own order and bill');
  ok((await act(must(await book({ d: TODAY, from: Math.max(0, now - 1), to: 1440, kind: 'T', at: [up[1].id] })).id, 'here')).code === 200, 'without locks a table on it can still be used'); must(await add(fb.orderId, Math.ceil(60000 / dear.price), dear)); o = must(await owner.get('/api/orders/' + fb.orderId)); ok(o.rent > 0 && o.rentDue === 0, 'the rent is free after enough food');
  must(await act(fb.id, 'pay', { amount: 200000, method: 'Bank' })); const c0 = must(await owner.get('/api/summary')).collected; o = must(await owner.post(`/api/orders/${fb.orderId}/pay`, { method: 'Cash' })); ok(o.total < 200000 && o.paidAmt === 0 && o.change === 200000 - o.total && must(await owner.get('/api/summary')).collected === c0 - (200000 - o.total), 'paid too much in advance: the rest is given back and leaves the account');
}
async function cancelling() {
  console.log('Cancelling');
  const b = must(await book({ d: day(9), kind: 'L', at: [sky.id], adv: 4000, method: 'Cash' })); must(await add(b.orderId, 10)); const c0 = must(await owner.get('/api/account?range=day')).totals.sell;
  ok((await act(b.id, 'cancel', {}, waiter)).code === 403 && (await owner.post(`/api/bookings/${b.id}/cancel`, {}, { 'x-confirm': '' })).code === 428 && (await act(b.id, 'cancel', { back: 5000 })).code === 400, 'only owner and managers, after a second question, and never more than was paid');
  ok(must(await act(b.id, 'cancel', { back: 2000, method: 'Cash' })).status === 'cancel' && must(await owner.get('/api/account?range=day')).totals.sell === c0 - 2000 && !(await st()).orders.some(o => o.id === b.orderId), 'half goes back, half stays, and the food is gone from the kitchen');
  const other = must(await book({ d: day(9), kind: 'L', at: [sky.id] })), bin = must(await owner.get('/api/recovery')).trash.find(t => t.kind === 'booking'); ok(bin && (await owner.post('/api/recovery/restore', { id: bin.id })).code === 409, 'it cannot come back while someone else has the lounge');
  must(await act(other.id, 'cancel')); must(await owner.post('/api/recovery/restore', { id: bin.id })); S = await st(); const o = S.orders.find(x => x.id === b.orderId); ok(S.bookings.find(x => x.id === b.id).status === 'ok' && o.items[0].qty === 10 && o.adv === 2000, 'otherwise it comes back with its food');
  const net = must(await owner.get('/api/expenses')).salesNet; must(await act(b.id, 'cancel')); ok(must(await owner.get('/api/expenses')).salesNet === net + 2000, 'an advance that is kept counts as income');
  const roof = must(await owner.post('/api/lounges', { name: 'Roof' })), now = RL.minOn(TODAY), n = must(await book({ d: TODAY, from: Math.max(0, now - 1), to: 1440, kind: 'L', at: [roof.id], adv: 700 })); must(await act(n.id, 'noshow')); ok((await st()).bookings.find(x => x.id === n.id).status === 'noshow' && !(await st()).orders.some(x => x.id === n.orderId), 'they did not come: the lounge is free'); must(await act(n.id, 'back')); ok((await st()).orders.some(x => x.id === n.orderId), 'they came after all');
  ok((await act(must(await book({ d: day(2), kind: 'L', at: [cozy.id] })).id, 'noshow')).code === 409 && (await act(must(await book({ d: day(2), kind: 'L', at: [sky.id] })).id, 'here')).code === 409, 'not before the day itself');
  must(await act(n.id, 'cancel')); const g = must(await owner.post('/api/lounges', { name: 'Garden' })); must(await owner.del('/api/lounges/' + g.id)); must(await owner.post('/api/recovery/restore', { id: must(await owner.get('/api/recovery')).trash.find(t => t.kind === 'lounge').id })); ok((await st()).lounges.some(l => l.id === g.id), 'a deleted lounge can be put back');
  const log = must(await owner.get('/api/activity')).rows.map(r => r.text).join('\n'); ok(/Booked B-\d+/.test(log) && /Took an advance/.test(log) && /Gave back an advance/.test(log) && /Added the lounge/.test(log), 'everything is in Activity');
}
async function service() {
  console.log('Service charge and VAT in the settings');
  const t = (await st()).tables.find(x => x.status === 'free'), o = must(await owner.post('/api/orders', { tableId: t.id, guests: 2 })); must(await add(o.id, 2)); const base = 2 * dish.price;
  const read = async () => must(await owner.get('/api/orders/' + o.id)); must(await owner.post('/api/settings', { svcRate: 10, vatRate: 0 })); let x = await read(); ok(x.svc === Math.round(base * .1) && x.vat === 0 && x.total === base + x.svc && x.svcRate === 10 && x.vatRate === 0, 'an open bill follows the settings at once');
  must(await owner.post(`/api/orders/${o.id}/send`)); const p = must(await owner.post(`/api/orders/${o.id}/pay`, { method: 'Cash' })); must(await owner.post('/api/settings', { svcRate: 0, vatRate: 5 })); x = await read(); ok(x.total === p.total && x.svcRate === 10 && x.vatRate === 0, 'a paid bill keeps its own percentages');
  ok((await waiter.post('/api/settings', { svcRate: 50 })).code === 403 && must(await owner.post('/api/settings', { svcRate: -5 })).svcRate === 0, 'a waiter cannot change it, and it is never below zero');
}

/* ---------- 9. the pages, in a new restaurant where it is always 5 in the afternoon ---------- */
async function screens() {
  server.kill(); await sleep(400); fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA);
  const shift = Date.parse(TODAY + 'T17:05:00+06:00') - Date.now(), clock = path.join(ROOT, 'clock.js'), code = `{ const N = Date.now, D = Date, S = ${shift}; globalThis.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(N() + S); } static now() { return N() + S; } }; }`;
  fs.writeFileSync(clock, code); await start(['-r', clock]); await require('./test_v08_screen')({ B, code, browser, must, ok, sleep, SHOT, day, TODAY });
}

(async () => {
  try { counting(); places(); older(); await setup(); await lounges(); await booking(); await theDay(); await cancelling(); await service(); await screens(); }
  catch (e) { fail++; console.log('  ✗ FAIL stopped: ' + (e.stack || e)); }
  if (server) server.kill(); await sleep(300); fs.rmSync(ROOT, { recursive: true, force: true });
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0);
})();
