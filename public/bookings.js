/* MegaPOS — bookings: a table, a lounge (a room without tables) or a whole floor for a function.
   A booking has a normal order from the start, so choosing food, kitchen tickets, the bill and payment are the order screen of app.js;
   this file adds the page Bookings, the form, what the Tables and Kitchen pages show of it, and Settings › Bookings.
   When a place is taken and what it costs: rules.js, the same as on the server */

/* ---------- days and times ---------- */
const bkToday = () => RL.today(), bkNow = () => RL.minOn(bkToday());
const bkPlus = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const bkClock = m => { m %= 1440; const h = Math.floor(m / 60); return (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
const bkSpan = (a, b) => { const x = bkClock(a), y = bkClock(b); return (x.slice(-2) === y.slice(-2) ? x.slice(0, -3) : x) + '–' + y; };
const bkDay = (d, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o }).replace(',', '');
const bkWord = d => d === bkToday() ? 'Today' : d === bkPlus(bkToday(), 1) ? 'Tomorrow' : d === bkPlus(bkToday(), -1) ? 'Yesterday' : bkDay(d);
const bkPlus1 = '<svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
const people = n => n + (n === 1 ? ' guest' : ' guests');

/* ---------- the bookings of this restaurant ----------
   The app always has those from yesterday on. Older days are asked for when someone looks at them */
let BKV = { view: 'day', d: null, open: {}, q: '', found: null }, BKOLD = {}, BKF = null, BK_T = 0;
const BK_LOUNGES = ' lounges';
const bkGet = id => ST.bookings.find(b => b.id === id) || Object.values(BKOLD).flat().concat(BKV.found || []).find(b => b.id === id);
const bkOf = o => o && o.bookingId && ST.bookings.find(b => b.id === o.bookingId);
const bkFloors = () => [...new Set(ST.tables.map(t => t.floor))];
/* everything between two days, with the older ones that were loaded */
function bkIn(from, to) {
  const known = bkPlus(bkToday(), -1), key = from + to;
  if (from < known && !BKOLD[key]) { BKOLD[key] = []; api(`/api/bookings?from=${from}&to=${to < known ? to : known}`).then(l => { BKOLD[key] = l; if (VIEW.name === 'bookings' && !MODAL_OPEN) render(); }).catch(() => { delete BKOLD[key]; }); }
  const m = new Map((BKOLD[key] || []).concat(ST.bookings).map(b => [b.id, b])); return [...m.values()].filter(b => b.d >= from && b.d <= to);
}
const bkShown = b => !['cancel', 'noshow'].includes(b.status) && !RL.over(b);
const bkLate = b => RL.lateBy(b) >= RL.bkOf(ST).late;
/* colour and words of a booking */
function bkLook(b) {
  if (RL.over(b)) return ['b-done', 'Hold is over']; if (bkLate(b)) { const m = RL.lateBy(b); return ['b-late', m < 60 ? m + ' min late' : Math.floor(m / 60) + ' h ' + (m % 60 ? m % 60 + ' min ' : '') + 'late']; }
  return { hold: ['b-hold', 'On hold'], ok: ['b-ok', 'Confirmed'], here: ['b-here', 'Guests are here'], done: ['b-done', 'Paid'], cancel: ['b-done', 'Cancelled'], noshow: ['b-done', 'Did not come'] }[b.status];
}
const bkSlot = b => b.kind === 'F' ? 'Floor' : { lunch: 'Lunch', dinner: 'Dinner', day: 'All day' }[RL.slotOf(b.from, b.to)];
const bkChipOf = b => `<span class="sst ${bkLook(b)[0]}">${bkLook(b)[1]}</span>`;
const bkOpen = b => `A.go('/b/${b.id}')`;

/* ---------- page: day · month · list ---------- */
function vBookings() {
  const v = BKV; if (!v.d) v.d = bkToday();
  if (!ST.tables.length && !ST.lounges.length) return shell('Bookings', POS_TABS, `<div class="head"><h1>Bookings</h1></div>${firstStep('Nothing to book yet', 'Add tables, or a lounge that people can rent.', 'settings.tables', '/admin/bookset', 'Add a lounge')}`);
  return shell('Bookings', POS_TABS, `<div class="head"><h1>Bookings</h1><div class="fl"><div class="seg" role="group" aria-label="View">${[['day', 'Day'], ['month', 'Month'], ['list', 'List']].map(([k, l]) => `<button class="${k === v.view ? 'on' : ''}" aria-pressed="${k === v.view}" onclick="A.bkView('${k}')">${l}</button>`).join('')}</div>${can('book.edit') ? `<button class="btn" onclick="A.bkAdd()">${bkPlus1}New booking</button>` : ''}</div></div>${v.view === 'day' ? bkDayView() : v.view === 'month' ? bkMonthView() : bkListView()}`);
}
function bkDayView() {
  const d = BKV.d, today = bkToday(), now = bkNow(), l = bkIn(d, d).filter(bkShown), x = { ...ST, bookings: l }, start = d < today ? d : d > bkPlus(today, 7) ? bkPlus(d, -3) : today, days = Array.from({ length: 8 }, (_, i) => bkPlus(start, i));
  const A0 = Math.min(600, ...l.map(b => Math.floor(b.from / 60) * 60), ...(d === today ? [Math.floor(now / 60) * 60] : [])), hrs = (1440 - A0) / 60, X = m => ((Math.min(1440, Math.max(A0, m)) - A0) / (1440 - A0) * 100).toFixed(3) + '%', W = (a, b) => (Math.max(0, Math.min(1440, b) - Math.max(A0, a)) / (1440 - A0) * 100).toFixed(3) + '%';
  const bar = (b, sm, i, n) => { const [c, w] = bkLook(b), to = RL.endOf(b), clean = RL.cleanOf(ST, b.kind, b.at), lane = n > 1 ? `top:calc(${i / n * 100}% + 2px);height:calc(${100 / n}% - 4px);bottom:auto;` : '';
    return (clean ? `<i class="clean" title="${clean} min to clean" style="left:${X(to)};width:calc(${W(to, to + clean)} + 6px)"></i>` : '') + `<button class="bar2 ${c}" style="left:${X(b.from)};width:${W(b.from, to)};${lane}" title="${esc(b.name)} · ${bkSpan(b.from, b.to)} · ${w}" onclick="event.stopPropagation();${bkOpen(b)}"><b>${esc(b.name)}${b.what && !sm ? ' · ' + esc(b.what) : ''}${sm ? ` · ${people(b.guests)} · ${w}` : ''}</b>${n > 1 ? '' : `<span>${people(b.guests)} · ${w}</span>`}</button>`; };
  const line = (kind, id, name, small, sm) => {
    const mine = l.filter(b => b.kind === kind && b.at.includes(id)), key = kind + ':' + id, floor = kind === 'F' ? [] : l.filter(b => b.kind === 'F' && RL.parts(ST, 'F', b.at).has(key)), t = kind === 'T' && d === today && ST.tables.find(q => q.id === id), o = t && t.orderId && ST.orders.find(q => q.id === t.orderId);
    return `<div class="bd-r ${sm ? 'sm' : ''}"><div class="bd-l"><b title="${esc(name)}">${esc(name)}</b>${small ? `<small>${small}</small>` : ''}</div><div class="bd-t" data-kind="${kind}" data-id="${esc(id)}" data-a0="${A0}" onclick="A.bkSpot(event)">${floor.map(b => `<div class="shut ${RL.bkOf(ST).lockF ? '' : 'soft'}" style="left:${X(b.from)};width:${W(b.from, b.to)}">Whole floor: ${esc(b.name)}</div>`).join('')}${mine.map(b => { const same = mine.filter(q => q.from < RL.endOf(b) && RL.endOf(q) > b.from); return bar(b, sm, same.indexOf(b), same.length); }).join('')}${o && !o.bookingId ? `<div class="bar2 b-now" title="Guests are sitting there now" onclick="event.stopPropagation()" style="left:${X(now - t.mins)};width:${W(now - t.mins, now)}">${t.mins > 45 ? '<b>Now</b>' : ''}</div>` : ''}</div></div>`;
  };
  const floors = bkFloors().map(f => {
    const ts = ST.tables.filter(t => t.floor === f), show = BKV.open[f] ? ts : ts.filter(t => l.some(b => b.kind === 'T' && b.at.includes(t.id))), F = RL.floorOf(ST, f);
    return `<div class="bd-r bd-g"><div class="bd-l">${esc(f)}<span>${ts.length} table${ts.length === 1 ? '' : 's'}, ${ts.reduce((s, t) => s + t.seats, 0)} seats</span></div></div>${F.on ? line('F', f, 'Whole floor', `${fmt(F.dinner)} dinner`) : ''}${show.map(t => line('T', t.id, `${t.name} · ${t.seats} seats`, '', 1)).join('')}<div class="bd-r" style="display:block"><button class="more-t" data-f="${esc(f)}" aria-expanded="${!!BKV.open[f]}" onclick="A.bkFold(this.dataset.f)">${BKV.open[f] ? 'Show only booked tables' : `Show all ${ts.length} tables`}</button></div>`;
  }).join('');
  const heads = Array.from({ length: hrs }, (_, i) => A0 + i * 60).map((m, i) => `<span style="left:${i / hrs * 100}%${d === today && Math.abs(m - now) < 38 ? ';visibility:hidden' : ''}">${bkClock(m).replace(':00', '')}</span>`).join('');
  const up = l.filter(b => b.status !== 'done').sort((a, b) => (b.status === 'here') - (a.status === 'here') || a.from - b.from), off = bkIn(d, d).filter(b => !bkShown(b)), done = l.filter(b => b.status === 'done');
  return `<div class="bk-days" data-sx><button class="bk-arrow" aria-label="Day before" onclick="A.bkDay('${bkPlus(d, -1)}')">‹</button>${days.map(q => { const n = bkIn(q, q).filter(bkShown).length; return `<button class="bk-day ${q === d ? 'on' : ''}" aria-pressed="${q === d}" onclick="A.bkDay('${q}')"><small>${q === today ? 'Today' : bkDay(q, { weekday: 'long' })}</small><b>${bkDay(q, { day: 'numeric', month: 'short' })}</b><i>${n ? n + (n === 1 ? ' booking' : ' bookings') : ''}</i></button>`; }).join('')}<button class="bk-arrow" aria-label="Day after" onclick="A.bkDay('${bkPlus(d, 1)}')">›</button></div>
  ${bkLoungeCards(d, x)}
  <h2 class="h2">Day plan</h2><div class="card board" data-sx="${d === today ? now : 1080}"><div class="bd-in" style="--hrs:${hrs}">
    <div class="bd-r bd-h"><div class="bd-l">${can('book.edit') ? 'Tap an empty place to book' : ''}</div><div class="bd-t">${heads}</div></div>
    ${ST.lounges.length ? `<div class="bd-r bd-g"><div class="bd-l">Lounges<span>rented, no tables</span></div></div>${ST.lounges.map(p => line('L', p.id, p.name, `up to ${p.cap} guests${p.floor ? ', ' + esc(p.floor.toLowerCase()) : ''}`)).join('')}` : ''}${floors}
    ${d === today ? `<div style="position:absolute;top:0;bottom:0;left:var(--lw);right:0;pointer-events:none"><div class="nowl" style="left:${X(now)}"><i>${bkClock(now)}</i></div></div>` : ''}
  </div></div>
  <div class="keys"><span><i class="b-ok"></i>Confirmed</span><span><i class="b-hold"></i>On hold</span><span><i class="b-here"></i>Guests are here</span><span><i class="b-late"></i>Late</span><span><i class="b-done"></i>Paid</span><span><i class="b-now"></i>Other guests now</span><span><i style="background:repeating-linear-gradient(45deg,#C9CAD3 0 3px,transparent 3px 6px)"></i>Cleaning</span></div>
  <h2 class="h2">${bkWord(d)}<span>${up.length ? `${people(up.reduce((s, b) => s + b.guests, 0))} in ${up.length} booking${up.length === 1 ? '' : 's'}` : ''}</span></h2>${[...up, ...done, ...off].map(bkRow).join('') || `<p class="empty" style="font-size:13px">No bookings on this day.${can('book.edit') && d >= today ? ' Tap an empty place above, or New booking.' : ''}</p>`}`;
}
/* lounges live here. On the Tables page only those booked today are shown */
function bkLoungeCards(d, x) {
  if (!ST.lounges.length) return ''; const today = bkToday(), now = bkNow(), B = RL.bkOf(ST), may = can('book.edit');
  const has = b => { const [c, w] = bkLook(b); return `<button class="lcr has ${c}" onclick="${bkOpen(b)}"><b>${b.kind === 'L' && (RL.place(ST, 'L', b.at[0]) || {}).price === 'hour' ? bkClock(b.from) : bkSlot(b)}</b><span title="${esc(b.name)}">${esc(b.name)} · ${people(b.guests)}</span><small>${w}</small></button>`; };
  const free = (id, name, text, a, b) => may ? `<button class="lcr" onclick="A.bkAdd('L','${id}','${d}',${a},${b})"><b>${name}</b><small>${text}</small><em>Book</em></button>` : `<div class="lcr over"><b>${name}</b><span>${text}</span><span></span></div>`, gone = (n, t) => `<div class="lcr over"><b>${n}</b><span>${t}</span><span></span></div>`;
  return `<h2 class="h2">Lounges<span>only with a booking</span></h2><div class="lcs">${ST.lounges.map(p => {
    const q = (from, to) => ({ d, from, to, kind: 'L', at: [p.id] }), l = RL.clashes(x, q(0, 1440)).sort((a, b) => a.from - b.from);
    const slot = (n, k) => { const [a, b] = B[k], from = d === today ? Math.max(a, Math.ceil(now / 30) * 30) : a, t = l.filter(o => o.from < b && RL.endOf(o) > a && !(from >= RL.endOf(o))), hit = RL.clash(x, q(from, b)); return t.length ? t.map(has).join('') : d < today || (d === today && b - now < 60) ? gone(n, 'Over') : hit ? gone(n, 'Being cleaned') : free(p.id, n, `Free · ${fmt(p[k])}`, from, b); };
    /* the first two free hours: in the evening, then in the afternoon, then whenever; one hour if there are no two */
    const start = d === today ? Math.ceil(now / 30) * 30 : 600, ok = (m, len) => m >= start && m + len <= 1440 && !RL.clash(x, q(m, m + len)) && [m, m + len], half = Array.from({ length: 28 }, (_, i) => 600 + i * 30);
    const h = p.price === 'hour' && d >= today && [...[18, 19, 20, 21, 22, 16, 14, 12, 10].map(k => [k * 60, 120]), ...half.map(m => [m, 120]), ...half.map(m => [m, 60])].reduce((r, [m, len]) => r || ok(m, len), null);
    return `<div class="card lc"><div class="top"><b>${esc(p.name)}</b><small>up to ${p.cap} guests</small></div>${p.price === 'hour' ? l.map(has).join('') + (d < today ? '' : h ? free(p.id, 'Hours', fmt(p.hour) + ' an hour', h[0], h[1]) : gone('Hours', 'No free time left')) : l.some(o => RL.slotOf(o.from, o.to) === 'day') ? l.map(has).join('') : [...new Set((slot('Lunch', 'lunch') + '\n' + slot('Dinner', 'dinner')).split('\n'))].join('')}</div>`;
  }).join('')}</div>`;
}
function bkRow(b) {
  const today = b.d === bkToday(), st = b.status, wait = RL.waits(b), adv = b.adv > 0 ? fmt(b.adv) + ' paid in advance' : '';
  const act = st === 'here' ? `<button class="btn purple" onclick="${bkOpen(b)}">Open order</button>` : wait && today ? `${bkLate(b) ? `<button class="btn light" onclick="A.bkNoShow('${b.id}')">Did not come</button>` : ''}<button class="btn" onclick="A.bkHere('${b.id}')">Guests are here</button>` : '';
  return `<div class="brow"><div><b>${bkSpan(b.from, b.to)}</b><small>B-${b.no}</small></div><div><b>${esc(b.name)}</b><small>${[b.what, b.phone].filter(Boolean).map(esc).join(' · ')}</small></div><div><b>${esc(b.title)}</b><small>${people(b.guests)}</small></div><div>${b.total && !['cancel', 'noshow'].includes(st) ? `<b>${fmt(b.total)}</b><small>${st === 'done' ? 'paid' : adv || 'no advance yet'}</small>` : `<small>${['cancel', 'noshow'].includes(st) ? (b.adv > 0 ? fmt(b.adv) + ' was kept' : '') : adv || 'Pays at the table'}</small>`}</div>${bkChipOf(b)}<div class="ba">${act}${st === 'here' ? '' : `<button class="btn light" onclick="${bkOpen(b)}">Details</button>`}</div></div>`;
}
function bkMonthView() {
  const m = BKV.d.slice(0, 8) + '01', back = (new Date(m + 'T12:00:00Z').getUTCDay() + 1) % 7, s = bkPlus(m, -back), n = bkPlus(s, 35).slice(0, 7) === m.slice(0, 7) ? 42 : 35, all = bkIn(s, bkPlus(s, n - 1)).filter(bkShown);
  return `<div class="floors"><div class="fl"><button class="bk-arrow" style="height:36px" aria-label="Month before" onclick="A.bkMonth(-1)">‹</button><b style="font-size:17px;font-weight:550;min-width:150px;text-align:center">${bkDay(m, { month: 'long', year: 'numeric' })}</b><button class="bk-arrow" style="height:36px" aria-label="Month after" onclick="A.bkMonth(1)">›</button></div><div class="keys" style="margin:0"><span><i class="b-ok"></i>Confirmed</span><span><i class="b-hold"></i>On hold</span></div></div>
  <div class="card month">${['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(x => `<div class="mh">${x}</div>`).join('')}${Array.from({ length: n }, (_, i) => bkPlus(s, i)).map(d => { const l = all.filter(b => b.d === d), big = l.filter(b => b.kind !== 'T').sort((a, b) => a.from - b.from), t = l.length - big.length; return `<button class="md ${d.slice(0, 7) !== m.slice(0, 7) ? 'out' : ''} ${d === bkToday() ? 'now' : ''}" aria-label="${bkDay(d, { day: 'numeric', month: 'long' })}, ${l.length} bookings" onclick="A.bkDay('${d}')"><b>${+d.slice(8)}</b>${big.slice(0, 3).map(b => `<span class="${bkLook(b)[0]}">${esc(b.title)} · ${{ lunch: 'lunch', dinner: 'dinner', day: 'all day' }[RL.slotOf(b.from, b.to)]}</span>`).join('')}${big.length > 3 ? `<em>+ ${big.length - 3} more</em>` : ''}${t ? `<em>${t} table${t > 1 ? 's' : ''}</em>` : ''}</button>`; }).join('')}</div>`;
}
const bkListView = () => `<div class="searchrow"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="bk-q" placeholder="Search name, phone, place or booking number, also old ones" value="${esc(BKV.q)}" oninput="A.bkSearch(this.value)"></div><div id="bk-list">${bkListRows()}</div>`;
function bkListRows() {
  const q = BKV.q.trim(), l = q ? BKV.found : ST.bookings.filter(b => bkShown(b) && b.status !== 'done' && (b.d >= bkToday() || b.status === 'here')); if (!l) return '<p class="empty" style="font-size:13px">Searching…</p>';
  const s = [...l].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.from - b.from) * (q ? -1 : 1)); // coming ones: the next first. A search: the newest first
  return [...new Set(s.map(b => b.d))].map(d => `<h2 class="h2">${bkWord(d)}${['Today', 'Tomorrow', 'Yesterday'].includes(bkWord(d)) || d.slice(0, 4) === bkToday().slice(0, 4) ? '' : ' ' + d.slice(0, 4)}</h2>${s.filter(b => b.d === d).map(bkRow).join('')}`).join('') || `<p class="empty" style="font-size:13px">${q ? 'Nothing found.' : 'No bookings are coming.'}</p>`;
}
/* the day plan opens at the time that matters: now, or the evening */
function bkScroll(el) { const m = +el.dataset.sx; if (m && el.scrollWidth > el.clientWidth) { const side = innerWidth > 700 ? 196 : 124, w = el.scrollWidth - side, line = el.querySelector('.nowl'), at = line ? parseFloat(line.style.left) / 100 : .55; el.scrollLeft = Math.max(0, w * at - (el.clientWidth - side) * .35); } }

/* ---------- the form: new booking, or change one ---------- */
const bkErr = m => A.bkF({ err: m });
function bkForm() {
  const old = $('.bf'), y = old ? old.scrollTop : 0, f = BKF, at = f.at, B = RL.bkOf(ST), q = a => ({ id: f.id, d: f.d, from: f.from, to: f.to, kind: f.kind, at: a }), today = bkToday(), now = bkNow(), isT = f.kind === 'T';
  const hit = at.length ? RL.clash(ST, q(at)) : null, also = at.length && !hit ? RL.soft(ST, q(at)) : null, p = at.length ? RL.place(ST, f.kind, at[0]) : null, cap = at.reduce((s, i) => s + RL.place(ST, f.kind, i).cap, 0), auto = RL.rentOf(ST, f.kind, at, f.from, f.to), rent = f.rent ?? auto, busy = t => f.d === today && f.from <= now + 15 && t.status !== 'free' && !(f.order && t.orderId === f.order);
  const title = a => RL.titleOf(ST, f.kind, a), times = (v, from) => [...new Set([...Array.from({ length: 37 }, (_, i) => 360 + i * 30), v])].sort((a, b) => a - b).map(m => `<option value="${m}" ${m === v ? 'selected' : ''} ${from != null && m <= from ? 'disabled' : ''}>${bkClock(m)}${m === 1440 ? ' (midnight)' : ''}</option>`).join('');
  const slot = (n, [a, b]) => `<button type="button" class="pill ${f.from === a && f.to === b ? 'on' : ''}" onclick="A.bkF({from:${a},to:${b},rent:null})">${n} · ${bkSpan(a, b)}</button>`;
  const card = id => {
    const x = RL.place(ST, f.kind, id), c = RL.clash(ST, q([id])), c2 = !c && RL.soft(ST, q([id])), sit = f.kind === 'F' && f.d === today && f.from - now < 120 && ST.tables.some(t => t.floor === id && t.status !== 'free');
    return `<button type="button" class="plc ${at.includes(id) ? 'on' : ''}" aria-pressed="${at.includes(id)}" ${c ? 'disabled' : ''} data-id="${esc(id)}" onclick="A.bkPick(this.dataset.id)"><b>${esc(x.name)}</b>${f.kind === 'F' ? `${x.tables} tables, ${x.cap} seats` : `Up to ${x.cap} guests`}<br>${fmt(RL.rentOf(ST, f.kind, [id], f.from, f.to))} for this time<em>${c ? `Taken ${bkSpan(c.from, RL.endOf(c))}` : c2 ? `<span class="soft">${c2.kind === 'F' ? 'Also booked' : esc(c2.title) + ' booked'} ${bkSpan(c2.from, c2.to)}</span>` : f.guests > x.cap ? `<span class="warn">Small for ${people(f.guests)}</span>` : sit ? 'Free, guests sit there now' : 'Free'}</em></button>`;
  };
  const tables = () => bkFloors().map(fl => `<small>${esc(fl)}</small><div class="tchips" style="margin-top:0">${ST.tables.filter(t => t.floor === fl).map(t => { const c = RL.clash(ST, q([t.id])), c2 = !c && RL.soft(ST, q([t.id])), n = busy(t), on = at.includes(t.id); return `<button type="button" class="tchip ${on ? 'on' : ''} ${c2 || n ? 'soft' : ''}" aria-pressed="${on}" ${c && !on ? `disabled title="Taken by ${esc(c.name)}"` : ''} onclick="A.bkPick('${t.id}')">${esc(t.name)} <i>${n ? 'guests now' : c2 ? 'booked ' + bkClock(c2.from) : t.seats + ' seats'}</i></button>`; }).join('')}</div>`).join('');
  const list = f.kind === 'L' ? ST.lounges.map(l => l.id) : bkFloors().filter(x => RL.floorOf(ST, x).on || at.includes(x)), clean = hit && RL.cleanOf(ST, hit.kind, hit.at), onFloor = f.kind === 'F' && p ? ST.lounges.filter(l => l.floor === p.name).map(l => l.name).join(', ') : '';
  const none = list.length || isT ? '' : `<p class="hint">${f.kind === 'L' ? 'There are no lounges yet.' : 'No floor can be booked as a whole yet.'} ${SET_PAGES.bookset() ? `<button type="button" class="lnk" onclick="A.close();A.go('/admin/bookset')">Open Settings › Bookings</button>` : 'The owner can add this in Settings › Bookings.'}</p>`;
  const msg = !at.length ? '' : hit ? `<p class="hint bad">${esc(title(at))} is taken ${bkSpan(hit.from, RL.endOf(hit))} by ${esc(hit.name)}${clean ? `, plus ${clean} min to clean` : ''}. Choose another time or place.</p>` : isT ? `<p class="hint ${cap >= f.guests ? 'good' : 'bad'}">${esc(RL.nameOf(ST, 'T', at))}: ${cap} seats for ${people(f.guests)}${cap >= f.guests ? '' : '. Add another table'}</p>` : f.kind === 'F' ? `<p class="hint">Takes all ${p.tables} tables${onFloor ? ' and ' + esc(onFloor) : ''}. ${B.lockF ? `Nobody else can sit there from ${B.lockMin >= 1440 ? 'that morning' : bkClock(Math.max(0, f.from - B.lockMin))}` : 'The tables are not locked, so other guests can still sit there'}.</p>` : '';
  const warn = also ? `<p class="hint warn2">${esc(also.title)} is also booked ${bkSpan(also.from, also.to)} by ${esc(also.name)}. You can still book it.</p>` : '', word = bkWord(f.d), dis = f.status === 'here' ? 'disabled' : '';
  /* the space discount: fixed when the booking is saved, off rent + extras. Only for a lounge or floor, only with the permission */
  const sd = f.spaceDisc || { type: null, val: 0, coupon: '', ref: '' }, sdisc = sd.type && rent ? (sd.type === 'pct' ? Math.round(rent * Math.min(100, Math.max(0, sd.val || 0)) / 100) : Math.min(rent, Math.max(0, sd.val || 0))) : 0;
  const sdHtml = isT || !can('bills.discount') || !(rent > 0) ? '' : `<div style="margin-top:10px"><div style="font-size:12px;font-weight:600;margin-bottom:5px">Space discount</div><div class="seg" role="group" aria-label="Space discount">${[['pct', '%'], ['amt', '৳'], [null, 'None']].map(([k, l]) => `<button type="button" class="${sd.type === k ? 'on' : ''}" aria-pressed="${sd.type === k}" onclick="A.bkSDisc({type:${k ? `'${k}'` : 'null'}})">${l}</button>`).join('')}</div>${sd.type ? `<div class="bl" style="margin-top:6px"><label for="bk-sd">${sd.type === 'pct' ? 'Percent (%)' : 'Amount (৳)'}</label><input id="bk-sd" inputmode="numeric" value="${sd.val || ''}" placeholder="0" onchange="A.bkSDisc({val:Math.max(0,Math.round(+this.value||0))})"></div><label class="field" style="margin-top:6px">Coupon code (optional)<input id="bk-sdc" maxlength="24" value="${esc(sd.coupon || '')}" oninput="BKF.spaceDisc.coupon=this.value;A.bkSDWhy()" placeholder="e.g. STAFF10" style="text-transform:uppercase"></label><label class="field" style="margin-top:6px">Reference / whose name (optional)<input id="bk-sdr" maxlength="60" value="${esc(sd.ref || '')}" oninput="BKF.spaceDisc.ref=this.value;A.bkSDWhy()" placeholder="e.g. Rafiq (owner)"></label>${discWhyLine((sd.coupon || '').trim().toUpperCase(), (sd.ref || '').trim(), sdisc > 0, 'bk-sd-why')}${sdisc ? `<p style="margin:4px 0 0;font-size:12.5px;color:var(--red,#C8341A)">−${fmt(sdisc)} off the rent</p>` : ''}` : ''}<p class="hint" style="margin:5px 0 0;font-size:11.5px">Fixed once the booking is saved. Off the rent + extras. Needs the discount permission.</p></div>`;
  const html = `<div class="bf"><h3>${f.id ? 'Change booking B-' + f.no : 'New booking'}</h3>
    <h4>When and how many</h4><div class="rowf"><label class="field">Date<input type="date" id="bk-d" value="${f.d}" min="${today}" ${dis} onchange="A.bkF({d:this.value||BKF.d})"></label><label class="field">From<select id="bk-from" onchange="A.bkFrom(+this.value)">${times(f.from)}</select></label><label class="field">Until<select id="bk-to" onchange="A.bkF({to:+this.value,rent:null})">${times(f.to, f.from)}</select></label><div class="field"><label for="bk-g">Guests</label><div class="big-step"><button type="button" aria-label="One less" onclick="A.bkGuests(-1)">−</button><input id="bk-g" inputmode="numeric" value="${f.guests}" onchange="A.bkGuests(0,this.value)"><button type="button" aria-label="One more" onclick="A.bkGuests(1)">+</button></div></div></div>
    <div class="slots">${isT ? '' : slot('Lunch', B.lunch) + slot('Dinner', B.dinner) + slot('Whole day', [B.lunch[0], B.dinner[1]])}</div>
    <h4>What do they book?</h4><div class="kinds">${[['T', 'Table', 'One guest or a group. Tables can be joined'], ['L', 'Lounge', 'A room to rent, without tables'], ['F', 'Whole floor', 'A function, only for them']].map(k => `<button type="button" class="kind ${f.kind === k[0] ? 'on' : ''}" aria-pressed="${f.kind === k[0]}" ${dis} onclick="A.bkKind('${k[0]}')"><b>${k[1]}</b><small>${k[2]}</small></button>`).join('')}</div>
    ${isT ? `<div class="tpick">${tables()}</div><button type="button" class="mini b" style="height:32px;font-size:12px;margin-top:10px" onclick="A.bkBest()">Pick tables for ${people(f.guests)}</button>` : none || `<div class="places">${list.map(card).join('')}</div>`}${msg}${warn}
    <h4>Who</h4><div class="rowf"><label class="field">Name<input id="bk-name" maxlength="60" value="${esc(f.name)}" oninput="BKF.name=this.value" placeholder="Name or company"></label><label class="field">Phone<input id="bk-phone" inputmode="tel" maxlength="24" value="${esc(f.phone)}" oninput="BKF.phone=this.value" placeholder="01XXX-XXXXXX"></label></div>
    <div class="rowf" style="margin-top:10px"><label class="field">Occasion (optional)<input id="bk-what" maxlength="40" list="bk-occ" value="${esc(f.what)}" oninput="BKF.what=this.value" placeholder="Birthday, meeting…"><datalist id="bk-occ">${['Birthday', 'Wedding', 'Gaye holud', 'Engagement', 'Aqiqah', 'Meeting', 'Office dinner'].map(o => `<option>${o}`).join('')}</datalist></label><label class="field" style="flex:2 1 220px">Note (optional)<input id="bk-note" maxlength="200" value="${esc(f.note || '')}" oninput="BKF.note=this.value" placeholder="Cake, decoration, baby chair…"></label></div></div>
  <div class="bs"><h5>${word}${word === bkDay(f.d) ? '' : ', ' + bkDay(f.d)}</h5><div class="bn">${at.length ? esc(title(at)) : 'No place chosen yet'}</div><p>${bkSpan(f.from, f.to)}<br>${people(f.guests)}</p><hr>
    ${isT ? '<p style="margin:0">A table costs nothing to book. Guests pay for what they eat.</p>' : `<div class="bl"><label for="bk-rent">Rent</label><input id="bk-rent" inputmode="numeric" value="${rent}" onchange="A.bkF({rent:Math.max(0,Math.round(+this.value||0))})"></div>${f.rent != null && f.rent !== auto && at.length ? `<p style="margin:0">Normal price ${fmt(auto)}</p>` : ''}${p && p.freeAt ? `<p class="hint good" style="margin-top:2px">Rent is free when they eat for ${fmt(p.freeAt)} or more</p>` : ''}`}${sdHtml}
    ${f.id || !can('bills.pay') ? '' : `<div class="bl" style="margin-top:6px"><label for="bk-adv">Advance now</label><input id="bk-adv" inputmode="numeric" placeholder="0" value="${f.adv || ''}" oninput="BKF.adv=Math.max(0,Math.round(+this.value||0))"></div><div class="meth" role="group" aria-label="Paid with">${BK_PAY.map(m => `<button type="button" class="pill ${f.by === m ? 'on' : ''}" aria-pressed="${f.by === m}" onclick="A.bkF({by:'${m}'})">${m}</button>`).join('')}</div>`}
    <div style="margin-top:auto;padding-top:14px">${f.err ? `<div class="err" role="alert">${esc(f.err)}</div>` : ''}<button type="button" class="btn" id="bk-save" onclick="A.bkSave()">${f.then ? 'Save, the guests sit there now' : f.id ? 'Save changes' : also ? 'Book anyway' : 'Confirm booking'}</button>${f.id || isT ? '' : '<button type="button" class="btn light" onclick="A.bkSave(1)">Keep on hold for 24 hours</button>'}<button type="button" class="btn light" onclick="A.close()">Cancel</button></div></div>`;
  if (old) { $('#modal-root .sheet').innerHTML = html; $('.bf').scrollTop = y; } else modal(html, 'book');
}
const BK_PAY = ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'], BK_COL = { Cash: '#12B76A', bKash: '#E2136E', Nagad: '#F6921E', Card: '#2E90FA', Bank: '#475467' };

/* ---------- a booking on the order screen (vOrder in app.js) ---------- */
const bkWho = o => o.bookingId ? ` · B-${o.bookNo}${o.customerName ? ' ' + esc(o.customerName) : ''}` : '';
const bkSub = o => { const b = bkOf(o), k = b || o.book; return `${o.no == null ? '' : `Order ${noOf(o)} · `}Booking B-${o.bookNo}${k ? ` · ${bkWord(k.d)}, ${bkSpan(k.from, k.to)}` : ''}`; };
const bkChip = o => { const b = bkOf(o); return b ? bkChipOf(b) : ''; };
const bkFacts = b => `<div><small>Guest</small><b>${esc(b.name)}</b></div><div><small>Phone</small><b>${esc(b.phone)}</b></div><div><small>Guests</small><b>${b.guests}</b></div>${b.what ? `<div><small>Occasion</small><b>${esc(b.what)}</b></div>` : ''}${b.note ? `<div><small>Note</small><b>${esc(b.note)}</b></div>` : ''}`;
function bkInfo(o) {
  const b = bkOf(o); if (!b) return ''; const today = b.d === bkToday(), here = b.status === 'here', btn = (fn, l, c = 'light') => `<button class="btn ${c}" onclick="A.${fn}('${b.id}')">${l}</button>`, edit = can('book.edit');
  return `<div class="card binfo">${bkFacts(b)}${b.status === 'hold' ? `<div><small>${RL.over(b) ? 'The hold ended' : 'On hold until'}</small><b>${esc(when(b.holdUntil).replace(/^today, /, 'today '))}</b></div>` : ''}
    <div class="fl">${edit ? btn('bkEdit', 'Change') : ''}${can('bills.pay') ? btn('bkAdv', 'Take advance') : ''}${here ? (edit ? btn('bkLonger', 'Stay longer') + (o.items.some(i => i.sentAt) ? '' : btn('bkBack', 'Not here yet')) : '') : can('book.cancel') ? btn('bkCancel', 'Cancel booking') : ''}${edit && !here ? (bkLate(b) ? btn('bkNoShow', 'Did not come') : '') + (b.status === 'hold' ? btn('bkOk', 'Confirm', today ? 'light' : '') : '') + (today ? btn('bkHere', 'Guests are here', 'purple') : '') : ''}</div></div>`;
}
/* rent and other charges: on the bill, never on a kitchen ticket */
function bkPlace(o) {
  if (!('rent' in o)) return ''; const b = bkOf(o), t = RL.totals(o, ST.settings), edit = b && can('book.edit'), p = b && RL.place(ST, b.kind, b.at[0]), free = o.rent && !t.rentDue; if (!o.rent && !(o.extras || []).length && !edit) return '';
  const word = !b ? '' : p && p.price === 'hour' ? `, ${Math.ceil((b.to - b.from) / 60)} hours` : ', ' + { lunch: 'lunch', dinner: 'dinner', day: 'whole day' }[RL.slotOf(b.from, b.to)];
  return `<div class="place"><div class="sec" style="margin:2px 0 0"><span>Place and extras</span><span>not for the kitchen</span></div>${o.rent ? `<div class="row"><span>Rent${word}${free ? `<small>Free: the food is over ${fmt(o.freeAt)}</small>` : ''}</span><span></span><span>${free ? `<s>${fmt(o.rent)}</s>` : fmt(o.rent)}</span></div>` : ''}${o.spaceDisc && o.sdisc ? `<div class="row"><span>Space discount${o.spaceDisc.type === 'pct' ? ` (${o.spaceDisc.val}%)` : ''}${o.spaceDisc.ref ? ` · ${esc(o.spaceDisc.ref)}` : ''}</span><span></span><span style="color:var(--red,#C8341A)">−${fmt(o.sdisc)}</span></div>` : ''}${(o.extras || []).map(x => `<div class="row"><span>${esc(x.name)}</span><span>${fmt(x.amount)}</span>${edit ? `<button class="del" title="Remove" aria-label="Remove ${esc(x.name)}" onclick="A.bkUncharge('${b.id}','${x.id}')">✕</button>` : '<span></span>'}</div>`).join('')}${edit ? `<button class="nchip" style="font-size:12px;padding:3px 10px;margin-top:4px" onclick="A.bkCharge('${b.id}')">+ Decoration, sound, cake…</button>` : ''}</div>`;
}
/* before the guests come: the food goes to the kitchen by itself, or someone presses the button */
function bkAuto(o) {
  const b = bkOf(o); if (!o.waiting || !b || b.status === 'hold') return ''; const at = Math.max(0, b.from - RL.AUTO), over = b.d === bkToday() && bkNow() >= at;
  return `<div class="when"><button class="sw ${b.auto ? 'on' : ''}" role="switch" aria-checked="${!!b.auto}" aria-label="The food goes to the kitchen by itself" ${can('book.edit') ? '' : 'disabled'} onclick="A.bkAuto('${b.id}',${!b.auto})"><i></i></button><span>${b.auto ? over ? '<b>Goes to the kitchen now</b>' : `<b>Goes to the kitchen by itself at ${bkClock(at)}</b>${b.d === bkToday() ? '' : ' on ' + bkDay(b.d)}, 45 minutes before the guests come. Keep MegaPOS open on one screen.` : 'The food waits here until someone presses <b>Send to kitchen</b>.'}</span></div>`;
}
/* paid, cancelled or did not come: only to look at */
function bkClosed() {
  const b = bkGet(VIEW.id), top = b ? '' : '<p class="muted" style="margin-top:16px;font-size:13px">This booking was not found. It may be from another day: search for it in the list.</p>'; const back = `<button class="btn light" onclick="A.go('/bookings')">← All bookings</button>`;
  if (!b) return shell('Bookings', POS_TABS, `<div class="head"><h1>Booking</h1>${back}</div>${top}`);
  const btn = (fn, l, c = 'light') => `<button class="btn ${c}" onclick="A.${fn}('${b.id}')">${l}</button>`, done = b.status === 'done', today = b.d === bkToday();
  return shell('Bookings', POS_TABS, `<div class="head"><div style="display:flex;align-items:baseline;flex-wrap:wrap"><h1>${esc(b.title)}</h1><span class="sub">${b.billNo ? `Bill #${b.billNo} · ` : ''}Booking B-${b.no} · ${bkWord(b.d)}, ${bkSpan(b.from, b.to)}</span></div><div class="fl">${bkChipOf(b)}${back}</div></div>
    <div class="card binfo">${bkFacts(b)}${done ? `<div><small>Bill</small><b>${fmt(b.total)}</b></div>` : ''}${b.adv > 0 ? `<div><small>${done ? 'Of this, paid in advance' : 'Advance, kept'}</small><b>${fmt(b.adv)}</b></div>` : ''}<div class="fl">${done && !b.gone && can('bills.reprint') ? `<button class="btn light" onclick="A.printBill('${b.orderId}')">Print bill again</button>` : ''}${!done && b.adv > 0 && can('book.cancel') && can('bills.pay') ? btn('bkGive', 'Give the advance back') : ''}${b.status === 'noshow' && today && can('book.edit') ? btn('bkBack', 'They came after all', '') : ''}</div></div>
    ${b.status === 'cancel' ? '<p class="muted" style="font-size:12.5px;margin-top:12px">You can put it back from Settings › Recovery for 120 days.</p>' : ''}`);
}

/* ---------- Tables page ---------- */
/* bookings of today that still need their place */
const bkDue = () => ST.bookings.filter(b => b.status === 'here' || (b.d === bkToday() && RL.waits(b))).sort((a, b) => a.from - b.from);
const bkNext = id => bkDue().find(b => b.kind === 'T' && b.status !== 'here' && b.at.includes(id));
function bkNote(t) { const b = bkNext(t.id); if (!b) return ''; const l = bkLook(b); return `<span class="bkd ${l[0] === 'b-late' ? 'b-late' : ''}">${l[0] === 'b-late' ? l[1] : 'Booked ' + bkClock(b.from)} · ${esc(b.name)}</span>`; }
/* a booking soon: the table asks who is sitting down. Hours before that it is a normal table */
function bkTap(t) { const b = bkNext(t.id); if (!b) return ''; const m = b.from - bkNow(); return m <= (t.status === 'free' ? 180 : 15) ? `A.bkSoon('${b.id}','${t.id}')` : ''; }
function bkKept(t) {
  const b = RL.lockedBy(ST, t.id); if (!b) return ''; const [c, w] = bkLook(b), late = c === 'b-late';
  if (b.kind === 'F') return `<button class="tc kept" onclick="${bkOpen(b)}"><div class="top"><span class="tname">${esc(t.name)}</span><span class="sst" style="background:#fff">Locked</span></div><div class="plus">Whole floor ${b.status === 'here' ? 'in use' : 'from ' + bkClock(b.from)}<br>${esc(b.name)}</div></button>`;
  return `<button class="tc soon" onclick="A.bkSoon('${b.id}','${t.id}')"><div class="top"><span class="tname">${esc(t.name)}</span><span class="sst ${late ? c : ''}" ${late ? '' : 'style="background:#fff"'}>${late ? w : 'Locked'}</span></div><div class="lines"><b style="font-size:14px;font-weight:600">${bkClock(b.from)} · ${esc(b.name)}</b><br>${people(b.guests)}${b.at.length > 1 ? ', with ' + esc(RL.nameOf(ST, 'T', b.at.filter(x => x !== t.id))) : ''}</div><div class="tot"><span></span><span class="mini" style="background:#744CFF;color:#fff">Guests are here ›</span></div></button>`;
}
function bkFloor(f) {
  const b = bkDue().find(x => x.kind === 'F' && x.at.includes(f)); if (!b) return ''; const here = b.status === 'here', n = ST.tables.filter(t => t.floor === f && t.status !== 'free').length;
  return `<div class="fbar"><b>${here ? 'Whole floor in use' : 'Whole floor booked ' + bkSpan(b.from, b.to)}</b><span>${[b.name, b.what, people(b.guests)].filter(Boolean).map(esc).join(', ')}${n ? `. ${n} table${n > 1 ? 's have' : ' has'} other guests now` : ''}</span><button class="btn" onclick="${bkOpen(b)}">${here ? 'Open order' : 'Open booking'}</button></div>`;
}
/* '' when no lounge is booked today */
function bkLounges() {
  const l = bkDue().filter(b => b.kind === 'L' && ST.lounges.some(p => b.at.includes(p.id))); if (!l.length) return '';
  return `<section class="floorsec" id="tb-lounges"><div class="floorsec-h"><h2>Lounges</h2><span>booked today</span></div><div class="tgrid">${l.map(b => {
    const o = b.status === 'here' && ST.orders.find(x => x.id === b.orderId);
    if (o) { const [w, c] = STC[o.status], sent = o.items.slice(0, 2); return `<button class="tc full" style="background:${c};border-color:${c};--tc:${c}" onclick="${bkOpen(b)}"><div class="top"><span class="tname">${esc(b.title)}</span>${chip(w, c, true)}</div><div class="meta"><span>${USERS}${people(b.guests)}</span><span>${CLOCK}${minsAgo(o.createdAt)} min</span></div><div class="lines">${sent.map(i => i.qty + '× ' + esc(i.name)).join('<br>') || 'No food yet'}${o.items.length > 2 ? `<br><span class="more">+ ${o.items.length - 2} more items</span>` : ''}</div><div class="tot"><span class="amt"><span class="cur">৳</span>${Math.round(o.total || 0).toLocaleString('en-IN')}</span><span class="mini" style="background:#fff;color:var(--tc)">Open ›</span></div></button>`; }
    return `<button class="tc soon" onclick="${bkOpen(b)}"><div class="top"><span class="tname">${esc(b.title)}</span>${bkChipOf(b)}</div><div class="lines"><b style="font-size:14px;font-weight:600">${bkSpan(b.from, b.to)}</b><br>${esc(b.name)}, ${people(b.guests)}</div><div class="tot"><span></span><span class="mini" style="background:#fff">Open booking ›</span></div></button>`;
  }).join('')}</div></section>`;
}

/* ---------- Kitchen and Cafe: what is coming ---------- */
function bkComing(station) {
  const today = bkToday(), l = ST.orders.filter(o => o.waiting && o.book && o.book.d >= today && o.book.status !== 'hold').map(o => [o, kotLines({ items: o.items.filter(i => !i.sentAt).map(i => ({ ...i, sentAt: 1 })) }, station)]).filter(x => x[1].length).sort(([a], [b]) => a.book.d < b.book.d ? -1 : a.book.d > b.book.d ? 1 : a.book.from - b.book.from).slice(0, 12);
  return l.length ? `<div class="kcome"><h2><b></b>Coming from bookings</h2><div class="kcome-g">${l.map(([o, lines]) => { const b = o.book, at = Math.max(0, b.from - RL.AUTO); return `<div class="kcard"><div class="kh"><span>${esc(placeName(o))}<small>B-${o.bookNo} · ${people(o.guests)}</small></span><span style="text-align:right">${bkWord(b.d)}<small>${bkClock(b.from)}</small></span></div>${lines.map(i => `<div class="ki">${i.qty}× ${esc(i.name)}${(i.sel || []).map(x => ` <span class="selchip">${esc(x.l)}</span>`).join('')}${i.note ? ` <span class="note">· ${esc(i.note)}</span>` : ''}</div>`).join('')}<p>${b.auto ? `The ticket comes at ${bkClock(at)}${b.d === today ? '' : ', ' + bkDay(b.d)}` : 'Not sent yet. Only to prepare'}</p></div>`; }).join('')}</div></div>` : '';
}
/* the first dish for a lounge or floor is for everyone; the number can be changed */
const bkEach = (o, m, sel) => !o || !m || !o.waiting || o.place === 'T' || m.price > 2000 || o.items.some(i => i.menuId === m.id && !i.sentAt && !i.note && JSON.stringify(i.sel || []) === JSON.stringify(sel || [])) ? 1 : o.guests;
function bkSendAsk(o) { const b = bkOf(o) || o.book || {}; ask({ t: 'The guests are not here yet', p: `${b.d === bkToday() ? `They come at ${bkClock(b.from)}.` : b.d ? `This booking is for <b>${bkDay(b.d)}</b>, ${bkClock(b.from)}.` : ''} Send the food to the kitchen now?`, y: 'Yes, send now', n: 'No, wait', calm: true, fn: () => A.send(o.id, 'sure') }); }

/* ---------- food goes to the kitchen by itself ----------
   Every open screen looks. The computer with the printer goes first: on a main computer that is the browser on it, online any computer that
   is not a tablet. The others wait a few minutes in case it is off. The server lets only one of them send */
const bkUnsent = b => { const o = ST.orders.find(x => x.id === b.orderId); return o && o.items.some(i => !i.sentAt) ? o : null; };
const dueNow = () => !!(ST && ST.bookings) && can('orders.take') && ST.bookings.some(b => RL.due(b) && bkUnsent(b));
let BK_TRIED = {};
async function autoSend() {
  if (!ST || !can('orders.take') || MODAL_OPEN) return; const here = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname), wait = here ? 0 : !ST.meta.cloud ? 3 : matchMedia('(pointer:coarse)').matches ? 2 : 0;
  const b = ST.bookings.find(x => RL.due(x) && bkUnsent(x) && bkNow() >= x.from - RL.AUTO + wait && Date.now() - (BK_TRIED[x.id] || 0) > 60000); if (!b) return;
  BK_TRIED[b.id] = Date.now(); await A.send(b.orderId, 'auto');
}

/* ---------- Settings › Bookings ---------- */
const bkPrice = p => p.price === 'hour' ? fmt(p.hour) + ' an hour' : `Lunch ${fmt(p.lunch)} · Dinner ${fmt(p.dinner)}`;
/* notification intervals: a local copy while editing (BKN), sent all at once with Save intervals.
   The "30 minutes before" row is one of the extra reminders, kept at its own index (BKN30) */
let BKN = null, BKN30 = -1;
function bkNotifsInit() {
  if (BKN) return; const n = ST.settings.notifs || {};
  BKN = { advOn: n.advOn !== false, advDays: n.advDays ?? 2, dayOn: n.dayOn !== false, dayAt: n.dayAt || '09:00', beforeOn: n.beforeOn !== false, beforeVal: n.beforeVal ?? 2, beforeUnit: n.beforeUnit === 'minutes' ? 'minutes' : 'hours', dueOn: n.dueOn !== false, dueAt: n.dueAt || '10:00', sound: n.sound !== false, recOn: n.recOn !== false, extra: (n.extra || []).map(x => ({ val: x.val, unit: x.unit, on: x.on !== false })) };
  BKN30 = BKN.extra.findIndex(x => x.unit === 'minutes' && x.val === 30);
  if (BKN30 < 0 && BKN.extra.length < 8) { BKN30 = BKN.extra.length; BKN.extra.push({ val: 30, unit: 'minutes', on: false }); }
}
/* the same limits as the server, so what is sent is what stays */
function bkNotifClean() {
  const n = BKN, clamp = (v, a, b) => Math.min(b, Math.max(a, Math.round(+v || 0))), hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : null;
  return { advOn: !!n.advOn, advDays: clamp(n.advDays, 0, 14), dayOn: !!n.dayOn, dayAt: hm(n.dayAt) || '09:00', beforeOn: !!n.beforeOn, beforeVal: clamp(n.beforeVal, 1, 72), beforeUnit: n.beforeUnit === 'minutes' ? 'minutes' : 'hours', dueOn: !!n.dueOn, dueAt: hm(n.dueAt) || '10:00', sound: !!n.sound, recOn: !!n.recOn, extra: n.extra.slice(0, 8).map(x => ({ val: clamp(x.val, 1, 72), unit: ['hours', 'minutes', 'days'].includes(x.unit) ? x.unit : 'hours', on: !!x.on })) };
}
function bkNotifCard() {
  bkNotifsInit(); const n = BKN;
  const row = (l, s, ctl) => `<div class="irow"><div class="il"><b>${l}</b><small>${s}</small></div><div class="ic">${ctl}</div></div>`;
  const num = (v, js) => `<input class="numin" type="number" inputmode="numeric" min="1" max="72" value="${v}" oninput="${js}">`;
  const units = (v, js, days) => `<span class="unit"><select onchange="${js}">${['hours', 'minutes', ...(days ? ['days'] : [])].map(u => `<option value="${u}" ${u === v ? 'selected' : ''}>${u}</option>`).join('')}</select></span>`;
  const time = (v, js) => `<span class="timein"><input type="time" value="${v}" oninput="${js}"></span>`;
  const x30 = BKN30 >= 0 ? n.extra[BKN30] : null;
  return `<div class="card"><div class="ch"><h2>Notification intervals</h2><span class="pill">Bell reminders</span></div><p>When the bell reminds staff about a booking. Reminders repeat until someone opens them.</p>
    ${row('Advance reminder (days before)', 'Default: 2 days before the booking date', `<input class="numin" type="number" inputmode="numeric" min="0" max="14" value="${n.advDays}" oninput="BKN.advDays=Math.min(14,Math.max(0,Math.round(+this.value||0)))"><span class="unit">days</span>${swBtn(n.advOn, `A.bkNotif('advOn')`, 'Advance reminder')}`)}
    ${row('Day of booking', 'Reminds staff at the start of the day', time(n.dayAt, 'BKN.dayAt=this.value') + swBtn(n.dayOn, `A.bkNotif('dayOn')`, 'Day of booking'))}
    ${row('Before booking time', 'Default: 2 hours before guests arrive', num(n.beforeVal, 'BKN.beforeVal=Math.min(72,Math.max(1,Math.round(+this.value||1)))') + units(n.beforeUnit, 'BKN.beforeUnit=this.value') + swBtn(n.beforeOn, `A.bkNotif('beforeOn')`, 'Before booking time'))}
    ${x30 ? row('30 minutes before', 'Optional, off at first — last call for the floor', num(x30.val, `BKN.extra[${BKN30}].val=Math.min(72,Math.max(1,Math.round(+this.value||1)))`) + `<span class="unit">minutes</span>` + swBtn(x30.on, `A.bkNotifExtra(${BKN30})`, '30 minutes before')) : ''}
    ${row('Due expense reminder', 'Shows daily in the bell until marked paid', time(n.dueAt, 'BKN.dueAt=this.value') + swBtn(n.dueOn, `A.bkNotif('dueOn')`, 'Due expense reminder'))}
    ${row('Sound on new notification', 'A soft chime on the counter PC and open tablets', swBtn(n.sound, `A.bkNotif('sound')`, 'Sound on new notification'))}
    ${row('Recurring payment reminder', 'Before each monthly due day — rent, salary, bills', swBtn(n.recOn, `A.bkNotif('recOn')`, 'Recurring payment reminder'))}
    ${n.extra.map((x, i) => i === BKN30 ? '' : row('Custom reminder', 'Before the booking starts', num(x.val, `BKN.extra[${i}].val=Math.min(72,Math.max(1,Math.round(+this.value||1)))`) + units(x.unit, `BKN.extra[${i}].unit=this.value`, 1) + swBtn(x.on, `A.bkNotifExtra(${i})`, 'Custom reminder') + `<button type="button" class="del" title="Remove" aria-label="Remove reminder" onclick="A.bkNotifDel(${i})">✕</button>`)).join('')}
    <div class="ni-add"><button type="button" class="btn light mini" onclick="A.bkNotifAdd()" ${n.extra.length >= 8 ? 'disabled' : ''}>＋ Add another reminder</button><span class="small muted">${n.extra.length >= 8 ? 'Up to 8 reminders' : 'e.g. 1 day before, 4 hours before…'}</span></div>
    <div class="macts" style="margin-top:14px"><button type="button" class="btn" onclick="A.bkNotifSave()">Save intervals</button></div></div>`;
}
/* Google Calendar: the honest version. A token-gated subscribe link, refreshed by Google on its own schedule — not an instant push */
function bkIcsCard() {
  const tok = ST.settings.icsToken, head = `<div class="ch"><h2>Google Calendar sync</h2><span class="pill">Subscribe feed</span></div>`;
  if (!tok) return `<div class="card">${head}<p>Bookings can go to Google Calendar through a subscribe link. The link is only shown to people who can see the settings.</p></div>`;
  const url = location.origin + '/api/bookings/ics?token=' + tok;
  return `<div class="card">${head}<p>In Google Calendar: Other calendars › From URL → paste this link → Add calendar. Bookings appear as events.</p>
    <div class="field"><label for="bk-ics">Subscribe link</label><div style="display:flex;gap:6px;align-items:center"><input id="bk-ics" readonly value="${esc(url)}" style="flex:1;min-width:0" onclick="this.select()"><button type="button" class="btn light" style="flex:0 0 auto" onclick="A.bkIcsCopy()">Copy link</button></div></div>
    <div class="fl" style="margin-top:8px"><a class="btn light" href="${esc(url)}" target="_blank" rel="noopener">Download .ics</a><a class="btn light" href="${esc(url)}" target="_blank" rel="noopener">Open feed</a></div>
    <p class="hint" style="margin-top:10px">This is a subscribe link. Google refreshes it periodically (often every few hours), so edits and cancellations in MegaPOS appear on the next refresh — not instantly. Instant push needs a Google account connection (OAuth), which is not set up here. Editing an event inside Google does not change the booking.</p></div>`;
}
function vBookSet() {
  const B = RL.bkOf(ST), rentVat = ST.settings.rentVat !== false, opt = (l, v) => l.map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`).join(''), hours = v => opt([...new Set([...Array.from({ length: 37 }, (_, i) => 360 + i * 30), v])].sort((a, b) => a - b).map(m => [m, bkClock(m)]), v);
  const slot = (k, l) => `<div class="field">${l}<div class="two-t"><select aria-label="${l} from" onchange="A.bkSlot('${k}',0,+this.value)">${hours(B[k][0])}</select><select aria-label="${l} until" onchange="A.bkSlot('${k}',1,+this.value)">${hours(B[k][1])}</select></div></div>`;
  return setPage('bookset', `<div class="setg"><div><div class="card"><div class="ch"><h2>Lounges</h2><button class="btn" onclick="A.bkLounge()">${bkPlus1}Add a lounge</button></div><p>Rooms without tables, only for bookings. On the Tables page a lounge shows only on the day it is booked.</p>
    ${ST.lounges.map(p => `<div class="lrow2"><div><b>${esc(p.name)}</b><small>Up to ${p.cap} guests${p.floor ? ', on ' + esc(p.floor.toLowerCase()) : ''} · ${bkPrice(p)}${p.freeAt ? `<br>Rent is free from ${fmt(p.freeAt)} of food` : ''}</small></div><button class="mini b" aria-label="Change ${esc(p.name)}" onclick="A.bkLounge('${p.id}')">Change</button><button class="del" title="Delete" aria-label="Delete ${esc(p.name)}" onclick="A.bkLoungeDel('${p.id}')">✕</button></div>`).join('') || '<p class="empty">No lounges yet.</p>'}</div>
    <div class="card"><h2>Whole floor</h2><p>Switch on the floors people can book for a function.</p>${bkFloors().map(n => { const f = RL.floorOf(ST, n), p = RL.place(ST, 'F', n); return `<div class="lrow2"><div><b>${esc(n)}</b><small>${p.tables} tables, ${p.cap} seats · ${f.on ? bkPrice(f) : 'not for booking'}${f.on && f.freeAt ? `<br>Rent is free from ${fmt(f.freeAt)} of food` : ''}</small></div>${f.on ? `<button class="mini b" data-f="${esc(n)}" aria-label="Change ${esc(n)}" onclick="A.bkFloorSet(this.dataset.f)">Change</button>` : '<span></span>'}<button class="sw ${f.on ? 'on' : ''}" role="switch" aria-checked="${f.on}" aria-label="${esc(n)} can be booked" data-f="${esc(n)}" onclick="A.bkFloorOn(this.dataset.f)"><i></i></button></div>`; }).join('') || '<p class="empty">Add floors and tables in General first.</p>'}</div></div>
  <div><div class="card" id="bk-locks"><h2>Lock booked places</h2><p>Off: a booking only shows on the table or floor, and other guests can still sit there. On: it is kept free for the booking.</p>
    ${[['lockT', 'Lock booked tables'], ['lockF', 'Lock booked floors']].map(([k, l]) => `<div class="lrow2" style="grid-template-columns:1fr auto"><div><b>${l}</b><small>${B[k] ? 'Nobody else can sit there or book it' : 'Not locked. MegaPOS only shows the booking'}</small></div>${swBtn(B[k], `A.bkSet({${k}:${!B[k]}})`, l)}</div>`).join('')}
    ${B.lockT || B.lockF ? `<label class="field" style="margin:6px 0 0">Lock from<select style="height:40px" onchange="A.bkSet({lockMin:+this.value})">${opt([[30, '30 minutes before'], [60, '1 hour before'], [120, '2 hours before'], [1440, 'The whole day']], B.lockMin)}</select></label>` : ''}</div>
  <div class="card"><h2>Rules</h2><p>For all bookings.</p>${slot('lunch', 'Lunch')}${slot('dinner', 'Dinner')}<div class="g2"><label class="field">A table is booked for<select onchange="A.bkSet({tableMin:+this.value})">${opt([[60, '1 hour'], [90, '1.5 hours'], [120, '2 hours'], [150, '2.5 hours'], [180, '3 hours'], [240, '4 hours']], B.tableMin)}</select></label><label class="field">Guests are late after<select onchange="A.bkSet({late:+this.value})">${opt([[10, '10 minutes'], [15, '15 minutes'], [20, '20 minutes'], [30, '30 minutes'], [60, '1 hour']], B.late)}</select></label></div>
    ${ST.settings.vatRate ? `<div class="lrow2" style="grid-template-columns:1fr auto"><div><b>VAT on rent</b><small>Ask your accountant if this is right for you</small></div>${swBtn(rentVat, `A.bkSet({rentVat:${!rentVat}})`, 'VAT on rent')}</div>` : ''}</div>${bkNotifCard()}${bkIcsCard()}</div></div>`);
}

/* ---------- actions ---------- */
const bkLead = t => `<p class="lead">${t}</p>`, bkBig = (js, a, b) => `<button onclick="${js}"><span>${a}${b ? `<small>${b}</small>` : ''}</span></button>`;
/* one step of a booking: ask the server, show what is new, say what happened. null = refused */
async function bkDo(id, act, body, said, more) {
  try { const b = await put(`/api/bookings/${id}/${act}`, 'POST', body || {}, more); BKOLD = {}; await refresh(); if (said) toast(typeof said === 'function' ? said(b) : said); return b; }
  catch (e) { await refresh(true).catch(() => {}); if (e.busy) return e; toast('⚠ ' + e.message); return null; }
}
const bkMethods = (fn, id) => `<div class="pm">${BK_PAY.map(m => `<button onclick="A.${fn}('${id}','${m}')"><span style="width:8px;height:8px;border-radius:50%;background:${BK_COL[m]}"></span>${m}</button>`).join('')}</div>`;
Object.assign(window.A, {
  bkView(v) { BKV.view = v; render(); if (v === 'list') { const e = $('#bk-q'); if (e && matchMedia('(pointer:fine)').matches) e.focus(); } },
  bkDay(d) { BKV.d = d; BKV.view = 'day'; render(); },
  bkMonth(n) { const [y, m] = BKV.d.split('-').map(Number); BKV.d = new Date(Date.UTC(y, m - 1 + n, 1, 12)).toISOString().slice(0, 10); render(); },
  bkFold(f) { BKV.open[f] = !BKV.open[f]; render(); },
  bkSearch(q) {
    BKV.q = q; BKV.found = null; clearTimeout(BK_T); $('#bk-list').innerHTML = bkListRows(); if (!q.trim()) return;
    BK_T = setTimeout(async () => { try { const l = await api('/api/bookings?q=' + encodeURIComponent(q.trim())); if (BKV.q === q) { BKV.found = l; if ($('#bk-list')) $('#bk-list').innerHTML = bkListRows(); } } catch (e) { toast('⚠ ' + e.message); } }, 250);
  },
  /* an empty place in the day plan */
  bkSpot(e) {
    if (!can('book.edit')) return; const el = e.currentTarget, r = el.getBoundingClientRect(), a0 = +el.dataset.a0, { kind, id } = el.dataset, m = a0 + Math.floor((e.clientX - r.left) / r.width * (1440 - a0) / 30) * 30, d = BKV.d, B = RL.bkOf(ST);
    if (d < bkToday() || (d === bkToday() && m + 30 <= bkNow())) return toast('That time is over. Tap a later time');
    if (kind === 'T') return A.bkAdd('T', id, d, m, Math.min(1440, m + B.tableMin)); if (RL.place(ST, kind, id).price === 'hour') return A.bkAdd(kind, id, d, m, Math.min(1440, m + 120));
    const s = B[m < 1020 ? 'lunch' : 'dinner'], from = d === bkToday() ? Math.max(s[0], Math.ceil(bkNow() / 30) * 30) : s[0]; A.bkAdd(kind, id, d, from, Math.max(s[1], from + 60 > 1440 ? 1440 : from + 60));
  },
  bkAdd(kind = 'T', id, d, from, to) {
    const B = RL.bkOf(ST), today = bkToday(), next = Math.ceil((bkNow() + 15) / 30) * 30; if (!d) d = VIEW.name === 'bookings' && BKV.view === 'day' && BKV.d > today ? BKV.d : today;
    if (from == null) { if (d === today && next > 1380) d = bkPlus(today, 1); const start = kind === 'T' ? 1170 : B.dinner[0]; from = d === today ? Math.max(start, next) : start; to = kind === 'T' ? Math.min(1440, from + B.tableMin) : Math.max(B.dinner[1], Math.min(1440, from + 60)); }
    BKF = { id: null, d, from, to, kind, at: id ? [id] : [], guests: kind === 'T' ? 4 : 25, name: '', phone: '', what: '', note: '', rent: null, adv: 0, by: 'Cash', spaceDisc: { type: null, val: 0, coupon: '', ref: '' } }; $('#modal-root').innerHTML = ''; bkForm();
  },
  bkEdit(id) { const b = bkGet(id); BKF = { ...b, order: b.orderId, at: [...b.at], rent: b.rent, err: '', spaceDisc: { type: b.spaceDisc?.type || null, val: b.spaceDisc?.val || 0, coupon: b.spaceDisc?.coupon || '', ref: b.spaceDisc?.ref || '' } }; $('#modal-root').innerHTML = ''; bkForm(); },
  bkF(o) { Object.assign(BKF, { err: '' }, o); bkForm(); },
  bkSDisc(o) { if (!BKF.spaceDisc) BKF.spaceDisc = { type: null, val: 0, coupon: '', ref: '' }; Object.assign(BKF.spaceDisc, o); bkForm(); },
  /* the space discount's why line updates live while typing, same rule as the bill panel */
  bkSDWhy() {
    const el = $('#bk-sd-why'); if (!el || !BKF || !BKF.spaceDisc) return;
    const sd = BKF.spaceDisc;
    const w = discWhy((sd.coupon || '').trim().toUpperCase(), (sd.ref || '').trim(), !!sd.type && (+sd.val || 0) > 0);
    el.className = 'whyline ' + w.cls; el.innerHTML = w.tag + '<span>' + w.html + '</span>';
  },
  bkFrom(v) { const len = BKF.to - BKF.from; A.bkF({ from: v, to: Math.min(1440, Math.max(v + 30, v + len)), rent: null }); },
  bkGuests(n, v) { A.bkF({ guests: Math.min(2000, Math.max(1, (v == null ? BKF.guests : Math.round(+v) || 1) + n)) }); },
  bkKind(k) {
    const f = BKF, B = RL.bkOf(ST); if (k === f.kind) return; const o = { kind: k, at: [], rent: null };
    if (k === 'T') o.to = Math.min(1440, f.from + B.tableMin); else if (f.kind === 'T') { const s = B[f.from < 1020 ? 'lunch' : 'dinner']; o.from = f.d === bkToday() ? Math.max(s[0], Math.ceil(bkNow() / 30) * 30) : s[0]; if (o.from >= s[1]) o.from = f.from; o.to = Math.max(s[1], o.from + 60); } A.bkF(o);
  },
  bkPick(id) { const f = BKF; A.bkF({ at: f.kind === 'T' ? f.at.includes(id) ? f.at.filter(x => x !== id) : [...f.at, id] : [id], rent: null }); },
  /* the smallest table that fits, or as few tables as possible on one floor */
  bkBest() {
    const f = BKF, soon = f.d === bkToday() && f.from - bkNow() < 60, free = ST.tables.filter(t => !RL.clashes(ST, { ...f, kind: 'T', at: [t.id] }).length && !(soon && t.status !== 'free' && t.orderId !== f.order)), one = free.filter(t => t.seats >= f.guests).sort((a, b) => a.seats - b.seats)[0]; if (one) return A.bkF({ at: [one.id] });
    let best = null; for (const fl of bkFloors()) { const at = []; let n = 0; for (const t of free.filter(t => t.floor === fl).sort((a, b) => b.seats - a.seats)) { if (n >= f.guests) break; at.push(t.id); n += t.seats; } if (n >= f.guests && (!best || at.length < best.at.length || (at.length === best.at.length && n < best.n))) best = { at, n }; }
    if (best) A.bkF({ at: best.at }); else A.bkF({ at: [], err: 'No floor has enough free tables at this time. Try another time, a lounge or the whole floor.' });
  },
  async bkSave(hold) {
    const f = BKF, btn = $('#bk-save'); if (!f || btn.disabled) return; if (!f.at.length) return bkErr('Choose a place first.'); if (!f.name.trim() || !f.phone.trim()) return bkErr('Write the name and phone of the guest.');
    const body = { d: f.d, from: f.from, to: f.to, kind: f.kind, at: f.at, guests: f.guests, name: f.name, phone: f.phone, what: f.what, note: f.note, ...(f.rent != null ? { rent: f.rent } : {}), ...(f.kind !== 'T' && can('bills.discount') ? { spaceDisc: f.spaceDisc && f.spaceDisc.type ? { type: f.spaceDisc.type, val: Math.max(0, Math.round(+f.spaceDisc.val || 0)), coupon: (f.spaceDisc.coupon || '').trim().toUpperCase(), ref: f.spaceDisc.ref || '' } : null } : {}), ...(f.id ? {} : { hold: !!hold, adv: f.adv || 0, method: f.by }) }; let b; btn.disabled = true;
    try { b = await put('/api/bookings' + (f.id ? '/' + f.id : ''), f.id ? 'PATCH' : 'POST', body); } catch (e) { await refresh(true).catch(() => {}); if (BKF === f && $('.bf')) bkErr(e.message); return; }
    BKF = null; BKOLD = {}; closeModalFn(); await refresh(); BKV.d = b.d; if (f.then) return A.bkHere(b.id); A.go('/b/' + b.id);
    toast(f.id ? 'Booking changed ✓' : b.status === 'hold' ? 'Kept on hold. An advance confirms it' : 'Booked ✓ Now you can add food'); if (!f.id && b.pays.length) A.bkReceipt(b.id, b.pays.length - 1, b);
  },
  bkOk(id) { bkDo(id, 'ok', {}, 'Booking confirmed ✓'); },
  async bkHere(id, anyway) {
    const b = bkGet(id), r = await bkDo(id, 'here', anyway ? { anyway: 1 } : {}); if (!r) return;
    if (!r.busy) { A.go('/b/' + id); return toast(`${b.title} is open. Add food like at a table`); }
    const who = esc(r.busy.join(', ')), have = r.busy.length > 1 ? 'have' : 'has';
    if (b.kind === 'F') return ask({ t: `${r.busy.join(', ')} ${have} other guests`, p: `They keep their own order and bill. Open the floor for ${esc(b.name)} now?`, y: 'Yes, open it', n: 'Not yet', calm: true, fn: () => A.bkHere(id, true) });
    modal(`<h3>${who} ${have} other guests</h3>${bkLead(`${esc(b.name)}, ${people(b.guests)}, booked it for ${bkClock(b.from)}.`)}<div class="macts"><button class="btn light" onclick="A.close()">They wait</button><button class="btn" onclick="A.bkOther('${id}')">Give them another table</button></div>`);
  },
  bkOther(id) { A.bkEdit(id); BKF.at = []; BKF.then = true; A.bkBest(); },
  bkBack(id) { bkDo(id, 'back', {}, b => b.status === 'ok' ? `${b.title} waits for ${b.name}` : ''); },
  bkNoShow(id) { const b = bkGet(id); ask({ t: 'Did they not come?', p: `${esc(b.title)} becomes free for others.${b.adv > 0 ? ` The advance of <b>${fmt(b.adv)}</b> is kept as income.` : ''} You can take this back later today.`, y: 'Yes, free it', n: 'No, keep waiting', calm: true, fn: async () => { if (await bkDo(id, 'noshow', {}, b.title + ' is free again') && VIEW.name === 'booking') A.go('/bookings'); } }); },
  bkCancel(id) {
    const b = bkGet(id), a = b.adv, half = Math.round(a / 2), give = can('bills.pay'); if (!(a > 0)) return A.bkCancel2(id, 0);
    modal(`<h3>Cancel booking B-${b.no}?</h3>${bkLead(`${esc(b.name)}, ${esc(b.title)}, ${bkDay(b.d)}. They paid <b>${fmt(a)}</b> in advance. What happens with it?`)}<div class="pm one">${give ? bkBig(`A.bkCancel2('${id}',${a})`, 'Give it all back', `${fmt(a)} goes out of the account`) + bkBig(`A.bkCancel2('${id}',${half})`, 'Give half back', `${fmt(half)} back, ${fmt(a - half)} stays as income`) : ''}${bkBig(`A.bkCancel2('${id}',0)`, 'Keep it', `${fmt(a)} stays as income`)}</div><div class="macts"><button class="btn light" onclick="A.close()">Keep the booking</button></div>`);
  },
  bkCancel2(id, back) {
    const b = bkGet(id), last = [...b.pays].reverse().find(p => p.amount > 0); closeModalFn();
    ask({ t: `Cancel the booking of ${b.name}?`, y: 'Yes, cancel it', n: 'No, keep it', p: `${esc(b.title)}, ${bkDay(b.d)}, becomes free.${b.food ? ' The food that was chosen is removed too.' : ''}${back ? ` You give <b>${fmt(back)}</b> back.` : b.adv > 0 ? ` The advance of <b>${fmt(b.adv)}</b> stays with you.` : ''}`,
      extra: back ? `<div class="field ask-pay"><label for="ask-pick">Given back with</label><select id="ask-pick">${BK_PAY.map(m => `<option ${last && m === last.method ? 'selected' : ''}>${m}</option>`).join('')}</select></div>` : '',
      fn: async v => { if (await bkDo(id, 'cancel', { back, method: v.pick }, 'Booking cancelled', { headers: CONFIRMED })) A.go('/bookings'); } });
  },
  bkLonger(id) {
    const b = bkGet(id), p = RL.place(ST, b.kind, b.at[0]) || {}, e = b.kind === 'T' ? 0 : (p.price === 'hour' ? p.hour : p.extra) || 0, to = b.to + 60, q = { id, d: b.d, from: b.to, to, kind: b.kind, at: b.at }, c2 = to <= 1440 && RL.soft(ST, q);
    ask({ t: 'One hour more?', p: `Until <b>${bkClock(Math.min(1440, to))}</b>.${c2 ? ` ${esc(c2.name)} has a booking there from ${bkClock(c2.from)}.` : ''}${e ? ` ${fmt(e)} is added to the rent.` : ''}`, y: 'Yes, add an hour', n: 'No', calm: true, fn: () => bkDo(id, 'longer', {}, n => 'Until ' + bkClock(n.to) + ' ✓') });
  },
  bkAuto(id, on) { bkDo(id, 'auto', { on }, on ? 'The food goes to the kitchen by itself' : 'The food waits until someone sends it'); },
  bkCharge(id) { modal(`<form onsubmit="event.preventDefault();A.bkCharge2('${id}')"><h3>Add another charge</h3><div class="field"><label for="bc-n">What for</label><input id="bc-n" maxlength="40" placeholder="Decoration, sound system, own cake…"></div><div class="field"><label for="bc-a">Amount (৳)</label><input id="bc-a" type="number" min="1" inputmode="numeric" placeholder="0"></div><div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Add</button></div></form>`); $('#bc-n').focus(); },
  async bkCharge2(id) { const name = $('#bc-n').value.trim(), amount = Math.round(+$('#bc-a').value); if (!name || !(amount > 0)) return toast('⚠ Write what it is for and the amount'); closeModalFn(); if (!await bkDo(id, 'charge', { name, amount }, name + ' added ✓')) render(); },
  bkUncharge(id, x) { const o = ST.orders.find(q => q.bookingId === id), r = o && o.extras.find(q => q.id === x); if (!r) return; ask({ t: `Remove ${r.name}?`, y: 'Yes, remove', p: `<b>${fmt(r.amount)}</b> comes off the bill.`, fn: () => bkDo(id, 'uncharge', { id: x }, r.name + ' removed', { headers: CONFIRMED }) }); },
  /* money in advance: in the account today, off the last bill */
  bkAdv(id) {
    const b = bkGet(id), o = ST.orders.find(x => x.id === b.orderId), left = o ? billOf(o).left : 0, q = [[.25, '25%'], [.5, '50%'], [1, 'All']].map(([k, l]) => [Math.round(left * k), l]).filter(x => x[0] > 0);
    modal(`<h3>Take an advance</h3>${bkLead(`${esc(b.name)} · total so far ${fmt(b.total)}${b.adv > 0 ? `, ${fmt(b.adv)} already paid` : ''}`)}<div class="field" style="margin-top:14px"><label for="bk-amt">Amount (৳)</label><input id="bk-amt" type="number" min="1" inputmode="numeric" placeholder="5000"></div>${left > 0 ? `<div class="qcash">${q.map(([n, l]) => `<button onclick="$('#bk-amt').value=${n}">${l} · ${fmt(n)}</button>`).join('')}</div>` : ''}<p class="hint">Then tap how they pay:</p>${bkMethods('bkAdv2', id)}<div class="macts">${b.adv > 0 && can('book.cancel') ? `<button class="btn light" onclick="A.bkGive('${id}')">Give money back instead</button>` : ''}<button class="btn light" onclick="A.close()">Cancel</button></div>`); $('#bk-amt').focus();
  },
  async bkAdv2(id, method) { const amount = Math.round(+$('#bk-amt').value); if (!(amount > 0)) return toast('⚠ Write the amount first'); closeModalFn(); const b = await bkDo(id, 'pay', { amount, method }, `${fmt(amount)} received ✓`); if (b) A.bkReceipt(id, b.pays.length - 1, b); else render(); },
  bkGive(id) { const b = bkGet(id); modal(`<h3>Give money back</h3>${bkLead(`${esc(b.name)} paid <b>${fmt(b.adv)}</b> in advance.`)}<div class="field" style="margin-top:14px"><label for="bk-amt">Amount to give back (৳)</label><input id="bk-amt" type="number" min="1" max="${b.adv}" inputmode="numeric" value="${b.adv}"></div><p class="hint">Then tap how you give it back:</p>${bkMethods('bkGive2', id)}<div class="macts"><button class="btn light" onclick="A.close()">Cancel</button></div>`); $('#bk-amt').select(); },
  bkGive2(id, method) { const b = bkGet(id), amount = Math.round(+$('#bk-amt').value); if (!(amount > 0)) return toast('⚠ Write the amount first'); if (amount > b.adv) return toast(`⚠ They paid only ${fmt(b.adv)}`); ask({ t: `Give ${fmt(amount)} back?`, p: `To ${esc(b.name)}, with ${method}. It goes out of the account today.`, y: 'Yes, give it back', n: 'No', calm: true, fn: () => bkDo(id, 'giveback', { amount, method }, `${fmt(amount)} given back ✓`) }); },
  bkReceipt(id, i, b = bkGet(id)) {
    const p = b.pays[i], s = ST.settings, line = (a, c) => `<div class="r-tot"><span>${a}</span><span>${c}</span></div>`; A.rollCss();
    $('#print-root').innerHTML = `<div class="rcpt rcpt1">${s.logo ? `<img class="r-logo" src="${esc(s.logo)}" alt="logo">` : ''}<div class="r-name">${esc(s.name).toUpperCase()}</div>${s.addr ? `<div class="r-addr">${esc(s.addr)}</div>` : ''}${s.phone ? `<div class="r-addr">${esc(s.phone)}</div>` : ''}<div class="r-title">ADVANCE RECEIPT · B-${b.no}</div><div class="r-dash"></div>
      ${line('DATE', esc(new Date(p.at).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric' })))}${line('FROM', esc(b.name))}${line('FOR', esc(b.title))}${line('DAY', bkDay(b.d))}${line('TIME', bkSpan(b.from, b.to))}<div class="r-dash"></div><div class="r-total"><span>${esc(p.method).toUpperCase()}</span><span>${fmt(p.amount)}</span></div>${b.adv !== p.amount ? line('PAID IN ADVANCE SO FAR', fmt(b.adv)) : ''}<div class="r-thanks">Comes off the final bill</div><div class="r-foot">MegaPOS · booking B-${b.no}</div></div>`; window.print();
  },
  /* type how many, for a dish of a booking */
  bkMany(oid, iid) { const o = ST.orders.find(x => x.id === oid), i = o && o.items.find(x => x.id === iid); if (!i) return; modal(`<form onsubmit="event.preventDefault();A.bkMany2('${oid}','${iid}')"><h3>${esc(i.name)}</h3><div class="field"><label for="bm-n">How many?</label><input id="bm-n" type="number" min="1" max="999" inputmode="numeric" value="${i.qty}"></div><div class="qcash">${[...new Set([10, 20, o.guests, 50])].map(n => `<button type="button" onclick="$('#bm-n').value=${n}">${n}${n === o.guests ? ' (all guests)' : ''}</button>`).join('')}</div><div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Save</button></div></form>`); $('#bm-n').select(); },
  bkMany2(oid, iid) { const n = Math.min(999, Math.max(1, Math.round(+$('#bm-n').value) || 1)); closeModalFn(); A.qty(oid, iid, n); },
  /* Tables: who sits down at a table with a booking */
  bkSoon(id, tid) {
    const b = bkGet(id), t = ST.tables.find(x => x.id === tid), lock = RL.lockedBy(ST, tid), full = t.status !== 'free', edit = can('book.edit');
    modal(`<h3>${esc(t.name)} is booked at ${bkClock(b.from)}</h3>${bkLead(`${esc(b.name)}, ${people(b.guests)}, ${esc(b.phone)}`)}<div class="pm one">${full ? bkBig(`A.close();A.go('/t/${t.orderId}')`, 'Open the order of the guests sitting there') : lock || !can('orders.take') ? '' : bkBig(`A.startOrder('${tid}')`, 'Other guests sit here', 'Starts a normal order. The booking stays')}${edit ? bkBig(`A.close();A.bkHere('${id}')`, 'The booked guests are here', 'Opens the order for ' + esc(RL.nameOf(ST, 'T', b.at))) : ''}${edit && RL.lateBy(b) ? bkBig(`A.close();A.bkNoShow('${id}')`, 'They did not come', 'Takes the booking off the table') : ''}${bkBig(`A.close();${bkOpen(b)}`, 'Open the booking')}</div>${lock ? `<p class="hint">Locked for this booking.${SET_PAGES.bookset() ? ' Locks can be switched off in Settings › Bookings.' : ''}</p>` : ''}<div class="macts"><button class="btn light" onclick="A.close()">Close</button></div>`);
  },
  /* settings */
  async bkSet(o) { try { await put('/api/bookset', 'POST', o); } catch (e) { toast('⚠ ' + e.message); } if (document.activeElement) document.activeElement.blur(); await refresh(true); },
  bkSlot(k, i, v) { const s = [...RL.bkOf(ST)[k]]; s[i] = v; A.bkSet({ [k]: s }); },
  bkFloorOn(name) { const f = RL.floorOf(ST, name); if (!f.on && !f.lunch && !f.dinner) return A.bkFloorSet(name); A.bkSet({ floor: { name, on: !f.on } }); },
  bkFloorSet(name) {
    const f = RL.floorOf(ST, name); modal(`<form onsubmit="event.preventDefault();A.bkFloorSave(this)" data-f="${esc(name)}"><h3>${esc(name)}, whole floor</h3><div class="g2">${bkNum('lunch', 'Lunch rent (৳)', f.lunch) + bkNum('dinner', 'Dinner rent (৳)', f.dinner) + bkNum('extra', 'Each extra hour (৳)', f.extra) + bkNum('clean', 'Minutes to clean after', f.clean)}</div>${bkNum('freeAt', 'Rent is free from this much food (৳). 0 = never', f.freeAt)}<div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Save</button></div></form>`);
  },
  async bkFloorSave(el) { const n = k => Math.max(0, Math.round(+$('#bn-' + k).value || 0)), floor = { name: el.dataset.f, on: true }; ['lunch', 'dinner', 'extra', 'clean', 'freeAt'].forEach(k => { floor[k] = n(k); }); closeModalFn(); await A.bkSet({ floor }); toast(floor.name + ' can be booked ✓'); },
  bkLounge(id) {
    const p = id ? ST.lounges.find(x => x.id === id) : { name: '', cap: 30, floor: '', price: 'slot', lunch: 0, dinner: 0, hour: 0, extra: 0, clean: 30, freeAt: 0 };
    modal(`<form onsubmit="event.preventDefault();A.bkLoungeSave('${id || ''}')"><h3>${id ? 'Change ' + esc(p.name) : 'Add a lounge'}</h3><div class="g2"><div class="field"><label for="bn-name">Name</label><input id="bn-name" maxlength="30" value="${esc(p.name)}" placeholder="Roof Lounge"></div>${bkNum('cap', 'Up to how many guests', p.cap)}</div>
      <div class="field">How do you rent it?<div class="seg2" id="bn-price" data-v="${p.price}"><button type="button" class="${p.price === 'slot' ? 'on' : ''}" onclick="A.bkPriceBy('slot')">For lunch or dinner</button><button type="button" class="${p.price === 'hour' ? 'on' : ''}" onclick="A.bkPriceBy('hour')">By the hour</button></div></div>
      <div class="g2" id="bn-slot" ${p.price === 'slot' ? '' : 'hidden'}>${bkNum('lunch', 'Lunch rent (৳)', p.lunch) + bkNum('dinner', 'Dinner rent (৳)', p.dinner)}</div><div class="g2"><div id="bn-by1" ${p.price === 'slot' ? '' : 'hidden'}>${bkNum('extra', 'Each extra hour (৳)', p.extra)}</div><div id="bn-by2" ${p.price === 'hour' ? '' : 'hidden'}>${bkNum('hour', 'Rent for an hour (৳)', p.hour)}</div>${bkNum('clean', 'Minutes to clean after', p.clean)}</div>${bkNum('freeAt', 'Rent is free from this much food (৳). 0 = never', p.freeAt)}
      <div class="field"><label for="bn-floor">Is it part of a floor?</label><select id="bn-floor"><option value="">No, separate</option>${bkFloors().map(f => `<option ${f === p.floor ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select><small>When someone books that whole floor, this lounge is taken too.</small></div>
      <div class="au-err" id="bn-err" role="alert" hidden></div><div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Save</button></div></form>`); if (!id) $('#bn-name').focus();
  },
  bkPriceBy(v) { const s = $('#bn-price'); s.dataset.v = v;[...s.children].forEach((b, i) => b.classList.toggle('on', (i ? 'hour' : 'slot') === v)); $('#bn-slot').hidden = $('#bn-by1').hidden = v !== 'slot'; $('#bn-by2').hidden = v !== 'hour'; },
  async bkLoungeSave(id) {
    const body = { name: $('#bn-name').value, floor: $('#bn-floor').value, price: $('#bn-price').dataset.v }; ['cap', 'lunch', 'dinner', 'hour', 'extra', 'clean', 'freeAt'].forEach(k => { body[k] = Math.max(0, Math.round(+$('#bn-' + k).value || 0)); });
    try { await put('/api/lounges' + (id ? '/' + id : ''), id ? 'PATCH' : 'POST', body); } catch (e) { return formErr('#bn-err', e.message); } closeModalFn(); await refresh(); toast(body.name.trim() + (id ? ' saved ✓' : ' added ✓ You can book it now'));
  },
  bkLoungeDel(id) { const p = ST.lounges.find(x => x.id === id); ask({ t: `Delete ${p.name}?`, y: 'Yes, delete lounge', p: 'It can no longer be booked. Past bills do not change. A lounge with bookings cannot be deleted.', fn: async () => { await api('/api/lounges/' + id, DEL); await refresh(); toast(p.name + ' deleted'); } }); },
  /* notification intervals: typing goes straight into BKN (no re-render, so the input keeps focus); switches and buttons re-render */
  bkNotif(k, v) { if (!BKN) return; BKN[k] = v === undefined ? !BKN[k] : v; render(); },
  bkNotifExtra(i, k, v) { const x = BKN && BKN.extra[i]; if (!x) return; if (k == null) x.on = !x.on; else x[k] = v; render(); },
  bkNotifAdd() { if (!BKN) return; if (BKN.extra.length >= 8) return toast('Up to 8 reminders'); BKN.extra.push({ val: 4, unit: 'hours', on: true }); render(); },
  bkNotifDel(i) { if (!BKN || !BKN.extra[i]) return; BKN.extra.splice(i, 1); if (i === BKN30) BKN30 = -1; else if (i < BKN30) BKN30--; render(); },
  async bkNotifSave() { if (!BKN) return; const notifs = bkNotifClean(); BKN = null; BKN30 = -1; await A.bkSet({ notifs }); toast('Notification intervals saved ✓'); },
  async bkIcsCopy() {
    const url = location.origin + '/api/bookings/ics?token=' + (ST.settings.icsToken || '');
    try { await navigator.clipboard.writeText(url); toast('Link copied ✓'); }
    catch (e) { const el = $('#bk-ics'); if (el) { el.select(); try { document.execCommand('copy'); toast('Link copied ✓'); } catch (e2) { toast('⚠ Copy did not work — select the link and copy it by hand'); } } }
  },
});
const bkNum = (k, l, v) => `<div class="field"><label for="bn-${k}">${l}</label><input id="bn-${k}" type="number" min="0" inputmode="numeric" value="${v || 0}"></div>`;
