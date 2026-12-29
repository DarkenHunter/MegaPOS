/* MegaPOS v0.3 — the money features: per-method pots and caps, stored (2nd-hand) money and its
   returns, due expenses paid later, coupons and their conditions, the booking space discount,
   the discounts report, notification reminders and the Google Calendar (ICS) feed.
   Self-contained: starts its own server on a free port with its own temporary data folder,
   so it never touches data/db.json or a running MegaPOS. Run: node test_v09.js */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), http = require('http');
const { spawn } = require('child_process');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_OWNER_CODE']) delete process.env[k];
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-v09-')), DATA = path.join(ROOT, 'data'); fs.mkdirSync(DATA);
let pass = 0, fail = 0, server, B, PORT;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
async function start() {
  PORT = await freePort(); B = 'http://127.0.0.1:' + PORT;
  server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, MEGAPOS_DATA_DIR: DATA, PORT, HOST: '127.0.0.1' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/auth')).ok) return; } catch {} await sleep(100); }
  throw new Error('server did not start');
}
function browser() {
  const jar = {};
  const call = (p, method = 'GET', body) => new Promise((done, bad) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: { host: 'localhost:' + PORT, 'content-type': 'application/json', 'x-confirm': '1', cookie: Object.entries(jar).map(c => c.join('=')).join('; ') } }, r => {
      const parts = []; r.on('data', d => parts.push(d)); r.on('end', () => {
        (r.headers['set-cookie'] || []).forEach(c => { const [k, ...v] = c.split(';')[0].split('='); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = v.join('='); });
        let b; const t = Buffer.concat(parts).toString('utf8'); try { b = JSON.parse(t); } catch { b = t; } done({ code: r.statusCode, body: b });
      });
    }); req.on('error', bad); if (body !== undefined) req.write(JSON.stringify(body)); req.end();
  });
  return { call, get: p => call(p), post: (p, b) => call(p, 'POST', b || {}), patch: (p, b) => call(p, 'PATCH', b), del: p => call(p, 'DELETE') };
}
const must = r => { if (r.code !== 200) throw new Error(r.code + ' ' + JSON.stringify(r.body).slice(0, 300)); return r.body; };
const day = n => new Date(Date.now() + n * 86400000 + 6 * 3600000).toISOString().slice(0, 10);
const O = browser(), M = browser();

(async () => {
  await start();
  must(await O.post('/api/auth/setup', { name: 'Rahim Uddin', login: '01711000000', password: 'choros-2026' }));
  let S = must(await O.get('/api/state'));
  ok(Array.isArray(S.reminders), 'state carries reminders');
  ok(S.settings.notifs && S.settings.notifs.advDays === 2, 'notification settings seeded (2 days before)');
  ok(S.settings.openingByMethod && typeof S.settings.openingByMethod.Cash === 'number', 'opening balance is per method');

  console.log('Coupons and their conditions');
  const cp = must(await O.post('/api/coupons', { code: 'eid10', type: 'pct', val: 10, max: 500, min: 1000, channels: { Table: true, 'Booking food': true }, campaign: 'Eid 2026', until: day(30) }));
  ok(cp.code === 'EID10' && cp.max === 500, 'coupon added, code upper-cased');
  ok((await O.post('/api/coupons', { code: 'EID10', type: 'pct', val: 5, channels: { Table: true } })).code === 409, 'duplicate code refused');
  ok((await O.post('/api/coupons', { code: 'BAD', type: 'pct', val: 150, channels: { Table: true } })).code === 400, 'over 100% refused');
  ok((await O.post('/api/coupons', { code: 'NOCH', type: 'amt', val: 50, channels: {} })).code === 400, 'no channel refused');
  let chk = must(await O.get('/api/coupon-check?code=EID10&sub=2000&channel=Table'));
  ok(chk.ok && chk.cp.val === 10, 'coupon check passes on a ৳2000 table bill');
  chk = must(await O.get('/api/coupon-check?code=EID10&sub=500&channel=Table'));
  ok(chk.error && /1,?000/.test(chk.error), 'below the minimum refused');
  chk = must(await O.get('/api/coupon-check?code=EID10&sub=2000&channel=Takeaway'));
  ok(chk.error, 'wrong channel refused');
  must(await O.patch('/api/coupons/' + cp.id, { ...cp, val: 15, channels: cp.channels }));
  ok(must(await O.get('/api/coupons')).rows.find(c => c.id === cp.id).val === 15, 'coupon edited');
  const expired = must(await O.post('/api/coupons', { code: 'OLD', type: 'amt', val: 50, channels: { Table: true }, until: day(-2) }));
  ok((must(await O.get('/api/coupon-check?code=OLD&sub=5000&channel=Table'))).error, 'expired coupon refused');
  void expired;

  console.log('Per-method pots, store and the cap');
  let pot0 = must(await O.get('/api/account?range=day'));
  ok(pot0.pots && pot0.pots.Cash && typeof pot0.pots.Cash.available === 'number', 'account carries per-method pots');
  if (pot0.pots.Cash.available < 20000) { must(await O.post('/api/cash-entries', { dir: 'in', label: 'float top-up', paidBy: 'Cash', amount: 20000 - pot0.pots.Cash.available + 8000 })); pot0 = must(await O.get('/api/account?range=day')); }
  const have = pot0.pots.Cash.available;
  ok((await O.post('/api/stored', { person: 'Jamal', amount: have + 1, method: 'Cash' })).code === 409, 'cannot store more than the drawer holds');
  const st1 = must(await O.post('/api/stored', { person: 'Jamal', why: '2nd-hand AC', amount: 8000, method: 'Cash' }));
  ok(st1.left === 8000, 'stored ৳8000 with Jamal');
  let acc = must(await O.get('/api/account?range=day'));
  ok(acc.pots.Cash.available === have - 8000 && acc.storedTotal === 8000, 'drawer drops by 8000, stored total shows it');
  ok(acc.storedTotal === acc.stored.reduce((s, x) => s + x.left, 0), 'stored total is the sum of what people still hold');
  ok(Math.abs(acc.totals.closing - acc.inHand) < 1, 'today’s closing balance equals the money in hand across methods');

  console.log('Stored returns: back vs receipt');
  const r1 = must(await O.post(`/api/stored/${st1.id}/return`, { back: 3000, receipt: 2000, cat: 'Food stock' }));
  ok(r1.left === 3000, 'back 3000 + receipt 2000 leaves 3000');
  acc = must(await O.get('/api/account?range=day'));
  ok(acc.pots.Cash.available === have - 8000 + 3000, 'only the money back returns to the drawer; the receipt does not touch it twice');
  const exps = must(await O.get('/api/expenses?range=day'));
  ok(exps.rows.some(e => e.fromStored === st1.id && e.amount === 2000 && e.paidBy === 'Stored'), 'the receipt became an expense paid from Stored');
  ok((await O.post(`/api/stored/${st1.id}/return`, { back: 4000 })).code === 409, 'cannot return more than is left');
  ok((await O.del('/api/stored/' + st1.id)).code === 409, 'entry with returns cannot be deleted');

  console.log('Due expenses paid later');
  const e0 = must(await O.get('/api/expenses?range=day'));
  const due = must(await O.post('/api/expenses', { date: day(0), cat: (S.expCats[0] || ['Uncategorized'])[0], details: 'Gas bill (due)', amount: 1500, due: true, dueDate: day(2) }));
  ok(due.due && due.paidOn === null, 'due expense saved unpaid');
  let e1 = must(await O.get('/api/expenses?range=day'));
  ok(e1.dueTotal === 1500 && e1.dueN === 1 && e1.total === e0.total, 'due money is not counted yet');
  ok((await O.post('/api/expenses', { date: day(0), cat: 'X', details: 'bad', amount: 10, due: true, dueDate: day(-1) })).code === 400, 'due date before entry refused');
  const cashBefore = must(await O.get('/api/account?range=day')).pots.Cash.available;
  must(await O.post(`/api/expenses/${due.id}/pay`, { method: 'Cash', date: day(0) }));
  e1 = must(await O.get('/api/expenses?range=day'));
  ok(e1.total === e0.total + 1500 && e1.dueTotal === 0, 'paid on payment day: counted now');
  ok(must(await O.get('/api/account?range=day')).pots.Cash.available === cashBefore - 1500, 'drawer drops on the payment day');
  ok((await O.post(`/api/expenses/${due.id}/pay`, {})).code === 409, 'cannot pay twice');

  console.log('Cash out cap');
  const nowHave = must(await O.get('/api/account?range=day')).pots.Cash.available;
  ok((await O.post('/api/cash-entries', { dir: 'out', label: 'too much', paidBy: 'Cash', amount: nowHave + 1 })).code === 409, 'cash out beyond the drawer refused');
  must(await O.post('/api/cash-entries', { dir: 'out', label: 'petty cash', paidBy: 'Cash', amount: 100 }));
  ok(must(await O.get('/api/account?range=day')).pots.Cash.available === nowHave - 100, 'a small cash out works');

  console.log('Order coupon + reference');
  const t = S.tables.find(x => x.status === 'free');
  const o = must(await O.post('/api/orders', { tableId: t.id, guests: 2 }));
  const dish = S.menu.find(m => m.price >= 500) || S.menu[0];
  must(await O.post(`/api/orders/${o.id}/items`, { menuId: dish.id, qty: 4 }));
  let od = must(await O.get('/api/state')).orders.find(x => x.id === o.id);
  const sub = od.sub;
  od = must(await O.patch('/api/orders/' + o.id, { discCoupon: 'EID10', discRef: 'Shahid bhai (shareholder)' }));
  ok(od.discCoupon === 'EID10' && od.disc === Math.min(Math.round(sub * 15 / 100), 500), 'coupon applied with its ৳500 cap');
  ok(od.discRef === 'Shahid bhai (shareholder)' && od.discBy === 'Rahim Uddin', 'reference and who gave it are kept');
  ok((await O.patch('/api/orders/' + o.id, { discCoupon: 'NOPE' })).code === 400, 'unknown coupon refused');
  must(await O.patch('/api/orders/' + o.id, { discCoupon: '' }));
  ok(!must(await O.get('/api/state')).orders.find(x => x.id === o.id).discCoupon, 'coupon removed');

  console.log('Booking space discount vs food discount');
  const lounge = must(await O.post('/api/lounges', { name: 'Sky Test', cap: 40, price: 'slot', lunch: 5000, dinner: 8000, extra: 1000, clean: 30 }));
  const bk = must(await O.post('/api/bookings', { d: day(0), from: 1080, to: 1380, guests: 20, name: 'Space Test', phone: '01711204050', kind: 'L', at: [lounge.id], spaceDisc: { type: 'pct', val: 10 } }));
  ok(bk.spaceDisc && bk.spaceDisc.val === 10, 'space discount fixed at booking');
  S = must(await O.get('/api/state'));
  const bo = S.orders.find(x => x.bookingId === bk.id);
  ok(bo && bo.spaceDisc, 'the waiting order carries the space discount');
  ok((await O.patch('/api/orders/' + bo.id, { discType: 'pct', discVal: 5 })).code === 409, 'food discount before the final bill refused while there is rent');
  must(await O.post(`/api/bookings/${bk.id}/here`, {}));
  S = must(await O.get('/api/state'));
  const bo2 = S.orders.find(x => x.bookingId === bk.id);
  ok(bo2 && bo2.sdisc > 0, 'space discount counts on the bill');
  ok((await O.patch('/api/orders/' + bo2.id, { discType: 'pct', discVal: 5 })).code === 200, 'food discount allowed once the guests are here');

  console.log('Discounts report, reminders and the ICS feed');
  const rep = must(await O.get('/api/discounts?range=month'));
  ok(typeof rep.total === 'number' && Array.isArray(rep.rows), 'discounts report answers');
  ok(Math.abs(rep.total - rep.rows.reduce((s, r) => s + r.disc, 0)) < 1, 'report total is the sum of its rows');

  console.log('Campaign vs knowing-owner split');
  const mkPaid = async patch => {
    const st = must(await O.get('/api/state'));
    const tt = st.tables.find(x => x.status === 'free');
    const oo = must(await O.post('/api/orders', { tableId: tt.id, guests: 1 }));
    const dd = st.menu.find(m => m.price >= 500) || st.menu[0];
    must(await O.post(`/api/orders/${oo.id}/items`, { menuId: dd.id, qty: 4 }));
    must(await O.patch('/api/orders/' + oo.id, patch));
    must(await O.post(`/api/orders/${oo.id}/pay`, { method: 'Cash' }));
    return oo;
  };
  const c1 = await mkPaid({ discCoupon: 'EID10', discRef: 'Shahid bhai (shareholder)' });
  const c2 = await mkPaid({ discType: 'pct', discVal: 10, discRef: 'Rafiq (owner)' });
  const c3 = await mkPaid({ discType: 'amt', discVal: 50 });
  const rep2 = must(await O.get('/api/discounts?range=month'));
  const rowOf = id => rep2.rows.find(r => r.id === id);
  ok(rowOf(c1.id) && rowOf(c1.id).why === 'camp' && rowOf(c1.id).ref === 'Shahid bhai (shareholder)', 'coupon + reference stays campaign, the name is kept');
  ok(rowOf(c2.id) && rowOf(c2.id).why === 'ref', 'manual + reference is knowing the owner');
  ok(rowOf(c3.id) && rowOf(c3.id).why === 'plain', 'manual without a reference is unattributed');
  ok(rep2.campTotal + rep2.knowTotal + rep2.plainTotal === rep2.total, 'campaign + knowing owner + unattributed add up to the total');
  ok(rep2.knowTotal >= rowOf(c2.id).disc && !rep2.rows.filter(r => r.why === 'ref').some(r => r.coupon), 'knowing-owner money never includes coupon bills');
  ok(rep2.byCampaign.some(g => g.name === 'Knowing owner (no coupon)') && rep2.byCampaign.some(g => g.name === 'Unattributed') && rep2.byCampaign.some(g => g.name === 'EID10'), 'campaign breakdown carries coupons and the two non-coupon buckets');
  const shahid = rep2.byRef.find(g => g.name === 'Shahid bhai (shareholder)');
  ok(shahid && shahid.camp === shahid.amt, 'a reference on a coupon bill is marked as campaign money');
  const rafiq = rep2.byRef.find(g => g.name === 'Rafiq (owner)');
  ok(rafiq && rafiq.camp === 0, 'a knowing-owner reference carries no campaign money');
  must(await O.post('/api/bookset', { notifs: { advDays: 3, extra: [{ val: 30, unit: 'minutes', on: true }] } }));
  S = must(await O.get('/api/state'));
  ok(S.settings.notifs.advDays === 3 && S.settings.notifs.extra.length === 1, 'notification intervals editable');
  const token = S.settings.icsToken;
  const ics = await O.get('/api/bookings/ics?token=' + token);
  ok(ics.code === 200 && String(ics.body).includes('BEGIN:VCALENDAR') && String(ics.body).includes('Space Test'), 'ICS feed carries the booking');
  ok((await O.get('/api/bookings/ics?token=wrong')).code === 403, 'wrong token refused');
  const tmp = must(await O.post('/api/bookings', { d: day(2), from: 600, to: 720, guests: 4, name: 'ICS Temp', phone: '01711204051', kind: 'T', at: [S.tables[0].id] }));
  ok(String((await O.get('/api/bookings/ics?token=' + token)).body).includes('ICS Temp'), 'a future booking is in the feed');
  must(await O.post(`/api/bookings/${tmp.id}/cancel`, {}));
  ok(!String((await O.get('/api/bookings/ics?token=' + token)).body).includes('ICS Temp'), 'cancelled booking leaves the feed');

  console.log('Due expense counts on the payment day and month');
  const aug = must(await O.post('/api/expenses', { date: '2026-08-16', cat: 'Rent', details: 'Aug due bill', amount: 20000, due: true, dueDate: '2026-09-16' }));
  let mA = must(await O.get('/api/expenses?month=2026-08'));
  ok(mA.rows.some(e => e.id === aug.id), 'unpaid due bill is listed in its entry month');
  ok(mA.dueTotal >= 20000 && mA.total === mA.rows.reduce((s, e) => s + (e.due && !e.paidOn ? 0 : e.amount), 0), 'unpaid due bill adds nothing to the entry-month total');
  const mBefore = must(await O.get('/api/expenses?month=' + day(0).slice(0, 7))).total;
  must(await O.post(`/api/expenses/${aug.id}/pay`, { method: 'Cash', date: day(0) }));
  mA = must(await O.get('/api/expenses?month=2026-08'));
  ok(!mA.rows.some(e => e.id === aug.id), 'once paid, it leaves the entry month');
  const mNow = must(await O.get('/api/expenses?month=' + day(0).slice(0, 7)));
  ok(mNow.rows.some(e => e.id === aug.id) && mNow.total === mBefore + 20000, 'it counts in the month it was paid');
  const dNow = must(await O.get('/api/expenses?from=' + day(0) + '&to=' + day(0)));
  ok(dNow.rows.some(e => e.id === aug.id) && dNow.total >= 20000, 'and on the exact day it was paid');

  console.log('Recurring costs: add, edit, delete, remind');
  const rec = must(await O.post('/api/recurring', { label: 'Test rent', cat: 'Rent', amount: 50000, dom: 1 }));
  ok(rec.id && rec.dom === 1, 'recurring cost added');
  let cu = must(await O.get('/api/expenses?month=' + day(0).slice(0, 7))).comingUp;
  ok(cu.some(r => r.id === rec.id && r.due), 'it appears in Coming up with a due day');
  must(await O.patch('/api/recurring/' + rec.id, { amount: 60000, dom: 1 }));
  cu = must(await O.get('/api/expenses?month=' + day(0).slice(0, 7))).comingUp;
  ok(cu.find(r => r.id === rec.id).amount === 60000, 'recurring cost edited');
  ok((await O.post('/api/recurring', { label: 'Bad', amount: 10, dom: 40 })).code === 400, 'day of month out of range refused');
  S = must(await O.get('/api/state'));
  ok(S.reminders.some(r => r.kind === 'rec' && r.id.includes(rec.id)), 'a recurring reminder is in the bell');
  must(await O.del('/api/recurring/' + rec.id));
  cu = must(await O.get('/api/expenses?month=' + day(0).slice(0, 7))).comingUp;
  ok(!cu.some(r => r.id === rec.id), 'deleted recurring cost leaves Coming up');
  ok(must(await O.get('/api/recovery')).trash.some(t => t.kind === 'recurring' && t.name === 'Test rent'), 'deleted recurring cost is kept in Recovery');

  console.log('Manager limits');
  must(await O.post('/api/people', { name: 'Farhana', role: 'manager', login: '01822000000', password: 'manager-2026' }));
  must(await M.post('/api/auth/login', { login: '01822000000', password: 'manager-2026' }));
  const ms = must(await M.get('/api/state'));
  ok(ms.me.perms.includes('acc.store') && ms.me.perms.includes('settings.coupons'), 'manager got the new permissions');
  ok((await M.post('/api/coupons', { code: 'MGR5', type: 'pct', val: 5, channels: { Table: true } })).code === 200, 'manager can add coupons');

  console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
  server.kill(); await sleep(150);
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e); if (server) server.kill(); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {} process.exit(1); });