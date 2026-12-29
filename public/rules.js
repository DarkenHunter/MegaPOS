/* MegaPOS — rules the server and the screens share, so both always count the same way:
   what a bill comes to, and when a table, a lounge or a whole floor is taken by a booking.
   Times of a booking are minutes of its day (18:30 = 1110), the end of the day is 1440. */
(function (root) {
  const DAY = 1440, at0 = v => Math.max(0, Math.round(+v || 0));

  /* ---------- a bill ----------
     s = the settings, or only the VAT rate. Service charge is on food after the discount, not on takeaway.
     VAT is on everything; on rent only when that is switched on */
  const lineOf = i => (i.price + (i.sel || []).reduce((t, x) => t + (x.d || 0), 0)) * i.qty;
  function totals(o, s) {
    const set = typeof s === 'object' && s ? s : { vatRate: s }, vatRate = +set.vatRate || 0, svcRate = o.takeaway ? 0 : +set.svcRate || 0;
    const sub = o.items.reduce((t, i) => t + lineOf(i), 0);
    let disc = 0;
    if (o.discType === 'pct') disc = Math.round(sub * Math.min(100, Math.max(0, +o.discVal || 0)) / 100);
    else if (o.discType === 'amt') disc = Math.min(sub, at0(o.discVal));
    if (o.discCap != null) disc = Math.min(disc, Math.round(sub * o.discCap / 100)); // given by someone with a limit: it still holds when items are taken off later
    if (o.discMax != null) disc = Math.min(disc, at0(o.discMax)); // a coupon's own maximum, in taka
    const parcel = o.takeaway ? at0(o.parcelFlat) + o.items.reduce((t, i) => t + (i.pf || 0) * i.qty, 0) : 0;
    const svc = Math.round((sub - disc) * svcRate / 100);
    const rent = o.rent ? (o.freeAt && sub >= o.freeAt ? 0 : at0(o.rent)) : 0, extra = (o.extras || []).reduce((t, x) => t + (x.amount || 0), 0);
    /* the space discount, fixed when the booking was made: a percent or a flat amount off rent + extras */
    const sd = o.spaceDisc; let sdisc = 0;
    if (sd && sd.type && (rent || extra)) { const base = rent + extra; sdisc = sd.type === 'pct' ? Math.round(base * Math.min(100, Math.max(0, +sd.val || 0)) / 100) : Math.min(base, at0(sd.val)); if (sd.max != null) sdisc = Math.min(sdisc, at0(sd.max)); }
    const vat = Math.round((sub + parcel - disc + svc + extra + (set.rentVat === false ? 0 : rent) - sdisc) * vatRate / 100);
    return { sub, parcel, disc, svc, vat, sdisc, total: sub + parcel - disc + svc + extra + rent - sdisc + vat, vatRate, svcRate, ...(o.bookingId ? { rentDue: rent, extra } : {}) };
  }
  /* the percentage of an old bill, also when Settings say something else now. '' = not known */
  function rateOf(o, k, settings) {
    const v = o[k + 'Rate']; if (typeof v === 'number') return v;
    const base = o.sub + (o.parcel || 0) - (o.disc || 0); if (k === 'svc') return 0;
    if (o.status !== 'paid' && !o.paidEarly) return settings.vatRate;
    return o.vat && base ? Math.round(o.vat / base * 200) / 2 : 0;
  }

  /* ---------- days and times (always Asia/Dhaka, which is 6 hours ahead all year) ---------- */
  const today = (t = Date.now()) => new Date(t + 6 * 3600000).toISOString().slice(0, 10);
  const minOn = (d, t = Date.now()) => Math.floor((t + 6 * 3600000 - Date.parse(d + 'T00:00:00Z')) / 60000);

  /* ---------- places ----------
     x = { tables, lounges, bookings, bk }. A place is a kind and ids: T = tables, L = one lounge, F = the name of one floor */
  const BK = { lockT: false, lockF: false, lockMin: 120, lunch: [720, 960], dinner: [1080, 1380], tableMin: 120, late: 15, floors: {} };
  const bkOf = x => ({ ...BK, ...x.bk });
  const floorOf = (x, name) => ({ on: false, lunch: 0, dinner: 0, extra: 0, clean: 30, freeAt: 0, ...(bkOf(x).floors[name] || {}), name, price: 'slot' });
  function place(x, kind, id) {
    if (kind === 'T') { const t = x.tables.find(q => q.id === id); return t && { id, name: t.name, floor: t.floor, cap: t.seats, clean: 0 }; }
    if (kind === 'L') return x.lounges.find(q => q.id === id);
    const ts = x.tables.filter(t => t.floor === id); return ts.length ? { ...floorOf(x, id), cap: ts.reduce((s, t) => s + t.seats, 0), tables: ts.length } : undefined;
  }
  const small = n => /^[A-Z][a-z]/.test(n) ? n[0].toLowerCase() + n.slice(1) : n;
  /* the short name, as an order carries it: "T7 + T8", "Sky Lounge", "Whole first floor" */
  const nameOf = (x, kind, at) => at.map(id => { const p = place(x, kind, id); return kind === 'F' ? 'Whole ' + small(id) : p ? p.name : '?'; }).join(' + ');
  const titleOf = (x, kind, at) => (kind === 'T' ? 'Table ' : '') + nameOf(x, kind, at);
  /* everything a booking takes: a floor takes its tables and the lounges on it */
  const parts = (x, kind, at) => new Set(at.flatMap(id => kind !== 'F' ? [kind + ':' + id] : ['F:' + id, ...x.tables.filter(t => t.floor === id).map(t => 'T:' + t.id), ...x.lounges.filter(l => l.floor === id).map(l => 'L:' + l.id)]));
  const cleanOf = (x, kind, at) => Math.max(0, ...at.map(id => (place(x, kind, id) || {}).clean || 0));

  /* ---------- bookings ----------
     status: hold (until holdUntil) | ok | here | done | cancel | noshow */
  const over = (b, t = Date.now()) => b.status === 'hold' && (b.holdUntil || 0) < t; // the time on hold is over: the place is free again
  const live = (b, t) => ['ok', 'here', 'done'].includes(b.status) || (b.status === 'hold' && !over(b, t));
  const waits = (b, t) => b.status === 'ok' || (b.status === 'hold' && !over(b, t));
  const endOf = (b, t) => b.status === 'done' ? b.out ?? b.to : b.status === 'here' ? Math.max(b.to, Math.min(DAY, minOn(b.d, t))) : b.to;
  function clashes(x, q, t) {
    const a = parts(x, q.kind, q.at), clean = cleanOf(x, q.kind, q.at);
    return x.bookings.filter(b => b.d === q.d && b.id !== q.id && live(b, t) && q.from < endOf(b, t) + cleanOf(x, b.kind, b.at) && q.to + clean > b.from && [...parts(x, b.kind, b.at)].some(p => a.has(p)));
  }
  /* a lounge is never given twice. Tables and floors only when they are locked in Settings; otherwise MegaPOS just says it */
  function hard(x, b, q) {
    const mine = parts(x, b.kind, b.at), bk = bkOf(x); if ([...parts(x, q.kind, q.at)].some(p => p[0] === 'L' && mine.has(p))) return true;
    return b.kind === 'F' || q.kind === 'F' ? bk.lockF : bk.lockT;
  }
  const clash = (x, q, t) => clashes(x, q, t).find(b => hard(x, b, q));
  const soft = (x, q, t) => clashes(x, q, t).find(b => !hard(x, b, q));
  /* the booking that keeps this table free right now, when locks are on */
  function lockedBy(x, tableId, t = Date.now()) {
    const bk = bkOf(x); if (!bk.lockT && !bk.lockF) return null;
    const table = x.tables.find(q => q.id === tableId), d = today(t), now = minOn(d, t); if (!table) return null;
    return x.bookings.find(b => b.kind === 'F' ? bk.lockF && b.at.includes(table.floor) && (b.status === 'here' || (b.d === d && waits(b, t) && now >= b.from - bk.lockMin && now < b.to))
      : b.kind === 'T' && bk.lockT && b.d === d && b.at.includes(tableId) && waits(b, t) && now >= b.from - bk.lockMin && now < b.to) || null;
  }
  const lateBy = (b, t) => b.d === today(t) && waits(b, t) ? Math.max(0, minOn(b.d, t) - b.from) : 0;
  const slotOf = (from, to) => from < 900 && to > 1080 ? 'day' : from < 1020 ? 'lunch' : 'dinner';
  /* lunch or dinner has a price, hours more than that cost extra */
  function rentOf(x, kind, at, from, to) {
    if (kind === 'T' || !at.length) return 0; const p = place(x, kind, at[0]); if (!p) return 0; const h = (to - from) / 60; if (p.price === 'hour') return Math.ceil(h) * (p.hour || 0);
    const s = slotOf(from, to); if (s === 'day') return (p.lunch || 0) + (p.dinner || 0);
    const [a, b] = bkOf(x)[s]; return (p[s] || 0) + Math.max(0, Math.ceil(h - (b - a) / 60)) * (p.extra || 0);
  }
  const AUTO = 45; // food goes to the kitchen this long before the guests come
  const due = (b, t = Date.now()) => !!b.auto && ['ok', 'here'].includes(b.status) && b.d === today(t) && minOn(b.d, t) >= b.from - AUTO && minOn(b.d, t) < b.to;

  const all = { totals, rateOf, lineOf, today, minOn, BK, bkOf, floorOf, place, nameOf, titleOf, parts, cleanOf, over, live, waits, endOf, clashes, hard, clash, soft, lockedBy, lateBy, slotOf, rentOf, AUTO, due };
  if (typeof module === 'object' && module.exports) module.exports = all; else root.RL = all;
})(this);
