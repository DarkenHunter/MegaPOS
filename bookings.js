/* MegaPOS — bookings: a table, a lounge (a room without tables) or a whole floor for a function.
   Every booking has a normal order from the start, marked `waiting` until the guests are here. So choosing food, kitchen tickets,
   the bill and payment are the same code as for a table. When a place is taken, and what a bill comes to: public/rules.js */
const core = require('./core'), RL = require('./public/rules');

const yes = body => ({ code: 200, body }), no = (code, error, more) => ({ code, body: { error, ...more } });
const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), whole = (v, max = 1e8) => Math.min(max, Math.max(0, Math.round(+v || 0)));
const METHODS = ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'], HOLD = 24 * 3600000, GUESTS = 2000;
const OPEN = ['ok', 'hold', 'here'], isDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !isNaN(Date.parse(d)) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
const clock = m => { m %= 1440; const h = Math.floor(m / 60); return (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
const day = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const about = b => `B-${b.no}, ${b.name}, ${b.title}, ${day(b.d)}`;
const find = c => c.db.bookings.find(b => b.id === c.id), GONE = no(404, 'This booking no longer exists'), CLOSED = no(409, 'This booking is closed');
const orderOf = (db, b) => db.orders.find(o => o.id === b.orderId);
const paidIn = b => (b.pays || []).reduce((s, p) => s + p.amount, 0);
const busyOrder = (db, tableId) => db.orders.find(o => o.status !== 'paid' && !o.waiting && (o.tableId === tableId || (o.tableIds || []).includes(tableId)));
const number = (db, o) => { if (o.no == null) o.no = db.settings.seq++; }; // a booking gets its bill number when something happens with it

/* the order follows its booking: who, where, rent and what was paid in advance */
function follow(db, b, o = orderOf(db, b)) {
  if (!OPEN.includes(b.status)) return; b.title = RL.titleOf(db, b.kind, b.at); if (!o || o.status === 'paid') return;
  Object.assign(o, { bookingId: b.id, bookNo: b.no, place: b.kind, tableName: RL.nameOf(db, b.kind, b.at), guests: b.guests, customerName: b.name, customerPhone: b.phone, rent: b.rent, freeAt: b.freeAt || 0,
    spaceDisc: b.spaceDisc ? { ...b.spaceDisc } : null, extras: b.extras.map(x => ({ ...x })), adv: paidIn(b), advs: b.pays.map(({ at, amount, method }) => ({ at, amount, method })) });
  if (!o.waiting) { o.tableIds = b.kind === 'T' ? [...b.at] : []; o.tableId = o.tableIds[0] || null; }
  Object.assign(o, core.totals(o, db.settings));
}
function newOrder(db, b) {
  const o = { id: core.uid('o_'), no: null, tableId: null, tableIds: [], tableName: '', takeaway: false, orderType: 'dine', waiting: true, guests: b.guests, token: null, waiter: '', waiters: [], items: [], status: 'open',
    createdAt: Date.now(), sentAt: null, readyAt: null, paidAt: null, method: null, served: false, paidEarly: false, earlyPayAt: null, collectedAt: null, collectedBy: null, sub: 0, vat: 0, total: 0 };
  db.orders.push(o); b.orderId = o.id; follow(db, b, o); return o;
}
/* its order leaves the lists and is kept on the booking, so taking it back is possible */
function putAway(db, b) { const o = orderOf(db, b); if (!o) return; db.orders.splice(db.orders.indexOf(o), 1); b.kept = o; }
/* back from "did not come" or a cancelled booking. Returns the reason why not, or null */
function comeBack(db, b, status) {
  if (b.at.some(id => !RL.place(db, b.kind, id))) return `${b.title} no longer exists`;
  const c = RL.clash(db, spot(b)); if (c) return `${b.title} is now booked by ${c.name} at that time`;
  b.status = status; if (status === 'hold') b.holdUntil = Math.max(b.holdUntil || 0, Date.now() + HOLD);
  if (b.kept) { db.orders.push(b.kept); delete b.kept; } else if (!orderOf(db, b)) newOrder(db, b);
  follow(db, b); return null;
}
/* after the bill is paid the place is free */
function paid(db, o) { const b = db.bookings.find(x => x.id === o.bookingId); if (b) { b.status = 'done'; b.auto = false; b.out = Math.min(b.to, RL.minOn(b.d)); b.doneAt = Date.now(); } }
/* names of tables and floors changed, or the VAT on rent */
function renamed(db) { db.bookings.forEach(b => follow(db, b)); }
function floorRenamed(db, from, to) {
  db.lounges.forEach(l => { if (l.floor === from) l.floor = to; }); db.bookings.forEach(b => { if (b.kind === 'F') b.at = b.at.map(x => x === from ? to : x); });
  if (db.bk.floors[from]) { db.bk.floors[to] = db.bk.floors[from]; delete db.bk.floors[from]; } renamed(db);
}
/* open bookings that would lose their place */
const usedBy = (db, kind, id) => db.bookings.filter(b => OPEN.includes(b.status) && !RL.over(b) && (b.d >= core.dayKey() || b.status === 'here') && b.kind === kind && b.at.includes(id));

/* what the page sees of a booking */
function see(db, by = new Map(db.orders.filter(o => o.bookingId).map(o => [o.id, o]))) {
  return ({ kept, ...b }) => { const o = by.get(b.orderId) || kept; return { ...b, ...(o ? { billNo: o.no, total: o.total, food: o.items.length, sent: o.items.some(i => i.sentAt) } : { total: 0, food: 0, gone: true }), adv: paidIn(b) }; };
}
/* the page gets everything from yesterday on; older ones when someone looks for them */
const current = db => { const from = core.dayKey(Date.now() - 86400000); return db.bookings.filter(b => b.d >= from || b.status === 'here').map(see(db)); };
function list({ db, q }) {
  const s = text(q.get('q'), 60).toLowerCase(), digits = s.replace(/\D/g, ''), from = q.get('from') || core.dayKey(), to = q.get('to') || from;
  const l = db.bookings.filter(b => s ? ['b-' + b.no, b.name, b.what, b.title].some(x => String(x || '').toLowerCase().includes(s)) || (digits.length > 3 && b.phone.replace(/\D/g, '').includes(digits)) : b.d >= from && b.d <= to);
  return l.sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : a.from - b.from).slice(0, 400).map(see(db));
}

/* checks what the form sent; b = the booking being changed */
function read(c, b) {
  const { db, body } = c, v = k => k in body ? body[k] : b && b[k];
  const q = { id: b && b.id, d: String(v('d') || ''), from: Math.round(+v('from')), to: Math.round(+v('to')), kind: ['T', 'L', 'F'].includes(v('kind')) ? v('kind') : 'T', at: [...new Set((Array.isArray(v('at')) ? v('at') : []).map(String))] };
  if (!isDay(q.d)) return no(400, 'Choose a day'); if (!(q.from >= 0 && q.to <= 1440 && q.to - q.from >= 15)) return no(400, 'The end must be later than the start');
  if (!q.at.length || (q.kind !== 'T' && q.at.length > 1)) return no(400, 'Choose a place first');
  if (q.at.some(id => !RL.place(db, q.kind, id))) return no(409, 'This place no longer exists. Please choose again');
  const moved = !b || ['d', 'from', 'to', 'kind'].some(k => b[k] !== q[k]) || String(b.at) !== String(q.at);
  if (moved && q.kind === 'F' && !RL.floorOf(db, q.at[0]).on) return no(409, `${q.at[0]} cannot be booked as a whole. Switch it on in Settings, Bookings`);
  if (moved && RL.minOn(q.d) >= q.to) return no(400, 'That time is over');
  const name = text(v('name'), 60), phone = text(v('phone'), 24); if (!name || !phone) return no(400, 'Write the name and phone of the guest');
  if (moved) { const x = RL.clash(db, q); if (x) return no(409, `${RL.titleOf(db, q.kind, q.at)} is taken at that time by ${x.name}, ${clock(x.from)} to ${clock(RL.endOf(x))}`, { taken: 1 }); }
  const p = RL.place(db, q.kind, q.at[0]), auto = RL.rentOf(db, q.kind, q.at, q.from, q.to), { id, ...keep } = q;
  const rent = q.kind === 'T' ? 0 : body.rent != null ? whole(body.rent) : moved || !b ? auto : b.rent;
  /* the space discount: a percent or a flat amount off rent + extras, fixed when the booking is saved */
  let spaceDisc = b && b.spaceDisc || null;
  if ('spaceDisc' in body) {
    const g = body.spaceDisc || {}, type = ['pct', 'amt'].includes(g.type) ? g.type : null;
    if (!type || q.kind === 'T' || !rent) spaceDisc = null;
    else {
      if (!c.me.perms.has('bills.discount')) return no(403, 'Giving a discount needs the bills.discount permission');
      const val = whole(g.val), cap = c.me.cap;
      if (type === 'pct' && (val > 100 || (cap < 100 && val > cap))) return no(403, `The largest discount for your role is ${cap}%`);
      if (type === 'amt' && cap < 100 && val > Math.round(rent * cap / 100)) return no(403, `The largest discount for your role is ${cap}%`);
      let max = null, coupon = '';
      if (g.coupon) { const r = core.couponCheck(db, String(g.coupon).toUpperCase(), { sub: rent, channel: 'Booking rent' }); if (r.error) return no(400, r.error); coupon = r.cp.code; max = r.cp.max || null; }
      spaceDisc = { type, val, max, coupon, ref: text(g.ref, 60), by: c.me.name };
    }
  }
  return { ok: { ...keep, name, phone, what: text(v('what'), 40), note: text(v('note'), 200), guests: Math.min(GUESTS, Math.max(1, Math.round(+v('guests') || 1))),
    rent, spaceDisc, freeAt: q.kind === 'T' ? 0 : moved || !b ? p.freeAt || 0 : b.freeAt } };
}

const pay = (c, amount, method) => ({ id: core.uid('bp_'), at: Date.now(), amount, method: METHODS.includes(method) ? method : 'Cash', by: c.me.name });
const spot = b => ({ d: b.d, from: b.from, to: b.to, kind: b.kind, at: b.at, id: b.id });
const only = had => no(400, had > 0 ? 'They paid only ৳' + had.toLocaleString('en-IN') : 'Nothing was paid in advance');
/* a booking on hold whose time is over may have lost its place */
const again = (db, b) => { const x = RL.over(b) && RL.clash(db, spot(b)); return x ? no(409, `The time on hold is over, and ${b.title} is now booked by ${x.name}`) : null; };

const ACT = {
  ok(c, b) { if (b.status !== 'hold') return no(409, 'This booking is not on hold'); const x = again(c.db, b); if (x) return x; b.status = 'ok'; b.holdUntil = null; },
  here(c, b) {
    const { db } = c; if (!['ok', 'hold'].includes(b.status)) return b.status === 'here' ? no(409, 'The guests are already here') : CLOSED;
    if (b.d !== core.dayKey()) return no(409, `This booking is for ${day(b.d)}. Change the day first`); const x = again(db, b); if (x) return x;
    /* the guests before them have not paid yet */
    const mine = RL.parts(db, b.kind, b.at), old = db.bookings.find(o => o !== b && o.status === 'here' && [...RL.parts(db, o.kind, o.at)].some(p => mine.has(p) && (p[0] === 'L' || (b.kind === 'F' && o.kind === 'F'))));
    if (old) return no(409, `${old.name} is still in ${old.title}. Close that bill first`);
    const full = [...mine].filter(p => p[0] === 'T' && busyOrder(db, p.slice(2))).map(p => RL.nameOf(db, 'T', [p.slice(2)]));
    if (full.length && !(b.kind === 'F' && c.body.anyway)) return no(409, `${full.join(', ')} ${full.length > 1 ? 'have' : 'has'} other guests`, { busy: full });
    const o = orderOf(db, b) || newOrder(db, b); number(db, o); o.waiting = false; o.createdAt = b.hereAt = Date.now(); b.status = 'here'; b.holdUntil = null;
  },
  back(c, b) {
    if (b.status === 'noshow') { const why = comeBack(c.db, b, 'ok'); return why ? no(409, why) : null; }
    const o = orderOf(c.db, b); if (b.status !== 'here' || !o) return CLOSED; if (o.items.some(i => i.sentAt)) return no(409, 'Food was already sent to the kitchen');
    Object.assign(o, { waiting: true, tableId: null, tableIds: [], status: 'open' }); b.status = 'ok'; delete b.hereAt;
  },
  noshow(c, b) { if (!['ok', 'hold'].includes(b.status)) return CLOSED; if (RL.minOn(b.d) < b.from) return no(409, 'It is too early for that'); putAway(c.db, b); b.status = 'noshow'; b.auto = false; },
  /* back = how much of the advance is given back */
  cancel(c, b) {
    if (!c.confirmed) return no(428, 'This cancels a booking. Please confirm it first', { needsConfirm: 1 }); if (!['ok', 'hold'].includes(b.status)) return b.status === 'here' ? no(409, 'The guests are here. Close the bill instead') : CLOSED;
    const had = paidIn(b), back = whole(c.body.back), was = b.status; if (back > had) return only(had);
    if (back) { b.pays.push(pay(c, -back, c.body.method)); follow(c.db, b); } putAway(c.db, b); b.status = 'cancel'; b.auto = false; b.cancelAt = Date.now();
    core.toTrash(c.db, 'booking', about(b), 0, { id: b.id, was });
  },
  pay(c, b) {
    const n = whole(c.body.amount); if (!OPEN.includes(b.status)) return CLOSED; if (!n) return no(400, 'Write the amount first'); const x = again(c.db, b); if (x) return x;
    b.pays.push(pay(c, n, c.body.method)); if (b.status === 'hold') { b.status = 'ok'; b.holdUntil = null; }
  },
  giveback(c, b) { const n = whole(c.body.amount), had = paidIn(b); if (b.status === 'done') return no(409, 'This bill is already paid'); if (!n) return no(400, 'Write the amount first'); if (n > had) return only(had); b.pays.push(pay(c, -n, c.body.method)); if (b.kept) b.kept.adv = paidIn(b); },
  longer(c, b) {
    if (!OPEN.includes(b.status)) return CLOSED; const to = b.to + 60, p = RL.place(c.db, b.kind, b.at[0]) || {}; if (to > 1440) return no(409, 'The day ends at midnight');
    const x = RL.clash(c.db, { ...spot(b), to }); if (x) return no(409, `${x.name} has the place from ${clock(x.from)}`); b.to = to; if (b.kind !== 'T') b.rent += (p.price === 'hour' ? p.hour : p.extra) || 0;
  },
  charge(c, b) {
    const name = text(c.body.name, 40), amount = whole(c.body.amount); if (!OPEN.includes(b.status)) return CLOSED; if (!name || !amount) return no(400, 'Write what it is for and the amount'); if (b.extras.length >= 30) return no(400, 'No more than 30 charges');
    b.extras.push({ id: core.uid('bx_'), name, amount });
  },
  uncharge(c, b) {
    if (!c.confirmed) return no(428, 'This deletes something. Please confirm it first', { needsConfirm: 1 }); if (!OPEN.includes(b.status)) return CLOSED;
    const at = b.extras.findIndex(x => x.id === c.body.id), row = b.extras[at]; if (!row) return no(404, 'This charge was already removed'); b.extras.splice(at, 1); core.toTrash(c.db, 'charge', `${row.name} · ${about(b)}`, row.amount, { id: b.id, row, at });
  },
  auto(c, b) { if (!OPEN.includes(b.status)) return CLOSED; b.auto = !!c.body.on; },
};

function lounge({ db, body }, was) {
  const v = k => k in body ? body[k] : was[k], name = text(v('name'), 30); if (!name) return no(400, 'Give the lounge a name');
  if (db.lounges.some(l => l.id !== was.id && l.name.toLowerCase() === name.toLowerCase())) return no(409, 'There is already a lounge named ' + name);
  return { id: was.id, name, cap: Math.min(GUESTS, Math.max(1, whole(v('cap')))), floor: db.tables.some(t => t.floor === v('floor')) ? v('floor') : '', price: v('price') === 'hour' ? 'hour' : 'slot',
    lunch: whole(v('lunch')), dinner: whole(v('dinner')), hour: whole(v('hour')), extra: whole(v('extra')), clean: whole(v('clean'), 480), freeAt: whole(v('freeAt')) };
}
const DO = {
  add(c) {
    const r = read(c); if (r.code) return r; const { db, body } = c, adv = whole(body.adv), hold = !!body.hold && !adv && r.ok.kind !== 'T';
    const b = { id: core.uid('bk_'), no: db.settings.bkSeq = (+db.settings.bkSeq || 100) + 1, ...r.ok, status: hold ? 'hold' : 'ok', holdUntil: hold ? Date.now() + HOLD : null, extras: [], pays: adv ? [pay(c, adv, body.method)] : [],
      auto: false, orderId: null, title: '', createdAt: Date.now(), by: c.me.name };
    db.bookings.push(b); newOrder(db, b); return yes(see(db)(b));
  },
  edit(c) {
    const b = find(c); if (!b) return GONE; if (!OPEN.includes(b.status)) return CLOSED; const r = read(c, b); if (r.code) return r;
    if (b.status === 'here') {
      if (r.ok.d !== b.d) return no(409, 'The guests are already here, so the day cannot change');
      const o = orderOf(c.db, b), full = r.ok.kind === 'T' ? r.ok.at.filter(id => { const x = busyOrder(c.db, id); return x && x !== o; }) : []; if (full.length) return no(409, `${RL.titleOf(c.db, 'T', full)} has other guests`);
    }
    Object.assign(b, r.ok); follow(c.db, b); return yes(see(c.db)(b));
  },
  act(c) { const b = find(c); if (!b) return GONE; const bad = ACT[c.act](c, b); if (bad) return bad; follow(c.db, b); return yes(see(c.db)(b)); },
  addLounge(c) { const l = lounge(c, { id: core.uid('l_') }); if (l.code) return l; c.db.lounges.push(l); return yes(l); },
  editLounge(c) { const was = c.db.lounges.find(l => l.id === c.id); if (!was) return no(404, 'This lounge no longer exists'); const l = lounge(c, was); if (l.code) return l; Object.assign(was, l); renamed(c.db); return yes(was); },
  deleteLounge(c) {
    const { db } = c, at = db.lounges.findIndex(l => l.id === c.id), row = db.lounges[at]; if (!row) return no(404, 'This lounge was already deleted');
    const n = usedBy(db, 'L', row.id).length; if (n) return no(409, `${row.name} has ${n} booking${n > 1 ? 's' : ''}. Move or cancel ${n > 1 ? 'them' : 'it'} first`);
    db.lounges.splice(at, 1); core.toTrash(db, 'lounge', row.name, 0, { row, at }); return yes({ ok: 1 });
  },
  settings({ db, body }) {
    const k = db.bk, slot = v => Array.isArray(v) && v.length === 2 && v.every(Number.isInteger) && v[0] >= 0 && v[1] <= 1440 && v[1] > v[0];
    for (const x of ['lunch', 'dinner']) if (x in body && !slot(body[x])) return no(400, 'The end must be later than the start');
    if (body.floor && !db.tables.some(t => t.floor === body.floor.name)) return no(404, 'No floor named ' + text(body.floor.name, 30));
    ['lockT', 'lockF'].forEach(x => { if (x in body) k[x] = !!body[x]; }); ['lunch', 'dinner'].forEach(x => { if (x in body) k[x] = [...body[x]]; }); if ([30, 60, 120, 1440].includes(+body.lockMin)) k.lockMin = +body.lockMin;
    if ('tableMin' in body) k.tableMin = Math.min(720, Math.max(30, whole(body.tableMin))); if ('late' in body) k.late = Math.min(120, Math.max(5, whole(body.late)));
    if (body.floor) {
      const { name, price, ...f } = RL.floorOf(db, body.floor.name), g = body.floor; if ('on' in g) f.on = !!g.on; if ('clean' in g) f.clean = whole(g.clean, 480);
      ['lunch', 'dinner', 'extra', 'freeAt'].forEach(x => { if (x in g) f[x] = whole(g[x]); }); k.floors[name] = f;
    }
    if ('rentVat' in body) { db.settings.rentVat = !!body.rentVat; renamed(db); }
    if (body.notifs && typeof body.notifs === 'object') {
      const n = db.settings.notifs, g = body.notifs, hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
      ['advOn', 'dayOn', 'beforeOn', 'dueOn', 'sound'].forEach(x => { if (x in g) n[x] = !!g[x]; });
      if ('advDays' in g) n.advDays = Math.min(14, Math.max(0, whole(g.advDays)));
      if ('dayAt' in g && hm(g.dayAt)) n.dayAt = g.dayAt;
      if ('dueAt' in g && hm(g.dueAt)) n.dueAt = g.dueAt;
      if ('beforeVal' in g) n.beforeVal = Math.min(72, Math.max(1, whole(g.beforeVal)));
      if (['hours', 'minutes'].includes(g.beforeUnit)) n.beforeUnit = g.beforeUnit;
      if (Array.isArray(g.extra)) n.extra = g.extra.slice(0, 8).map(x => ({ val: Math.min(72, Math.max(1, whole(x.val))), unit: ['hours', 'minutes', 'days'].includes(x.unit) ? x.unit : 'hours', on: x.on !== false }));
    }
    return yes({ ok: 1 });
  },
};

/* putting back from Deleted items: a reason why not, or null */
function restore(db, t) {
  const d = t.data, b = db.bookings.find(x => x.id === d.id);
  if (t.kind === 'lounge') { if (db.lounges.some(l => l.name.toLowerCase() === d.row.name.toLowerCase())) return 'There is already a lounge named ' + d.row.name; db.lounges.splice(Math.min(d.at, db.lounges.length), 0, d.row); return null; }
  if (!b) return 'This booking no longer exists';
  if (t.kind === 'charge') { if (!OPEN.includes(b.status)) return 'This booking is closed'; b.extras.splice(Math.min(d.at, b.extras.length), 0, d.row); follow(db, b); return null; }
  return b.status === 'cancel' ? comeBack(db, b, d.was) : 'This booking was already put back';
}

module.exports = { DO, ACTS: Object.keys(ACT).join('|'), list, current, paid, number, renamed, floorRenamed, usedBy, busyOrder, orderOf, restore, about, find, day };
