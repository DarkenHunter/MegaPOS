/* MegaPOS — frontend (vanilla JS, no build step) */
let ST = null, SUM = null, EXP = null, ST_SYNCED = false, IN_FLIGHT = 0;
let BELL_OPEN = false, BELL_LAST = 0, BELL_READ = new Set();
try { BELL_READ = new Set(JSON.parse(localStorage.getItem('mpBellRead') || '[]')); } catch {}
let BELL_LOG = [];
try { BELL_LOG = JSON.parse(localStorage.getItem('mpBellLog') || '[]'); } catch {}
function bellLogMerge() {
  const rs = (ST && ST.reminders) || []; let changed = false;
  rs.forEach(r => { if (!BELL_LOG.some(x => x.id === r.id)) { BELL_LOG.push({ id: r.id, kind: r.kind, title: r.title, sub: r.sub, at: r.at }); changed = true; } });
  if (changed) { BELL_LOG = BELL_LOG.slice(-200); try { localStorage.setItem('mpBellLog', JSON.stringify(BELL_LOG)); } catch {} }
}
const bellUnread = () => ((ST && ST.reminders) || []).filter(r => !BELL_READ.has(r.id));
function bellSaveRead() { try { localStorage.setItem('mpBellRead', JSON.stringify([...BELL_READ].slice(-400))); } catch {} }
function bellChime() { try { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; const ctx = new C(), o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5); o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.55); setTimeout(() => ctx.close(), 700); } catch {} }
function bellSound() { const n = bellUnread().length; if (n > BELL_LAST && ST && ST.settings && ST.settings.notifs && ST.settings.notifs.sound) bellChime(); BELL_LAST = n; }
function bellHTML() {
  if (!ST || ST.me.how === 'pin') return '';
  const un = bellUnread(), n = un.length;
  const drop = !BELL_OPEN ? '' : `<div class="bell-drop" role="dialog" aria-label="Notifications">
    <div class="bell-h"><b>Notifications</b>${n ? `<button type="button" class="lnk" onclick="A.bellReadAll()">Mark all read</button>` : ''}</div>
    <div class="bell-list">${n ? un.map(r => `<button type="button" class="bell-item" onclick="A.bellOpen('${esc(r.id)}')"><span class="bell-ic ${r.kind}">${r.kind === 'due' ? '⏳' : r.kind === 'rec' ? '🔁' : '📅'}</span><span class="bell-tx"><b>${esc(r.title)}</b><small>${esc(r.sub || '')}</small></span><span class="bell-x" title="Open and mark read">›</span></button>`).join('') : '<div class="bell-empty">Nothing needs attention right now.</div>'}</div>
    <div class="bell-f"><button type="button" class="lnk" onclick="A.bellClose();A.go('/admin/notifications')">All notifications ›</button>${SET_PAGES.bookset() ? `<button type="button" class="lnk" onclick="A.bellClose();A.go('/admin/bookset')">Settings ›</button>` : ''}</div></div>`;
  return `<span class="bellwrap"><button type="button" class="circ bellbtn ${n ? 'has' : ''}" title="Notifications" aria-label="Notifications${n ? ', ' + n + ' unread' : ''}" onclick="A.bellToggle()"><svg class="i" viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg>${n ? `<span class="bell-count">${n > 9 ? '9+' : n}</span>` : ''}</button>${drop}</span>`;
}
let VIEW = { name: 'tables' }, CAT = 'All', SUB = 'All', FLOOR = '', MODAL_OPEN = false, BILLQ = '', EXPQ = '', MQ = '', TQ = '', OQ = '', WADD = false;

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = n => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const fmtD = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
const minsAgo = ts => Math.max(1, Math.round((Date.now() - ts) / 60000));
const catColor = c => (ST.cats.find(x => x[0] === c) || ['', '#999999'])[1];
const expColor = c => (ST.expCats.find(x => x[0] === c) || ['', '#999999'])[1];
/* readable text colour on top of a category colour */
const inkOn = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#03060E' : '#FFFFFF'; };
const CAT_COLORS = ['#FF4B24', '#FF9F1C', '#FFC53D', '#7CB342', '#12B76A', '#0E9AA7', '#06AED4', '#2E90FA', '#3538CD', '#744CFF', '#9E77ED', '#EE46BC', '#E31B54', '#B0413E', '#D97706', '#667085'];
const catsOf = type => type === 'expense' ? ST.expCats : ST.cats;
const catWord = (type, n) => n + (type === 'expense' ? ' expense' : ' item') + (n === 1 ? '' : 's');
const UNC = 'Uncategorized'; // permanent fallback category, always last; default move target when deleting a category
/* dishes in the order of their categories; inside a category as they were */
const byCats = items => { const at = new Map(ST.cats.map((c, i) => [c[0], i])), n = m => at.has(m.cat) ? at.get(m.cat) : 1e9; return [...items].sort((a, b) => n(a) - n(b)); };
const catCount = (type, name) => type === 'expense' ? (ST.expUse || {})[name] || 0 : ST.menu.filter(m => m.cat === name).length;
const freeColor = type => { const used = catsOf(type).map(c => c[1].toUpperCase()); return CAT_COLORS.find(c => !used.includes(c)) || CAT_COLORS[0]; };
/* a new category was typed in the popup but "Create category" wasn't pressed yet */
const catTyped = () => { const el = $('#cat-name'); return !!el && !!el.value.trim(); };
const ALL_FLOORS = ' all'; // floor names are stored trimmed, so this can never be a real floor

/* a restaurant can have its own address, /r/<id>; everything it asks the server then goes to that restaurant only */
const BASE = (location.pathname.match(/^\/r\/[^/]+/) || [''])[0];
const apiUrl = p => BASE ? '/api' + BASE + p.slice(4) : p;
async function api(p, opts = {}) {
  const isMut = opts.method && opts.method !== 'GET';
  const headers = { 'Content-Type': 'application/json', ...(isMut ? { 'X-With-State': '1' } : {}), ...(opts.headers || {}) };
  if (isMut) { IN_FLIGHT++; if (ST) delete ST.have; }
  try {
    const r = await fetch(apiUrl(p), { ...opts, headers });
    if (r.status === 401 && ST && !p.startsWith('/api/auth')) { location.reload(); await new Promise(() => {}); } // signed out here or by someone else: back to the sign-in screen
    if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw Object.assign(new Error(e.error || ('HTTP ' + r.status)), { status: r.status, choose: e.choose, busy: e.busy }); }
    const data = await r.json();
    if (data && data._state) {
      const st = data._state;
      delete data._state;
      if (!isMut || IN_FLIGHT === 1) { ST = st; ST_SYNCED = true; }
    }
    return data;
  } finally {
    if (isMut) IN_FLIGHT = Math.max(0, IN_FLIGHT - 1);
  }
}
/* undo = what the Undo button in the message does */
function toast(m, undo) {
  const t = $('#toast'); t.textContent = m; t.classList.toggle('can', !!undo);
  if (undo) { const b = document.createElement('button'); b.textContent = 'Undo'; b.onclick = () => { t.classList.remove('show'); undo(); }; t.append(b); }
  t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), undo ? 5000 : 2400);
}
function modal(html, cls) { MODAL_OPEN = true; const r = $('#modal-root'); r.innerHTML = `<div class="ovl${cls ? ' ' + cls : ''}" onclick="if(twice(event))A.close()"><div class="sheet">${html}</div></div>`; r.classList.add('open'); gate(r); }
function closeModalFn() { MODAL_OPEN = false; ASK = null; const r = $('#modal-root'); r.classList.remove('open'); r.innerHTML = ''; }

/* The second question. Every delete goes through here: it says what is removed and what that changes,
   "No" is focused first so Enter by accident deletes nothing, and it opens on top of the current popup
   so "No" returns to exactly where you were.
   t title (text) · p details (HTML) · y / n button labels · fn runs after Yes · keep:false = not in Recovery
   type = text that must be typed first · extra = more HTML · over = leave the popup underneath open · calm = not a delete */
let ASK = null;
function ask(o) {
  const old = $('#ask'); if (old) old.remove();
  ASK = { ...o, from: document.activeElement };
  const r = $('#modal-root');
  r.insertAdjacentHTML('beforeend', `<div class="ovl ask" id="ask" onclick="if(twice(event))A.askNo()"><div class="sheet" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" aria-describedby="ask-p">
    <h3 id="ask-t">${esc(o.t)}</h3><div class="ask-p" id="ask-p">${o.p}</div>${o.extra || ''}
    ${o.keep === false || o.calm ? '' : '<div class="ask-keep">You can restore it from Settings › Recovery for 120 days.</div>'}
    ${o.type ? `<div class="field ask-type"><label for="ask-in">Type <b>${esc(o.type)}</b> to confirm</label><input id="ask-in" autocomplete="off" oninput="A.askTyped(this.value)"></div>` : ''}
    <div class="macts"><button type="button" class="btn light" id="ask-no" onclick="A.askNo()">${o.n || 'No, keep it'}</button><button type="button" class="btn ${o.calm ? '' : 'danger'}" id="ask-yes" ${o.type ? 'disabled' : ''} onclick="A.askYes()">${o.y || 'Yes, delete'}</button></div></div></div>`);
  r.classList.add('open'); MODAL_OPEN = true;
  $('#ask-no').focus();
}
/* a plain "are you sure" for things that are not deletes */
function confirmModal(msg, fn, yes = 'Yes, do it') { ask({ t: 'Are you sure?', p: msg, y: yes, n: 'Cancel', calm: true, fn }); }
document.addEventListener('keydown', e => {
  if (!ASK) return;
  if (e.key === 'Escape') { e.preventDefault(); A.askNo(); }
  else if (e.key === 'Tab') { // stay inside the question
    const f = $$('#ask button, #ask input, #ask select').filter(x => !x.disabled), i = f.indexOf(document.activeElement);
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  }
});
const CONFIRMED = { 'X-Confirm': '1' }, DEL = { method: 'DELETE', headers: CONFIRMED }; // sent only after Yes; the server refuses a delete without it
const lineAmt = i => (i.price + (i.sel || []).reduce((t, x) => t + (x.d || 0), 0)) * i.qty;
const unitPrice = i => i.price + (i.sel || []).reduce((t, x) => t + (x.d || 0), 0);
/* where the guests are: "Table T4", "Table T7 + T8", "Sky Lounge", "Whole first floor" */
const placeName = o => o.place === 'L' || o.place === 'F' ? o.tableName : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?');
const orderName = o => o.takeaway ? `${ST.settings.tkLabel || 'Takeaway'} ${o.token || '#' + o.no}` : placeName(o).replace(/^Table /, 'table ');
const noOf = o => o.no == null ? 'B-' + o.bookNo : '#' + o.no; // a booking has no bill number until the guests are here
/* the same on kitchen tickets and bills */
const placeLine = o => (o.place === 'L' ? 'LOUNGE : ' + o.tableName : o.place === 'F' ? 'WHOLE FLOOR : ' + o.tableName.replace(/^Whole /, '') : 'TABLE : ' + placeName(o).replace(/^Table /, ''));

/* ---------- what a bill says ----------
   Lines between the dishes and the total. VAT and service charge at 0% are not on it at all */
const settled = o => o.status === 'paid' || !!o.paidEarly;
const fmtS = n => (n < 0 ? '−' : '') + fmt(Math.abs(n));
function billOf(o) {
  const t = settled(o) ? o : { ...o, ...RL.totals(o, ST.settings) }, vat = RL.rateOf(t, 'vat', ST.settings), svc = RL.rateOf(t, 'svc', ST.settings), lines = [], add = (k, name, amount) => lines.push({ k, name, amount: amount || 0 });
  add('sub', o.bookingId ? 'Food' : 'Subtotal', t.sub);
  if (o.takeaway) add('parcel', 'Parcel packing', t.parcel);
  if (t.disc) add('disc', 'Discount' + (o.discType === 'pct' ? ` (${o.discVal}%)` : ''), -t.disc);
  if (svc) add('svc', `Service charge ${svc}%`, t.svc);
  if (o.rent) add('rent', t.rentDue ? 'Rent' : `Rent, free from ${fmt(o.freeAt)} of food`, t.rentDue);
  (o.extras || []).forEach(x => add('extra', x.name, x.amount));
  if (vat) add('vat', `VAT ${vat}%`, t.vat);
  const adv = (o.advs || []).map(a => ({ k: 'adv', name: `${a.amount < 0 ? 'Given back' : 'Advance'} ${new Date(a.at).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short' })}, ${a.method}`, amount: -a.amount }));
  return { lines, adv, total: t.total || 0, left: (t.total || 0) - (o.adv || 0) };
}
const sumRow = l => `<div${l.k === 'adv' ? ' class="adv"' : ''}${(l.k === 'disc' || /^Given back/.test(l.name || '')) ? ' style="color:var(--red)"' : ''}><span>${esc(l.name)}</span><span>${fmtS(l.amount)}</span></div>`;
const sumBig = (name, n) => `<div class="g"${/give back/i.test(name) ? ' style="color:var(--red)"' : ''}><span>${name}</span><span>${/give back/i.test(name) ? '−' : ''}<span class="cur">৳</span>${Math.abs(n).toLocaleString('en-IN')}</span></div>`;
/* swap = own HTML for a line, by its kind */
const sumHTML = (o, swap = {}, word = 'Total') => { const b = billOf(o); return b.lines.map(l => swap[l.k] || sumRow(l)).join('') + (b.adv.length ? sumRow({ name: 'Total', amount: b.total }) + b.adv.map(sumRow).join('') + sumBig(b.left < 0 ? 'To give back' : 'Left to pay', b.left) : sumBig(word, b.total)); };
const nItems = n => n + ' item' + (n === 1 ? '' : 's');

/* ---------- shapes ---------- */
const LOGO = '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="8.5" cy="12" r="6" fill="none" stroke="#03060E" stroke-width="3"/><circle cx="15.5" cy="12" r="6" fill="none" stroke="#744CFF" stroke-width="3"/></svg>';
const STC = { open: ['New order', '#8A8D96'], cooking: ['Cooking', '#744CFF'], ready: ['Food ready', '#E39B00'], served: ['Food served', '#0E9F5D'], bill: ['Bill asked', '#FF4B24'] };
const USERS = '<svg class="i" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 6M18 14.5a6 6 0 0 1 3.5 5.5"/></svg>';
const CLOCK = '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const chip = (label, color, inv) => `<span class="st" ${inv ? 'style="background:rgba(255,255,255,.18)"' : ''}><b style="background:${inv ? '#fff' : color}"></b>${label}</span>`;

function shell(active, tabs, body, admin) {
  const pos = firstPos(), adm = firstAdmin(), set = firstOf(SET_PAGES);
  const gear = admin && set ? `<button class="circ" title="Settings" onclick="A.go('${pathOf(set)}')"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.24a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.24a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.24a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.24a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg></button>` : '';
  const mode = pos && adm ? `<button class="modetoggle ${admin ? 'on' : ''}" onclick="A.go('${pathOf(admin ? pos : adm)}')" title="Toggle POS / Admin"><i></i><span class="mo">POS</span><span class="ma">Admin</span></button>` : '';
  const bell = bellHTML();
  return `<div class="frame">${topBars()}
  <div class="nav">
    <div class="navl"><button class="logo" title="Home" onclick="A.go('${pathOf((admin ? adm || pos : pos || adm) || 'tables')}')">${ST.settings.logo ? `<img src="${esc(ST.settings.logo)}" alt="logo" style="width:30px;height:30px;object-fit:cover;border-radius:9px;display:block">` : LOGO}</button>${mode}</div>
    <div class="tabs">${myTabs(tabs).map(t => `<button class="tab ${t[0] === active ? 'on' : ''}" onclick="A.go('${t[1]}')">${t[0]}</button>`).join('')}</div>
    <div class="icons">${netPill()}${gear}${bell}${userButtons()}</div>
  </div>${body}</div>`;
}

/* ---------- views ---------- */
/* a new restaurant starts without a menu and tables: say where to begin */
const firstStep = (title, text, need, path, label) => `<div class="card empty" style="padding:28px 18px;margin-top:14px;text-align:center"><h2 style="font-size:16px;font-weight:600;color:var(--ink,#03060E)">${title}</h2><p style="margin:6px 0 ${can(need) ? 14 : 0}px">${can(need) ? text : 'The owner or a manager adds them.'}</p>${can(need) ? `<button class="btn" onclick="A.go('${path}')">${label}</button>` : ''}</div>`;
function vTables() {
  const floors = [...new Set(ST.tables.map(t => t.floor))];
  const lounges = bkLounges(); // only those booked today
  if (FLOOR !== ALL_FLOORS && !floors.includes(FLOOR) && !(FLOOR === BK_LOUNGES && lounges)) FLOOR = floors[0];
  const all = FLOOR === ALL_FLOORS;
  const shown = all || FLOOR === BK_LOUNGES ? ST.tables : ST.tables.filter(t => t.floor === FLOOR);
  const cnt = { free: 0, cooking: 0, ready: 0, served: 0, bill: 0 };
  shown.forEach(t => cnt[t.status] = (cnt[t.status] || 0) + 1);
  const legend = [['Free', cnt.free || 0, 'transparent', true], ['Cooking', cnt.cooking || 0, '#744CFF'], ['Ready', cnt.ready || 0, '#E39B00'], ['Served', cnt.served || 0, '#0E9F5D'], ['Bill asked', cnt.bill || 0, '#FF4B24']];
  const card = t => {
    if (t.status === 'free') return bkKept(t) || `<button class="tc free" onclick="${bkTap(t) || `A.startOrder('${t.id}')`}">
      <div class="top"><span class="tname">${esc(t.name)}</span><span class="st" style="background:#fff">${t.seats} seats</span></div>${bkNote(t)}
      <div class="plus"><i>+</i>Tap to start order</div></button>`;
    const [lb, col] = STC[t.status];
    return `<button class="tc full" style="background:${col};border-color:${col};--tc:${col}" onclick="${bkTap(t) || `A.go('/t/${t.orderId}')`}">
      <div class="top"><span class="tname">${esc(t.name)}</span>${chip(lb, col, true)}</div>
      <div class="meta"><span>${USERS}${t.guests} guests</span><span>${CLOCK}${t.mins} min</span></div>
      <div class="lines">${t.items.map(esc).join('<br>') || '—'}${t.more ? `<br><span class="more">+ ${t.more} more item${t.more > 1 ? 's' : ''}</span>` : ''}</div>${bkNote(t)}
      <div class="tot"><span class="amt"><span class="cur">৳</span>${Math.round(t.total).toLocaleString('en-IN')}</span><span class="mini" style="background:#fff;color:var(--tc)">Open ›</span></div></button>`;
  };
  const grid = (ts, f) => `${bkFloor(f)}<div class="tgrid">${ts.map(card).join('')}</div>`;
  const body = FLOOR === BK_LOUNGES ? lounges : all ? lounges + floors.map(f => {
    const ts = ST.tables.filter(t => t.floor === f), free = ts.filter(t => t.status === 'free' && !RL.lockedBy(ST, t.id)).length;
    return `<section class="floorsec"><div class="floorsec-h"><h2>${esc(f)}</h2><span>${ts.length} table${ts.length === 1 ? '' : 's'} · ${free} free</span></div>${grid(ts, f)}</section>`;
  }).join('') : grid(shown, FLOOR);
  return shell('Tables', POS_TABS, `
  <div class="head"><h1>Choose a table</h1><span class="headacts">${can('book.edit') && ST.tables.length ? '<button class="btn light" onclick="A.bkAdd(\'T\')">Book a table</button>' : ''}<button class="btn" onclick="A.takeaway()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Takeaway order</button></span></div>
  <div class="floors">
    <div class="fl">${[ALL_FLOORS, ...floors, ...(lounges ? [BK_LOUNGES] : [])].map(f => `<button class="pill ${f === FLOOR ? 'on' : ''}" data-floor="${esc(f)}" onclick="A.floor(this.dataset.floor)">${f === ALL_FLOORS ? 'All' : f === BK_LOUNGES ? 'Lounges' : esc(f)}</button>`).join('')}</div>
    <div class="legend">${legend.map(([n, v, c, dash]) => `<span style="display:inline-flex;gap:5px;align-items:center"><b style="background:${c};${dash ? 'border:1.5px dashed #a3a3ab;width:8px;height:8px' : ''}"></b>${n} ${v}</span>`).join('')}</div>
  </div>
  ${ST.tables.length ? body : lounges + firstStep('No tables yet', 'Add a floor with tables first. Takeaway orders already work without them.', 'settings.edit', '/admin/settings', 'Add tables')}`);
}

function vOrder() {
  const o = ST.orders.find(x => VIEW.name === 'booking' ? x.bookingId === VIEW.id : x.id === VIEW.id);
  if (!o && VIEW.name === 'booking') return bkClosed();
  if (!o) return shell('Tables', POS_TABS, `<div class="head"><h1>Order closed</h1></div><p class="muted" style="margin-top:16px;font-size:13px">This order was paid or removed.</p><div style="margin-top:14px"><button class="btn" onclick="A.go('/tables')">← All tables</button></div>`);
  const tkLbl = ST.settings.tkLabel || 'Takeaway';
  const tname = o.takeaway ? `${tkLbl}${o.token ? ' · ' + o.token + ' #' + o.no : ''}` : placeName(o), bk = !!o.bookingId;
  const title = tname + ' <span class="st" style="vertical-align:3px">' + (o.status === 'open' ? 'New order' : chip('', '').replace('', '')) + '</span>';
  const [lb, col] = o.status === 'open' ? ['New', '#8A8D96'] : STC[o.status];
  const sent = o.items.filter(i => i.sentAt), pend = o.items.filter(i => !i.sentAt);
  if (CAT !== 'All' && !ST.cats.some(c => c[0] === CAT)) { CAT = 'All'; SUB = 'All'; } // its category was deleted
  const catPill = c => {
    const on = c === CAT ? 'on' : '', col = c === 'All' ? null : catColor(c);
    const look = on && col ? ` style="background:${col};border-color:${col};color:${inkOn(col)}"` : '';
    return `<button class="pill ${on}"${look} data-cat="${esc(c)}" onclick="A.cat(this.dataset.cat)">${col && !on ? `<b class="cdot" style="background:${col}"></b>` : ''}${esc(c)}</button>`;
  };
  const q = (MQ || '').trim().toLowerCase();
  const catItems = ST.menu.filter(m => m.available !== false && (CAT === 'All' || m.cat === CAT));
  const subs = q ? [] : (CAT === 'All' ? [] : [...new Set(catItems.map(m => m.sub || 'Other'))]);
  const items = byCats(q
    ? ST.menu.filter(m => m.available !== false && (m.name.toLowerCase().includes(q) || (m.bn || '').includes(q) || (m.sub || '').toLowerCase().includes(q)))
    : catItems.filter(m => SUB === 'All' || (SUB === 'Other' ? !m.sub : m.sub === SUB)));
  const inOrder = {}; o.items.forEach(i => inOrder[i.menuId] = (inOrder[i.menuId] || 0) + i.qty);
  const wAll = [o.waiter, ...(o.waiters || [])].filter(Boolean), takes = mayTake(o);
  return shell(bk ? 'Bookings' : 'Tables', POS_TABS, `
  <div class="head"><div style="display:flex;align-items:baseline;flex-wrap:wrap"><h1>${esc(tname)}</h1><span class="sub">${bk ? bkSub(o) + (wAll.length ? ' · Waiters: ' + esc(wAll.join(', ')) : '') : o.takeaway ? `Order #${o.no} · ${wAll.length ? 'Waiters: ' + esc(wAll.join(', ')) + ' · placed ' : 'placed '}${minsAgo(o.createdAt)} min` : `Order #${o.no} · ${o.guests} guests · ${wAll.length ? 'Waiters: ' + esc(wAll.join(', ')) + ' · seated ' : 'seated '}${minsAgo(o.createdAt)} min`}${o.paidEarly ? ' · <b style="color:var(--green)">Paid early ✓</b>' : ''}</span>
    ${!o.takeaway && !bk ? `<span class="stepper" style="margin-left:14px">${USERS}<button onclick="A.guests('${o.id}',-1)">−</button><b>${o.guests}</b><button onclick="A.guests('${o.id}',1)">+</button></span>` : ''}</div>
    <div class="fl">${bk && o.waiting ? bkChip(o) : chip(lb, col)}${pickChip(o)}${bk && mayOpen('bookings') ? `<button class="btn light" onclick="A.go('/bookings')">← All bookings</button>` : `<button class="btn light" onclick="A.go('${o.takeaway ? '/takeaway' : '/tables'}')">← ${o.takeaway ? esc(ST.settings.tkLabel || 'Takeaway') : 'All tables'}</button>`}</div></div>
  ${bk ? bkInfo(o) : ''}
  ${o.takeaway && mayAct(o) ? `<div class="tkbar"><input id="tk-name" placeholder="Customer name (optional)" value="${esc(o.customerName || '')}">
    <input id="tk-phone" placeholder="Phone (optional)" value="${esc(o.customerPhone || '')}">
    <input id="tk-time" type="time" title="Pickup time" value="${o.pickupAt ? new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}">
    <button class="btn light" onclick="A.tkSave('${o.id}')">Save</button></div>` : ''}
  <div class="ogrid ${takes ? '' : 'solo'}">
    ${takes ? `<div data-sc>
      <div class="cats">${['All', ...ST.cats.map(c => c[0])].map(catPill).join('')}</div>
      <div class="msearch"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="m-q" placeholder="Search the menu — name, Bangla name or subcategory" value="${esc(MQ)}" oninput="A.mSearch(this.value)">${MQ ? `<button class="clear" onclick="A.mSearch('')">✕</button>` : ''}</div>
      ${subs.length ? `<div class="subcats"><button class="pill ${SUB === 'All' ? 'on' : ''}" onclick="A.sub('All')">All ${esc(CAT)}</button>
      ${subs.map(sc => `<button class="pill ${SUB === sc ? 'on' : ''}" onclick="A.sub('${esc(sc)}')">${esc(sc)}</button>`).join('')}</div>` : ''}
      ${ST.menu.length ? '' : firstStep('The menu is empty', 'Add your dishes and prices first.', 'menu.edit', '/admin/menu', 'Go to Menu')}
      <div class="menu">${items.map(m => `<button class="mi ${inOrder[m.id] ? 'in' : ''}" style="--cc:${catColor(m.cat)}" onclick="A.addItem('${o.id}','${m.id}')">
        <div class="tag"><b style="background:${catColor(m.cat)}"></b>${esc(m.cat)}${m.sub ? ' › ' + esc(m.sub) : ''}${m.station === 'barista' ? '<span class="optsig">☕ Cafe</span>' : ''}${(m.opts || []).length ? `<span class="optsig">◦ ${m.opts.reduce((t, g) => t + g.c.length, 0)} options</span>` : ''}</div>
        <div class="n">${esc(m.name)}</div>${m.bn ? `<div class="bn">${esc(m.bn)}</div>` : ''}${m.desc ? `<div class="d">${esc(m.desc)}</div>` : ''}
        <div class="pr"><span><span class="cur">৳</span>${m.price}</span><span class="add">${inOrder[m.id] ? inOrder[m.id] + '×' : '+'}</span></div></button>`).join('')}</div>
    </div>` : ''}
    <div class="rcol">
    <div class="card ticket" data-sc>
      <div class="ch"><span>${o.takeaway ? esc(o.token ? o.token + ' #' + o.no : '#' + o.no) + ' · parcel' : o.waiting ? 'Food for this booking' : 'Order #' + o.no}</span>${o.waiting ? '' : chip(lb, col)}</div>${bk ? bkPlace(o) : ''}
      ${sent.length ? `<div class="sec"><span>Sent to kitchen${o.sentAt ? ' · ' + new Date(o.sentAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}</span><span>🔒</span></div>
      ${sent.map(i => `<div class="row"><span class="q">${i.qty}×</span><span>${esc(i.name)}${barTag(i)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : ''}</span><span><span class="cur">৳</span>${(i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty}</span></div>`).join('')}` : ''}
      ${pend.length || takes ? `<div class="sec" style="color:var(--purple)"><span>${sent.length ? 'Add-on · not sent yet' : 'New items'}</span><span>${pend.length} item${pend.length !== 1 ? 's' : ''}</span></div>` : ''}
      ${!pend.length && !takes ? '' : pend.length ? `<div class="new">${pend.map(i => `<div class="row">
        <span>${esc(i.name)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : `<button class="nchip" onclick="A.noteModal('${o.id}','${i.id}')">＋ note</button>`}</span>
        <span class="stepper"><button onclick="A.qty('${o.id}','${i.id}',${i.qty - 1})">−</button>${bk ? `<button class="many" title="Type a number" onclick="A.bkMany('${o.id}','${i.id}')">${i.qty}</button>` : `<b>${i.qty}</b>`}<button onclick="A.qty('${o.id}','${i.id}',${i.qty + 1})">+</button></span>
        <span style="text-align:right"><span class="cur">৳</span>${(i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty} <button class="del" title="Remove" aria-label="Remove ${esc(i.name)}" onclick="A.rmItem('${o.id}','${i.id}')">✕</button></span></div>`).join('')}</div>`
      : `<div class="empty">${o.waiting ? 'Tap dishes to choose the food now. It waits here until the day.' : 'Tap menu items on the left to add them. Sent items are locked — add-ons go in this section.'}</div>`}${bk && pend.length ? bkAuto(o) : ''}
      <div class="sum">${sumHTML(o, { parcel: `<div><span>Parcel packing</span><span>${fmt(o.parcel || 0)} <button class="mini" title="Edit flat packing charge" onclick="A.parcelModal('${o.id}')">✎</button></span></div>` })}</div>
      ${o.paidEarly ? `<div class="tkpaid">Paid early ✓ ${fmt(o.paidAmt)} (${esc(o.method)})${o.change ? ' · <span style="color:var(--red)">return −' + fmt(o.change) + '</span>' : ''}</div>` : ''}
      <div class="acts">
        ${o.takeaway && ST.settings.tkPayFirst && o.status === 'open' && !o.paidEarly
          ? `<button class="btn" ${o.items.length ? '' : 'disabled'} onclick="A.payFirst('${o.id}')">Pay &amp; print token</button>`
          : `<button class="btn" ${pend.length && !o.paidEarly ? '' : 'disabled'} onclick="A.send('${o.id}')">${o.paidEarly ? 'Sent to kitchen ✓' : 'Send to kitchen'}</button>`}
        ${o.paidEarly && o.status === 'ready' ? `<button class="btn purple" onclick="A.collect('${o.id}')">Collect &amp; close</button>` : ''}
        ${o.waiting ? `<button class="btn light" onclick="A.bkAdv('${o.bookingId}')">Advance</button>` : `<button class="btn light" ${o.items.length || (bk && (o.total || o.adv)) ? '' : 'disabled'} onclick="A.billModal('${o.id}')">Bill</button>`}
        <button class="btn light print" ${o.items.length || (bk && o.total) ? '' : 'disabled'} title="Print bill (58 mm receipt)" onclick="A.printBill('${o.id}')"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button></div>
      ${o.items.some(i => i.sentAt) && o.status !== 'paid' ? `<div class="acts kotrow">
        <button class="btn light print aa" title="Reprint KOT - ALL — food + drinks on one ticket" onclick="A.reprintAll('${o.id}')">ALL</button>
        ${kotLines(o, 'kitchen').length ? `<button class="btn light print kk" title="Reprint kitchen KOT — food only" onclick="A.reprintKOT('${o.id}')"><svg viewBox="0 0 640 640" fill="#000"><path d="M129.1 64C138 64.7 144.6 72.3 144 81.1L132.9 236.6C130.9 264.4 152.9 288 180.8 288L235.3 288C263.2 288 285.2 264.4 283.2 236.6L272 81.1C271.4 72.3 278 64.7 286.9 64C295.8 63.3 303.3 70 304 78.9L315.1 234.3C318.4 280.6 281.7 320 235.3 320L224 320L224 560C224 568.8 216.8 576 208 576C199.2 576 192 568.8 192 560L192 320L180.7 320C134.3 320 97.6 280.6 100.9 234.3L112 78.9C112.7 70 120.3 63.4 129.1 64zM184.8 64C193.6 64.4 200.4 72 200 80.8L192 240.8C191.6 249.6 184 256.4 175.2 256C166.4 255.6 159.6 248 160 239.2L168 79.2C168.5 70.4 176 63.6 184.8 64zM231.2 64C240 63.6 247.5 70.4 248 79.2L256 239.2C256.4 248 249.6 255.5 240.8 256C232 256.5 224.5 249.6 224 240.8L216 80.8C215.6 72 222.4 64.5 231.2 64zM384 200C384 124.9 444.9 64 520 64L528 64C536.8 64 544 71.2 544 80L544 560C544 568.8 536.8 576 528 576C519.2 576 512 568.8 512 560L512 416L448 416C412.7 416 384 387.3 384 352L384 200zM512 384L512 96.3C458.3 100.4 416 145.3 416 200L416 352C416 369.7 430.3 384 448 384L512 384z"/></svg></button>` : ''}
        ${kotLines(o, 'barista').length ? `<button class="btn light print cc" title="Reprint cafe KOT — drinks only" onclick="A.reprintCafe('${o.id}')"><svg viewBox="0 0 640 640" fill="#000"><path d="M432 128L448 128L448 368C448 403.3 419.3 432 384 432L192 432C156.7 432 128 403.3 128 368L128 128L432 128zM480 288L480 128L496 128C540.2 128 576 163.8 576 208C576 252.2 540.2 288 496 288L480 288zM480 368L480 320L496 320C557.9 320 608 269.9 608 208C608 146.1 557.9 96 496 96L128 96C110.3 96 96 110.3 96 128L96 368C96 421 139 464 192 464L384 464C437 464 480 421 480 368zM80 544C71.2 544 64 551.2 64 560C64 568.8 71.2 576 80 576L496 576C504.8 576 512 568.8 512 560C512 551.2 504.8 544 496 544L80 544z"/></svg></button>` : ''}
      </div>` : ''}
    </div>
    ${!o.takeaway ? `<div class="wbox"><div class="wb-h">Handled by</div>
      <div class="wb-chips">${wAll.length ? wAll.map((w, i) => `<span class="wb-chip">${esc(w)}<button title="Remove" aria-label="Remove ${esc(w)}" onclick="A.waiterRm('${o.id}',${i})">✕</button></span>`).join('') : (WADD ? '' : `<span class="wb-none">No waiter yet</span>`)}
        ${WADD ? `<span class="wb-add wwrap"><input id="wb-new" class="waiter-input" data-oid="${esc(o.id)}" data-add="1" placeholder="Name — suggestions from Staff call names" oninput="A.waiterSuggest(this)" onkeydown="if(event.key==='Enter'){event.preventDefault();A.waiterAdd('${o.id}')}"><div class="wdd"></div><button class="mini" onclick="A.waiterAdd('${o.id}')">Add</button><button class="wb-x" title="Cancel" onclick="A.waiterAddClose()">✕</button></span>`
          : `<button class="wb-plus" onclick="A.waiterAddOpen()">＋ Add waiter</button>`}
      </div></div>` : ''}
    </div>
  </div>`);
}

let KT_SEEN = null;
/* board cards render per-send BATCHES: newest cooking batch flows under the older one (divider "new");
   once cooked/served, batches sort cooked/served first with "cooked earlier" / "served earlier" dividers */
function ktier(st) { return st === 'cooking' ? 0 : st === 'cooked' ? 1 : 2; }
function kbatchSt(gs, bt) { const ls = gs.filter(g => g.bt === bt); return ls.some(g => g.st === 'served') ? 'served' : ls.some(g => g.st === 'cooked') ? 'cooked' : 'cooking'; }
function kline(g) {
  const main = `${g.qty}× ${esc(g.name)}${(g.sel || []).map(x => ` <span class="selchip">${esc(x.l)}</span>`).join('')}${g.note ? `<span class="note">· ${esc(g.note)}</span>` : ''}`;
  return `${g.st === 'served' ? `<span class="kstrike">${main}</span>` : main}${g.st === 'cooked' ? ' <span class="ktag kc">cooked</span>' : g.st === 'served' ? ' <span class="ktag ks">served</span>' : ''}`;
}
function kbatchHTML(o, station, keep) {
  const gs = kotGroups(o, station).filter(g => keep(g.st));
  if (!gs.length) return '';
  const tag = g => g.st === 'cooked' ? ' <span class="ktag kc">cooked</span>' : g.st === 'served' ? ' <span class="ktag ks">served</span>' : '';
  /* cafe cards show the drink lines flat — a combo's food parent name never appears on the cafe board */
  const line = g => (station === 'barista' && (g.children || []).length)
    ? g.children.map(c => `${g.st === 'served' ? `<span class="kstrike">${(c.qty || 1) * g.qty}× ${esc(c.name)}</span>` : `${(c.qty || 1) * g.qty}× ${esc(c.name)}`}${tag(g)}`).join('<br>')
    : kline(g) + (g.children || []).map(c => `<div class="kid${g.st === 'served' ? ' kstrike' : ''}">${c.qty || 1}× ${esc(c.name)}</div>`).join('');
  const bts = [...new Set(gs.map(g => g.bt))].sort((a, b) => { const ta = ktier(kbatchSt(gs, a)), tb = ktier(kbatchSt(gs, b)); return ta !== tb ? ta - tb : (ta === 0 ? a - b : b - a); });
  return bts.map((bt, bi) => {
    const lines = gs.filter(g => g.bt === bt);
    const html = `<div class="ki">${lines.map(line).join('<br>')}</div>`;
    if (bi === 0) return html;
    const st = kbatchSt(gs, bt);
    return `<div class="kdiv"><span class="${st === 'cooking' ? 'new' : 'old'}">${st === 'cooking' ? 'new' : st === 'cooked' ? 'cooked earlier' : 'served earlier'}</span></div>` + html;
  }).join('');
}
function vKitchen() {
  const kg = o => kotGroups(o, 'kitchen');
  const act = ST.orders.filter(o => o.status !== 'paid' && kotLines(o, 'kitchen').length);
  const cooking = act.filter(o => kg(o).some(g => g.st === 'cooking')), ready = act.filter(o => kg(o).some(g => g.st === 'cooked'));
  const unsent = ST.orders.filter(o => o.status !== 'paid' && !o.waiting && o.items.some(i => !i.sentAt)); // food of a booking waits for its day, see bkComing
  const isNew = id => KT_SEEN && !KT_SEEN.includes(id);
  const card = (o, mode) => `<div class="kcard ${mode === 'ready' ? 'ready' : ''} ${mode === 'cooking' && isNew(o.id) ? 'pop' : ''}"><span class="bar"></span>
    <div class="kh"><span>${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : esc(placeName(o)) + ' · ' + noOf(o) + bkWho(o)}</span><span class="muted" style="font-size:10.5px;font-weight:400">${minsAgo(o.sentAt || o.createdAt)} min</span></div>
    ${o.takeaway && o.pickupAt ? `<div style="margin:-4px 0 6px">${pickChip(o)}</div>` : ''}
    ${kbatchHTML(o, 'kitchen', mode === 'cooking' ? (st => true) : (st => st !== 'cooking'))}
    ${o.baristaDoneAt ? '' : kotLines(o, 'barista').length ? `<div class="kibar">☕ Cafe: ${kotLines(o, 'barista').map(i => i.qty + '× ' + esc(i.name)).join(', ')}${o.baristaDoneAt ? ' ✓' : ' · pending'}</div>` : ''}
    ${mode === 'cooking' ? `<button class="btn kbtn" onclick="A.ready('${o.id}')">Mark ready</button>` : o.takeaway && o.paidEarly ? `<button class="btn purple kbtn" onclick="A.collect('${o.id}')">✓ Collected · close</button>` : `<button class="btn purple kbtn" onclick="A.served('${o.id}')">✓ ${o.takeaway ? 'Collected' : 'Served'}</button>`}</div>`;
  return shell('Kitchen', POS_TABS, `
  <div class="head"><h1>Kitchen board</h1><span class="sub">Food only — drinks live on the Cafe board (separate)</span></div>
  ${unsent.length && mayOpen('order') ? `<div class="waitbar">⏳ ${unsent.map(o => `<button class="pill" onclick="A.go('/t/${o.id}')">${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}` : esc(placeName(o))} · ${o.items.filter(i => !i.sentAt).length} item${o.items.filter(i => !i.sentAt).length > 1 ? 's' : ''} not sent</button>`).join('')}</div>` : ''}
  <div class="kgrid"><div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:var(--purple);display:inline-block"></b>Cooking · ${cooking.length}</h2>${cooking.map(o => card(o, 'cooking')).join('') || '<div class="empty">Nothing cooking right now.</div>'}</div>
  <div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:#E39B00;display:inline-block"></b>Ready · ${ready.length}</h2>${ready.map(o => card(o, 'ready')).join('') || '<div class="empty">No food waiting.</div>'}</div></div>${bkComing('kitchen')}`);
  KT_SEEN = act.map(o => o.id);
}

function vBarista() {
  /* cafe board is a separate entity: its columns follow the DRINKS (baristaDoneAt), not the order/kitchen status */
  const cg = o => kotGroups(o, 'barista');
  const act = ST.orders.filter(o => o.status !== 'paid' && kotLines(o, 'barista').length);
  const cooking = act.filter(o => cg(o).some(g => g.st === 'cooking')), ready = act.filter(o => cg(o).some(g => g.st === 'cooked'));
  const isNew = id => KT_SEEN && !KT_SEEN.includes(id);
  const card = (o, mode) => `<div class="kcard ${mode === 'ready' ? 'ready' : ''} ${mode === 'cooking' && isNew(o.id) ? 'pop' : ''}"><span class="bar" style="background:#0E9F5D"></span>
    <div class="kh"><span>☕ ${o.takeaway ? `${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : esc(placeName(o)) + ' · ' + noOf(o) + bkWho(o)}</span><span class="muted" style="font-size:10.5px;font-weight:400">${minsAgo(o.sentAt || o.createdAt)} min</span></div>
    ${kbatchHTML(o, 'barista', mode === 'cooking' ? (st => true) : (st => st !== 'cooking'))}
    ${mode === 'cooking' ? `<button class="btn kbtn" onclick="A.baristaReady('${o.id}')">Mark ready</button>`
      : o.takeaway && o.paidEarly ? `<button class="btn purple kbtn" onclick="A.collect('${o.id}')">✓ Collected · close</button>`
      : `<button class="btn purple kbtn" onclick="A.baristaServed('${o.id}')">✓ Served</button>`}</div>`;
  return shell('Cafe', POS_TABS, `
  <div class="head"><h1>☕ Cafe board</h1><span class="sub">Drinks &amp; juices route here — kitchen gets only food</span></div>
  <div class="kgrid"><div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:var(--purple);display:inline-block"></b>Preparing · ${cooking.length}</h2>${cooking.map(o => card(o, 'cooking')).join('') || '<div class="empty">No drinks waiting.</div>'}</div>
  <div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:#E39B00;display:inline-block"></b>Ready to serve · ${ready.length}</h2>${ready.map(o => card(o, 'ready')).join('') || '<div class="empty">No drinks waiting.</div>'}</div></div>${bkComing('barista')}`);
}

function vOrders() {
  const act = ST.orders.filter(o => o.status !== 'paid' && !(o.waiting && !o.items.some(i => i.sentAt))).sort((a, b) => b.createdAt - a.createdAt);
  const f = (OQ || '').trim().toLowerCase();
  const actF = f ? act.filter(o => [o.token, '#' + o.no, o.token && o.token + ' #' + o.no, o.customerName, o.customerPhone, o.bookNo && 'B-' + o.bookNo, o.waiter, ...(o.waiters || []), o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name, o.status].filter(Boolean).some(s => String(s).toLowerCase().includes(f))) : act;
  return shell('Orders', POS_TABS, `
  <div class="head"><h1>Open orders</h1><span class="sub">${actF.length} of ${act.length} active</span></div>
  <div class="searchrow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="ord-q" placeholder="Search orders — table, token, order no, waiter, customer or status" value="${esc(OQ)}" oninput="A.oSearch(this.value)">${OQ ? `<button class="clear" onclick="A.oSearch('')">✕</button>` : ''}</div>
  <div class="list">${actF.map(o => {
    const [lb, col] = o.status === 'open' ? ['New', '#8A8D96'] : STC[o.status];
    return `<button class="lrow" onclick="A.go('/t/${o.id}')"><div><div class="t1">${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : esc(placeName(o)) + ' · ' + noOf(o) + bkWho(o)}</div>
    <div class="t2">${o.items.length} items · ${fmt(o.total)} · ${minsAgo(o.createdAt)} min</div></div>${chip(lb, col)}</button>`;
  }).join('') || '<div class="empty">No open orders.</div>'}</div>`);
}

function vBills() {
  const q = BILLQ.trim().toLowerCase();
  const list = q ? ST.todayPaid.filter(b => String(b.no).includes(q) || (b.table || '').toLowerCase().includes(q) || (b.method || '').toLowerCase().includes(q) || String(b.total).includes(q) || (b.token || '').toLowerCase().includes(q) || (b.customerName || '').toLowerCase().includes(q) || (b.customerPhone || '').includes(q)) : ST.todayPaid;
  const rows = list.map(b => {
    const name = [`Bill #${b.no}`, b.table, b.customerName].filter(Boolean).join(' · ');
    const paidAt = new Date(b.paidAt);
    const paidLabel = paidAt.toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
    const method = b.method || '—';
    const methodColor = { Cash: '#12B76A', bKash: '#E2136E', Nagad: '#F6921E', Card: '#2E90FA' }[b.method] || '#8A8D96';
    return `<div class="lrow bill-row">
      <div class="bill-identity"><div class="t1" title="${esc(name)}">${esc(name)}</div></div>
      <time class="bill-time" datetime="${esc(paidAt.toISOString())}" title="${esc(paidLabel)}">${esc(paidLabel)}</time>
      <span class="cp bill-method" title="${esc(method)}"><b style="background:${methodColor}"></b>${esc(method)}</span>
      <div class="bill-total">${fmt(b.total)}${b.adv > 0 ? `<small>${fmt(b.adv)} in advance</small>` : ''}</div>
      <button type="button" class="pmini bill-print" title="Print receipt" aria-label="Print receipt for bill #${esc(b.no)}" onclick="A.printBill('${b.id}')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button></div>`;
  }).join('');
  return shell('Bills', POS_TABS, `
  <div class="head"><h1>Today's bills</h1><span class="sub">${ST.todayPaid.length} bills · collected ${fmt(ST.todayTotal)}${ST.todayAdv ? `, of which ${fmtS(ST.todayAdv)} advances` : ''}</span></div>
  <div class="searchrow"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="bill-q" placeholder="Search bill no, table, method, amount…" oninput="A.billSearch(this.value)" value="${esc(BILLQ)}">${BILLQ ? '<button onclick="A.billSearch(&quot;&quot;)">✕</button>' : ''}</div>
  <div class="list">${rows || `<div class="empty">${q ? 'No bills match your search.' : 'No bills yet today.'}</div>`}</div>`);
}

/* ---------- admin ---------- */
function vTakeaway() {
  const lbl = ST.settings.tkLabel || 'Takeaway';
  const low = lbl.toLowerCase();
  const all = ST.orders.filter(o => o.takeaway);
  const act = all.filter(o => o.status !== 'paid' && o.status !== 'served');
  const doneUnpaid = all.filter(o => o.status === 'served');
  const donePaid = (ST.todayPaid || []).filter(b => b.takeaway && b.collectedAt);
  const stMap = { open: ['New', 's-open'], cooking: ['Cooking', 's-cooking'], ready: ['Food ready', 's-ready'], bill: ['Bill asked', 's-bill'] };
  const tab = o => {
    const [word, cls] = stMap[o.status] || stMap.open;
    return `<button class="tk-tab ${cls}" onclick="A.go('/t/${o.id}')">
      <span class="tt-tok">${o.token ? o.token + ' <span style="color:var(--muted);font-weight:500;font-size:11px">#' + o.no + '</span>' : '#' + o.no}</span><span class="tt-st">${word}</span>
      <span class="tt-name">${o.customerName ? esc(o.customerName) : (o.customerPhone ? esc(o.customerPhone) : 'Walk-in')}</span>
      <span class="tt-meta">${o.items.length} item${o.items.length !== 1 ? 's' : ''} · ${fmt(o.total)}${o.paidEarly ? ' · paid ✓' : ''}</span>
      ${pickChip(o)}</button>`;
  };
  const doneTab = o => `<button class="tk-tab s-done" onclick="A.go('/t/${o.id}')">
      <span class="tt-tok">${o.token || '#' + o.no}</span><span class="tt-st">Collected</span>
      <span class="tt-name">${o.customerName ? esc(o.customerName) : (o.customerPhone ? esc(o.customerPhone) : 'Walk-in')}</span>
      <span class="tt-meta">${o.items.length} item${o.items.length !== 1 ? 's' : ''} · ${fmt(o.total)}${o.paidEarly ? ' · paid ✓' : ' · not paid'}</span></button>`;
  const paidTab = b => `<button class="tk-tab s-done" onclick="A.tabPaid(${b.no})">
      <span class="tt-tok">${b.token ? b.token + ' <span style="color:var(--muted);font-weight:500;font-size:11px">#' + b.no + '</span>' : 'Bill #' + b.no}</span><span class="tt-st">Collected</span>
      <span class="tt-name">${b.customerName ? esc(b.customerName) : 'Walk-in'}</span>
      <span class="tt-meta">${b.total == null ? 'Paid' : fmt(b.total) + ' · ' + (b.method || 'paid')}</span></button>`;
  const f = (TQ || '').trim().toLowerCase();
  const has = (o, extra) => !f || [o.token, '#' + o.no, o.token && o.token + ' #' + o.no, o.customerName, o.customerPhone, extra].filter(Boolean).some(s => String(s).toLowerCase().includes(f));
  const actF = act.filter(o => has(o)), doneUnpaidF = doneUnpaid.filter(o => has(o)), donePaidF = donePaid.filter(b => !f || [b.token, '#' + b.no, b.token && b.token + ' #' + b.no, b.customerName, b.customerPhone].filter(Boolean).some(s => String(s).toLowerCase().includes(f)));
  return shell(lbl, POS_TABS, `
  <div class="head"><h1>${esc(lbl)} counter</h1><button class="btn" onclick="A.takeaway()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New ${esc(low)} order</button></div>
  <div class="searchrow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="tk-q" placeholder="Search orders — token, order no, customer name or phone" value="${esc(TQ)}" oninput="A.tkSearch(this.value)">${TQ ? `<button class="clear" onclick="A.tkSearch('')">✕</button>` : ''}</div>
  <div class="tk-sec"><div class="sec-h">On the counter · ${actF.length}</div>
    <div class="tk-tabs">${actF.map(tab).join('') || `<p class="muted" style="font-size:12.5px;margin:0">${f ? 'No matching orders.' : `No open ${esc(low)} orders — tap “New ${esc(low)} order” to start one. Tabs turn yellow when the kitchen marks food ready, green when it's collected.`}</p>`}</div></div>
  <div class="tk-sec"><div class="sec-h">Collected today · ${doneUnpaidF.length + donePaidF.length}</div>
    <div class="tk-tabs">${[...doneUnpaidF.map(doneTab), ...donePaidF.map(paidTab)].join('') || `<p class="muted" style="font-size:12.5px;margin:0">${f ? 'No matching collected orders.' : 'Nothing collected yet today.'}</p>`}</div></div>
  `, false);
}

function vDash() {
  if (!SUM) return shell('Dashboard', ADMIN_TABS, `<div class="head"><h1>Good day, ${esc(ST.me.name.split(' ')[0])}!</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const s = SUM;
  const drawer = s.drawer != null ? s.drawer : (s.byMethod.Cash || 0) - s.cashExpToday;
  const dayLbl = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
  const h = +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }).format(new Date());
  const greet = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  const ents = Object.entries(s.cuisine).sort((a, b) => b[1] - a[1]);
  const top3 = ents.slice(0, 3);
  const max = top3.length ? top3[0][1] : 1;
  const yEnts = Object.entries(s.yCuisine || {});
  let bub = null;
  top3.forEach(([c, v], idx) => { const yv = (yEnts.find(x => x[0] === c) || [0, 0])[1]; if (yv > 0) { const d = Math.round((v - yv) / yv * 100); if (d > 0 && (!bub || d > bub.d)) bub = { d, idx }; } });
  const heights = [76, 59, 50];
  const mk = s.month.key, mkLbl = new Date(mk + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'Asia/Dhaka' });
  const spend = Object.entries(s.month.byCat || {}).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).map(([c, v]) => [c, v, expColor(c)]);
  const segs = spend.length > 3 ? [...spend.slice(0, 2), ['Everything else', spend.slice(2).reduce((t, x) => t + x[1], 0), '#C3C6CF']] : spend;
  const bt = segs.reduce((t, x) => t + x[1], 0) || 1;
  const arc = (a1, a2, col) => { const cx = 151, cy = 128, r = 92, P = (a) => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)]; const [x1, y1] = P(a1), [x2, y2] = P(a2); return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${col}" stroke-width="13" stroke-linecap="round"/>`; };
  let a = -220, gap = 9; const arcsSvg = segs.length ? segs.map(([, v, col]) => { const a2 = a + v / bt * (260 - gap * (segs.length - 1)); const sgm = arc(a, a2, col); a = a2 + gap; return sgm; }).join('') : arc(-220, 40, '#ECEEF2');
  const pts = s.sales30.map((d, i) => [i / 29 * 288 + 8, 70 - (d.total - Math.min(...s.sales30.map(x => x.total))) / ((Math.max(...s.sales30.map(x => x.total)) - Math.min(...s.sales30.map(x => x.total))) || 1) * 62]);
  const smooth = p => { let d = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`; for (let i = 0; i < p.length - 1; i++) { const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)]; d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`; } return d; };
  const last = pts[pts.length - 1];
  const diff = s.yTotal ? Math.round((s.collected - s.yTotal) / s.yTotal * 100) : null;
  const spark = col => `<svg viewBox="0 0 304 80" preserveAspectRatio="none" style="position:absolute;right:0;bottom:64px;width:100%;height:86px">
    <path d="${smooth(pts)}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <line x1="${last[0].toFixed(1)}" y1="0" x2="${last[0].toFixed(1)}" y2="80" stroke="${col}" opacity=".35" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.2" fill="${col}" stroke="#fff" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>
    <span class="tip" style="right:6px;bottom:118px">${fmtD(s.day)}</span>`;
  return shell('Dashboard', ADMIN_TABS, `
  <div class="head"><h1>Good ${greet}, ${esc(ST.me.name.split(' ')[0])}!</h1><button class="btn" onclick="A.expModal()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add expense</button></div>
  <div class="floors"><div class="fl"><span class="pill">${dayLbl} · today</span></div><div class="legend" style="color:var(--muted)">${esc(ST.settings.name)}</div></div>
  <div class="dgrid">
    <div class="card" style="grid-row:span 2">
      <div class="ch"><span>Cash &amp; payments</span><button class="mini" onclick="A.go('/bills')">Bills ›</button></div>
      <div class="paycard">
        <div class="pc-name">${esc(ST.settings.name)}</div>
        <div class="pc-date">${fmtD(s.day)}</div>
        <div class="pc-lbl">CASH IN DRAWER · AFTER STORED</div>
        <div class="pc-amt" ${drawer < 0 ? 'style="color:#FFB4A2"' : ''}><span class="cur">৳</span>${drawer.toLocaleString('en-IN')}</div>
        <div class="pc-cap">opening + cash sales − cash expenses − cash out − stored</div>
        <div class="pc-foot"><span>Avg bill ${fmt(s.avgBill)}</span><span><b>${s.bills}</b> bills</span></div>
      </div>
      ${s.tk ? `<div class="kv"><span>${esc(ST.settings.tkLabel || 'Takeaway')} today</span><span>${s.tk.tkN} bills · ${fmt(s.tk.tkTotal)}</span></div>
      <div class="kv s"><span>Dine-in today</span><span>${s.tk.dineN} bills · ${fmt(s.tk.dineTotal)}</span></div>` : ''}
      ${s.bk && s.bk.n ? `<div class="kv hl"><span><b style="color:var(--purple)">Bookings today</b></span><span>${s.bk.n} booking${s.bk.n === 1 ? '' : 's'} · <b style="color:var(--purple)">${fmt(s.bk.total)}</b></span></div>
      <div class="kv s"><span>Advances received today</span><span>+${fmt(s.bk.adv)}</span></div>
      <div class="kv s"><span>Final booking bills paid today</span><span>+${fmt(s.bk.finals)}</span></div>
      ${s.bk.back ? `<div class="kv s"><span style="color:var(--red)">Given back / refunds today</span><span style="color:var(--red)">−${fmt(Math.abs(s.bk.back))}</span></div>` : ''}` : ''}
      <div class="kv total"><span>Collected today</span><span>${fmt(s.collected)}</span></div>
      <div class="kv"><span>▾ Cash</span><span>${fmt(s.byMethod.Cash || 0)}</span></div>
      <div class="kv"><span>▾ bKash / Bangla QR</span><span>${fmt((s.byMethod.bKash || 0) + (s.byMethod.Nagad || 0))}</span></div>
      <div class="kv s"><span>bKash</span><span>${fmt(s.byMethod.bKash || 0)}</span></div>
      <div class="kv s"><span>Nagad</span><span>${fmt(s.byMethod.Nagad || 0)}</span></div>
      <div class="kv"><span>▾ Card</span><span>${fmt(s.byMethod.Card || 0)}</span></div>
      ${s.byMethod.Bank ? `<div class="kv"><span>▾ Bank</span><span>${fmtS(s.byMethod.Bank)}</span></div>` : ''}
      ${s.storedTotal ? `<div class="kv s"><span>📦 Stored with people (2nd hand)</span><span>${fmt(s.storedTotal)}</span></div>` : ''}
      ${s.dueTotal ? `<div class="kv s"><span>⏳ Due expenses (unpaid)</span><span>${fmt(s.dueTotal)}</span></div>` : ''}
      <div class="kv b"><span class="muted">Top sellers today</span><span class="muted">Sold</span></div>
      ${s.top.map((t, i) => `<div class="kv"><span>${i + 1}. ${esc(t.name)}</span><span>${t.qty}</span></div>`).join('') || '<div class="kv s"><span>No sales yet today</span></div>'}
    </div>
    <div class="card">
      <div class="ch"><span>Sales by cuisine</span><button class="mini mini-b" onclick="A.go('/admin/sales')">View details ›</button></div>
      <div class="inner">
        <div style="display:flex;align-items:center;gap:9px"><div class="big"><span class="cur">৳</span>${Math.round(s.collected / 1000)}k</div><div class="muted" style="font-size:10px;line-height:13px">Sales<br>today</div></div>
        <div class="cols">${top3.map(([c, v], i) => `<div class="col">৳${Math.round(v).toLocaleString('en-IN')}<small>${esc(c)}</small>
          <div class="b" style="height:${heights[i]}px;background:${i === 0 ? '#080808' : i === 1 ? 'var(--purple)' : 'repeating-linear-gradient(135deg,#fff 0 4px,#ECEEF2 4px 6px)'}"></div>
          ${bub && bub.idx === i ? `<span style="position:absolute;left:50%;bottom:${heights[i] - 12}px;transform:translateX(-50%);width:30px;height:30px;border-radius:50%;background:var(--purple);border:2px solid #fff;color:#fff;font-size:8.5px;display:grid;place-items:center">+${bub.d}%</span>` : ''}</div>`).join('')}</div>
      </div>
      <div class="muted" style="font-size:9.5px;margin-top:7px;text-align:center">${ents.slice(3).map(([c, v]) => `${esc(c)} ৳${Math.round(v).toLocaleString('en-IN')}`).join(' · ') || '—'}</div>
    </div>
    <div class="card gwrap">
      <svg viewBox="0 0 302 262" style="position:absolute;inset:0;width:100%;height:100%">${arcsSvg}
        <text x="151" y="123" text-anchor="middle" font-size="28" font-weight="350" letter-spacing="-1" fill="#03060E" font-family="inherit"><tspan fill="#A9ACB4">৳</tspan>${s.month.expTotal.toLocaleString('en-IN')}</text>
        <text x="151" y="147" text-anchor="middle" font-size="11" fill="#8A8D96">Spent in ${mkLbl}</text></svg>
      <div class="glegend">${segs.map(([c, , col]) => `<span><b style="background:${col}"></b><i>${esc(c)}</i></span>`).join('') || '<span class="muted">No expenses yet this month</span>'}</div>
    </div>
    <div class="card" style="position:relative;padding-bottom:0;height:250px">
      <div class="ch"><span>Sales today</span><span class="muted" style="font-size:10.5px;font-weight:400">Past 30 days</span></div>
      ${spark('var(--purple)')}
      <div style="position:absolute;left:16px;bottom:52px" class="big"><span class="cur" style="color:var(--ink)">৳</span>${s.collected.toLocaleString('en-IN')}</div>
      <div style="position:absolute;left:16px;bottom:24px" class="up ${diff !== null && diff < 0 ? 'dn' : ''}"><i>${diff !== null && diff < 0 ? '↓' : '↑'}</i><span style="color:${diff !== null && diff < 0 ? 'var(--red)' : 'var(--green)'}">${diff === null ? '—' : Math.abs(diff) + '%'}</span><span class="muted">vs yesterday</span></div>
    </div>
    <div class="card purple" style="position:relative;padding-bottom:0;height:250px">
      <div class="ch"><span>Net profit</span><span style="font-size:10.5px;font-weight:400;opacity:.85">${mkLbl}</span></div>
      ${spark('#fff')}
      <div style="position:absolute;left:16px;bottom:52px" class="big">${fmt(s.month.profit)}</div>
      <div style="position:absolute;left:16px;bottom:24px;font-size:11px;opacity:.9">Sales ${fmt(s.month.salesNet)} − costs ${fmt(s.month.expTotal)}</div>
    </div>
  </div>`, true);
}

const dayNow = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
const fmtMoney = v => '৳' + Math.round(v || 0).toLocaleString('en-IN');
function finLoading(title) {
  return shell(title, ADMIN_TABS, `<div class="fin-page">${finHead(title, 'Loading the latest figures…')}<div class="fin-loading"><div><div class="spin"></div>Loading…</div></div></div>`, true);
}
function finHead(title, subtitle, actions = '') {
  return `<div class="fin-top"><div><h1 class="fin-title">${esc(title)}</h1><div class="fin-subtitle">${esc(subtitle)}</div></div>${actions ? `<div class="fin-actions">${actions}</div>` : ''}</div>`;
}
function finRanges(active, action) {
  return `<div class="fin-ranges" role="group" aria-label="Reporting period">${['day', 'month', 'year', 'custom'].map(r => `<button type="button" class="fin-range ${active === r ? 'on' : ''}" data-range="${r}" onclick="A.${action}('${r}')">${r[0].toUpperCase() + r.slice(1)}</button>`).join('')}</div>`;
}
function finMetric(label, value, note = '', cls = '') {
  return `<div class="fin-metric ${cls}"><div class="fin-metric-label">${esc(label)}</div><div class="fin-metric-value">${value}</div>${note ? `<div class="fin-metric-note">${esc(note)}</div>` : ''}</div>`;
}
function finPeriodNav(label, action) {
  return `<div class="fin-period"><button type="button" class="fin-nav" aria-label="Previous period" onclick="A.${action}(-1)">‹</button><span class="fin-period-label">${esc(label)}</span><button type="button" class="fin-nav" aria-label="Next period" onclick="A.${action}(1)">›</button></div>`;
}
function finDateRange(fromId, toId, from, to, fromAction, toAction) {
  return `<div class="fin-period"><input class="fin-date" id="${fromId}" type="date" value="${esc(from || '')}" onchange="A.${fromAction}(this.value)" aria-label="From date"><span class="fin-date-sep">→</span><input class="fin-date" id="${toId}" type="date" value="${esc(to || '')}" onchange="A.${toAction}(this.value)" aria-label="To date"></div>`;
}
function finSetRange(state, range, base) {
  const today = dayNow(), fallback = typeof base === 'string' && base ? base : today;
  state.range = range;
  if (range === 'day' && !state.date) state.date = fallback.length === 10 ? fallback : today;
  if (range === 'month' && !state.month) state.month = (fallback || today).slice(0, 7);
  if (range === 'year' && !state.year) state.year = (fallback || today).slice(0, 4);
  if (range === 'custom') {
    if (!state.from) state.from = fallback.length === 10 ? fallback : today;
    if (!state.to) state.to = state.from;
  }
}
function finMoveRange(state, direction) {
  if (state.range === 'day') {
    const dt = new Date((state.date || dayNow()) + 'T12:00:00Z');
    dt.setUTCDate(dt.getUTCDate() + direction);
    state.date = dt.toISOString().slice(0, 10);
  } else if (state.range === 'month') {
    const dt = new Date((state.month || dayNow().slice(0, 7)) + '-02T12:00:00Z');
    dt.setUTCMonth(dt.getUTCMonth() + direction);
    state.month = dt.toISOString().slice(0, 7);
  } else if (state.range === 'year') {
    state.year = String(+(state.year || dayNow().slice(0, 4)) + direction);
  }
}
/* channel × method: how the money in this period was made */
function accMatrix() {
  const M = ACC.matrix || { Table: {}, Takeaway: {}, Bookings: {} }, meth = ACC.methods || ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'];
  const rows = [['Table', 'Table (dine-in)', '#744CFF'], ['Takeaway', 'Takeaway', '#2E90FA'], ['Bookings', 'Bookings', '#12B76A']];
  const tot = {}; let grand = 0;
  rows.forEach(([k]) => meth.forEach(m => { const v = (M[k] || {})[m] || 0; tot[m] = (tot[m] || 0) + v; grand += v; }));
  if (!grand) return `<section class="fin-card" style="margin-top:14px"><div class="fin-card-head"><div><div class="fin-card-title">How the money was made</div><div class="fin-card-subtitle">channel × payment method · ${esc(ACC.label)}</div></div></div><div class="fin-empty">No sales received in this period.</div></section>`;
  const cell = v => v ? fmtMoney(v) : '—';
  const body = rows.map(([k, label, col]) => { const rt = meth.reduce((s, m) => s + ((M[k] || {})[m] || 0), 0); if (!rt) return ''; return `<tr><td><span class="dot" style="background:${col}"></span> ${label}</td>${meth.map(m => `<td class="num">${cell((M[k] || {})[m])}</td>`).join('')}<td class="num strong">${fmtMoney(rt)}</td></tr>`; }).join('');
  return `<section class="fin-card" style="margin-bottom:14px"><div class="fin-card-head"><div><div class="fin-card-title">How the money was made</div><div class="fin-card-subtitle">channel × payment method · ${esc(ACC.label)}</div></div><span class="fin-badge purple">${fmtMoney(grand)}</span></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Channel</th>${meth.map(m => `<th class="num">${m}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>${body}</tbody><tfoot><tr><td>Total</td>${meth.map(m => `<td class="num">${cell(tot[m])}</td>`).join('')}<td class="num">${fmtMoney(grand)}</td></tr></tfoot></table></div></section>`;
}
/* per-method running balance: opening + in − expenses ± cash in/out − stored = available now */
function accPots() {
  const P = ACC.pots || {}, meth = ACC.methods || ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'];
  const rows = meth.map(m => { const p = P[m] || { bf: 0, inn: 0, exp: 0, ci: 0, co: 0, stored: 0, available: 0 }; const co = p.ci - p.co; return `<tr><td class="strong">${m}</td><td class="num">${fmtMoney(p.bf)}</td><td class="num fin-positive">${fmtMoney(p.inn)}</td><td class="num fin-negative">${fmtMoney(p.exp)}</td><td class="num">${co ? (co > 0 ? '+' : '−') + fmtMoney(Math.abs(co)) : '—'}</td><td class="num">${p.stored ? '−' + fmtMoney(p.stored) : '—'}</td><td class="num strong ${p.available < 0 ? 'fin-negative' : ''}">${fmtMoney(p.available)}</td></tr>`; }).join('');
  return `<section class="fin-card" style="margin-top:14px"><div class="fin-card-head"><div><div class="fin-card-title">Available right now, per method</div><div class="fin-card-subtitle">opening + money in − expenses paid ± cash in/out − stored</div></div><span class="fin-badge ${ACC.inHand < 0 ? 'red' : 'green'}">${fmtMoney(ACC.inHand)} in hand</span></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Method</th><th class="num">B/F opening</th><th class="num">Money in</th><th class="num">Expenses paid</th><th class="num">Cash in / out</th><th class="num">Stored out</th><th class="num">Available</th></tr></thead><tbody>${rows}</tbody></table></div><div class="fin-note">Cash out and Store / Give to can never take more than the selected method holds. Due (unpaid) expenses don’t reduce a method until they are paid.</div></section>`;
}
/* the 2nd-hand ledger: money held by people, not in any pot */
function accStored() {
  const list = ACC.stored || [], may = can('acc.store');
  const rows = list.map(st => { const left = st.left || 0, settled = left <= 0; const when = new Date(st.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<tr><td><span class="fin-cell-main">${esc(st.person)}</span><span class="fin-cell-sub">${esc(when)} · by ${esc(st.by || '')}</span></td><td>${esc(st.why || '—')}</td><td>${esc(st.method)}</td><td class="num strong">${fmtMoney(left)}${left < st.amount ? `<span class="fin-cell-sub">of ${fmtMoney(st.amount)}</span>` : ''}</td><td class="num">${settled ? '<span class="fin-badge green">Settled</span>' : may ? `<button type="button" class="fin-btn" onclick="A.storedReturn('${st.id}')">Return</button>` : ''}${may && !(st.returns || []).length ? `<button type="button" class="fin-icon-btn" title="Delete" aria-label="Delete stored entry for ${esc(st.person)}" onclick="A.storedDel('${st.id}')">✕</button>` : ''}</td></tr>`; }).join('');
  return `<section class="fin-card fin-table-card" style="margin-top:14px"><div class="fin-table-head"><div><div class="fin-card-title">Stored ledger — 2nd hand</div><div class="fin-card-subtitle">Money held by people. Returns bring it back; a receipt turns that part into an expense.</div></div>${may ? `<button type="button" class="fin-card-action" onclick="A.storedModal()">📦 Store / Give to…</button>` : ''}</div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Given to</th><th>Why</th><th>From</th><th class="num">Still held</th><th class="num">Action</th></tr></thead><tbody>${rows || '<tr><td colspan="5"><div class="fin-empty">No money is stored with anyone right now.</div></td></tr>'}</tbody></table></div></section>`;
}
/* the full notifications page: everything the bell raised, read and unread. Unread rows carry a red dot at the end */
function vNotifications() {
  bellLogMerge();
  const active = new Set(((ST && ST.reminders) || []).map(r => r.id));
  const rows = [...BELL_LOG].sort((a, b) => b.at - a.at);
  const isUn = r => active.has(r.id) && !BELL_READ.has(r.id);
  const unread = rows.filter(isUn).length;
  const list = rows.length ? rows.map(r => {
    const un = isUn(r);
    const when = new Date(r.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<div class="ntf-row${un ? '' : ' is-read'}" role="button" tabindex="0" onclick="A.bellOpen('${esc(r.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();A.bellOpen('${esc(r.id)}')}"><span class="ntf-ic ${r.kind}">${r.kind === 'due' ? '⏳' : r.kind === 'rec' ? '🔁' : '📅'}</span><span class="ntf-tx"><b>${esc(r.title)}</b><small>${esc(r.sub || '')}</small></span><span class="ntf-when">${esc(when)}</span>${un ? `<button type="button" class="ntf-read" onclick="event.stopPropagation();A.bellRead('${esc(r.id)}')">Mark read</button><span class="ntf-dot" title="Unread" aria-label="Unread"></span>` : ''}</div>`;
  }).join('') : '<div class="fin-empty">No notifications yet. Booking reminders and due-expense reminders appear here and stay after you read them.</div>';
  return shell('Notifications', ADMIN_TABS, `<div class="fin-page">
    ${finHead('Notifications', 'Everything the bell has raised — read and unread', unread ? `<button type="button" class="fin-btn" onclick="A.bellReadAll()">Mark all read</button>` : '')}
    <section class="fin-card" style="margin-top:14px"><div class="fin-card-head"><div><div class="fin-card-title">All notifications</div><div class="fin-card-subtitle">${rows.length} total · ${unread} unread</div></div><span class="fin-badge ${unread ? 'red' : 'green'}">${unread ? unread + ' unread' : 'All read'}</span></div><div class="ntf-list">${list}</div></section>
  </div>`, true);
}
function vAccount() {
  if (!ACC) return finLoading('Account');
  const t = ACC.totals;
  const costPct = t.sell ? Math.round(t.cost / t.sell * 1000) / 10 : 0;
  const isDay = ACCR.range === 'day';
  const currentDay = ACCR.date || ACC.start;
  const actions = `<button type="button" class="fin-btn" onclick="A.printDaySheet()">Print day sheet</button>${isDay ? `<button type="button" class="fin-btn" onclick="A.cashModal('in')">＋ Cash in</button><button type="button" class="fin-btn" onclick="A.cashModal('out')">− Cash out</button>` : ''}${can('acc.store') ? `<button type="button" class="fin-btn purple" onclick="A.storedModal()">📦 Store / Give to…</button>` : ''}${isDay && currentDay !== dayNow() ? '<button type="button" class="fin-btn purple" onclick="A.accToday()">Today</button>' : ''}`;
  const period = ACCR.range === 'custom'
    ? finDateRange('acc-from', 'acc-to', ACCR.from, ACCR.to, 'accFrom', 'accTo')
    : finPeriodNav(ACC.label, 'accNav');
  const ledger = `<div class="fin-ledger">
    <div class="fin-ledger-row"><span class="label">Brought forward</span><span class="value">${fmtMoney(ACC.opening)}</span></div>
    <div class="fin-ledger-row"><span class="label">Sales received</span><span class="value fin-positive">+${fmtMoney(t.sell)}</span></div>
    <div class="fin-ledger-row total"><span class="label">Cash before costs</span><span class="value">${fmtMoney(ACC.opening + t.sell)}</span></div>
    <div class="fin-ledger-row"><span class="label">Expenses</span><span class="value fin-negative">−${fmtMoney(t.cost)}</span></div>
    <div class="fin-ledger-row"><span class="label">Manual cash in</span><span class="value fin-positive">+${fmtMoney(t.inn)}</span></div>
    <div class="fin-ledger-row"><span class="label">Manual cash out</span><span class="value fin-negative">−${fmtMoney(t.out)}</span></div>
    ${t.store ? `<div class="fin-ledger-row"><span class="label">Stored with people (2nd hand)</span><span class="value fin-negative">−${fmtMoney(t.store)}</span></div>` : ''}
    ${t.back ? `<div class="fin-ledger-row"><span class="label">Returned from people</span><span class="value fin-positive">+${fmtMoney(t.back)}</span></div>` : ''}
    <div class="fin-ledger-row closing ${t.closing < 0 ? 'negative' : ''}"><span class="label">Closing balance · carries forward</span><span class="value">${fmtMoney(t.closing)}</span></div>
  </div>`;
  const entries = ACC.entries.length ? `<div class="fin-cash-list">${ACC.entries.map(e => {
    const when = new Date(e.when).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `<div class="fin-cash-row"><div class="fin-cash-main"><div class="fin-cash-label" title="${esc(e.label)}">${esc(e.label)}</div><div class="fin-cash-meta">${e.dir === 'in' ? 'Cash in' : 'Cash out'} · ${esc(e.paidBy || 'Cash')} · ${esc(when)}</div></div><span class="fin-cash-amount ${e.dir === 'in' ? 'fin-positive' : 'fin-negative'}">${e.dir === 'in' ? '+' : '−'}${fmtMoney(e.amount)}</span><button type="button" class="fin-icon-btn" title="Delete cash entry" aria-label="Delete ${esc(e.label)}" onclick="A.delCash('${e.id}')">✕</button></div>`;
  }).join('')}</div>` : '<div class="fin-empty">No manual cash movements in this period.<br>Use Cash in or Cash out on a day sheet to add one.</div>';
  const history = !isDay ? `<section class="fin-card fin-table-card" style="margin-top:14px"><div class="fin-table-head"><div><div class="fin-card-title">Balance history</div><div class="fin-card-subtitle">${esc(ACC.label)} · each row carries into the next</div></div><span class="fin-badge purple">${ACC.rows.length} row${ACC.rows.length === 1 ? '' : 's'}</span></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Period</th><th class="num">B/F open</th><th class="num">Sales</th><th class="num">Costs</th><th class="num">Cash in / out</th><th class="num">Stored / back</th><th class="num">Balance</th></tr></thead><tbody>${ACC.rows.map(r => `<tr><td class="strong">${esc(r.label)}</td><td class="num">${fmtMoney(r.bf)}</td><td class="num fin-positive">${fmtMoney(r.sell)}</td><td class="num fin-negative">${fmtMoney(r.cost)}</td><td class="num">${r.inn || r.out ? `+${fmtMoney(r.inn)} / −${fmtMoney(r.out)}` : '—'}</td><td class="num">${r.store || r.back ? `−${fmtMoney(r.store)} / +${fmtMoney(r.back)}` : '—'}</td><td class="num strong">${fmtMoney(r.balance)}</td></tr>`).join('') || '<tr><td colspan="7"><div class="fin-empty">No account activity in this period.</div></td></tr>'}</tbody><tfoot><tr><td>Total / closing</td><td class="num">${fmtMoney(ACC.opening)}</td><td class="num">${fmtMoney(t.sell)}</td><td class="num">${fmtMoney(t.cost)}</td><td class="num">+${fmtMoney(t.inn)} / −${fmtMoney(t.out)}</td><td class="num">${t.store || t.back ? `−${fmtMoney(t.store)} / +${fmtMoney(t.back)}` : '—'}</td><td class="num">${fmtMoney(t.closing)}</td></tr></tfoot></table></div></section>` : '';
  return shell('Account', ADMIN_TABS, `<div class="fin-page">
    ${finHead('Account', 'Cash book, manual movements and brought-forward balance', actions)}
    <div class="fin-toolbar">${finRanges(ACCR.range, 'accRange')}${period}</div>
    <div class="fin-metrics">${finMetric('Opening (CF)', fmtMoney(ACC.opening), 'Brought forward across methods')}${finMetric('Sales received', fmtMoney(t.sell), ACC.label, 'positive')}${finMetric('In-hand balance', fmtMoney(ACC.inHand), 'Available now for cash out / store', 'primary')}${finMetric('Stored (2nd hand)', fmtMoney(ACC.storedTotal), 'Not expense · not cash out · still owned', 'warning')}</div>
    <div class="fin-grid" style="align-items:stretch"><section class="fin-card"><div class="fin-card-head"><div><div class="fin-card-title">Balance summary</div><div class="fin-card-subtitle">${esc(ACC.label)}</div></div><span class="fin-badge ${t.closing < 0 ? 'red' : 'green'}">${t.closing < 0 ? 'Negative' : 'Balanced'}</span></div>${ledger}<div class="fin-note">Closing = opening + sales − expenses + cash in − cash out − stored + returned. The next period starts with this closing balance.</div></section>
    <section class="fin-card"><div class="fin-card-head"><div><div class="fin-card-title">Cash movements</div><div class="fin-card-subtitle">Manual entries included in this balance</div></div><span class="fin-badge">${ACC.entries.length}</span></div>${entries}</section></div>
    ${accMatrix()}
    ${accPots()}
    ${accStored()}
    ${history}
  </div>`, true);
}
function vSales() {
  if (SALR.tab === 'disc') return vDiscounts();
  if (!SAL) return finLoading('Sales');
  const t = SAL.totals;
  const level = SALR.level;
  const qty = level === 'bills' ? t.qty : t.itemCount;
  const uniqueBills = level === 'bills' ? new Set(SAL.rows.map(r => r.no)).size : level === 'cuisine' ? t.billCount : SAL.rows.length;
  const period = SALR.range === 'custom'
    ? finDateRange('sal-from', 'sal-to', SALR.from, SALR.to, 'salFrom', 'salTo')
    : finPeriodNav(SAL.label, 'salNav');
  const crumb = `<div class="fin-breadcrumb"><button type="button" onclick="A.salesHome()">Sales</button><span>›</span>${level === 'cuisine' ? '<span class="current">Cuisines</span>' : `<button type="button" onclick="A.salesHome()">Cuisines</button><span>›</span>${level === 'item' ? `<span class="current">${esc(SALR.cat)}</span>` : `<button type="button" data-cat="${esc(SALR.cat)}" onclick="A.salesItem(this.dataset.cat)">${esc(SALR.cat)}</button><span>›</span><span class="current">${esc(SALR.name)}</span>`}`}</div>`;
  let content = '';
  if (level !== 'bills') {
    const rowTotal = SAL.rows.reduce((s, r) => s + (r.amt || 0), 0) || 1;
    const rows = SAL.rows.map((r, idx) => {
      const cuisine = level === 'cuisine';
      const name = cuisine ? r.cat : r.name;
      const share = Math.max(0, Math.min(100, (r.amt || 0) / rowTotal * 100));
      if (r.other) return `<div class="fin-sales-row"><span class="fin-rank">${String(idx + 1).padStart(2, '0')}</span><span><span class="fin-sales-name">${esc(name)}</span><span class="fin-sales-meta">From bookings</span></span><span class="fin-share-cell"><span class="fin-share"><span style="width:${share}%"></span></span><span class="fin-share-label">${Math.round(share)}% of listed value</span></span><span class="fin-sales-number fin-sales-qty">${r.qty}<small>bill${r.qty === 1 ? '' : 's'}</small></span><span class="fin-sales-number">${fmtMoney(r.amt)}<small>charged</small></span><span></span></div>`;
      const attrs = cuisine
        ? `data-cat="${esc(r.cat)}" onclick="A.salesItem(this.dataset.cat)"`
        : `data-id="${esc(r.menuId || '')}" data-name="${esc(r.name)}" onclick="A.salesBills(this.dataset.id,this.dataset.name)"`;
      return `<button type="button" class="fin-sales-row" ${attrs}><span class="fin-rank">${String(idx + 1).padStart(2, '0')}</span><span><span class="fin-sales-name">${esc(name)}</span><span class="fin-sales-meta">${cuisine ? 'Cuisine' : esc(r.cat)}${!cuisine && r.bills != null ? ` · ${r.bills} bill line${r.bills === 1 ? '' : 's'}` : ''}</span></span><span class="fin-share-cell"><span class="fin-share"><span style="width:${share}%"></span></span><span class="fin-share-label">${Math.round(share)}% of listed value</span></span><span class="fin-sales-number fin-sales-qty">${r.qty}<small>items sold</small></span><span class="fin-sales-number">${fmtMoney(r.amt)}<small>item value</small></span><span class="fin-arrow">›</span></button>`;
    }).join('');
    content = `<section class="fin-card fin-table-card">${crumb}<div class="fin-table-head"><div><div class="fin-card-title">${level === 'cuisine' ? 'Sales by cuisine' : esc(SALR.cat) + ' · items'}</div><div class="fin-card-subtitle">Select a row to ${level === 'cuisine' ? 'view its items' : 'view the bills containing it'}</div></div><span class="fin-badge purple">${SAL.rows.length} ${level === 'cuisine' ? 'cuisines' : 'items'}</span></div><div class="fin-sales-list">${rows || '<div class="fin-empty">No sales found for this period.</div>'}</div>${level === 'cuisine' ? '<div class="fin-note" style="margin:14px 18px 18px">Headline sales use paid order totals. Cuisine rows show item value before order-level VAT, discounts and parcel adjustments.</div>' : ''}</section>`;
  } else {
    const rows = SAL.rows.map(r => {
      const when = new Date(r.when).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
      return `<tr><td><span class="fin-cell-main">#${r.no}</span><span class="fin-cell-sub">${r.takeaway ? esc(r.token || 'Takeaway') : esc(r.tableName || 'Table')}</span></td><td>${esc(when)}</td><td class="num">${r.qty}×</td><td class="num">${fmtMoney(r.amt)}</td><td class="num strong">${fmtMoney(r.total)}</td><td class="num"><button type="button" class="fin-icon-btn" data-id="${esc(r.id || '')}" title="Print historical bill #${r.no}" aria-label="Print bill #${r.no}" onclick="A.printBill(this.dataset.id)">🖨</button></td></tr>`;
    }).join('');
    content = `<section class="fin-card fin-table-card">${crumb}<div class="fin-table-head"><div><div class="fin-card-title">${esc(SALR.name)} · bills</div><div class="fin-card-subtitle">Historical receipts can be printed directly from this drill-down</div></div><span class="fin-badge purple">${uniqueBills} unique bills</span></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Bill</th><th>Paid</th><th class="num">Qty</th><th class="num">Item value</th><th class="num">Bill total</th><th class="num">Receipt</th></tr></thead><tbody>${rows || '<tr><td colspan="6"><div class="fin-empty">No bills contain this item in the selected period.</div></td></tr>'}</tbody><tfoot><tr><td colspan="2">Listed item totals</td><td class="num">${t.qty}×</td><td class="num">${fmtMoney(t.amt)}</td><td colspan="2"></td></tr></tfoot></table></div></section>`;
  }
  return shell('Sales', ADMIN_TABS, `<div class="fin-page">
    ${finHead('Sales', 'Paid-order performance with cuisine, item and bill drill-down', `<div class="seg"><button type="button" class="on" onclick="A.salesTab('perf')">Overview</button><button type="button" onclick="A.salesTab('disc')">Discounts</button></div>`)}
    <div class="fin-toolbar">${finRanges(SALR.range, 'salesRange')}${period}</div>
    <div class="fin-metrics">${finMetric('Sales value', fmtMoney(t.amt), SAL.label, 'primary')}${finMetric('Quantity', Number(qty || 0).toLocaleString('en-IN'), level === 'bills' ? 'Items in listed bills' : 'Items sold')}${finMetric('Average / item', fmtMoney(qty ? t.amt / qty : 0), 'Sales value ÷ quantity')}${finMetric(level === 'cuisine' ? 'Paid bills' : level === 'bills' ? 'Unique bills' : 'Items listed', Number(uniqueBills || 0).toLocaleString('en-IN'), SAL.label)}</div>
    ${content}
  </div>`, true);
}
/* why a discount was given: coupon = campaign, written reference without coupon = knowing the
   owner, neither = unattributed. Shared by the bill panel, the booking form and the report. */
const DWHY = {
  camp: { tag: '<span class="dtag camp"><span class="dot"></span>Campaign</span>' },
  ref: { tag: '<span class="dtag ref"><span class="dot"></span>Knowing owner</span>' },
  plain: { tag: '<span class="dtag plain"><span class="dot"></span>Unattributed</span>' },
};
function discWhy(cp, ref, active) {
  if (!active) return { cls: 'plain', tag: '', html: 'No discount on this bill.' };
  if (cp) return { cls: 'camp', tag: DWHY.camp.tag, html: `Counted under coupon <b>${esc(cp)}</b>.` + (ref ? ` Reference “<b>${esc(ref)}</b>” is saved on the bill, but the money stays campaign.` : ' No reference needed — the coupon is the reason.') };
  if (ref) return { cls: 'ref', tag: DWHY.ref.tag, html: `No coupon — given under “<b>${esc(ref)}</b>”. The name is saved and totalled under references.` };
  return { cls: 'plain', tag: DWHY.plain.tag, html: 'No coupon and no reference written. Allowed, but flagged in the report — write whose name or why if you know it.' };
}
function discWhyLine(cp, ref, active, id) {
  const w = discWhy(cp, ref, active);
  return `<div class="whyline ${w.cls}"${id ? ` id="${id}"` : ''}>${w.tag}<span>${w.html}</span></div>`;
}
const discBucket = r => r.coupon || (r.ref ? 'Knowing owner (no coupon)' : 'Unattributed');
/* Sales › Discounts: campaign money and knowing-the-owner money, totalled separately */
function vDiscounts() {
  if (!DISC) return finLoading('Sales · Discounts');
  const d = DISC, mode = SALR.discMode === 'ref' ? 'ref' : 'camp', filt = SALR.discFilter;
  const period = SALR.range === 'custom' ? finDateRange('sal-from', 'sal-to', SALR.from, SALR.to, 'salFrom', 'salTo') : finPeriodNav(d.label, 'salNav');
  const pct = v => d.total ? Math.round(v / d.total * 100) : 0;
  const knowBills = d.rows.filter(r => r.why === 'ref').length, plainBills = d.rows.filter(r => r.why === 'plain').length, campBills = d.rows.filter(r => r.why === 'camp').length;
  const knowNames = new Set(d.rows.filter(r => r.why === 'ref').map(r => r.ref)).size;
  const groups = mode === 'camp' ? (d.byCampaign || []) : d.byRef;
  const max = groups.length ? groups[0].amt : 1;
  const barColor = g => g.name === 'Knowing owner (no coupon)' ? 'var(--green)' : g.name === 'Unattributed' ? 'var(--yellow)' : 'var(--purple)';
  const bars = groups.length ? groups.map(g => `<button type="button" class="fin-disc-row" data-name="${esc(g.name)}" onclick="A.discFilter(this.dataset.name)"><span><span class="fin-sales-name">${esc(g.name)}${mode === 'ref' && g.camp ? ` <span class="dtag camp" style="padding:1px 7px">campaign ${fmtMoney(g.camp)}</span>` : ''}</span><span class="fin-sales-meta">${g.uses} bill${g.uses === 1 ? '' : 's'}${filt === g.name ? ' · filtering' : ''}</span></span><span class="fin-share-cell"><span class="fin-share"><span style="width:${Math.max(3, g.amt / max * 100)}%;background:${barColor(g)}"></span></span><span class="fin-share-label">${Math.round(g.amt / (d.total || 1) * 100)}% of discounts</span></span><span class="fin-sales-number">${fmtMoney(g.amt)}<small>given</small></span><span class="fin-arrow">›</span></button>`).join('') : `<div class="fin-empty">No ${mode === 'camp' ? '' : 'reference '}discounts in this period.</div>`;
  const rows = d.rows.filter(r => !filt || (mode === 'camp' ? discBucket(r) === filt : r.ref === filt));
  const billRows = rows.map(r => `<tr style="cursor:pointer" data-id="${esc(r.id)}" onclick="A.discOpen(this.dataset.id)"><td class="strong">${esc(r.no)}</td><td>${esc(fmtD(r.date))}</td><td>${esc(r.channel)}</td><td>${esc(r.kind)}</td><td>${DWHY[r.why || 'plain'].tag}</td><td>${r.coupon ? `<span class="fin-badge purple">${esc(r.coupon)}</span>` : '—'}</td><td>${esc(r.ref || '—')}</td><td>${esc(r.by || '—')}</td><td class="num">${fmtMoney(r.base)}</td><td class="num fin-negative">−${fmtMoney(r.disc)}</td></tr>`).join('');
  const note = mode === 'camp'
    ? 'Each coupon is one campaign. “Knowing owner” and “Unattributed” are shown too, so the three buckets always add up to the total.'
    : 'Every written name is always kept. Money on a coupon bill (marked campaign) is still counted under its campaign — the name is shown here so nothing written is lost.';
  return shell('Sales', ADMIN_TABS, `<div class="fin-page">
    ${finHead('Sales · Discounts', 'Campaign discounts and knowing-the-owner discounts, totalled separately', `<div class="seg"><button type="button" onclick="A.salesTab('perf')">Overview</button><button type="button" class="on" onclick="A.salesTab('disc')">Discounts</button></div>`)}
    <div class="fin-toolbar">${finRanges(SALR.range, 'salesRange')}${period}</div>
    <div class="fin-metrics">${finMetric('Total discounts given', '−' + fmtMoney(d.total), `Across ${d.bills} discounted bill${d.bills === 1 ? '' : 's'}`, 'negative')}${finMetric('Campaign (coupon)', '−' + fmtMoney(d.campTotal), `${pct(d.campTotal)}% of total · ${campBills} bill${campBills === 1 ? '' : 's'}`, 'camp')}${finMetric('Knowing owner (reference)', '−' + fmtMoney(d.knowTotal), `${pct(d.knowTotal)}% of total · ${knowBills} bill${knowBills === 1 ? '' : 's'} · ${knowNames} name${knowNames === 1 ? '' : 's'}`, 'know')}${finMetric('Unattributed manual', '−' + fmtMoney(d.plainTotal), `${pct(d.plainTotal)}% of total · ${plainBills} bill${plainBills === 1 ? '' : 's'} · no reason written`, 'plain')}</div>
    <section class="fin-card fin-table-card"><div class="fin-table-head"><div><div class="fin-card-title">Breakdown by ${mode === 'camp' ? 'campaign' : 'reference'}</div><div class="fin-card-subtitle">Click a row to filter the bills below${filt ? ` · showing “${esc(filt)}”` : ''}</div></div><div class="seg"><button type="button" class="${mode === 'camp' ? 'on' : ''}" onclick="A.discMode('camp')">By campaign</button><button type="button" class="${mode === 'ref' ? 'on' : ''}" onclick="A.discMode('ref')">By reference</button></div></div><div class="fin-sales-list">${bars}</div><div class="fin-note" style="margin:12px 18px 16px">${filt ? `<button type="button" class="fin-btn" onclick="A.discFilter('')" style="margin-right:8px">Clear filter</button>` : ''}${note}</div></section>
    <section class="fin-card fin-table-card"><div class="fin-table-head"><div><div class="fin-card-title">Discounted bills${filt ? ` · ${esc(filt)}` : ''}</div><div class="fin-card-subtitle">The “Why” column is the split: campaign, knowing owner, or unattributed · click a row to open the bill</div></div><span class="fin-badge purple">${rows.length} row${rows.length === 1 ? '' : 's'}</span></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Bill</th><th>Date</th><th>Channel</th><th>Kind</th><th>Why</th><th>Coupon</th><th>Reference</th><th>Given by</th><th class="num">Base</th><th class="num">Discount</th></tr></thead><tbody>${billRows || '<tr><td colspan="10"><div class="fin-empty">No discounted bills in this period.</div></td></tr>'}</tbody><tfoot><tr><td colspan="9">Total shown</td><td class="num fin-negative">−${fmtMoney(rows.reduce((s, r) => s + r.disc, 0))}</td></tr></tfoot></table></div></section>
  </div>`, true);
}
/* the amber due bar: unpaid expenses across all time, like the kitchen board */
function expDueBar() {
  const due = EXP.dueAll || []; if (!due.length) return '';
  const today = dayNow(), total = due.reduce((s, e) => s + e.amount, 0), may = can('exp.edit');
  const rows = due.map(e => { const dd = e.dueDate || e.date, over = dd < today; return `<div class="fin-upcoming-row" data-exp="${e.id}"><div><div class="fin-upcoming-label">${esc(e.details || e.cat)} <span class="fin-badge" style="background:${expColor(e.cat)}1F"><span class="dot" style="background:${expColor(e.cat)}"></span>${esc(e.cat)}</span></div><div class="fin-upcoming-date">Entered ${esc(fmtD(e.date))} · due <b style="${over ? 'color:var(--red)' : ''}">${esc(fmtD(dd))}${over ? ' · overdue' : ''}</b></div></div><div class="fin-upcoming-amount">${fmtMoney(e.amount)}</div>${may ? `<button type="button" class="fin-btn" onclick="A.expPay('${e.id}')">Mark paid</button>` : ''}</div>`; }).join('');
  return `<section class="fin-card" style="margin-bottom:14px;border:1px solid #F5C98A;background:#FFFBF2"><div class="fin-card-head"><div><div class="fin-card-title">⏳ Due expenses — not paid yet</div><div class="fin-card-subtitle">Money counts on the day it is paid. A reminder shows daily until then.</div></div><span class="fin-badge warning">${due.length} · ${fmtMoney(total)}</span></div><div class="fin-upcoming">${rows}</div></section>`;
}
function vExpenses() {
  if (!EXP) return finLoading('Expenses');
  const monthKey = EXP.month || dayNow().slice(0, 7);
  const mkLbl = new Date(monthKey + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
  const rangeLabel = EXPR.range === 'custom' ? `${EXPR.from || '…'} → ${EXPR.to || '…'}` : EXPR.range === 'day' ? new Date((EXPR.date || monthKey + '-01') + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) : EXPR.range === 'year' ? String(EXPR.year || dayNow().slice(0, 4)) : mkLbl;
  const period = EXPR.range === 'custom'
    ? finDateRange('exp-from', 'exp-to', EXPR.from, EXPR.to, 'expFrom', 'expTo')
    : EXPR.range === 'day'
      ? `<div class="fin-period"><input class="fin-date" id="exp-date" type="date" value="${esc(EXPR.date || monthKey + '-01')}" onchange="A.expDate(this.value)" aria-label="Expense date"></div>`
      : finPeriodNav(rangeLabel, 'expNav');
  const bars = Object.entries(EXP.byCat || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const q = EXPQ.trim().toLowerCase();
  const paidRow = e => !(e.due && !e.paidOn);
  const dOf = e => (e.due && e.paidOn) ? e.paidOn : e.date;
  const elist = q ? EXP.rows.filter(e => [e.date, e.paidOn, fmtD(e.date), e.cat, e.details, e.sub, e.paidBy, e.amount].filter(v => v != null).some(v => String(v).toLowerCase().includes(q))) : EXP.rows;
  const paidRows = EXP.rows.filter(paidRow);
  const dayCount = new Set(paidRows.map(dOf)).size || 1;
  const byDay = {};
  paidRows.forEach(e => byDay[dOf(e)] = (byDay[dOf(e)] || 0) + e.amount);
  const biggest = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0] || [null, 0];
  const recurring = EXP.rows.filter(e => e.recurring).length;
  const rows = elist.map(e => `<tr><td><span class="fin-cell-main">${esc(fmtD(dOf(e)))}</span><span class="fin-cell-sub">${esc(dOf(e))}${e.due && e.paidOn ? ` · entered ${esc(fmtD(e.date))}` : ''}</span></td><td><span class="fin-badge" style="background:${expColor(e.cat)}1F"><span class="dot" style="background:${expColor(e.cat)}"></span>${esc(e.cat)}</span></td><td><span class="fin-cell-main" style="white-space:normal">${esc(e.details || '—')}</span>${e.sub ? `<span class="fin-cell-sub">${esc(e.sub)}</span>` : ''}${e.receipt ? '<span class="fin-cell-sub">Receipt attached</span>' : ''}${e.recurring ? '<span class="fin-cell-sub">↻ Recurring</span>' : ''}${e.due && !e.paidOn ? `<span class="fin-cell-sub" style="color:#B25E09">⏳ Unpaid · due ${esc(fmtD(e.dueDate || e.date))}</span>` : ''}${e.fromStored ? '<span class="fin-cell-sub">📦 From stored</span>' : ''}</td><td>${e.due && !e.paidOn ? '<span class="fin-badge warning">Unpaid</span>' : esc(e.paidBy || '—')}${e.due && e.paidOn ? `<span class="fin-cell-sub">paid ${esc(fmtD(e.paidOn))}</span>` : ''}</td><td class="num strong">${fmtMoney(e.amount)}</td><td class="num"><button type="button" class="fin-icon-btn" title="Delete expense" aria-label="Delete expense ${esc(e.details || '')}" onclick="A.delExpense('${e.id}')">✕</button></td></tr>`).join('');
  const categories = bars.length ? `<div class="fin-category-list">${bars.map(([cat, amount]) => {
    const share = EXP.total ? amount / EXP.total * 100 : 0;
    return `<div class="fin-category-row"><div class="fin-category-name"><span class="dot" style="background:${expColor(cat)}"></span>${esc(cat)}</div><div class="fin-category-value">${fmtMoney(amount)}</div><div class="fin-category-track"><span style="width:${share}%;background:${expColor(cat)}"></span></div><div class="fin-category-share">${Math.round(share)}% of spending</div></div>`;
  }).join('')}</div>` : '<div class="fin-empty">No category spending in this period.</div>';
  const upcoming = (EXP.comingUp || []).length ? `<div class="fin-upcoming">${EXP.comingUp.map(r => `<div class="fin-upcoming-row" data-rec="${r.id}"><div style="flex:1;min-width:0"><div class="fin-upcoming-label">${esc(r.label)} <span class="fin-badge" style="background:${expColor(r.cat || 'Other')}1F"><span class="dot" style="background:${expColor(r.cat || 'Other')}"></span>${esc(r.cat || 'Other')}</span></div><div class="fin-upcoming-date">Due ${esc(fmtD(r.due))} · day ${r.dom} each month${r.note ? ' · ' + esc(r.note) : ''}</div></div><div class="fin-upcoming-amount">${fmtMoney(r.amount)}</div>${can('exp.edit') ? `<button type="button" class="fin-icon-btn" title="Edit" aria-label="Edit recurring ${esc(r.label)}" onclick="A.recModal('${r.id}')">✎</button><button type="button" class="fin-icon-btn" title="Delete" aria-label="Delete recurring ${esc(r.label)}" onclick="A.recDel('${r.id}')">✕</button>` : ''}</div>`).join('')}</div>` : '<div class="fin-empty">No recurring costs yet. Add rent, salary or a bill that repeats every month.</div>';
  return shell('Expenses', ADMIN_TABS, `<div class="fin-page">
    ${finHead('Expenses', 'Spending, category trends and upcoming recurring costs', '<button type="button" class="fin-btn" onclick="A.catSettings(\'expense\')">Categories</button><button type="button" class="fin-btn primary" onclick="A.expModal()">＋ Add expense</button>')}
    <div class="fin-toolbar">${finRanges(EXPR.range, 'expRange')}${period}</div>
    ${expDueBar()}
    <div class="fin-metrics">${finMetric('Total spent', fmtMoney(EXP.total), rangeLabel, 'negative')}${finMetric('Daily average', fmtMoney(EXP.total / dayCount), `Across ${dayCount} active day${dayCount === 1 ? '' : 's'}`)}${finMetric('Largest day', fmtMoney(biggest[1]), biggest[0] ? fmtD(biggest[0]) : 'No expenses', 'warning')}${finMetric('Entries', EXP.rows.length.toLocaleString('en-IN'), `${elist.length} shown · ${recurring} recurring`)}</div>
    <div class="fin-grid equal"><section class="fin-card"><div class="fin-card-head"><div><div class="fin-card-title">Spending by category</div><div class="fin-card-subtitle">${esc(rangeLabel)}</div></div><span class="fin-badge">${bars.length} categories</span></div>${categories}</section><section class="fin-card"><div class="fin-card-head"><div><div class="fin-card-title">Coming up</div><div class="fin-card-subtitle">Recurring costs to plan for — reminders before each due day</div></div>${can('exp.add') ? `<button type="button" class="fin-card-action" onclick="A.recModal()">＋ Add recurring</button>` : ''}<span class="fin-badge purple">${(EXP.comingUp || []).length}</span></div>${upcoming}</section></div>
    <div class="fin-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="exp-q" placeholder="Search date, category, details, payment method or amount…" oninput="A.expSearch(this.value)" value="${esc(EXPQ)}">${EXPQ ? '<button type="button" onclick="A.expSearch(\'\')" aria-label="Clear expense search">✕</button>' : ''}</div>
    <section class="fin-card fin-table-card"><div class="fin-table-head"><div><div class="fin-card-title">Expense register</div><div class="fin-card-subtitle">${esc(rangeLabel)} · ${elist.length} of ${EXP.rows.length} entries</div></div><button type="button" class="fin-card-action" onclick="A.expModal()">＋ Add expense</button></div><div class="fin-table-wrap"><table class="fin-table"><thead><tr><th>Date</th><th>Category</th><th>Details</th><th>Paid by</th><th class="num">Amount</th><th class="num">Action</th></tr></thead><tbody>${rows || `<tr><td colspan="6"><div class="fin-empty">${q ? 'No expenses match your search.' : 'No expenses in this period.'}</div></td></tr>`}</tbody><tfoot><tr><td colspan="4">Total paid · ${elist.filter(paidRow).length} of ${elist.length} shown${elist.some(e => !paidRow(e)) ? ` · ${fmtMoney(elist.filter(e => !paidRow(e)).reduce((s, e) => s + e.amount, 0))} due not counted` : ''}</td><td class="num">${fmtMoney(elist.reduce((s, e) => s + (paidRow(e) ? e.amount : 0), 0))}</td><td></td></tr></tfoot></table></div></section>
    ${EXP.salesNet == null ? '' : EXPR.range === 'month' ? `<div class="fin-profit"><div><div class="fin-profit-label">Sales without VAT</div><div class="fin-profit-value">${fmtMoney(EXP.salesNet)}</div></div><span class="fin-profit-operator">−</span><div><div class="fin-profit-label">Expenses</div><div class="fin-profit-value">${fmtMoney(EXP.total)}</div></div><span class="fin-profit-operator">=</span><div class="fin-profit-result"><div class="fin-profit-label">Net position</div><div class="fin-profit-value">${fmtMoney(EXP.salesNet - EXP.total)}</div></div></div>` : '<div class="fin-note">The sales-minus-expenses comparison is shown in Month view, where the API calculates matching sales totals.</div>'}
  </div>`, true);
}

let ADMQ = '';
function vMenuAdmin() {
  const q = (ADMQ || '').trim().toLowerCase();
  const list = q ? ST.menu.filter(m => (m.name + ' ' + (m.bn || '') + ' ' + m.cat + ' ' + (m.sub || '')).toLowerCase().includes(q)) : ST.menu;
  const rows = byCats(list).map(m => `<div class="mrow">
    <span class="cp" style="min-width:104px;background:${catColor(m.cat)}1F"><b style="background:${catColor(m.cat)}"></b>${esc(m.cat)}${m.sub ? ' › ' + esc(m.sub) : ''}</span>
    <span class="mn">${esc(m.name)}</span><span class="mb">${esc(m.bn)}</span>
    <span style="min-width:70px;text-align:right"><span class="cur">৳</span>${m.price}</span>
    <button class="sw ${m.available !== false ? 'on' : ''}" title="Available" onclick="A.toggleItem('${m.id}',${m.available !== false ? 'false' : 'true'})"><i></i></button>
    <button class="mini" onclick="A.itemModal('${m.id}')">Edit</button></div>`).join('');
  return shell('Menu', ADMIN_TABS, `
  <div class="head"><h1>Menu</h1><span class="headacts">${can('menu.edit') ? `<button class="btn light" onclick="A.importMenu()"><svg class="i" viewBox="0 0 24 24"><path d="M12 16V4m0 0 4 4m-4-4-4 4M4 20h16"/></svg>Import</button>` : ''}<button class="btn light" onclick="A.catSettings('menu')">Categories</button><button class="btn" onclick="A.itemModal()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add item</button></span></div>
  <div class="msearch" style="margin-top:12px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="adm-q" placeholder="Search the menu — name, Bangla name, category or subcategory" value="${esc(ADMQ)}" oninput="A.menuSearch(this.value)">${ADMQ ? `<button class="clear" onclick="A.menuSearch('')">✕</button>` : ''}</div>
  <div class="card" style="margin-top:14px;padding:6px 12px">${rows || '<div class="empty" style="padding:14px">' + (ST.menu.length ? 'No menu items match.' : 'No menu items yet. Tap Add item to start.') + '</div>'}</div>
  <p class="muted" style="font-size:11px;margin-top:10px">Toggle availability when a dish runs out — waiters can't order it and the kitchen doesn't see it.</p>`, true);
}

function vSettings() {
  return shell('Settings', ADMIN_TABS, `
  ${setHead('settings')}
  <div class="dgrid setgrid">
    ${can('settings.edit') ? `<div class="card" style="padding:16px">
      <div class="ch">Restaurant</div>
      <div class="field" style="margin-top:14px"><label>Restaurant name</label><input id="s-name" value="${esc(ST.settings.name)}"></div>
      <div class="field"><label>Restaurant location — prints on thermal bills</label><input id="s-addr" value="${esc(ST.settings.addr || '')}" placeholder="e.g. Gulshan 2, Dhaka 1212"></div>
      <div class="field"><label>Mobile number — prints on thermal bills</label><input id="s-phone" value="${esc(ST.settings.phone || '')}" placeholder="e.g. 01712-345678"></div>
      <div class="field"><label>Opening balance — first Brought Forward for the Account day sheet (৳)</label><input id="s-ob" type="number" step="1" value="${ST.settings.openingBalance || 0}"></div>
      <div class="field"><label for="s-vat">VAT (%). 0 = no VAT, and it is not on the bill</label><input id="s-vat" type="number" min="0" max="99" step="0.5" value="${ST.settings.vatRate}"></div>
      <div class="field"><label for="s-svc">Service charge (%). 0 = none, and it is not on the bill</label><input id="s-svc" type="number" min="0" max="99" step="0.5" value="${ST.settings.svcRate || 0}"><small>Counted on the food after a discount. Not on takeaway.</small></div>
      <div class="field"><label>Restaurant logo — shows on the Staff dashboard card</label>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span id="logo-prev">${A._logoDraft ? `<img src="${A._logoDraft}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`
            : ST.settings.logo ? `<img src="${ST.settings.logo}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`
            : `<span style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:9px;border:1px dashed var(--line);color:var(--muted);font-size:9px;text-align:center">no logo</span>`}</span>
          <button class="btn light mini2" onclick="A.logoPick()">Upload</button>
          <button class="btn light mini2" style="color:var(--red)" onclick="A.logoClear()">Remove</button>
        </div></div>
      <div class="muted" style="font-size:11px;line-height:16px">Open bills follow a new VAT or service charge at once. Paid bills never change. An NBR EFD/SDC fiscal device can print the Mushak 6.3 receipt on top of these bills — that step plugs in later.</div>
      <div style="margin-top:14px"><button class="btn" onclick="A.saveSettings()">Save settings</button></div>
    </div>
    ${dataCard()}
    <div class="card" style="padding:16px">
      <div class="ch">Takeaway / parcel</div>
      <div class="field" style="margin-top:14px"><label>Channel label — Takeaway or Parcel</label><input id="s-tk-label" value="${esc(ST.settings.tkLabel || 'Takeaway')}"></div>
      <div class="field"><label>Flat packing charge per parcel order (৳) — 0 = off</label><input id="s-tk-fee" type="number" min="0" value="${ST.settings.tkParcelFee || 0}"></div>
      <div class="field"><label>Pay-first mode</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--ink);font-weight:450"><input id="s-tk-payfirst" type="checkbox" ${ST.settings.tkPayFirst ? 'checked' : ''} style="width:auto"> Customers pay when ordering — kitchen ticket prints after payment</label></div>
      <div class="muted" style="font-size:11px;line-height:16px">Pickup tokens run continuously (TK-401, 402 …) and never repeat. Per-item packing fees are set in the menu editor. Phone orders take a pickup time and surface on the kitchen board as it approaches.</div>
    </div>` : ''}
    ${can('settings.print') ? `<div class="card" style="padding:16px">
      <div class="ch">KOT Print Settings</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">What prints when an order is sent to the kitchen.</div>
      <div class="field" style="margin-top:12px">
        <div class="seg3" id="s-kot-seg">
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'off' ? 'on' : ''}" onclick="A.kotModeSet('off')">OFF</button>
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'all' ? 'on' : ''}" onclick="A.kotModeSet('all')">ALL</button>
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'split' ? 'on' : ''}" onclick="A.kotModeSet('split')">SPLIT</button>
        </div>
        <div class="seg3-lbl"><span>Off</span><span>ALL ORDERS<br>IN ONE KOT</span><span>Separate ORDERS<br>IN Separate KOT</span></div></div>
      <div class="field" style="margin-top:14px"><label>Ticket content on send</label>
        <div class="seg2" id="s-ksend-seg" style="margin-top:8px">
          <button type="button" class="${(ST.settings.kotSend || 'latest') === 'full' ? 'on' : ''}" onclick="A.kotSendSet('full')">FULL KOT</button>
          <button type="button" class="${(ST.settings.kotSend || 'latest') === 'latest' ? 'on' : ''}" onclick="A.kotSendSet('latest')">LATEST KOT ONLY</button>
        </div>
        <div class="muted" style="font-size:10.5px;line-height:16px;margin-top:8px"><b>LATEST KOT ONLY</b> prints only the items sent now, labelled TICKET 1, TICKET 2, TICKET 3… by send. <b>FULL KOT</b> reprints the affected station’s complete history with every earlier ticket on the same page. Manual reprints and pay-first always print the full order.</div></div>
      <div class="field" style="margin-top:14px"><label>Show money on KOT</label>
        <div style="display:flex;align-items:center;gap:10px;margin-top:8px">
          <button type="button" class="sw ${ST.settings.kotMoney !== false ? 'on' : ''}" id="s-kot-money" title="Show money on KOT" onclick="A.kotMoneySet(${ST.settings.kotMoney !== false ? 'false' : 'true'})"><i></i></button>
          <span class="muted" style="font-size:10.5px;line-height:16px">${ST.settings.kotMoney !== false ? 'On — every item prints its amount and “qty x unit”, same as the bill.' : 'Off — no prices on the KOT: items and quantities only, like the old kitchen ticket.'}</span>
        </div></div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Print roll size</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">Thermal roll width — applies to KOTs and bills. 57 mm is the classic 58 mm stock.</div>
      <div class="seg2" id="s-roll-seg" style="margin-top:12px">
        <button type="button" class="${ST.settings.rollSize !== '80' ? 'on' : ''}" onclick="A.rollSet('57')">57 mm</button>
        <button type="button" class="${ST.settings.rollSize === '80' ? 'on' : ''}" onclick="A.rollSet('80')">80 mm</button>
      </div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Print style</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">Ticket look — Style 1 is the new thermal-mono layout (Roboto Mono, spaced items); Style 2 is the previous design.</div>
      <div class="field" style="margin-top:12px"><label>Bill print style</label>
        <div class="seg2" id="s-bstyle-seg" style="margin-top:8px">
          <button type="button" class="${ST.settings.billStyle !== '2' ? 'on' : ''}" onclick="A.billStyleSet('1')">Style 1</button>
          <button type="button" class="${ST.settings.billStyle === '2' ? 'on' : ''}" onclick="A.billStyleSet('2')">Style 2</button>
        </div></div>
      <div class="field" style="margin-top:12px"><label>KOT print style</label>
        <div class="seg2" id="s-kstyle-seg" style="margin-top:8px">
          <button type="button" class="${ST.settings.kotStyle !== '2' ? 'on' : ''}" onclick="A.kotStyleSet('1')">Style 1</button>
          <button type="button" class="${ST.settings.kotStyle === '2' ? 'on' : ''}" onclick="A.kotStyleSet('2')">Style 2</button>
        </div></div>
    </div>` : ''}
    ${can('menu.cats') ? vCatsAdmin('menu') : ''}
    ${can('exp.edit') ? vCatsAdmin('expense') : ''}
    ${can('settings.tables') ? `<div class="card" style="padding:16px">
      <div class="ch">Floors &amp; tables</div>
      <div class="muted" style="font-size:11px;line-height:16px;margin-top:10px">Add or rename floors, add or remove tables, change seats. Every floor needs at least one table. Tables with an open order can't be removed.</div>
      ${vFloorsAdmin()}
      <div class="flooradd"><input id="nf-name" placeholder="New floor name — e.g. Rooftop" maxlength="30"><button class="btn light" onclick="A.floorAdd()">＋ Add floor</button></div>
    </div>` : ''}
    ${can('settings.coupons') ? vCouponsCard() : ''}
  </div>`, true);
}
const CP_CHANNELS = ['Table', 'Takeaway', 'Booking food', 'Booking rent'];
function vCouponsCard() {
  const list = COUPONS;
  const today = dayNow();
  const rows = !list ? '<div class="empty">Loading coupons…</div>' : list.length ? list.map(cp => {
    const gives = cp.type === 'pct' ? `<b>${cp.val}%</b> off${cp.max ? `<div class="muted" style="font-size:11px">max ${fmtMoney(cp.max)}</div>` : ''}` : `<b>${fmtMoney(cp.val)}</b> off`;
    const ch = CP_CHANNELS.filter(k => (cp.channels || {})[k]).join(' + ') || '—';
    const cond = `${cp.min ? `Min bill ${fmtMoney(cp.min)} · ` : ''}${ch}`;
    const expired = cp.until && cp.until < today;
    const valid = cp.from || cp.until ? `${cp.from ? fmtD(cp.from) : '…'} – ${cp.until ? fmtD(cp.until) : '…'}` : 'No expiry';
    return `<div class="ac-row"><div class="ac-main"><b><span class="fin-badge purple">${esc(cp.code)}</span> ${cp.campaign ? esc(cp.campaign) : ''}</b><small>${gives.replace(/<[^>]+>/g, '')} · ${esc(cond)} · ${expired ? '<span style="color:var(--red)">expired ' + esc(fmtD(cp.until)) + '</span>' : esc(valid)} · used ${cp.uses || 0}${cp.usesMax ? ' / ' + cp.usesMax : ''}</small></div><div class="ac-do">${swBtn(cp.on, `A.couponOn('${cp.id}')`, cp.code + ' is on')}<button class="btn light mini2" onclick="A.couponModal('${cp.id}')">Edit</button><button class="ac-del" title="Delete" aria-label="Delete coupon ${esc(cp.code)}" onclick="A.couponDel('${cp.id}')">${BIN}</button></div></div>`;
  }).join('') : '<div class="empty">No coupons yet. Add one for a campaign, festival or regular guest.</div>';
  return `<div class="card" style="padding:16px"><div class="ch">Coupons &amp; discount references<button class="btn light mini2" style="margin-left:auto" onclick="A.couponModal()">＋ Add coupon</button></div><div class="muted" style="font-size:11px;line-height:16px;margin:8px 0 10px">A coupon is the rule (what may be given); the reference on a bill is whose name it was given under. Deleting asks twice and keeps the coupon 120 days. Bills that used it keep their record.</div>${rows}</div>`;
}

const setHead = (on, acts = '') => `<div class="head"><h1>Settings</h1>${acts}</div><div class="fl setnav">${[['settings', 'General'], ['bookset', 'Bookings'], ['people', 'People and devices'], ['roles', 'Roles'], ['activity', 'Activity'], ['recovery', 'Recovery'], ['internet', 'Internet'], ['organisation', 'Organisation']].filter(([id]) => SET_PAGES[id]()).map(([id, l]) => `<button class="pill ${id === on ? 'on' : ''}" ${id === on ? 'aria-current="page"' : ''} onclick="A.go('/admin/${id}')">${l}</button>`).join('')}</div>`;
function dataCard() {
  const live = ST.settings.live, cloud = ST.meta && ST.meta.cloud;
  return `<div class="card" id="s-data" style="padding:16px">
      <div class="ch">Data ${cloud ? '<span class="cp" style="background:#F5F2FF;color:#744CFF"><b style="background:#744CFF"></b>Cloud · Postgres</span>' : '<span class="cp"><b style="background:#12B76A"></b>Local · this computer</span>'}</div>
      <div class="datamode ${live ? 'live' : ''}"><b>${live ? 'Real data' : 'Sample data'}</b><span>${live ? 'Bills are never deleted automatically. The sample data tools are switched off.' : 'The sales, expenses and staff here are examples. When you are ready to open, start with real data.'}</span></div>
      ${live || !ST.me.owner ? '' : `<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
        <button class="btn" onclick="A.demo('clear')">Start with real data</button>
        <button class="btn light" onclick="A.demo('seed')">Reload sample data</button></div>`}
      <div class="muted" style="font-size:11.5px;line-height:18px;margin-top:14px">${cloud ? 'Your data is in your online Postgres database.' : 'Your data is on this computer, in the MegaPOS <b>data</b> folder.'} A backup is made every day.${SET_PAGES.recovery() ? ` To restore something, open <button class="lnk" onclick="A.go('/admin/recovery')">Recovery</button>.` : ''}</div>
      <div class="muted" style="font-size:11px;margin-top:10px">MegaPOS ${esc((ST.meta && ST.meta.version) || '')}</div>
    </div>`;
}

/* ---------- Settings › Recovery: deleted things + backups ---------- */
let REC = null, RECALL = false;
async function loadRecovery() { REC = await api('/api/recovery'); }
const fmtWhen = t => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const TRASH_KIND = { item: 'Menu item', expense: 'Expense', cash: 'Cash entry', category: 'Category', table: 'Table', floor: 'Floor', order: 'Order', line: 'Order item', person: 'Person', role: 'Role', booking: 'Booking', lounge: 'Lounge', charge: 'Charge on a booking' };
const BACKUP_WHY = { daily: 'Automatic', upgrade: 'Before an update', restore: 'Before a restore', golive: 'Before starting with real data', demo: 'Before reloading sample data', manual: 'Made by hand', support: 'Before changes by MegaPOS', org: 'Before changes by the organisation', link: 'Before connecting a main computer', sync: 'Before many records changed at once' };
function vRecovery() {
  if (!REC) return shell('Settings', ADMIN_TABS, `${setHead('recovery')}<div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const shown = RECALL ? REC.trash : REC.trash.slice(0, 25), fixed = REC.recoveries.find(r => r.at > Date.now() - 7 * 86400000);
  const size = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
  return shell('Settings', ADMIN_TABS, `${setHead('recovery')}
  ${fixed ? `<div class="recnote"><b>The data file was ${esc(fixed.why)} and was repaired on ${esc(fmtWhen(fixed.at))}.</b> The last change before that may be missing. Please check your latest bills.</div>` : ''}
  ${REC.backupError ? `<div class="recnote"><b>Today’s automatic backup failed.</b> Check that this computer has free disk space, then press Back up now.</div>` : ''}
  <div class="dgrid setgrid">
    ${can('access.recovery') ? `<section class="card" id="rec-trash" style="padding:16px"><div class="ch">Deleted things<span class="fcount">${REC.trash.length}</span></div>
      <div class="muted recsub">Kept for ${REC.days} days, then removed for good.</div>
      ${shown.map(t => `<div class="recrow"><div><b>${esc(t.name)}</b><small>${TRASH_KIND[t.kind] || ''}${t.amount ? ' · ' + fmt(t.amount) : ''} · ${esc(fmtWhen(t.at))}${t.by ? ' by ' + esc(t.by) : ''} · ${t.left} day${t.left === 1 ? '' : 's'} left</small></div><button class="btn light mini2" aria-label="Restore ${esc(t.name)}" onclick="A.trashRestore('${t.id}')">Restore</button></div>`).join('') || '<div class="empty">Nothing has been deleted.</div>'}
      ${REC.trash.length > shown.length ? `<button class="btn light" style="margin-top:12px" onclick="A.recAll()">Show all ${REC.trash.length}</button>` : ''}</section>` : ''}
    <section class="card" id="rec-backups" style="padding:16px"><div class="ch">Backups<button class="btn light mini2" onclick="A.backupNow()">Back up now</button></div>
      <div class="muted recsub">Made on the first change of every day. Daily copies are kept for 30 days, then one a week for ${REC.days} days.${ST.meta && ST.meta.cloud ? '' : ' They are on this computer, so download one to a USB drive now and then.'}</div>
      ${REC.backups.map(b => `<div class="recrow"><div><b>${esc(fmtWhen(b.at))}</b><small>${BACKUP_WHY[b.reason] || ''} · ${size(b.size)}</small></div><a class="btn light mini2" href="${apiUrl(`/api/backups/${b.id}?download=1`)}" download>Download</a><button class="btn light mini2" aria-label="Restore the backup from ${esc(fmtWhen(b.at))}" onclick="A.backupRestore('${b.id}')">Restore</button></div>`).join('') || '<div class="empty">The first backup is made with the next change.</div>'}</section>
  </div>`, true);
}

const GRIP = '<svg viewBox="0 0 16 16" aria-hidden="true">' + [3.5, 8, 12.5].map(y => `<circle cx="5.5" cy="${y}" r="1.4"/><circle cx="10.5" cy="${y}" r="1.4"/>`).join('') + '</svg>';
function vCatsAdmin(type) {
  const list = catsOf(type), exp = type === 'expense';
  return `<div class="card" id="s-cats-${type}" style="padding:16px">
      <div class="ch">${exp ? 'Expense categories' : 'Menu categories'}<span class="fcount">${list.length}</span></div>
      <div class="cathow">Hold a category and drag it to change the order; Uncategorized stays last. ${exp ? 'The list in Add expense follows this order.' : 'The order screen and the Menu page follow this order.'} Tap a color to change it.</div>
      <div class="catlist" data-type="${type}">${list.map(([c, col], i) => `<div class="catrow ${c === UNC ? 'fixed' : ''}" data-type="${type}" data-name="${esc(c)}">
        ${c === UNC ? '<span class="catgrip"></span>' : `<button class="catgrip" title="Hold and drag" aria-label="Move ${esc(c)}, place ${i + 1} of ${list.length - 1}. Use the up and down keys">${GRIP}</button>`}
        <button class="catcol" style="background:${col}" title="Change color" aria-label="Change color of ${esc(c)}" onclick="A.catColor(this)"></button>
        <span class="catname">${esc(c)}${c === UNC ? ' <span class="muted" style="font-weight:400">(default)</span>' : ''}</span><span class="fcount">${catWord(type, catCount(type, c))}</span>
        <button class="fdel" ${list.length < 2 || c === UNC ? 'disabled title="' + (c === UNC ? 'Fallback category — cannot be deleted' : 'Keep at least one category') + '"' : ''} aria-label="Delete ${esc(c)}" onclick="A.catDelete(this)">Delete</button></div>`).join('')}</div>
      <button class="btn light" style="margin-top:12px" onclick="A.catAdd('${type}')">＋ Add category</button>
    </div>`;
}

/* ---------- drag a category to its place. Mouse: press and move. Finger: hold a moment first, so the page can still be scrolled;
   on the dots it works at once. While something is dragged the page is not drawn again (MODAL_OPEN) ---------- */
let DRAG = null, DRAGGED = 0;
function dragLift() {
  const g = DRAG; if (!g || !g.row.isConnected || MODAL_OPEN) { DRAG = null; return; }
  const R = [...g.list.children].filter(r => !r.classList.contains('fixed')); // Uncategorized stays last
  Object.assign(g, { on: true, rows: R, from: R.indexOf(g.row), to: R.indexOf(g.row), top: R.map(r => r.offsetTop), h: R.map(r => r.offsetHeight), scroll: scrollY }); MODAL_OPEN = true;
  try { g.row.setPointerCapture(g.id); } catch {} g.row.classList.remove('press'); g.row.classList.add('lift'); g.list.classList.add('moving'); if (g.touch && navigator.vibrate) navigator.vibrate(12); dragEdge();
}
function dragMove() {
  const g = DRAG, n = g.rows.length - 1, h = g.h[g.from], max = g.top[n] + g.h[n] - g.top[g.from] - h, dy = Math.max(g.top[0] - g.top[g.from] - 6, Math.min(max + 6, g.last - g.y + scrollY - g.scroll)), top = g.top[g.from] + dy;
  g.row.style.transform = `translateY(${dy}px)`; g.to = g.rows.filter((r, i) => i !== g.from && (i > g.from ? top + h : top) > g.top[i] + g.h[i] / 2).length; // a row makes room when half of it is covered
  g.rows.forEach((r, i) => { if (i !== g.from) r.style.transform = i > g.from && i <= g.to ? `translateY(${-h}px)` : i < g.from && i >= g.to ? `translateY(${h}px)` : ''; });
}
/* near the top or bottom of the screen the page moves along */
function dragEdge() { const g = DRAG; if (!g || !g.on) return; const d = g.last < 70 ? g.last - 70 : g.last > innerHeight - 70 ? g.last - innerHeight + 70 : 0; if (d) { scrollBy(0, d / 5); dragMove(); } requestAnimationFrame(dragEdge); }
function dragEnd(ok) {
  const g = DRAG; DRAG = null; if (!g) return; clearTimeout(g.timer); g.row.classList.remove('press'); if (!g.on) return; DRAGGED = Date.now();
  const to = ok ? g.to : g.from, y = to > g.from ? g.top[to] + g.h[to] - g.top[g.from] - g.h[g.from] : g.top[to] - g.top[g.from], names = g.rows.map(r => r.dataset.name), [name] = names.splice(g.from, 1);
  g.list.classList.add('landing'); g.row.style.transform = `translateY(${y}px)`; if (!ok) g.rows.forEach(r => { if (r !== g.row) r.style.transform = ''; });
  setTimeout(() => { MODAL_OPEN = !!$('#modal-root .ovl'); if (to === g.from) { if (!MODAL_OPEN) render(); } else A.catMove(g.list.dataset.type, name, names[to] || UNC); }, 170);
}
document.addEventListener('pointerdown', e => {
  const row = e.target.closest('.catrow:not(.fixed)'); if (!row || e.button || DRAG || MODAL_OPEN || e.target.closest('.catcol,.fdel')) return;
  const touch = e.pointerType !== 'mouse', g = DRAG = { row, list: row.parentElement, id: e.pointerId, x: e.clientX, y: e.clientY, last: e.clientY, touch, wait: touch && !e.target.closest('.catgrip') };
  if (g.wait) { row.classList.add('press'); g.timer = setTimeout(() => { if (DRAG === g) { g.wait = false; dragLift(); } }, 260); }
});
document.addEventListener('pointermove', e => {
  const g = DRAG; if (!g || e.pointerId !== g.id) return; g.last = e.clientY;
  if (!g.on) { const far = Math.hypot(e.clientX - g.x, e.clientY - g.y); if (g.wait) { if (far > 8) dragEnd(false); return; } if (far < 4) return; dragLift(); if (!DRAG) return; }
  dragMove();
});
document.addEventListener('pointerup', e => { if (DRAG && e.pointerId === DRAG.id) dragEnd(true); });
document.addEventListener('pointercancel', e => { if (DRAG && e.pointerId === DRAG.id) dragEnd(false); });
document.addEventListener('touchmove', e => { if (DRAG && DRAG.on) e.preventDefault(); }, { passive: false }); // no scrolling while dragging
document.addEventListener('contextmenu', e => { if (DRAG && DRAG.touch) e.preventDefault(); });
document.addEventListener('click', e => { if (Date.now() - DRAGGED < 300 && e.target.closest('.catlist')) { e.preventDefault(); e.stopPropagation(); } }, true); // letting go is not a click
document.addEventListener('keydown', e => {
  if (DRAG && DRAG.on && e.key === 'Escape') return dragEnd(false);
  const b = e.target.closest && e.target.closest('.catgrip'); if (!b || !['ArrowUp', 'ArrowDown'].includes(e.key)) return; e.preventDefault();
  const { type, name } = b.closest('.catrow').dataset, L = catsOf(type).map(c => c[0]), i = L.indexOf(name), up = e.key === 'ArrowUp'; if (up ? i > 0 : i < L.length - 2) A.catMove(type, name, up ? L[i - 1] : L[i + 2], false, true);
});

/* ---------- category picker + create form (Add menu item / Add expense / Settings) ---------- */
function swatches(type, sel) {
  const used = {}; catsOf(type).forEach(([c, col]) => { const k = col.toUpperCase(); used[k] = used[k] || c; });
  sel = sel.toUpperCase();
  const custom = !CAT_COLORS.includes(sel);
  return `<div class="swatches" id="cat-colors" data-color="${sel}">${CAT_COLORS.map(c => `<button type="button" class="swatch ${c === sel ? 'on' : ''}" data-c="${c}" style="background:${c}" title="${used[c] ? 'Used by ' + esc(used[c]) : c}" aria-label="Color ${c}" onclick="A.catSwatch(this.dataset.c)"></button>`).join('')}
    <label class="swatch custom ${custom ? 'on' : ''}" title="Any other color"${custom ? ` style="background:${sel}"` : ''}><input type="color" id="cat-custom" value="${sel.toLowerCase()}" aria-label="Custom color" oninput="A.catSwatch(this.value)"></label></div>`;
}
const catForm = type => `<div class="field"><label for="cat-name">Category name</label><input id="cat-name" maxlength="30" autocomplete="off" placeholder="${type === 'expense' ? 'e.g. Marketing' : 'e.g. Soup'}" onkeydown="if(event.key==='Enter'){event.preventDefault();A.catEnter('${type}')}"></div>
    <div class="field" style="margin-bottom:0"><label>Color</label>${swatches(type, freeColor(type))}</div>`;
function catOptions(type, sel) {
  let names = catsOf(type).map(c => c[0]);
  if (sel && !names.includes(sel)) names.unshift(sel); // old item whose category is no longer listed
  return names.map(c => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
}
function catField(type, sel) {
  const id = type === 'expense' ? 'e-cat' : 'm-cat', cur = sel || UNC; // Uncategorized is the default category
  return `<div class="field"><label for="${id}">Category</label>
      <div class="catsel"><b class="cdot" id="cat-dot" style="background:${type === 'expense' ? expColor(cur) : catColor(cur)}"></b><select id="${id}" onchange="A.catDot('${type}')">${catOptions(type, cur)}</select><button type="button" class="btn light" id="cat-new-btn" onclick="A.catPanel('${type}', true)">＋ New category</button></div></div>
    <div id="cat-new"></div>`;
}
let CATDEL = null; // pending delete: { type, name, use, mode, to }

function vFloorsAdmin() {
  const floors = [...new Set(ST.tables.map(t => t.floor))];
  return floors.map(f => {
    const ts = ST.tables.filter(t => t.floor === f);
    return `<div class="floorblk">
      <div class="frow">
        <input class="fname" value="${esc(f)}" maxlength="30" onchange="A.floorRename('${esc(f)}', this)">
        <span class="fcount">${ts.length} table${ts.length !== 1 ? 's' : ''}</span>
        <button class="fdel" title="Delete floor and all its tables" onclick="A.floorDelete('${esc(f)}')">Delete floor</button>
      </div>
      <div class="tchips">${ts.map(t => `<button class="tchip" onclick="A.tableEdit('${t.id}')">${esc(t.name)} <i>${t.seats}p</i></button>`).join('')}
        <button class="tchip add" onclick="A.tableAdd('${esc(f)}')">＋ table</button></div>
    </div>`;
  }).join('');
}

const POS_TABS = [['Tables', '/tables'], ['Takeaway', '/takeaway'], ['Bookings', '/bookings'], ['Orders', '/orders'], ['Kitchen', '/kitchen'], ['Cafe', '/barista'], ['Bills', '/bills']];
const ADMIN_TABS = [['Dashboard', '/admin'], ['Account', '/admin/account'], ['Expenses', '/admin/expenses'], ['Sales', '/admin/sales'], ['Menu', '/admin/menu'], ['Staff', '/admin/staff'], ['Settings', '/admin/settings']];

/* ---------- modals ---------- */
A_modals = {
  startOrder(tid) {
    const t = ST.tables.find(x => x.id === tid);
    modal(`<h3>Start order · ${esc(t.name)}</h3>
    <div class="field"><label>Waiter — optional, can be added later from the Handled by box. Suggestions come from Staff management (call names); a new name is a day-hire.</label>
      <span class="wwrap"><input id="w-name" class="waiter-input" value="${ST.me.how === 'pin' && !can('bills.pay') ? esc(ST.me.name) : ''}" placeholder="Type to search — e.g. W for Wahid, Wasim…" oninput="A.waiterSuggest(this)" autocomplete="off"><div class="wdd"></div></span></div>
    <div class="field"><label>Guests</label>
      <div class="stepper" style="width:110px;justify-content:space-between;padding:8px 12px"><button onclick="A.gstep(-1)">−</button><b id="gval">2</b><button onclick="A.gstep(1)">+</button></div></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.createOrder('${tid}')">Open table →</button></div>`);
  },
  takeaway() {
    modal(`<h3>New ${esc(ST.settings.tkLabel || 'takeaway')} order</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px">${ST.settings.tkParcelFee ? `Flat packing charge ৳${ST.settings.tkParcelFee} will apply. ` : ''}A continuous pickup token is assigned automatically. Customer details optional.</div>
    <div class="field"><label>Customer name (optional)</label><input id="tk-n" placeholder="e.g. Rahim"></div>
    <div class="field"><label>Phone (optional)</label><input id="tk-p" placeholder="01XXX-XXXXXX"></div>
    <div class="field"><label>Pickup time (optional — for phone/WhatsApp orders)</label><input id="tk-t" type="time"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.createTK()">Create →</button></div>`);
  },
  async createTK() {
    const t = document.getElementById('tk-t').value;
    let pickupAt = null;
    if (t) { const [h, m] = t.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); pickupAt = d.getTime(); }
    try {
      const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: null, customerName: document.getElementById('tk-n').value, customerPhone: document.getElementById('tk-p').value, pickupAt }) });
      closeModalFn(); await refresh();
      toast(`${ST.settings.tkLabel || 'Takeaway'} ${o.token} #${o.no} opened`);
      location.hash = '#/t/' + o.id;
    } catch (e) { toast('⚠ ' + e.message); }
  },
  pay(o, mode) {
    if (typeof o === 'string') o = ST.orders.find(x => x.id === o);
    if (!o) return;
    const { left } = billOf(o), way = (m, l) => `<button onclick="A.pmethod('${o.id}','${m}','${mode || ''}')">${l}</button>`; // left below zero: the advance was more than the bill
    modal(`<h3>${mode === 'payfirst' ? 'Pay & print token' : 'Bill #' + o.no} · ${o.takeaway ? esc(ST.settings.tkLabel || 'Takeaway') + (o.token ? ' ' + o.token + ' #' + o.no : '') : esc(placeName(o))}</h3>
    <div class="sum" style="border:0;padding:0">${sumHTML(o, {}, 'Total due')}</div>
    ${left < 0 ? `<p class="hint">They paid more in advance than the bill. How do you give ${fmt(-left)} back?</p>` : ''}
    <div class="pm">${left === 0 && o.adv ? way('Cash', 'Close the bill, it is already paid') : way('Cash', '💵 Cash') + way('bKash', '📱 bKash · Bangla QR') + way('Nagad', '🧾 Nagad') + way('Card', '💳 Card')}</div>
    <div class="macts"><button class="btn light" onclick="A.printBill('${o.id}')">Print pre-bill</button><button class="btn light" onclick="A.close()">Close</button></div>`);
  },
  pmethod(oid, method, mode) {
    const o = ST.orders.find(x => x.id === oid), left = o ? billOf(o).left : 0;
    if (method === 'Cash' && left > 0) A.cash(oid, left, mode);
    else A.pay(oid, method, null, mode);
  },
  cash(oid, total, mode) {
    const o = ST.orders.find(x => x.id === oid);
    modal(`<h3>Cash payment · Bill #${o ? o.no : ''}</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px">Amount due: <b>${fmt(total)}</b></div>
    <div class="field"><label>Customer paid (৳)</label><input id="cash-amt" type="number" min="0" inputmode="numeric" placeholder="e.g. 2000" oninput="A.cashCalc(${total})"></div>
    <div class="qcash"><button onclick="A.cashFill(500,${total})">৳500</button><button onclick="A.cashFill(1000,${total})">৳1,000</button><button onclick="A.cashFill(1500,${total})">৳1,500</button><button onclick="A.cashFill(2000,${total})">৳2,000</button><button onclick="A.cashFill(5000,${total})">৳5,000</button><button onclick="A.cashFill(${total},${total})">Exact</button></div>
    <div class="cashret" id="cash-ret"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="cash-ok" disabled onclick="A.pay('${oid}','Cash',+document.getElementById('cash-amt').value,'${mode || ''}')">Confirm &amp; print →</button></div>`);
  },
  cashCalc(total) {
    const v = +document.getElementById('cash-amt').value || 0, el = document.getElementById('cash-ret'), ok = document.getElementById('cash-ok');
    el.style.fontSize = '15px';
    if (!v) { el.textContent = 'Enter the amount the customer handed over'; el.style.color = 'var(--muted)'; ok.disabled = true; return; }
    if (v >= total) { el.textContent = `Return ৳${(v - total).toLocaleString('en-IN')}`; el.style.color = 'var(--green)'; ok.disabled = false; }
    else { el.textContent = `Due ৳${(total - v).toLocaleString('en-IN')} — not enough`; el.style.color = 'var(--red)'; ok.disabled = true; }
  },
  cashFill(v, total) { document.getElementById('cash-amt').value = v; A.cashCalc(total); },
  async discType(oid, t) {
    try {
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discType: t || null }) });
      await refresh(); closeModalFn();
      if (ST.orders.find(x => x.id === oid)) A.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async discApply(oid) {
    try {
      const v = +document.getElementById('disc-val').value || 0;
      const o = ST.orders.find(x => x.id === oid);
      if (o && o.discType === 'pct' && v > 100) return toast('⚠ Max 100%');
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discVal: v }) });
      await refresh(); closeModalFn();
      if (ST.orders.find(x => x.id === oid)) A.billReview(oid);
      toast('Discount applied ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async discCoupon(oid) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    const inp = $('#disc-coupon'), out = $('#disc-coupon-out');
    if (o.discCoupon) { try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discCoupon: '' }) }); await refresh(); closeModalFn(); if (ST.orders.find(x => x.id === oid)) A.billReview(oid); toast('Coupon removed'); } catch (e) { toast('⚠ ' + e.message); } return; }
    const code = (inp.value || '').trim().toUpperCase(); if (!code) { if (out) { out.textContent = 'Type a code first'; out.style.color = 'var(--red)'; } return; }
    try {
      const ch = o.bookingId ? 'Booking food' : o.takeaway ? 'Takeaway' : 'Table';
      const r = await api(`/api/coupon-check?code=${encodeURIComponent(code)}&sub=${o.sub || 0}&channel=${encodeURIComponent(ch)}&phone=${encodeURIComponent(o.customerPhone || '')}`);
      if (r.error) { if (out) { out.textContent = '✕ ' + r.error; out.style.color = 'var(--red)'; } return; }
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discCoupon: code, discRef: $('#disc-ref') ? $('#disc-ref').value.trim() : (o.discRef || '') }) });
      await refresh(); closeModalFn(); if (ST.orders.find(x => x.id === oid)) A.billReview(oid); toast('Coupon ' + code + ' applied ✓');
    } catch (e) { if (out) { out.textContent = '✕ ' + e.message; out.style.color = 'var(--red)'; } else toast('⚠ ' + e.message); }
  },
  async discRef(oid) {
    const v = $('#disc-ref') ? $('#disc-ref').value.trim() : '';
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discRef: v }) }); await refresh(); const o = ST.orders.find(x => x.id === oid); if (o && $('#disc-ref')) $('#disc-ref').value = o.discRef || ''; if (v) toast('Reference saved ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  note(oid, iid) {
    const o = ST.orders.find(x => x.id === oid), it = o.items.find(i => i.id === iid);
    modal(`<h3>Note · ${esc(it.name)}</h3><div class="field"><textarea id="note-input" rows="2" placeholder="e.g. less spicy, no onion">${esc(it.note || '')}</textarea></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveNote('${oid}','${iid}')">Save note</button></div>`);
  },
  billReview(oid) {
    const o = ST.orders.find(x => x.id === oid);
    if (!o) return; loadRefs();
    const canEdit = o.status === 'bill' && !o.paidEarly && can('orders.changeSent');
    const row = i => `<div class="row"><span class="q">${canEdit ? `<span class="stepper"><button ${i.qty <= 1 ? 'disabled' : ''} onclick="A.billQty('${o.id}','${i.id}',-1)">−</button><b>${i.qty}×</b><button onclick="A.billQty('${o.id}','${i.id}',1)">+</button></span>` : `${i.qty}×`}</span><span>${esc(i.name)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : ''}</span><span class="br-amt"><span class="cur">৳</span>${((i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty).toLocaleString('en-IN')}${canEdit ? `<button class="del" title="Remove from bill" aria-label="Remove ${esc(i.name)} from the bill" onclick="A.rmBillItem('${o.id}','${i.id}')">✕</button>` : ''}</span></div>`;
    modal(`<h3>Bill review · ${o.takeaway && o.token ? o.token + ' #' + o.no : '#' + o.no}</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px;margin-bottom:10px">${canEdit ? 'Change quantity with − / + or remove items — even ones already sent to kitchen. The bill updates live.' : o.paidEarly || o.status === 'paid' ? 'The customer already paid, so the items cannot change.' : 'Check the bill with the customer before payment.'}</div>
    ${o.items.map(row).join('') || `<div class="empty">${o.bookingId ? 'No food on this bill.' : 'Every item was removed.'}</div>`}
    ${can('bills.discount') && !o.paidEarly ? (o.bookingId && o.waiting && o.rent ? `<div class="discrow"><span class="dlab">Discount</span><span class="muted" style="font-size:11.5px">The food discount is given on the final bill, when the guests are here. The space discount is set on the booking.</span></div>` : `<div class="discrow"><span class="dlab">Discount</span>
      <div class="dtyp">
        <button class="${o.discType === 'pct' ? 'on' : ''}" onclick="A.discType('${o.id}','pct')">%</button>
        <button class="${o.discType === 'amt' ? 'on' : ''}" onclick="A.discType('${o.id}','amt')">৳</button>
        <button class="${!o.discType ? 'on' : ''}" onclick="A.discType('${o.id}','')">None</button></div>
      ${o.discType ? `<input id="disc-val" class="din" type="number" min="0" value="${o.discVal || ''}" onchange="A.discApply('${o.id}')" oninput="A.discWhyLive()"><button class="btn light mini2" onclick="A.discApply('${o.id}')">Apply</button>` : ''}${ST.me.cap < 100 ? `<span class="muted" style="font-size:11px">Your limit is ${ST.me.cap}%</span>` : ''}</div>
    <div class="discrow" style="margin-top:6px"><span class="dlab">Coupon</span><input id="disc-coupon" class="din" style="text-transform:uppercase;flex:1" maxlength="20" placeholder="Code, e.g. EID10" value="${esc(o.discCoupon || '')}" oninput="A.discWhyLive()"><button class="btn light mini2" onclick="A.discCoupon('${o.id}')">${o.discCoupon ? 'Clear' : 'Check'}</button><span class="muted" id="disc-coupon-out" style="font-size:11px">${o.discCoupon ? '✓ ' + esc(o.discCoupon) + ' applied' : ''}</span></div>
    <div class="discrow" style="margin-top:6px"><span class="dlab">Reference</span><input id="disc-ref" class="din" style="flex:1" list="disc-refs" maxlength="60" placeholder="Whose name — e.g. Rafiq (owner) — family" value="${esc(o.discRef || '')}" onchange="A.discRef('${o.id}')" oninput="A.discWhyLive()"><datalist id="disc-refs">${(DISC_REFS || []).map(r => `<option>${esc(r)}</option>`).join('')}</datalist></div>
    ${discWhyLine(o.discCoupon || '', o.discRef || '', o.disc > 0, 'disc-why')}` ) : ''}
    <div class="sum" style="margin-top:12px">
      ${sumHTML(o, settled(o) ? {} : { parcel: `<div><span>Parcel packing</span><span style="display:inline-flex;gap:6px;align-items:center"><input id="pf-val" class="din" style="width:76px;height:30px;text-align:right" type="number" min="0" value="${o.parcelFlat || 0}" onchange="A.parcelApply('${o.id}')" title="Flat packing charge — edit and press Enter"></span></div>` })}</div>
    <div class="macts" style="justify-content:space-between">
      ${o.bookingId ? '<span></span>' : `<button class="btn light" style="color:var(--red)" onclick="A.voidOrder('${o.id}')">Void bill</button>`}
      <div style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn light" ${o.items.length || o.bookingId ? '' : 'disabled'} onclick="A.printBill('${o.id}')"><svg class="i" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>Print bill</button>
      <button class="btn light" onclick="A.close()">Keep editing</button>
      ${o.paidEarly ? `<button class="btn" onclick="A.close();A.collect('${o.id}')">Collect &amp; close</button>` : `<button class="btn" ${o.items.length || o.bookingId ? '' : 'disabled'} onclick="A.close();A_modals.pay(ST.orders.find(x=>x.id==='${o.id}'))">Take payment →</button>`}</div></div>`, 'brw');
  },
  choose(oid, m, groups) {
    modal(`<h3>${esc(m.name)}</h3><div class="muted" style="font-size:11px;margin-top:-8px;margin-bottom:14px">Choose option${groups.length > 1 ? 's' : ''} before adding</div>
    ${groups.map(g => `<div class="optg" data-g="${esc(g.g)}"><div class="optgt">${esc(g.g)}</div>
      ${g.c.map(c => `<button class="optc" data-l="${esc(c.l)}" onclick="A.pickOpt('${esc(g.g)}','${esc(c.l)}',this)">${esc(c.l)}${c.d ? ` <b style="color:var(--purple)">+${fmt(c.d)}</b>` : ''}</button>`).join('')}</div>`).join('')}
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="opt-add" disabled onclick="A.chooseAdd('${oid}','${m.id}')">Add to order →</button></div>`);
  },
  orderMenu(oid) {
    const o = ST.orders.find(x => x.id === oid);
    const canCancel = !o.items.some(i => i.sentAt);
    modal(`<h3>Order #${o.no}</h3><div class="macts" style="justify-content:flex-start">
    ${canCancel ? `<button class="btn light" style="color:var(--red)" onclick="A.cancelOrder('${oid}')">Cancel whole order</button>` : `<div class="muted" style="font-size:12px">Items already sent — ask the kitchen to void them manually.</div>`}</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Close</button></div>`);
  },
  exp() {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    modal(`<h3>Add expense</h3>
    <div class="field"><label>Date</label><input id="e-date" type="date" value="${today}"></div>
    ${catField('expense')}
    <div class="field"><label>Details</label><input id="e-det" placeholder="e.g. Gas cylinder refill"></div>
    <div class="field"><label>Place / note (optional)</label><input id="e-sub" placeholder="e.g. Reazuddin Bazar"></div>
    <div class="field"><label>Amount (৳)</label><input id="e-amt" type="number" min="1" placeholder="0"></div>
    <label class="catopt" style="display:flex;gap:8px;align-items:center;margin:2px 0 8px"><input type="checkbox" id="e-due" onchange="A.expDueToggle()"><span><b>Pay later (due)</b><small>Record it now, pay on a later day. Money counts on the payment day.</small></span></label>
    <div id="e-pay-box"><div class="field"><label>Paid by</label><select id="e-pay"><option>Cash</option><option>Bank</option><option>bKash</option><option>Nagad</option><option>Card</option></select></div></div>
    <div id="e-due-box" hidden><div class="field"><label>Due date</label><input id="e-dueDate" type="date" value="${today}"><small>Entry date is the date above. A reminder shows daily at the time set in Settings › Bookings until paid.</small></div></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveExpense()">Save expense</button></div>`);
  },
  catAdd(type) {
    modal(`<h3>New ${type === 'expense' ? 'expense' : 'menu'} category</h3>${catForm(type)}
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="cat-save" onclick="A.catAddSave('${type}')">Create category</button></div>`);
    $('#cat-name').focus();
  },
  catColor(type, name) {
    const cur = (catsOf(type).find(c => c[0] === name) || [])[1]; if (!cur) return;
    modal(`<h3>Color · ${esc(name)}</h3><div class="field" style="margin-bottom:0">${swatches(type, cur)}</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" data-type="${type}" data-name="${esc(name)}" onclick="A.catColorSave(this)">Save color</button></div>`);
  },
  /* step 1 — the warning: everything in the category + what should happen to it */
  catWarn() {
    const d = CATDEL, u = d.use, exp = d.type === 'expense', them = u.count === 1 ? 'it' : 'them';
    const others = catsOf(d.type).map(c => c[0]).filter(c => c !== d.name);
    const opts = others.includes(UNC) ? others : [...others, UNC]; // Uncategorized last, and the default
    if (!opts.includes(d.to)) d.to = UNC;
    modal(`<h3>Delete category · ${esc(d.name)}</h3>
    <div class="catwarn"><b>⚠ ${catWord(d.type, u.count)} ${u.count === 1 ? 'uses' : 'use'} this category</b>${exp ? `<span>Total ${fmtMoney(u.total)}</span>` : ''}</div>
    <div class="catuse">${u.rows.map(r => `<div><span>${esc(r.name)}${exp ? `<small>${esc(fmtD(r.date))} ${esc(r.date.slice(0, 4))}</small>` : r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span><span>${fmtMoney(r.amount)}</span></div>`).join('')}</div>
    <div class="catq">What should happen to ${them}?</div>
    <label class="catopt"><input type="radio" name="cd-mode" value="move" ${d.mode === 'move' ? 'checked' : ''} onchange="A.catDelMode()"><span><b>Move ${them} to another category</b><small>Uncategorized is preselected — they stay, just without a category.</small><select id="cd-to" aria-label="Move to" onchange="A.catDelMode('move')">${opts.map(c => `<option ${c === d.to ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></span></label>
    <label class="catopt danger"><input type="radio" name="cd-mode" value="delete" ${d.mode === 'delete' ? 'checked' : ''} onchange="A.catDelMode()"><span><b>Delete ${them} too</b><small>${exp ? 'Removed from expense reports. Your account balance will change.' : 'Removed from the menu. Past bills keep their records.'}</small></span></label>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="cd-next" onclick="A.catConfirm()">Continue</button></div>`);
  },
  /* step 2 — the actual confirmation */
  catConfirm() {
    const d = CATDEL, n = d.use.count, what = `<b>${catWord(d.type, n)}</b>`;
    const text = !n ? 'Nothing is using this category.'
      : d.mode === 'move' ? `${what} will move to <b>${esc(d.to)}</b>. Nothing else is removed.`
      : `${what}${d.type === 'expense' ? ` worth <b>${fmtMoney(d.use.total)}</b>` : ''} will be deleted with it.`;
    modal(`<h3>Are you sure you want to delete “${esc(d.name)}”?</h3><p class="catsure">${text}</p><div class="ask-keep">You can restore it from Settings › Recovery for 120 days.</div>
    <div class="macts">${n ? '<button class="btn light" id="cd-no" onclick="A_modals.catWarn()">No, go back</button>' : '<button class="btn light" id="cd-no" onclick="A.close()">No, keep it</button>'}<button class="btn danger" id="cd-yes" onclick="A.catDeleteYes()">${n && d.mode === 'delete' ? `Yes, delete category and ${catWord(d.type, n)}` : 'Yes, delete category'}</button></div>`);
    $('#cd-no').focus();
  },
  item(editId) {
    const m = editId ? ST.menu.find(x => x.id === editId) : null;
    OPTEDIT = JSON.parse(JSON.stringify(m ? (m.opts || []) : []));
    COMPS = ['kitchen', 'barista'].map(st => ({ raw: ((m && m.components) || []).filter(c => (c.station || 'kitchen') === st).map(c => c.name).join('\n'), station: st })).filter(r => r.raw);
    const allSubs = [...new Set(ST.menu.map(x => x.sub).filter(Boolean))];
    modal(`<h3>${m ? 'Edit' : 'Add'} menu item</h3>
    ${catField('menu', m && m.cat)}
    <div class="field"><label>Subcategory (optional) — e.g. Biryani, Grill, Curry</label>
      <input id="m-sub" list="sub-list" value="${m ? esc(m.sub || '') : ''}" placeholder="e.g. Biryani">
      <datalist id="sub-list">${allSubs.map(sc => `<option value="${esc(sc)}">`).join('')}</datalist></div>
    <div class="field"><label>Name (English)</label><input id="m-name" value="${m ? esc(m.name) : ''}"></div>
    <div class="field"><label>Name (Bangla)</label><input id="m-bn" value="${m ? esc(m.bn) : ''}"></div>
    <div class="field"><label>Price (৳)</label><input id="m-price" type="number" min="0" value="${m ? m.price : ''}"></div>
    <div class="field"><label>Parcel fee (৳) — packing charge added when this item is sold as takeaway, 0 = none</label><input id="m-pf" type="number" min="0" value="${m ? (m.parcelFee || 0) : 0}"></div>
    <div class="field"><label>Goes to — Kitchen = food, Cafe = drinks &amp; juice</label><select id="m-station"><option value="kitchen" ${!m || m.station !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${m && m.station === 'barista' ? 'selected' : ''}>Cafe (drinks &amp; juice)</option></select></div>
    <div class="field"><label>Combo components — each row goes to ONE station, one per line; quantity with “| 6” (e.g. Wings | 6). “＋ Add Items” adds another station row. Leave empty for normal items.</label>
      <div id="compedit">${compsEditHTML()}</div>
      <button class="mini" onclick="A.compAdd()">＋ Add Items</button></div>
    <div class="field"><label>Description — what's included (optional)</label><textarea id="m-desc" rows="2">${m ? esc(m.desc || '') : ''}</textarea></div>
    <div class="field"><label>Options — customer picks one per group before adding (e.g. Side: Turkish Rice (Basmati) / Naan / 50/50 Rice &amp; Naan). One choice per line; extra price: "Large | +50"</label>
      <div id="optedit">${optEditHTML()}</div>
      <button class="mini" onclick="A.optAdd()">＋ Add options</button></div>
    <div class="macts">${m ? `<button class="btn light" style="color:var(--red);margin-right:auto" onclick="A.delItem('${m.id}')">Delete</button>` : ''}
    <button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveItem(${m ? `'${m.id}'` : 'null'})">Save</button></div>`, 'wide');
    gateItem(!m);
  },
};

function selChips(i) { return (i.sel || []).length ? `<span class="selwrap">${i.sel.map(x => `<span class="selchip">${esc(x.l)}</span>`).join('')}</span>` : ''; }
function pickChip(o) {
  if (!o.pickupAt) return '';
  const mins = Math.round((o.pickupAt - Date.now()) / 60000);
  const [l, c] = mins < 0 ? [`pickup ${-mins}m overdue`, '#FF4B24'] : mins <= 15 ? [`pickup in ${mins}m`, '#E39B00'] : [`pickup in ${mins}m`, '#8A8D96'];
  return `<span class="pickchip" style="background:${c}">${l}</span>`;
}
const barTag = i => i && i.station === 'barista' && !(i.components || []).length ? ' <span class="bar-tag">☕</span>' : '';
function kotLines(o, station) {
  const out = [];
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const comps = (i.components || []).length ? i.components : [{ name: i.name, station: i.station || 'kitchen' }];
    const inSt = comps.filter(c => (c.station || 'kitchen') === station);
    /* selected options route by THEIR OWN station — a barista option on a food item rides the BOT */
    const selHere = (i.sel || []).filter(x => (x.station || 'kitchen') === station);
    if (inSt.length) {
      inSt.forEach((c, ci) => out.push({ qty: (c.qty || 1) * i.qty, name: c.name, sel: ci === 0 ? selHere : [], note: ci === 0 ? i.note : null }));
    } else if (selHere.length) {
      selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, sel: [], note: null }));
    }
  });
  return out;
}

/* ticket groups: parent plate lines with their components as children (recipe qty — never multiplied by order qty) */
function kotGroups(o, station) {
  const out = [];
  const meta = i => ({ bt: i.batchNo || i.batch || i.sentAt, st: (station === 'barista' ? i.cstatus : i.kstatus) || 'cooking' });
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const selHere = (i.sel || []).filter(x => (x.station || 'kitchen') === station);
    const comps = (i.components || []).length ? i.components : null;
    if (comps) {
      const inSt = comps.filter(c => (c.station || 'kitchen') === station);
      if (!inSt.length) {
        selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, children: [], sel: [], note: null, price: x.d || 0, ...meta(i) }));
        return;
      }
      out.push({ qty: i.qty, name: i.name, children: inSt.map(c => ({ qty: c.qty || 1, name: c.name })), sel: selHere, note: i.note, price: i.price, ...meta(i) });
    } else {
      if ((i.station || 'kitchen') === station) out.push({ qty: i.qty, name: i.name, children: [], sel: selHere, note: i.note, price: i.price, ...meta(i) });
      else selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, children: [], sel: [], note: null, price: x.d || 0, ...meta(i) }));
    }
  });
  return out;
}
const CUP_PATH = 'M432 128L448 128L448 368C448 403.3 419.3 432 384 432L192 432C156.7 432 128 403.3 128 368L128 128L432 128zM480 288L480 128L496 128C540.2 128 576 163.8 576 208C576 252.2 540.2 288 496 288L480 288zM480 368L480 320L496 320C557.9 320 608 269.9 608 208C608 146.1 557.9 96 496 96L128 96C110.3 96 96 110.3 96 128L96 368C96 421 139 464 192 464L384 464C437 464 480 421 480 368zM80 544C71.2 544 64 551.2 64 560C64 568.8 71.2 576 80 576L496 576C504.8 576 512 568.8 512 560C512 551.2 504.8 544 496 544L80 544z';
const CUPMARK = '<svg class="cupmark" viewBox="0 0 640 640" fill="#000"><path d="' + CUP_PATH + '"/></svg>';
function kotGroupsAll(o) {
  const out = [];
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const comps = (i.components || []).length ? i.components : [];
    out.push({ qty: i.qty, name: i.name, bt: i.batchNo || i.batch || i.sentAt, children: comps.map(c => ({ qty: c.qty || 1, name: c.name, cafe: c.station === 'barista' })), sel: i.sel || [], note: i.note, price: i.price, cafe: (i.station || 'kitchen') === 'barista' || comps.some(c => c.station === 'barista') });
  });
  return out;
}

/* ---------- actions ---------- */
let OPTEDIT = [];
let COMPS = []; // combo-component rows: {raw: names one per line, station: 'kitchen'|'barista'}
function compsEditHTML() {
  return COMPS.map((r, i) => `<div class="optedit crow"><textarea id="mc-${i}" rows="2" placeholder="Component name — one per line; quantity: Wings | 6">${esc(r.raw || '')}</textarea>
    <select id="mcs-${i}" class="stsel" title="Where these components go"><option value="kitchen" ${(r.station || 'kitchen') !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${r.station === 'barista' ? 'selected' : ''}>Cafe (drinks &amp; juice)</option></select>
    <button class="del" title="Remove row" onclick="A.compRm(${i})">✕</button></div>`).join('');
}
function compSync() {
  document.querySelectorAll('#compedit .optedit').forEach((el, i) => {
    if (!COMPS[i]) return;
    const ta = el.querySelector('textarea'), sel = el.querySelector('select');
    if (ta) COMPS[i].raw = ta.value;
    if (sel) COMPS[i].station = sel.value;
  });
}
function optEditHTML() {
  return OPTEDIT.map((g, i) => `<div class="optedit"><input id="og-${i}" value="${esc(g.g)}" placeholder="Group name (e.g. Side)">
    <div class="crow"><textarea id="oc-${i}" rows="2" placeholder="Turkish Rice (Basmati)&#10;Naan&#10;Large | +50">${esc(g.c ? g.c.map(c => c.l + (c.d ? ` | +${c.d}` : '')).join('\n') : (g.raw || ''))}</textarea>
    <select id="os-${i}" class="stsel" title="Where this option goes"><option value="kitchen" ${(g.station || 'kitchen') !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${g.station === 'barista' ? 'selected' : ''}>Cafe (drinks)</option></select></div>
    <button class="del" onclick="A.optRm(${i})">✕ Remove group</button></div>`).join('');
}
function optSync() {
  document.querySelectorAll('#optedit .optedit').forEach((el, i) => {
    if (!OPTEDIT[i]) return;
    const gn = el.querySelector('input'), gt = el.querySelector('textarea'), st = el.querySelector('select');
    if (gn) OPTEDIT[i].g = gn.value;
    if (gt) OPTEDIT[i].raw = gt.value;
    if (st) OPTEDIT[i].station = st.value;
  });
}
function parseOpts() {
  return OPTEDIT.map(g => ({ g: (g.g || '').trim(), station: g.station === 'barista' ? 'barista' : 'kitchen', c: (g.raw || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const mm = l.match(/^(.*?)\s*\|\s*\+(\d+)\s*$/);
    return mm ? { l: mm[1].trim(), d: +mm[2] } : { l: l, d: 0 };
  }) })).filter(g => g.g && g.c.length);
}

/* Render one KOT page. Every batch is labelled with the order's original global
   send number (TICKET 1..N). FULL KOT, manual reprints and pay-first pass the
   station's complete history; LATEST KOT ONLY passes only the newest batch, so
   the ticket shows just "TICKET N" and the items sent in that batch. */
function kotTicketHTML(o, items, kind) {
  if (!o || !items || !items.length) return '';
  kind = kind || 'kitchen';
  const btOf = i => i.batchNo || i.bt || i.batch || i.sentAt || 0;
  const allBts = [...new Set((o.items || []).filter(i => i.sentAt).map(btOf))].sort((a, b) => a - b);
  const bts = [...new Set(items.map(btOf))].sort((a, b) => a - b);
  const ticketNo = bt => {
    const original = (o.items || []).find(i => i.sentAt && btOf(i) === bt);
    if (original && original.batchNo) return original.batchNo;
    const i = allBts.indexOf(bt);
    return i >= 0 ? i + 1 : bts.indexOf(bt) + 1;
  };
  const style1 = ST.settings.kotStyle !== '2';
  const tname = o.takeaway ? `${ST.settings.tkLabel || 'Takeaway'}${o.token ? ' ' + o.token : ''}` : placeLine(o);
  const waiters = [...new Set([o.waiter, ...(o.waiters || [])].filter(Boolean))];
  const wline = `${waiters.length > 1 ? 'WAITERS' : 'WAITER'}: ${esc(waiters.length ? waiters.map(w => String(w).toUpperCase()).join(', ') : '—')}`;
  const now = new Date();
  const dstr = now.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short' }).toUpperCase();
  const tstr = now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
  const title = kind === 'barista' ? 'CAFE ORDER TICKET' : kind === 'all' ? 'KOT - ALL' : 'KITCHEN ORDER TICKET';
  /* Show money on: items carry the same two-line prices as the bill (name … amount, then "qty x unit").
     Show money off: the old price-less kitchen row — leading qty× column, no amounts. */
  const money = ST.settings.kotMoney !== false;
  const inner = i => `<b>${esc(i.name)}</b>${kind === 'all' && i.cafe ? CUPMARK : ''}${(i.sel || []).map(x => ` <span class="${style1 ? 'r-chip' : 'selchip'}">${esc(x.l)}</span>`).join('')}${i.note ? `<span class="note">· ${esc(i.note)}</span>` : ''}`;
  const kids = i => (i.children || []).length ? `<div class="kot-kids">${i.children.map(k => `<div class="kot-kid${style1 ? ' r-kid' : ''}"><span class="kot-qty">${k.qty || 1}×</span>${esc(k.name)}${kind === 'all' && k.cafe ? CUPMARK : ''}</div>`).join('')}</div>` : '';
  const row = i => !money
    ? `<div class="${style1 ? 'r-it ' : ''}kot-row"><span class="kot-qty">${i.qty}×</span><span>${inner(i)}${kids(i)}</span></div>`
    : style1
    ? `<div class="r-bl kot-row"><div class="r-bl1"><span class="nm">${inner(i)}</span><span class="pr">৳${lineAmt(i).toLocaleString('en-IN')}</span></div><div class="r-bl2">${i.qty} X ${unitPrice(i).toLocaleString('en-IN')}</div>${kids(i)}</div>`
    : `<div class="rc-bl kot-row"><div class="rc-bl1"><span class="nm">${inner(i)}</span><span class="pr">৳${lineAmt(i).toLocaleString('en-IN')}</span></div><div class="rc-bl2">${i.qty} X ${unitPrice(i).toLocaleString('en-IN')}</div>${kids(i)}</div>`;
  const body = bts.map(bt => `<div class="kot-batch-label">Ticket ${ticketNo(bt)}</div>${items.filter(i => btOf(i) === bt).map(row).join('')}`).join('');
  const meta = `<div class="two"><span>DATE: ${dstr}</span><span>TIME: ${tstr}</span></div>
    ${o.takeaway ? `<div class="${style1 ? 'r-tk' : 'rc-tk'}">${esc(ST.settings.tkLabel || 'Takeaway').toUpperCase()}${o.token ? ' · ' + esc(o.token) : ''} · #${o.no}</div>` : `<div class="${style1 ? 'r-tk' : 'rc-tk'}">${esc(tname)}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>${o.bookingId ? `<div>BOOKING B-${o.bookNo} · ${esc(o.customerName || '')}</div>` : ''}<div>${wline}</div>`}`;
  return style1 ? `<div class="rcpt rcpt1 kot kot-page">
    ${ST.settings.logo ? `<img class="r-logo" src="${esc(ST.settings.logo)}" alt="logo">` : ''}
    <div class="r-name">${esc(ST.settings.name).toUpperCase()}</div>
    <div class="r-title">${title} · ${noOf(o)}</div><div class="r-dash"></div>
    <div class="r-meta">${meta}</div><div class="r-dash"></div><div class="r-items">${body}</div></div>`
    : `<div class="rcpt kot kot-page"><div class="rc-name">${esc(ST.settings.name)}</div><div class="rc-kot">${title}</div>
    <div class="rc-sub">${noOf(o)}</div><div class="kot-meta">${meta}</div><div class="kot-dash"></div><div class="kot-items">${body}</div></div>`;
}

const A = {
  billSearch(q) { BILLQ = q; render(); const el = $('#bill-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  mSearch(q) { MQ = q; render(); const el = $('#m-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  tkSearch(q) { TQ = q; render(); const el = $('#tk-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  oSearch(q) { OQ = q; render(); const el = $('#ord-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  expSearch(q) { EXPQ = q; render(); const el = $('#exp-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  /* delegates to A_modals (modals + shared actions) */
  pmethod(oid, m, mode) { A_modals.pmethod(oid, m, mode); },
  cash(oid, total, mode) { A_modals.cash(oid, total, mode); },
  cashCalc(total) { A_modals.cashCalc(total); },
  cashFill(v, total) { A_modals.cashFill(v, total); },
  discType(oid, t) { A_modals.discType(oid, t); },
  discApply(oid) { A_modals.discApply(oid); },
  discCoupon(oid) { A_modals.discCoupon(oid); },
  discRef(oid) { A_modals.discRef(oid); },
  billReview(oid) { A_modals.billReview(oid); },
  go(h) { location.hash = '#/' + String(h).replace(/^\/+/, ''); },
  close() { closeModalFn(); },
  askNo() {
    const from = ASK && ASK.from; ASK = null; const el = $('#ask'); if (el) el.remove();
    if (!$('#modal-root .ovl')) closeModalFn();
    if (from && from.isConnected) from.focus();
  },
  askTyped(v) { $('#ask-yes').disabled = v.trim() !== ASK.type; },
  async askYes() {
    const a = ASK, el = $('#ask'); if (!a || !el || $('#ask-yes').disabled) return;
    const v = { typed: ($('#ask-in') || {}).value, pick: ($('#ask-pick') || {}).value, staff: !!($('#ask-staff') || {}).checked };
    ASK = null; el.remove(); if (!a.over) closeModalFn();
    try { await a.fn(v); } catch (e) { toast('⚠ ' + e.message); }
  },
  /* tables */
  takeaway() { A_modals.takeaway(); },
  createTK() { A_modals.createTK(); },
  floor(f) { FLOOR = f; render(); },
  gstep(d) { const el = $('#gval'); el.textContent = Math.max(1, Math.min(20, +el.textContent + d)); },
  async startOrder(tid) { A_modals.startOrder(tid); },
  async createOrder(tid) {
    const guests = tid ? +($('#gval') || {}).textContent || 2 : 1;
    const waiter = (($('#w-name') || {}).value || '').trim();
    try { const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: tid, guests, waiter }) }); closeModalFn(); await refresh(); toast(`${tid ? 'Table ' + tid : 'Takeaway'} opened · order #${o.no}${o.waiter ? ' · ' + o.waiter : ''}`); location.hash = '#/t/' + o.id; }
    catch (e) { toast('⚠ ' + e.message); }
  },
  /* order view */
  cat(c) { CAT = c; SUB = 'All'; render(); },
  sub(sc) { SUB = sc; render(); },
  async addItem(oid, mid) {
    const m = ST.menu.find(x => x.id === mid);
    const groups = (m.opts || []).filter(g => g.c.length > 1);
    if (groups.length) return A_modals.choose(oid, m, groups);
    A._addItem(oid, mid, []);
  },
  async _addItem(oid, mid, sel) {
    const n = bkEach(ST.orders.find(x => x.id === oid), ST.menu.find(x => x.id === mid), sel);
    const snap = optimistic(oid, o => {
      const mi = ST.menu.find(x => x.id === mid);
      if (!mi) return;
      const same = a => JSON.stringify(a || []);
      const ex = o.items.find(i => i.menuId === mi.id && !i.sentAt && !i.note && same(i.sel) === same(sel));
      if (ex) ex.qty += n;
      else o.items.push({ id: 'tmp_' + Date.now(), menuId: mi.id, name: mi.name, price: mi.price, pf: mi.parcelFee || 0, qty: n, note: null, sel: sel || [], sentAt: null });
    });
    try { await api(`/api/orders/${oid}/items`, { method: 'POST', body: JSON.stringify({ menuId: mid, qty: n, sel }) }); await refresh(); if (n > 1) toast(`${n}× ${ST.menu.find(x => x.id === mid).name}, one for each guest. Tap the number to change it`); }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  pickOpt(g, l, btn) {
    const w = btn.closest('.optg');
    w.querySelectorAll('.optc').forEach(b => b.classList.remove('sel'));
    btn.classList.add('sel');
    const all = [...document.querySelectorAll('#modal-root .optg')].every(x => x.querySelector('.optc.sel'));
    const add = document.querySelector('#opt-add');
    if (add) add.disabled = !all;
  },
  async chooseAdd(oid, mid) {
    const sel = [...document.querySelectorAll('#modal-root .optg')].map(w => ({ g: w.dataset.g, l: w.querySelector('.optc.sel').dataset.l }));
    closeModalFn(); A._addItem(oid, mid, sel);
  },
  async qty(oid, iid, q) {
    if (q <= 0) return A.rmItem(oid, iid); // lowering to zero is a delete, so it asks too
    const snap = optimistic(oid, o => {
      { const it = o.items.find(i => i.id === iid); if (it) it.qty = q; }
    });
    try { await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ qty: q }) }); await refresh(); }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  rmItem(oid, iid) {
    const o = ST.orders.find(x => x.id === oid), it = o && o.items.find(i => i.id === iid); if (!it) return;
    const last = o.items.length === 1 && o.status === 'open' && !o.bookingId;
    ask({ t: `Remove ${it.name}?`, y: 'Yes, remove', p: `It has not been sent to the kitchen. <b>${fmt(lineAmt(it))}</b> comes off the bill.${last ? ` It is the only item, so the order for ${esc(orderName(o))} closes too.` : ''}`,
      fn: async () => {
        const snap = optimistic(oid, x => { x.items = x.items.filter(i => i.id !== iid); });
        try { await api(`/api/orders/${oid}/items/${iid}`, DEL); await refresh(); toast(`${it.name} removed`); }
        catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
      } });
  },
  noteModal(oid, iid) { A_modals.note(oid, iid); },
  async saveNote(oid, iid) { await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ note: $('#note-input').value }) }); closeModalFn(); await refresh(); toast('Note saved'); },
  async guests(oid, d) { const o = ST.orders.find(x => x.id === oid); await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ guests: o.guests + d }) }); await refresh(); },
  /* how: sure = asked already · auto = a booking whose time has come (autoSend in bookings.js); the server lets only the first screen do it */
  async send(oid, how) {
    const oo = ST.orders.find(x => x.id === oid);
    const hadPending = oo ? oo.items.some(i => !i.sentAt) : false;
    if (!hadPending) return how === 'auto' ? null : toast('⚠ Nothing new to send');
    if (oo.waiting && !how) return bkSendAsk(oo);
    const snap = optimistic(oid, o => {
      const t = Date.now(), batchNo = (o.sendSeq || 0) + 1;
      o.sendSeq = batchNo;
      o.items.forEach(i => { if (!i.sentAt) { i.sentAt = t; i.batch = t; i.batchNo = batchNo; } });
      if (o.status !== 'paid') o.status = 'cooking';
    });
    try {
      await api(`/api/orders/${oid}/send`, { method: 'POST', ...(how === 'auto' ? { body: '{"auto":1}' } : {}) });
      await refresh(); const said = how === 'auto' ? `The food for ${orderName(oo)} went to the kitchen` : 'Sent to kitchen 🔥';
      const mode = ST.settings.kotMode || 'split';
      const latestOnly = (ST.settings.kotSend || 'latest') === 'latest';
      const fr = ST.orders.find(x => x.id === oid);
      if (mode !== 'off' && fr) {
        const latestBatch = fr.sendSeq || fr.sentAt;
        const batchOf = i => i.batchNo || i.batch || i.sentAt;
        const touched = items => items.some(i => (i.bt || i.sentAt) === latestBatch);
        /* LATEST KOT ONLY: the ticket carries only this send's batch. FULL KOT: the
           ticket carries the station's complete history. Either way each batch keeps
           its original global number, and only stations touched by this send print. */
        const src = latestOnly ? { ...fr, items: fr.items.filter(i => i.sentAt && batchOf(i) === latestBatch) } : fr;
        const docs = [];
        if (mode === 'all') {
          const all = kotGroupsAll(src);
          if (all.length) docs.push({ o: src, items: all, kind: 'all' });
        } else {
          const kitchen = kotGroups(src, 'kitchen'), cafe = kotGroups(src, 'barista');
          if (touched(kitchen)) docs.push({ o: src, items: kitchen, kind: 'kitchen' });
          if (touched(cafe)) docs.push({ o: src, items: cafe, kind: 'barista' });
        }
        const printed = A.printKOTDocuments(docs);
        toast(said + (printed ? ` · ${printed} ticket${printed > 1 ? 's' : ''} printed` : ''));
      } else toast(said);
    }
    catch (e) { rollbackOrder(oid, snap); if (how !== 'auto') toast('⚠ ' + e.message); else await refresh(true); }
  },
  async ready(oid) { await api(`/api/orders/${oid}/ready`, { method: 'POST' }); await refresh(); toast('Marked ready ✓'); },
  async baristaDone(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST' }); await refresh(); toast('☕ Drinks done ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async baristaReady(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST' }); await refresh(); toast('☕ Drinks ready ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async baristaServed(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST', body: JSON.stringify({ serve: 1 }) }); await refresh(); toast('☕ Drinks served ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async served(oid) { await api(`/api/orders/${oid}/served`, { method: 'POST' }); await refresh(); },
  orderMenu(oid) { A_modals.orderMenu(oid); },
  cancelOrder(oid) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    ask({ t: `Cancel order #${o.no}?`, n: 'No, keep the order', y: 'Yes, cancel order', keep: !!o.items.length, p: `${o.items.length ? `${nItems(o.items.length)} worth <b>${fmt(o.total)}</b> will be removed. ` : ''}Nothing has been sent to the kitchen yet.${o.takeaway ? '' : ` ${esc(orderName(o)).replace(/^t/, 'T')} becomes free.`}`,
      fn: async () => { await api(`/api/orders/${oid}`, DEL); await refresh(); location.hash = '#/tables'; toast('Order cancelled'); } });
  },
  async billModal(oid) {
    try {
      await api(`/api/orders/${oid}/bill`, { method: 'POST' });
      await refresh();
      A_modals.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  rmBillItem(oid, iid) {
    const o = ST.orders.find(x => x.id === oid), it = o && o.items.find(i => i.id === iid); if (!it) return;
    ask({ t: `Remove ${it.name} from the bill?`, y: 'Yes, remove', p: `${it.sentAt ? 'It was already sent to the kitchen and may be made. ' : ''}<b>${fmt(lineAmt(it))}</b> comes off bill #${o.no}.`,
      fn: async () => {
        try { await api(`/api/orders/${oid}/items/${iid}`, DEL); await refresh(); toast(`${it.name} removed`); } catch (e) { toast('⚠ ' + e.message); }
        const now = ST.orders.find(x => x.id === oid);
        if (now && now.status === 'bill') A_modals.billReview(oid);
      } });
  },
  async billQty(oid, iid, d) {
    const o = ST.orders.find(x => x.id === oid), it = o && o.items.find(i => i.id === iid);
    if (!it) return;
    const nq = it.qty + d;
    if (nq < 1) return;
    try {
      await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ qty: nq }) });
      await refresh(); closeModalFn();
      const oo = ST.orders.find(x => x.id === oid);
      if (oo && oo.status === 'bill') A_modals.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  voidOrder(oid) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    ask({ t: `Void bill #${o.no}?`, n: 'No, keep the bill', y: 'Yes, void bill', keep: !!o.items.length, p: `${nItems(o.items.length)} worth <b>${fmt(o.total)}</b> will be removed without payment.${o.takeaway ? '' : ` ${esc(orderName(o)).replace(/^t/, 'T')} becomes free.`}${o.paidEarly ? ` <b>The customer already paid ${fmt(o.paidAmt || o.total)}.</b> This also comes off today’s sales.` : ' Use this only for cancelled orders or mistakes.'}`,
      fn: async () => { await api(`/api/orders/${oid}?force=1`, DEL); await refresh(); location.hash = '#/tables'; toast('Bill voided'); } });
  },
  async printBill(ref) {
    A.rollCss();
    const o = typeof ref === 'object' ? ref : (ST.orders.find(x => x.id === ref) || await api(`/api/orders/${ref}`).catch(() => null));
    if (!o) { toast('⚠ Order not found'); return; }
    const paid = o.status === 'paid' || !!o.paidEarly;
    const tkLbl2 = ST.settings.tkLabel || 'Takeaway';
    const b = billOf(o), lines = b.lines.filter(l => l.amount || ['sub', 'vat', 'svc', 'rent'].includes(l.k)), taka = n => (n < 0 ? '−' : '') + '৳' + Math.abs(n).toLocaleString('en-IN'), num = o.takeaway && o.token ? esc(o.token) + ' #' + o.no : noOf(o);
    const when = new Date(o.paidAt || o.earlyPayAt || Date.now()).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
    const wText = wl => `${wl.length > 1 ? 'WAITERS' : 'WAITER'}: ${esc(wl.length ? wl.map(w => String(w).toUpperCase()).join(', ') : '—')}`;
    const rows = o.items.map(i => `<div class="rc-bl"><div class="rc-bl1"><span class="nm">${esc(i.name)}${(i.sel || []).map(x => ` <span class="selchip">${esc(x.l)}</span>`).join('')}</span><span class="pr">৳${lineAmt(i).toLocaleString('en-IN')}</span></div><div class="rc-bl2">${i.qty} X ${unitPrice(i).toLocaleString('en-IN')}</div>${i.note ? `<div class="rc-note">NOTE: ${esc(i.note)}</div>` : ''}</div>`).join('');
    if (ST.settings.billStyle !== '2') {
      /* print style 1 — new thermal-mono design (Roboto Mono, items gap +50%) */
      const dt = new Date(o.paidAt || o.earlyPayAt || Date.now());
      const dstr = dt.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short' }).toUpperCase();
      const tstr = dt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase();
      const wl1 = [...new Set([o.waiter, ...(o.waiters || [])].filter(Boolean))];
      const rows1 = o.items.map(i => {
        const amt = lineAmt(i).toLocaleString('en-IN');
        const chips = (i.sel || []).map(x => ` <span class="r-chip">${esc(x.l)}</span>`).join('');
        return `<div class="r-bl"><div class="r-bl1"><span class="nm">${esc(i.name).toUpperCase()}${chips}</span><span class="pr">৳${amt}</span></div><div class="r-bl2">${i.qty} X ${unitPrice(i).toLocaleString('en-IN')}</div>${i.note ? `<div class="r-sub">NOTE: ${esc(i.note).toUpperCase()}</div>` : ''}</div>`;
      }).join('');
      document.getElementById('print-root').innerHTML = `<div class="rcpt rcpt1">
      ${ST.settings.logo ? `<img class="r-logo" src="${ST.settings.logo}" alt="logo">` : ''}
      <div class="r-name">${esc(ST.settings.name).toUpperCase()}</div>
      ${ST.settings.addr ? `<div class="r-addr">${esc(ST.settings.addr)}</div>` : ''}
      ${ST.settings.phone ? `<div class="r-addr">${esc(ST.settings.phone)}</div>` : ''}
      <div class="r-title">${paid ? 'FINAL BILL' : 'PRE-BILL'} · ${num}</div>
      <div class="r-dash"></div>
      ${o.takeaway ? `<div class="r-tk">${esc(tkLbl2).toUpperCase()}</div>` : ''}
      <div class="r-meta">
        <div class="two"><span>DATE: ${dstr}</span><span>TIME: ${tstr}</span></div>
        ${o.takeaway ? '' : `<div class="r-tk">${esc(placeLine(o))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>${o.bookingId ? `<div>BOOKING B-${o.bookNo}</div>` : ''}`}
        ${o.takeaway ? '' : `<div>${wText(wl1)}</div>`}
        ${o.takeaway && o.customerName ? `<div>CUSTOMER: ${esc(o.customerName).toUpperCase()}</div>` : ''}
        ${!o.takeaway && (o.customerName || o.customerPhone) ? `<div>${esc(o.customerName || '')}${o.customerPhone ? ' · ' + esc(o.customerPhone) : ''}</div>` : ''}
        ${o.takeaway && o.pickupAt ? `<div>PICKUP: ${new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()}</div>` : ''}
      </div>
      <div class="r-dash"></div>
      <div class="r-items">${rows1 || '<div class="r-bl"><div class="r-bl1"><span class="nm">NO ITEMS</span></div></div>'}</div>
      <div class="r-dash"></div>
      ${lines.map(l => `<div class="r-tot"><span>${esc(l.name).toUpperCase()}</span><span>${taka(l.amount)}</span></div>`).join('')}
      <div class="r-total"><span>TOTAL</span><span>${taka(b.total)}</span></div>
      ${b.adv.map(l => `<div class="r-tot"><span>${esc(l.name).toUpperCase()}</span><span>${taka(l.amount)}</span></div>`).join('')}
      ${b.adv.length && !paid ? `<div class="r-total ${b.left < 0 ? 'r-red' : ''}"><span>${b.left < 0 ? 'TO GIVE BACK' : 'LEFT TO PAY'}</span><span>${b.left < 0 ? '−' : ''}৳${Math.abs(b.left).toLocaleString('en-IN')}</span></div>` : ''}
      ${o.paidAmt ? `<div class="r-tot"><span>CUSTOMER PAID (${esc((o.method || 'Cash').toUpperCase())})</span><span>৳${o.paidAmt.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.change ? `<div class="r-tot r-red"><span>RETURNED</span><span>−৳${o.change.toLocaleString('en-IN')}</span></div>` : ''}
      ${paid ? '' : '<div class="r-unpaid">NOT PAID YET</div>'}
      <div class="r-thanks">THANK YOU — PLEASE VISIT AGAIN!</div>
      <div class="r-foot">MEGAPOS · BILL ${noOf(o)}<br>ONE STOP SOLUTION FOR RESTAURANT MANAGEMENT</div></div>`;
    } else {
    document.getElementById('print-root').innerHTML = `<div class="rcpt">
      ${ST.settings.logo ? `<img class="rc-logo" src="${ST.settings.logo}" alt="logo">` : ''}
      <div class="rc-name">${esc(ST.settings.name)}</div>
      ${o.takeaway ? `<div class="rc-tk">${esc(tkLbl2).toUpperCase()}</div>` : ''}
      <div class="rc-sub">${paid ? 'FINAL BILL' : 'PRE-BILL'} · ${num}</div>
      ${o.takeaway && o.customerName ? `<div class="rc-sub">CUSTOMER: ${esc(o.customerName)}</div>` : ''}
      ${o.takeaway && o.pickupAt ? `<div class="rc-sub">PICKUP: ${new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()}</div>` : ''}
      ${o.takeaway ? '' : `<div class="rc-tk">${esc(placeLine(o))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>${o.bookingId ? `<div class="rc-sub">BOOKING B-${o.bookNo} · ${esc(o.customerName || '')}</div>` : ''}`}
      <div class="rc-sub">${when}${o.takeaway ? '' : ' · ' + wText([...new Set([o.waiter, ...(o.waiters || [])].filter(Boolean))])}</div>
      <div class="rc-items">${rows || '<div class="rc-bl"><div class="rc-bl1"><span class="nm">NO ITEMS</span></div></div>'}</div>
      ${lines.map(l => `<div class="rc-t"><span>${esc(l.name)}</span><span>${taka(l.amount)}</span></div>`).join('')}
      <div class="rc-t rc-g"><span>TOTAL</span><span>${taka(b.total)}</span></div>
      ${b.adv.map(l => `<div class="rc-t"><span>${esc(l.name)}</span><span>${taka(l.amount)}</span></div>`).join('')}
      ${b.adv.length && !paid ? `<div class="rc-t rc-g ${b.left < 0 ? 'rc-red' : ''}"><span>${b.left < 0 ? 'TO GIVE BACK' : 'LEFT TO PAY'}</span><span>${b.left < 0 ? '−' : ''}৳${Math.abs(b.left).toLocaleString('en-IN')}</span></div>` : ''}
      ${o.paidAmt ? `<div class="rc-t"><span>CUSTOMER PAID (${esc((o.method || 'Cash').toUpperCase())})</span><span>৳${o.paidAmt.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.change ? `<div class="rc-t rc-red"><span>RETURNED</span><span>−৳${o.change.toLocaleString('en-IN')}</span></div>` : ''}
      ${paid ? '' : '<div class="rc-sub">NOT PAID YET</div>'}
      <div class="rc-thanks">THANK YOU — PLEASE VISIT AGAIN!</div>
      <div class="rc-foot">MEGAPOS · BILL ${noOf(o)}</div></div>`;
    }
    window.print();
  },
  rollCss() {
    const roll = ST.settings.rollSize === '80' ? '80' : '57';
    let st = document.getElementById('roll-style');
    if (!st) { st = document.createElement('style'); st.id = 'roll-style'; document.head.appendChild(st); }
    st.textContent = `@media print{ @page{size:${roll}mm auto;margin:2mm} }`;
    const pr = document.getElementById('print-root');
    if (pr) pr.classList.toggle('roll80', roll === '80');
  },
  printKOTDocuments(docs) {
    const valid = (docs || []).filter(d => d && d.o && d.items && d.items.length);
    if (!valid.length) return 0;
    A.rollCss();
    document.getElementById('print-root').innerHTML = valid.map(d => kotTicketHTML(d.o, d.items, d.kind)).join('');
    window.print();
    return valid.length;
  },
  printKOT(o, items, kind) { return A.printKOTDocuments([{ o, items, kind }]); },
  reprintKOT(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const kl = kotGroups(o, 'kitchen');
    if (!kl.length) return toast('⚠ Nothing sent to the kitchen yet');
    A.printKOT(o, kl, 'kitchen');
    toast('Kitchen KOT re-printed ✓');
  },
  reprintAll(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const all = kotGroupsAll(o);
    if (!all.length) return toast('⚠ Nothing sent to the kitchen yet');
    A.printKOT(o, all, 'all');
    toast('KOT - ALL re-printed ✓');
  },
  reprintCafe(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const bl = kotGroups(o, 'barista');
    if (!bl.length) return toast('⚠ Nothing sent to the cafe yet');
    A.printKOT(o, bl, 'barista');
    toast('Cafe KOT re-printed ✓');
  },
  async pay(oid, method, paid, mode) {
    if (A._paying) return; // a double tap must not send the payment twice
    A._paying = true;
    try {
      const before = ST.orders.find(x => x.id === oid);
      const hadPending = !!(before && before.items.some(i => !i.sentAt));
      const o = await api(`/api/orders/${oid}/${mode === 'payfirst' ? 'payfirst' : 'pay'}`, { method: 'POST', body: JSON.stringify(paid != null ? { method, paid } : { method }) });
      closeModalFn(); await refresh();
      const kmode = ST.settings.kotMode || 'split';
      if (hadPending && kmode !== 'off') {
        const fr = ST.orders.find(x => x.id === oid) || o;
        const batch = fr.sendSeq;
        const touched = items => items.some(i => (i.bt || i.batchNo || i.sentAt) === batch);
        const docs = [];
        if (kmode === 'all') {
          const all = kotGroupsAll(fr);
          if (all.length) docs.push({ o: fr, items: all, kind: 'all' });
        } else {
          const kitchen = kotGroups(fr, 'kitchen'), cafe = kotGroups(fr, 'barista');
          if (touched(kitchen)) docs.push({ o: fr, items: kitchen, kind: 'kitchen' });
          if (touched(cafe)) docs.push({ o: fr, items: cafe, kind: 'barista' });
        }
        A.printKOTDocuments(docs);
      }
      toast(mode === 'payfirst' ? `${o.token ? o.token + ' #' + o.no : 'Order'} paid · ${fmt(o.total)} (${method}) · kitchen notified` : o.adv > o.total ? `Bill #${o.no} closed · ${fmt(o.adv - o.total)} given back (${method}) ✓` : `Bill #${o.no} paid · ${fmt(o.total - (o.adv || 0))} (${method}) ✓`);
      A.printBill(o);
    } catch (e) { toast('⚠ ' + e.message); if (/already paid/.test(e.message)) { closeModalFn(); await refresh(true); } }
    finally { A._paying = false; }
  },
  payFirst(oid) { const o = ST.orders.find(x => x.id === oid); if (o) A_modals.pay(o, 'payfirst'); },
  async collect(oid) { try { const o = await api(`/api/orders/${oid}/collect`, { method: 'POST' }); await refresh(); toast(`${o.token ? o.token + ' #' + o.no : 'Order'} collected ✓`); } catch (e) { toast('⚠ ' + e.message); } },
  tabPaid(no) { const b = (ST.todayPaid || []).find(x => x.no === no); if (b) toast(`${b.token || 'Bill #' + b.no} collected${b.total == null ? '' : ` · ${fmt(b.total)} (${b.method || 'paid'})`} ✓`); },
  waiterAddOpen() { WADD = true; render(); setTimeout(() => { const el = $('#wb-new'); if (el) el.focus(); }, 30); },
  waiterAddClose() { WADD = false; render(); },
  waiterSuggest(el) {
    const dd = el.closest('.wwrap') ? el.closest('.wwrap').querySelector('.wdd') : null;
    if (!dd) return;
    const q = (el.value || '').trim().toLowerCase();
    if (!q || !(ST.staffList || []).length) { dd.classList.remove('open'); dd.innerHTML = ''; return; }
    const hits = ST.staffList.filter(s => s.callName.toLowerCase().startsWith(q) || (s.fullName || '').toLowerCase().startsWith(q)).slice(0, 8);
    if (hits.length) {
      dd.innerHTML = hits.map(s => `<div class="wdd-item" data-v="${esc(s.callName)}" onmousedown="event.preventDefault()" onclick="A.waiterPick(this)"><b>${esc(s.callName)}</b><small>${esc(s.fullName || '')} · ${esc(s.dept || '')}</small></div>`).join('');
    } else {
      dd.innerHTML = `<div class="wdd-none">No staff match — «${esc(el.value.trim())}» will be used as a temporary name</div>`;
    }
    dd.classList.add('open');
  },
  waiterPick(item) {
    const dd = item.closest('.wdd');
    const el = dd.closest('.wwrap').querySelector('input');
    el.value = item.dataset.v;
    dd.classList.remove('open'); dd.innerHTML = '';
    el.focus();
    if (el.dataset.add && el.dataset.oid) return A.waiterAdd(el.dataset.oid);
    if (el.dataset.oid) A.waiterSave(el.dataset.oid, el);
  },
  async waiterSave(oid, el) {
    const v = (el.value || '').trim();
    if (!v) return refresh();
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiter: v.slice(0, 40) }) }); await refresh(); toast('Waiter updated ✓'); }
    catch (e) { toast('⚠ ' + e.message); await refresh(); }
  },
  async waiterAdd(oid) {
    const el = $('#wb-new'); const v = ((el || {}).value || '').trim();
    if (!v) return toast('⚠ Type a name first');
    const o = ST.orders.find(x => x.id === oid);
    if (!o || [o.waiter, ...(o.waiters || [])].filter(Boolean).some(w => String(w).toLowerCase() === v.toLowerCase())) { WADD = false; return render(); }
    WADD = false;
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiters: [...(o.waiters || []), v.slice(0, 40)] }) }); await refresh(); toast('Waiter added ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  waiterRm(oid, i) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    const all = [o.waiter, ...(o.waiters || [])].filter(Boolean), rest = all.filter((_, idx) => idx !== i);
    ask({ t: `Remove ${all[i]} from this order?`, y: 'Yes, remove', keep: false, p: rest.length ? `${esc(rest.join(', '))} stay${rest.length === 1 ? 's' : ''} on order #${o.no}.` : `Order #${o.no} will have no waiter. You can add one again.`,
      /* combined-chips model: chip 0 is the primary — removing it promotes the next one */
      fn: async () => { try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiter: rest[0] || '', waiters: rest.slice(1) }) }); } catch (e) { toast('⚠ ' + e.message); } await refresh(); } });
  },
  async tkSave(oid) {
    const t = document.getElementById('tk-time').value;
    let pickupAt = null;
    if (t) { const [h, m] = t.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); pickupAt = d.getTime(); }
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ customerName: document.getElementById('tk-name').value, customerPhone: document.getElementById('tk-phone').value, pickupAt }) }); await refresh(); toast('Customer details saved ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  parcelModal(oid) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    const perItem = (o.items || []).reduce((s, i) => s + (i.pf || 0) * i.qty, 0);
    modal(`<h3>Parcel packing charge</h3>
    <div class="field"><label>Flat charge for this order (৳)</label><input id="pf-flat" type="number" min="0" value="${o.parcelFlat || 0}"></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:-6px 0 10px">${[10, 20, 50, 100].map(v => `<button class="pill" onclick="A.parcelFill(${v})">৳${v}</button>`).join('')}</div>
    <div class="muted" style="font-size:11px;line-height:16px">Per-item packing fees from the menu add ${fmt(perItem)} on this order (edit them in Menu). Total packing on this bill: <b>${fmt((o.parcelFlat || 0) + perItem)}</b>.</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.parcelSave('${oid}')">Save →</button></div>`);
  },
  /* floors & tables */
  async floorRename(from, el) {
    const to = (el.value || '').trim();
    if (!to || to === from) return refresh();
    try { await api('/api/floors', { method: 'POST', body: JSON.stringify({ from, to }) }); await refresh(); toast('Floor renamed ✓'); }
    catch (e) { toast('⚠ ' + e.message); await refresh(); }
  },
  floorDelete(from) {
    const n = ST.tables.filter(t => t.floor === from).length;
    ask({ t: `Delete ${from}?`, y: 'Yes, delete floor', p: `Its <b>${n} table${n === 1 ? '' : 's'}</b> will be deleted too. Past bills do not change. A floor with an open order cannot be deleted.`,
      fn: async () => { await api('/api/floors', { method: 'POST', headers: CONFIRMED, body: JSON.stringify({ from, op: 'delete' }) }); await refresh(); toast('Floor deleted'); } });
  },
  floorAdd() {
    const el = $('#nf-name'); const name = ((el || {}).value || '').trim();
    if (!name) return toast('⚠ Type a floor name');
    A.tableAdd(name, true);
  },
  tableAdd(floor, clearFloorInput) {
    modal(`<h3>Add table · ${esc(floor)}</h3>
    <div class="field"><label>Table name / number</label><input id="t-name" placeholder="e.g. T21 or Cabin 1"></div>
    <div class="field"><label>Seats</label><input id="t-seats" type="number" min="1" max="30" value="4"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.tableAddSave('${esc(floor)}', ${clearFloorInput ? 'true' : 'false'})">Add table →</button></div>`);
    setTimeout(() => { const el = $('#t-name'); if (el) el.focus(); }, 30);
  },
  async tableAddSave(floor, clearFloorInput) {
    try {
      await api('/api/tables', { method: 'POST', body: JSON.stringify({ floor, name: $('#t-name').value, seats: +$('#t-seats').value || 4 }) });
      closeModalFn(); await refresh();
      if (clearFloorInput) { const el = $('#nf-name'); if (el) el.value = ''; }
      toast('Table added ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  tableEdit(id) {
    const t = ST.tables.find(x => x.id === id); if (!t) return;
    modal(`<h3>Edit table · ${esc(t.name)}</h3>
    <div class="field"><label>Name / number</label><input id="t-name" value="${esc(t.name)}"></div>
    <div class="field"><label>Seats</label><input id="t-seats" type="number" min="1" max="30" value="${t.seats}"></div>
    <div class="macts" style="justify-content:space-between">
      <button class="btn light" style="color:var(--red)" onclick="A.tableDelete('${t.id}')">Delete</button>
      <div style="display:flex;gap:8px"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.tableEditSave('${t.id}')">Save →</button></div></div>`);
  },
  async tableEditSave(id) {
    try {
      await api(`/api/tables/${id}`, { method: 'PATCH', body: JSON.stringify({ name: $('#t-name').value, seats: +$('#t-seats').value || 4 }) });
      closeModalFn(); await refresh(); toast('Table saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  tableDelete(id) {
    const t = ST.tables.find(x => x.id === id); if (!t) return;
    ask({ t: `Delete table ${t.name}?`, y: 'Yes, delete table', p: `It disappears from ${esc(t.floor)}. Past bills do not change. A table with an open order cannot be deleted.`,
      fn: async () => { await api(`/api/tables/${id}`, DEL); await refresh(); toast('Table deleted'); } });
  },
  async parcelSave(oid) {
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ parcelFlat: +document.getElementById('pf-flat').value || 0 }) }); closeModalFn(); await refresh(); toast('Packing charge saved ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  async parcelApply(oid) {
    try {
      const v = +document.getElementById('pf-val').value || 0;
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ parcelFlat: v }) });
      await refresh();
      if (ST.orders.find(x => x.id === oid)) A_modals.billReview(oid);
      toast('Packing charge saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  parcelFill(v) { const el = document.getElementById('pf-flat'); if (el) el.value = v; },
  /* categories */
  catSettings(type) { SCROLL_TO = '#s-cats-' + type; A.go('/admin/settings'); },
  catDot(type) { const v = $(type === 'expense' ? '#e-cat' : '#m-cat').value; $('#cat-dot').style.background = type === 'expense' ? expColor(v) : catColor(v); },
  catPanel(type, open) {
    $('#cat-new').innerHTML = open ? `<div class="catnew">${catForm(type)}<div class="macts"><button type="button" class="btn light" onclick="A.catPanel('${type}', false)">Cancel</button><button type="button" class="btn" id="cat-save" onclick="A.catCreate('${type}')">Create category</button></div></div>` : '';
    $('#cat-new-btn').hidden = open;
    if (open) $('#cat-name').focus();
  },
  catSwatch(c) {
    c = c.toUpperCase();
    const box = $('#cat-colors'), known = CAT_COLORS.includes(c), cu = box.querySelector('.custom');
    box.dataset.color = c;
    box.querySelectorAll('.swatch').forEach(s => s.classList.toggle('on', s.dataset.c === c));
    cu.classList.toggle('on', !known); cu.style.background = known ? '' : c;
  },
  catEnter(type) { if ($('#cat-new')) A.catCreate(type); else A.catAddSave(type); },
  /* saves the open create form; returns the new name, or null after telling the user why not */
  async _catSave(type) {
    const name = $('#cat-name').value.trim(), btn = $('#cat-save');
    if (!name) { toast('⚠ Type a category name'); $('#cat-name').focus(); return null; }
    if (btn.disabled) return null;
    btn.disabled = true;
    try { const r = await api('/api/categories', { method: 'POST', body: JSON.stringify({ op: 'create', type, name, color: $('#cat-colors').dataset.color }) }); await refresh(); return r.name; }
    catch (e) { toast('⚠ ' + e.message); return null; }
    finally { btn.disabled = false; }
  },
  /* inside Add item / Add expense: create it, select it, keep the rest of the form */
  async catCreate(type) {
    const name = await A._catSave(type); if (!name) return null;
    const el = $(type === 'expense' ? '#e-cat' : '#m-cat');
    if (el) { el.innerHTML = catOptions(type, name); A.catDot(type); A.catPanel(type, false); }
    toast(`Category “${name}” created ✓`);
    return name;
  },
  catAdd(type) { A_modals.catAdd(type); },
  async catAddSave(type) { const name = await A._catSave(type); if (name) { closeModalFn(); render(); toast(`Category “${name}” created ✓`); } },
  catColor(el) { const r = el.closest('.catrow').dataset; A_modals.catColor(r.type, r.name); },
  async catColorSave(btn) {
    const { type, name } = btn.dataset;
    try { await api('/api/categories', { method: 'POST', body: JSON.stringify({ op: 'color', type, name, color: $('#cat-colors').dataset.color }) }); closeModalFn(); await refresh(); toast('Color saved ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  /* before = the category it goes in front of, null = last. The screen follows at once, the server after it */
  async catMove(type, name, before, undone, key) {
    const L = catsOf(type), i = L.findIndex(c => c[0] === name), next = (L[i + 1] || [])[0] || null; if (i < 0 || next === before) return;
    const [row] = L.splice(i, 1), at = L.findIndex(c => c[0] === (before || UNC)); L.splice(at < 0 ? L.length : at, 0, row);
    const show = () => { if (!key) return; const g = $$(`.catlist[data-type="${type}"] .catrow`).find(r => r.dataset.name === name); if (g) g.querySelector('.catgrip').focus(); };
    if (!MODAL_OPEN) render(); show();
    try { await api('/api/categories', { method: 'POST', body: JSON.stringify({ op: 'move', type, name, before }) }); await refresh(); show(); toast(undone ? `${name} is back in its old place` : `${name} moved`, undone ? null : () => A.catMove(type, name, next, true)); }
    catch (e) { await refresh(true).catch(() => {}); toast('⚠ ' + e.message); }
  },
  catDelete(el) { const r = el.closest('.catrow').dataset; return A.catReview({ type: r.type, name: r.name, mode: 'move', to: UNC }); },
  async catReview(d) {
    try {
      const use = await api('/api/categories?' + new URLSearchParams({ type: d.type, name: d.name }));
      CATDEL = { ...d, use };
      if (use.count) A_modals.catWarn(); else A_modals.catConfirm();
    } catch (e) { toast('⚠ ' + e.message); }
  },
  catDelMode(force) {
    if (force) $(`input[name="cd-mode"][value="${force}"]`).checked = true;
    CATDEL.mode = $('input[name="cd-mode"]:checked').value; CATDEL.to = $('#cd-to').value;
  },
  catConfirm() { A.catDelMode(); A_modals.catConfirm(); },
  async catDeleteYes() {
    const d = CATDEL, btn = $('#cd-yes'); if (!d || btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await api('/api/categories', { method: 'POST', headers: CONFIRMED, body: JSON.stringify({ op: 'delete', type: d.type, name: d.name, count: d.use.count, mode: d.mode, to: d.to }) });
      CATDEL = null; closeModalFn(); await refresh();
      toast(`“${d.name}” deleted` + (r.moved ? ` · ${catWord(d.type, r.moved)} moved to ${d.to}` : r.deleted ? ` · ${catWord(d.type, r.deleted)} deleted` : ''));
    } catch (e) {
      closeModalFn(); await refresh(true); toast('⚠ ' + e.message);
      if (/review again/.test(e.message)) A.catReview(d); // the list changed meanwhile — show the new one
    }
  },
  /* expenses */
  expModal() { A_modals.exp(); },
  async saveExpense() {
    const due = $('#e-due') && $('#e-due').checked;
    const body = { date: $('#e-date').value, cat: $('#e-cat').value, details: $('#e-det').value.trim(), sub: $('#e-sub').value.trim(), paidBy: $('#e-pay') ? $('#e-pay').value : 'Cash', amount: +$('#e-amt').value };
    if (due) { body.due = true; body.dueDate = $('#e-dueDate').value || body.date; }
    if (!body.date || !body.details || !(body.amount > 0)) return toast('⚠ Date, details and a positive amount are required');
    if (catTyped()) { body.cat = await A.catCreate('expense'); if (!body.cat) return; }
    try {
      await api('/api/expenses', { method: 'POST', body: JSON.stringify(body) });
      closeModalFn();
      if (VIEW.name === 'expenses') await reloadFinance('expenses');
      if (VIEW.name === 'dash') { SUM = null; await loadSummary(); }
      await refresh(); render(); toast('Expense saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  delExpense(id) {
    const e = ((EXP && EXP.rows) || []).find(x => x.id === id); if (!e) return;
    ask({ t: 'Delete this expense?', p: `<b>${esc(e.details || e.cat)}</b>, ${fmtMoney(e.amount)}, ${esc(fmtD(e.date))}. Your expense totals and account balance will change.`,
      fn: async () => {
        await api(`/api/expenses/${id}`, DEL);
        if (VIEW.name === 'expenses') await reloadFinance('expenses');
        if (VIEW.name === 'dash') { SUM = null; await loadSummary(); }
        await refresh(); render(); toast('Expense deleted');
      } });
  },
  async accRange(r) { finSetRange(ACCR, r, ACC && ACC.start); await reloadFinance('account'); },
  async accNav(d) { finMoveRange(ACCR, d); await reloadFinance('account'); },
  async accToday() { ACCR.date = dayNow(); await reloadFinance('account'); },
  async accFrom(v) { ACCR.from = v; await reloadFinance('account'); },
  async accTo(v) { ACCR.to = v; await reloadFinance('account'); },
  async salesRange(r) {
    if (SALR.tab !== 'disc') { SALR.level = 'cuisine'; SALR.cat = SALR.menuId = SALR.name = null; }
    finSetRange(SALR, r, SALR.date || (SALR.month ? SALR.month + '-01' : null));
    await reloadSalesView();
  },
  async salNav(d) { finMoveRange(SALR, d); await reloadSalesView(); },
  async salFrom(v) { SALR.from = v; await reloadSalesView(); },
  async salTo(v) { SALR.to = v; await reloadSalesView(); },
  async salesTab(t) { SALR.tab = t; SALR.discFilter = ''; if (t === 'disc') { if (!SALR.month && SALR.range === 'month') SALR.month = dayNow().slice(0, 7); await reloadSalesView(); } else await reloadFinance('sales'); },
  discMode(m) { SALR.discMode = m; SALR.discFilter = ''; render(); },
  discFilter(name) { SALR.discFilter = SALR.discFilter === name ? '' : name; render(); },
  /* the bill panel's why line updates live while typing, before anything is saved */
  discWhyLive() {
    const el = $('#disc-why'); if (!el) return;
    const cp = $('#disc-coupon') ? $('#disc-coupon').value.trim().toUpperCase() : '';
    const ref = $('#disc-ref') ? $('#disc-ref').value.trim() : '';
    const val = $('#disc-val') ? +$('#disc-val').value || 0 : 0;
    const w = discWhy(cp, ref, val > 0);
    el.className = 'whyline ' + w.cls; el.innerHTML = w.tag + '<span>' + w.html + '</span>';
  },
  discOpen(id) { const o = ST.orders.find(x => x.id === id); if (o) { A.go(o.bookingId ? '/b/' + o.bookingId : '/t/' + o.id); } else { A.printBill(id); } },
  async salesItem(cat) { SALR.level = 'item'; SALR.cat = cat; SALR.menuId = SALR.name = null; await reloadFinance('sales'); },
  async salesBills(menuId, name) { SALR.level = 'bills'; SALR.menuId = menuId || null; SALR.name = name; await reloadFinance('sales'); },
  async salesHome() { SALR.level = 'cuisine'; SALR.cat = SALR.menuId = SALR.name = null; await reloadFinance('sales'); },
  couponModal(id) {
    const cp = id ? (COUPONS || []).find(c => c.id === id) : null;
    const ch = cp ? cp.channels || {} : { Table: true };
    modal(`<form onsubmit="event.preventDefault();A.couponSave('${id || ''}')"><h3>${cp ? 'Edit coupon ' + esc(cp.code) : 'Add coupon'}</h3>
      <div class="field"><label>Code</label><input id="cp-code" maxlength="20" style="text-transform:uppercase" placeholder="e.g. EID25" value="${cp ? esc(cp.code) : ''}" ${cp ? 'readonly' : ''}></div>
      <div class="field"><label>Campaign (optional)</label><input id="cp-campaign" maxlength="40" placeholder="e.g. Eid 2027" value="${cp ? esc(cp.campaign || '') : ''}"></div>
      <div class="field"><label>Type</label><select id="cp-type" onchange="A.couponType()"><option value="pct" ${cp && cp.type === 'amt' ? '' : 'selected'}>Percent off</option><option value="amt" ${cp && cp.type === 'amt' ? 'selected' : ''}>Flat ৳ off</option></select></div>
      <div class="field"><label>Value</label><input id="cp-val" type="number" min="1" placeholder="15" value="${cp ? cp.val : ''}"></div>
      <div class="field" id="cp-max-box" ${cp && cp.type === 'amt' ? 'hidden' : ''}><label>Maximum discount (৳)</label><input id="cp-max" type="number" min="0" placeholder="600" value="${cp && cp.max ? cp.max : ''}"><small>Only for percent coupons. Empty = no cap.</small></div>
      <div class="field"><label>Minimum bill (৳)</label><input id="cp-min" type="number" min="0" placeholder="1000" value="${cp && cp.min ? cp.min : ''}"></div>
      <div class="field"><label>Where it works</label><div style="display:flex;flex-wrap:wrap;gap:10px">${CP_CHANNELS.map((k, i) => `<label style="display:flex;gap:5px;align-items:center;font-size:12.5px;font-weight:450"><input type="checkbox" id="cp-ch${i}" ${ch[k] ? 'checked' : ''} style="width:auto;accent-color:var(--purple)"> ${k}</label>`).join('')}</div></div>
      <div class="field"><label>Valid from</label><input id="cp-from" type="date" value="${cp ? cp.from || '' : ''}"></div>
      <div class="field"><label>Expires</label><input id="cp-until" type="date" value="${cp ? cp.until || '' : ''}"><small>Empty = no expiry.</small></div>
      <div class="field"><label>Total uses allowed</label><input id="cp-usesMax" type="number" min="0" placeholder="100" value="${cp && cp.usesMax ? cp.usesMax : ''}"><small>Empty = unlimited.</small></div>
      <div class="field"><label>Uses per customer phone</label><input id="cp-perPhone" type="number" min="0" placeholder="1" value="${cp && cp.perPhone ? cp.perPhone : ''}"><small>Empty = unlimited.</small></div>
      <div class="au-err" id="cp-err" role="alert" hidden></div>
      <div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">${cp ? 'Save coupon' : 'Add coupon'}</button></div></form>`);
    if (!cp) $('#cp-code').focus();
  },
  couponType() { const t = $('#cp-type').value; $('#cp-max-box').hidden = t === 'amt'; },
  async couponSave(id) {
    const channels = {}; CP_CHANNELS.forEach((k, i) => channels[k] = $('#cp-ch' + i).checked);
    const body = { code: $('#cp-code').value.trim(), campaign: $('#cp-campaign').value.trim(), type: $('#cp-type').value, val: +$('#cp-val').value, max: +$('#cp-max').value || 0, min: +$('#cp-min').value || 0, channels, from: $('#cp-from').value, until: $('#cp-until').value, usesMax: +$('#cp-usesMax').value || 0, perPhone: +$('#cp-perPhone').value || 0 };
    const err = m => { const e = $('#cp-err'); if (e) { e.textContent = m; e.hidden = !m; } };
    if (!body.code) return err('Type a coupon code');
    if (!(body.val > 0)) return err('Write the discount value');
    if (!CP_CHANNELS.some(k => channels[k])) return err('Choose where the coupon works');
    try { await api('/api/coupons' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) }); A.close(); await loadCoupons(); toast(id ? 'Coupon saved ✓' : 'Coupon added ✓'); } catch (e) { err(e.message); }
  },
  async couponOn(id) { const cp = (COUPONS || []).find(c => c.id === id); if (!cp) return; try { await put('/api/coupons/' + id, 'PATCH', { ...cp, on: !cp.on }); await loadCoupons(); toast(cp.code + (cp.on ? ' switched off' : ' switched on')); } catch (e) { toast('⚠ ' + e.message); } },
  couponDel(id) { const cp = (COUPONS || []).find(c => c.id === id); if (!cp) return; ask({ t: 'Delete coupon ' + cp.code + '?', p: 'Bills that used it keep their record. The coupon is kept in Recovery for 120 days.', fn: async () => { try { await api('/api/coupons/' + id, DEL); await loadCoupons(); toast('Coupon deleted'); } catch (e) { toast('⚠ ' + e.message); } } }); },
  bellToggle() { BELL_OPEN = !BELL_OPEN; render(); },
  bellClose() { BELL_OPEN = false; },
  bellRead(id) { BELL_READ.add(id); bellSaveRead(); BELL_LAST = bellUnread().length; render(); },
  bellReadAll() { bellUnread().forEach(r => BELL_READ.add(r.id)); bellSaveRead(); BELL_LAST = 0; render(); },
  /* pressing a notification opens what it is about: a booking reminder opens that booking,
     a due or recurring reminder opens Expenses and points at the exact row */
  bellOpen(id) {
    this.bellClose(); this.bellRead(id);
    const r = ((ST && ST.reminders) || []).find(x => x.id === id) || BELL_LOG.find(x => x.id === id);
    const kind = r ? r.kind : /^due:/.test(id) ? 'due' : /^rec:/.test(id) ? 'rec' : 'booking';
    const parts = id.split(':');
    if (kind === 'booking') { A.go('/b/' + parts[parts.length - 1]); return; }
    A.go('/admin/expenses');
    const sel = kind === 'due' ? `[data-exp="${parts[1]}"]` : `[data-rec="${parts[1]}"]`;
    let tries = 0;
    const t = setInterval(() => {
      const el = document.querySelector(sel);
      if (el) { clearInterval(t); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('ntf-flash'); setTimeout(() => el.classList.remove('ntf-flash'), 2600); }
      else if (++tries > 24) clearInterval(t);
    }, 150);
  },
  cashModal(dir) {
    const date = ACCR.range === 'day' ? (ACCR.date || (ACC && ACC.start) || dayNow()) : dayNow();
    modal(`<h3>${dir === 'in' ? 'Cash in — add to hand' : 'Cash out — paid from hand'}</h3>
      <div class="muted" style="font-size:11px;margin:-7px 0 12px">Posting to ${esc(date)}</div>
      <div class="field"><label>Label — what is this for</label><input id="ce-label" maxlength="60" placeholder="${dir === 'in' ? 'Owner deposit' : 'Supplier advance'}"></div>
      <div class="field"><label>Paid by</label><select id="ce-by" onchange="A.cashHint('${dir}')">${['Cash', 'bKash', 'Nagad', 'Card', 'Bank'].map(m => `<option>${m}</option>`).join('')}</select></div>
      <div class="field"><label>Amount (৳)</label><input id="ce-amt" type="number" min="1" placeholder="0"></div>
      <div class="muted" id="ce-hint" style="font-size:11.5px;margin:-4px 0 10px"></div>
      <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.cashSave('${dir}')">Save</button></div>`);
    A.cashHint(dir);
  },
  cashHint(dir) {
    const el = $('#ce-hint'); if (!el) return; const m = $('#ce-by') ? $('#ce-by').value : 'Cash';
    const have = ACC && ACC.pots && ACC.pots[m] ? ACC.pots[m].available : 0;
    el.innerHTML = dir === 'out' ? `${m} holds <b>${fmtMoney(have)}</b> — you cannot take out more than this.` : `Adding to ${m} (currently ${fmtMoney(have)}).`;
  },
  async cashSave(dir) {
    try {
      const date = ACCR.range === 'day' ? (ACCR.date || (ACC && ACC.start) || dayNow()) : dayNow();
      const body = { dir, label: $('#ce-label').value.trim(), paidBy: $('#ce-by').value, amount: +$('#ce-amt').value, when: new Date(date + 'T12:00:00+06:00').getTime() };
      if (!body.label || !(body.amount > 0)) return toast('⚠ Label and a positive amount are required');
      await api('/api/cash-entries', { method: 'POST', body: JSON.stringify(body) });
      A.close(); await reloadFinance('account'); toast('Cash entry saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  delCash(id) {
    const e = ((ACC && ACC.entries) || []).find(x => x.id === id); if (!e) return;
    ask({ t: 'Delete this cash entry?', p: `<b>${esc(e.label)}</b>, cash ${e.dir === 'in' ? 'in' : 'out'}, ${fmtMoney(e.amount)}. Your account balance goes ${e.dir === 'in' ? 'down' : 'up'} by the same amount.`,
      fn: async () => { await api('/api/cash-entries/' + id, DEL); await reloadFinance('account'); toast('Entry deleted'); } });
  },
  storedModal() {
    const meth = (ACC && ACC.methods) || ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'];
    modal(`<h3>Store / Give to a person</h3>
      <div class="muted" style="font-size:11.5px;margin:-7px 0 12px">2nd-hand money: it leaves the drawer but is <b>not an expense</b> and <b>not cash out</b>. It is still owned, held by this person.</div>
      <div class="field"><label>Given to — name</label><input id="st-person" maxlength="60" placeholder="e.g. Karim"></div>
      <div class="field"><label>Why (optional)</label><input id="st-why" maxlength="80" placeholder="Shopping, safe-keeping, market advance…"></div>
      <div class="field"><label>From method</label><select id="st-method" onchange="A.storedHint()">${meth.map(m => `<option>${m}</option>`).join('')}</select></div>
      <div class="field"><label>Amount (৳)</label><input id="st-amt" type="number" min="1" placeholder="0"></div>
      <div class="muted" id="st-hint" style="font-size:11.5px;margin:-4px 0 10px"></div>
      <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.storedSave()">Store</button></div>`);
    A.storedHint();
  },
  storedHint() { const el = $('#st-hint'); if (!el) return; const m = $('#st-method') ? $('#st-method').value : 'Cash'; const have = ACC && ACC.pots && ACC.pots[m] ? ACC.pots[m].available : 0; el.innerHTML = `${m} holds <b>${fmtMoney(have)}</b> — you cannot store more than this.`; },
  async storedSave() {
    const body = { person: $('#st-person').value.trim(), why: $('#st-why').value.trim(), method: $('#st-method').value, amount: +$('#st-amt').value };
    if (!body.person) return toast('⚠ Write the name of the person');
    if (!(body.amount > 0)) return toast('⚠ Write a positive amount');
    try { await api('/api/stored', { method: 'POST', body: JSON.stringify(body) }); A.close(); await reloadFinance('account'); await refresh(); toast('Stored ✓ — it shows in the 2nd-hand ledger'); } catch (e) { toast('⚠ ' + e.message); }
  },
  storedReturn(id) {
    const st = ((ACC && ACC.stored) || []).find(x => x.id === id); if (!st) return;
    const cats = (ST.expCats || []).map(c => c[0]);
    modal(`<h3>Return from ${esc(st.person)}</h3>
      <div class="muted" style="font-size:11.5px;margin:-7px 0 12px"><b>${fmtMoney(st.left)}</b> is still held (from ${esc(st.method)}). Record what comes back to the drawer, and what was spent against a receipt.</div>
      <div class="field"><label>Money back to the drawer (৳)</label><input id="sr-back" type="number" min="0" placeholder="0"></div>
      <div class="field"><label>Spent against a receipt (৳)</label><input id="sr-receipt" type="number" min="0" placeholder="0"><small>Becomes an expense paid from Stored — it does not reduce the drawer again.</small></div>
      <div class="field"><label>Receipt category</label><select id="sr-cat">${cats.map(c => `<option ${c === 'Food stock' ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.storedReturnSave('${id}')">Record return</button></div>`);
  },
  async storedReturnSave(id) {
    const back = +$('#sr-back').value || 0, receipt = +$('#sr-receipt').value || 0;
    if (back < 0 || receipt < 0 || back + receipt <= 0) return toast('⚠ Write how much comes back');
    try { await api(`/api/stored/${id}/return`, { method: 'POST', body: JSON.stringify({ back, receipt, cat: $('#sr-cat').value }) }); A.close(); await reloadFinance('account'); await refresh(); toast('Return recorded ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  storedDel(id) {
    const st = ((ACC && ACC.stored) || []).find(x => x.id === id); if (!st) return;
    ask({ t: 'Delete this stored entry?', p: `<b>${esc(st.person)}</b>, ${fmtMoney(st.amount)} from ${esc(st.method)}. Only entries with no returns can be deleted. Kept in Recovery for 120 days.`,
      fn: async () => { try { await api('/api/stored/' + id, DEL); await reloadFinance('account'); await refresh(); toast('Stored entry deleted'); } catch (e) { toast('⚠ ' + e.message); } } });
  },
  printDaySheet() {
    if (!ACC) return;
    const t = ACC.totals;
    A.rollCss();
    const line = (label, value) => `<div class="r-tot"><span>${esc(label)}</span><span>${value}</span></div>`;
    document.getElementById('print-root').innerHTML = `<div class="rcpt rcpt1">
      <div class="r-name">${esc(ST.settings.name || '').toUpperCase()}</div><div class="r-title">ACCOUNT DAY SHEET</div><div class="r-title">${esc(ACC.label)}</div><div class="r-dash"></div>
      <div class="r-meta">${line('BROUGHT FORWARD', fmtMoney(ACC.opening))}${line('SALES RECEIVED', fmtMoney(t.sell))}${line('CASH BEFORE COSTS', fmtMoney(ACC.opening + t.sell))}${line('EXPENSES', '−' + fmtMoney(t.cost))}${line('CASH IN', '+' + fmtMoney(t.inn))}${line('CASH OUT', '−' + fmtMoney(t.out))}${t.store ? line('STORED WITH PEOPLE', '−' + fmtMoney(t.store)) : ''}${t.back ? line('RETURNED FROM PEOPLE', '+' + fmtMoney(t.back)) : ''}</div>
      <div class="r-dash"></div><div class="r-total"><span>CLOSING BALANCE</span><span>${fmtMoney(t.closing)}</span></div>
      ${ACC.entries.length ? `<div class="r-dash"></div><div class="r-meta">${ACC.entries.map(e => `<div style="display:flex;justify-content:space-between;gap:8px"><span>${e.dir === 'in' ? 'IN' : 'OUT'} · ${esc(e.label)}</span><span>${e.dir === 'in' ? '+' : '−'}${fmtMoney(e.amount)}</span></div>`).join('')}</div>` : ''}
      <div class="r-foot">MegaPOS · ${esc(ACC.label)}<br>Closing balance carries forward</div></div>`;
    window.print();
  },
  recModal(id) {
    const r = id ? (EXP.comingUp || []).find(x => x.id === id) : null;
    const cats = (ST.expCats || []).map(c => c[0]);
    modal(`<form onsubmit="event.preventDefault();A.recSave('${id || ''}')"><h3>${r ? 'Edit recurring cost' : 'Add recurring cost'}</h3>
      <div class="muted" style="font-size:11px;margin:-7px 0 12px">Repeats every month. The bell reminds you before the due day; it is not counted as spending until you record the actual expense.</div>
      <div class="field"><label>Name</label><input id="rc-label" maxlength="60" placeholder="e.g. Shop rent" value="${r ? esc(r.label) : ''}"></div>
      <div class="field"><label>Category</label><select id="rc-cat">${cats.map(c => `<option ${r && r.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="field"><label>Amount (৳)</label><input id="rc-amount" type="number" min="1" placeholder="180000" value="${r ? r.amount : ''}"></div>
      <div class="field"><label>Day of month</label><input id="rc-dom" type="number" min="1" max="31" placeholder="5" value="${r ? r.dom : ''}"><small>1–31. Short months use their last day.</small></div>
      <div class="field"><label>Note (optional)</label><input id="rc-note" maxlength="120" placeholder="e.g. paid to landlord by bank" value="${r ? esc(r.note || '') : ''}"></div>
      <div class="au-err" id="rc-err" role="alert" hidden></div>
      <div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">${r ? 'Save' : 'Add recurring'}</button></div></form>`);
    if (!r) $('#rc-label').focus();
  },
  async recSave(id) {
    const body = { label: $('#rc-label').value.trim(), cat: $('#rc-cat').value, amount: +$('#rc-amount').value, dom: +$('#rc-dom').value, note: $('#rc-note').value.trim() };
    const err = m => { const e = $('#rc-err'); if (e) { e.textContent = m; e.hidden = !m; } };
    try { await api('/api/recurring' + (id ? '/' + id : ''), { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) }); A.close(); await reloadFinance('expenses'); await refresh(); toast(id ? 'Recurring cost saved ✓' : 'Recurring cost added ✓'); } catch (e) { err(e.message); }
  },
  recDel(id) {
    const r = (EXP.comingUp || []).find(x => x.id === id); if (!r) return;
    ask({ t: 'Delete recurring cost ' + r.label + '?', p: `${fmtMoney(r.amount)} on day ${r.dom} each month. Its reminder stops. Kept in Recovery for 120 days.`, fn: async () => { try { await api('/api/recurring/' + id, DEL); await reloadFinance('expenses'); await refresh(); toast('Recurring cost deleted'); } catch (e) { toast('⚠ ' + e.message); } } });
  },
  expDueToggle() { const on = $('#e-due').checked; $('#e-pay-box').hidden = on; $('#e-due-box').hidden = !on; },
  expPay(id) {
    const e = (EXP.dueAll || []).find(x => x.id === id) || (EXP.rows || []).find(x => x.id === id); if (!e) return;
    const today = dayNow();
    modal(`<h3>Mark paid — ${esc(e.details || e.cat)}</h3>
      <div class="muted" style="font-size:11.5px;margin:-7px 0 12px">${fmtMoney(e.amount)} · entered ${esc(fmtD(e.date))}, due ${esc(fmtD(e.dueDate || e.date))}. The money counts on the payment day below.</div>
      <div class="field"><label>Payment date</label><input id="ep-date" type="date" value="${today}"></div>
      <div class="field"><label>Paid by</label><select id="ep-method"><option>Cash</option><option>Bank</option><option>bKash</option><option>Nagad</option><option>Card</option></select></div>
      <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.expPaySave('${id}')">Mark paid</button></div>`);
  },
  async expPaySave(id) {
    try { await api(`/api/expenses/${id}/pay`, { method: 'POST', body: JSON.stringify({ date: $('#ep-date').value, method: $('#ep-method').value }) }); A.close(); await reloadFinance('expenses'); await refresh(); if (VIEW.name === 'dash') { SUM = null; await loadSummary(); render(); } toast('Marked paid ✓ — counted on the payment day'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async expRange(r) {
    const base = EXPR.date || (EXPR.month ? EXPR.month + '-01' : null) || (EXP && EXP.month ? EXP.month + '-01' : null);
    finSetRange(EXPR, r, base);
    await reloadFinance('expenses');
  },
  async expNav(d) { finMoveRange(EXPR, d); await reloadFinance('expenses'); },
  async expFrom(v) { if (!v) { render(); return; } EXPR.from = v; await reloadFinance('expenses'); },
  async expTo(v) { if (!v) { render(); return; } EXPR.to = v; await reloadFinance('expenses'); },
  async expDate(v) { if (!v) { render(); return; } EXPR.date = v; await reloadFinance('expenses'); },
  /* menu admin */
  itemModal(id) { A_modals.item(id); },
  menuSearch(q) { ADMQ = q; render(); const el = $('#adm-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  optAdd() { optSync(); OPTEDIT.push({ g: '', raw: '', station: 'kitchen' }); const el = document.getElementById('optedit'); if (el) el.innerHTML = optEditHTML(); },
  compAdd() { compSync(); COMPS.push({ raw: '', station: 'kitchen' }); const el = document.getElementById('compedit'); if (el) el.innerHTML = compsEditHTML(); },
  compRm(i) {
    compSync(); const names = (COMPS[i].raw || '').split('\n').map(x => x.trim()).filter(Boolean).join(', ');
    ask({ t: 'Remove this row?', y: 'Yes, remove', keep: false, over: true, p: `${names ? `<b>${esc(names)}</b> ` : 'This empty row '}will be removed from the item. Nothing changes on the menu until you press Save.`,
      fn: () => { compSync(); COMPS.splice(i, 1); const el = document.getElementById('compedit'); if (el) el.innerHTML = compsEditHTML(); } });
  },
  optRm(i) {
    optSync(); const g = (OPTEDIT[i].g || '').trim();
    ask({ t: g ? `Remove the ${g} options?` : 'Remove this option group?', y: 'Yes, remove', keep: false, over: true, p: 'Its choices will be removed from the item. Nothing changes on the menu until you press Save.',
      fn: () => { optSync(); OPTEDIT.splice(i, 1); const el = document.getElementById('optedit'); if (el) el.innerHTML = optEditHTML(); } });
  },
  async saveItem(id) {
    optSync();
    const parseComps = () => { compSync(); return COMPS.flatMap(r => (r.raw || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const mm = l.match(/^(.*?)\s*\|\s*(\d{1,2})\s*$/); return { name: (mm ? mm[1] : l).trim().slice(0, 40), qty: mm ? Math.max(1, +mm[2]) : 1, station: r.station === 'barista' ? 'barista' : 'kitchen' }; }).filter(c => c.name)); };
    const body = { cat: $('#m-cat').value, sub: $('#m-sub').value, name: $('#m-name').value, bn: $('#m-bn').value, price: +$('#m-price').value, desc: $('#m-desc').value, parcelFee: +$('#m-pf').value || 0, station: $('#m-station') ? $('#m-station').value : 'kitchen', components: parseComps(), opts: parseOpts() };
    if (!body.name || !body.price) return toast('⚠ Name and price required');
    if (catTyped()) { body.cat = await A.catCreate('menu'); if (!body.cat) return; }
    try {
      if (id) await api(`/api/menu/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api('/api/menu', { method: 'POST', body: JSON.stringify(body) });
      closeModalFn(); await refresh(); toast('Menu saved');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async toggleItem(id, av) { await api(`/api/menu/${id}`, { method: 'PATCH', body: JSON.stringify({ available: av }) }); await refresh(); },
  delItem(id) {
    const m = ST.menu.find(x => x.id === id); if (!m) return;
    ask({ t: `Delete ${m.name}?`, p: 'It disappears from the menu, so it cannot be ordered. Past bills do not change.',
      fn: async () => { await api(`/api/menu/${id}`, DEL); await refresh(); toast('Item deleted'); } });
  },
  /* settings */
  logoPick() {
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
    f.onchange = () => { const file = f.files[0]; if (!file) return;
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const c = document.createElement('canvas'); const M = 256;
        const s = Math.min(1, M / Math.max(img.width, img.height));
        c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        A._logoDraft = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
        URL.revokeObjectURL(url);
        document.getElementById('logo-prev').innerHTML = `<img src="${A._logoDraft}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`;
        toast('Logo ready — press Save settings'); };
      img.onerror = () => { URL.revokeObjectURL(url); toast('⚠ Could not read that image'); };
      img.src = url; };
    f.click();
  },
  logoClear() {
    if (!A._logoDraft && !ST.settings.logo) return toast('There is no logo to remove');
    ask({ t: 'Remove the logo?', y: 'Yes, remove', keep: false, over: true, p: 'It will no longer print on bills and kitchen tickets. This happens when you press Save settings.',
      fn: () => {
        A._logoDraft = ''; const p = document.getElementById('logo-prev');
        if (p) p.innerHTML = `<span style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:9px;border:1px dashed var(--line);color:var(--muted);font-size:9px;text-align:center">no logo</span>`;
        toast('Logo cleared — press Save settings');
      } });
  },
  async rollSet(r) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ rollSize: r }) }); await refresh(); toast('Roll size: ' + r + ' mm'); } catch (e) { toast('⚠ ' + e.message); } },
  async billStyleSet(v) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ billStyle: v }) }); await refresh(); toast('Bill print style ' + v + ' ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async kotStyleSet(v) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotStyle: v }) }); await refresh(); toast('KOT print style ' + v + ' ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async kotMoneySet(v) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotMoney: v }) }); await refresh(); toast(v ? 'KOT prices on ✓' : 'KOT prices off ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async kotSendSet(m) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotSend: m }) }); await refresh(); toast('On send: ' + (m === 'latest' ? 'LATEST KOT ONLY' : 'FULL KOT')); } catch (e) { toast('⚠ ' + e.message); } },
  async kotModeSet(m) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotMode: m }) }); await refresh(); toast('KOT print: ' + m.toUpperCase()); } catch (e) { toast('⚠ ' + e.message); } },
  async saveSettings() {
    const body = { name: $('#s-name').value, openingBalance: $('#s-ob') ? +$('#s-ob').value || 0 : undefined, addr: $('#s-addr') ? $('#s-addr').value : undefined, phone: $('#s-phone') ? $('#s-phone').value : undefined, vatRate: +$('#s-vat').value, svcRate: +$('#s-svc').value, tkLabel: $('#s-tk-label') ? $('#s-tk-label').value : undefined, tkParcelFee: $('#s-tk-fee') ? +$('#s-tk-fee').value || 0 : undefined, tkPayFirst: $('#s-tk-payfirst') ? $('#s-tk-payfirst').checked : undefined };
    if (A._logoDraft != null) body.logo = A._logoDraft;
    try { await api('/api/settings', { method: 'POST', headers: body.logo === '' ? CONFIRMED : {}, body: JSON.stringify(body) }); } catch (e) { return toast('⚠ ' + e.message); }
    A._logoDraft = null; await refresh(); toast('Settings saved ✓');
  },
  demo(op) {
    const go = async v => { await api('/api/demo', { method: 'POST', headers: CONFIRMED, body: JSON.stringify({ op, name: v.typed, staff: v.staff }) }); location.hash = '#/tables'; location.reload(); };
    const name = String(ST.settings.name || '').trim();
    if (op === 'clear') ask({ t: 'Start with real data?', n: 'No, not yet', y: 'Yes, start', keep: false, type: name, fn: go,
      p: 'All sample orders, bills, expenses and cash entries are removed. Your menu, tables, categories and settings stay. A backup is made first.',
      extra: '<label class="ask-check"><input type="checkbox" id="ask-staff"> Also remove all staff, with their attendance and pay records</label>' });
    else ask({ t: 'Reload the sample data?', n: 'No, keep what I have', y: 'Yes, reload', keep: false, type: name, fn: go,
      p: 'Everything here is replaced with new sample data, including the menu, tables and settings. A backup is made first.' });
  },
  /* recovery */
  recAll() { RECALL = true; render(); },
  async trashRestore(id) {
    const t = REC.trash.find(x => x.id === id);
    try { await api('/api/recovery/restore', { method: 'POST', body: JSON.stringify({ id }) }); toast(`${t.name} restored ✓`); } catch (e) { toast('⚠ ' + e.message); }
    await loadRecovery(); await refresh(true);
  },
  async backupNow() {
    try { await api('/api/backups', { method: 'POST' }); await loadRecovery(); render(); toast('Backup made ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async backupRestore(id) {
    const b = REC.backups.find(x => x.id === id);
    let i; try { i = await api('/api/backups/' + id); } catch (e) { return toast('⚠ ' + e.message); }
    ask({ t: `Go back to ${fmtWhen(b.at)}?`, n: 'No, keep today’s data', y: 'Yes, restore', keep: false, type: String(ST.settings.name || '').trim(),
      p: `This backup has <b>${i.bills.toLocaleString('en-IN')} paid bills</b>, ${i.expenses} expenses and ${i.items} menu items.${i.lastBill ? ` Its last bill was ${esc(fmtWhen(i.lastBill))}.` : ''}<br><br>Everything entered after it was made will disappear. A backup of how things are now is made first, so you can come back.`,
      fn: async v => { await api(`/api/backups/${id}/restore`, { method: 'POST', headers: CONFIRMED, body: JSON.stringify({ name: v.typed }) }); location.reload(); } });
  },
};
window.A = A; window.A_modals = A_modals;

/* ---------- routing & polling ---------- */
function viewHTML() {
  switch (VIEW.name) {
    case 'tables': return stopped() ? shell('Tables', POS_TABS, stopScreen()) : vTables();
    case 'takeaway': return stopped() ? shell('Takeaway', POS_TABS, stopScreen()) : vTakeaway();
    case 'order': case 'booking': return vOrder();
    case 'bookings': return vBookings();
    case 'bookset': return vBookSet();
    case 'notifications': return vNotifications();
    case 'kitchen': return vKitchen();
    case 'barista': return vBarista();
    case 'orders': return vOrders();
    case 'bills': return vBills();
    case 'dash': return vDash();
    case 'expenses': return vExpenses();
    case 'account': return vAccount();
    case 'sales': return vSales();
    case 'menu': return vMenuAdmin();
    case 'staff': return vStaffHub();
    case 'settings': return vSettings();
    case 'recovery': return vRecovery();
    case 'internet': return vLink();
    case 'people': return vPeople();
    case 'roles': return vRoles();
    case 'activity': return vActivity();
    case 'organisation': return vOrganisation();
    case 'none': return vNothing();
    default: return vTables();
  }
}
function render() {
  if (!ST) return;
  const sc = $$('[data-sc]').map(el => el.scrollTop), sx = $$('[data-sx]').map(el => el.scrollLeft), menus = () => $$('.nav .tabs, .sl-nav'), was = menus().map(el => [el.scrollLeft, (el.querySelector('.on') || {}).textContent]);
  $('#app').innerHTML = viewHTML(); gate($('#app')); // access.js: leaves out what this person may not do
  $$('[data-sc]').forEach((el, i) => { if (sc[i] != null) el.scrollTop = sc[i]; });
  $$('[data-sx]').forEach((el, i) => { if (sx[i] != null) el.scrollLeft = sx[i]; else bkScroll(el); }); // the day plan of the bookings
  /* small screens: the menu scrolls sideways — keep its place, and show the open page after moving */
  menus().forEach((el, i) => {
    const on = el.querySelector('.on');
    if (was[i] && on && was[i][1] === on.textContent) el.scrollLeft = was[i][0];
    else if (on) el.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - el.getBoundingClientRect().left - el.clientWidth / 2;
  });
}
function recalcOrder(o) {
  Object.assign(o, RL.totals(o, ST.settings)); // rules.js: the server counts the same way
}
function optimistic(oid, fn) {
  const idx = ST && ST.orders ? ST.orders.findIndex(x => x.id === oid) : -1;
  if (idx < 0) return null;
  const snap = JSON.parse(JSON.stringify(ST.orders[idx]));
  fn(ST.orders[idx]);
  recalcOrder(ST.orders[idx]);
  if (!MODAL_OPEN) render();
  return snap;
}
function rollbackOrder(oid, snap) {
  if (!snap || !ST || !ST.orders) return;
  const idx = ST.orders.findIndex(x => x.id === oid);
  if (idx >= 0) ST.orders[idx] = snap;
  if (!MODAL_OPEN) render();
}
async function refresh(force = false) {
  if (!force && ST_SYNCED) { ST_SYNCED = false; if (IN_FLIGHT === 0 && !MODAL_OPEN) render(); return; }
  ST_SYNCED = false;
  ST = await api('/api/state');
  bellSound();
  bellLogMerge();
  if (!MODAL_OPEN) render();
}
let ACC = null, ACCR = { range: 'day', date: null, month: null, year: null, from: null, to: null };
let DISC_REFS = null;
function loadRefs() { if (DISC_REFS) return; api('/api/discounts?range=year').then(d => { DISC_REFS = d.refs || []; const dl = $('#disc-refs'); if (dl) dl.innerHTML = DISC_REFS.map(r => `<option>${esc(r)}</option>`).join(''); }).catch(() => { DISC_REFS = []; }); }
let SAL = null, SALR = { range: 'month', month: null, year: null, date: null, from: null, to: null, level: 'cuisine', cat: null, menuId: null, name: null, tab: 'perf', discMode: 'camp', discFilter: '' };
let DISC = null;
let COUPONS = null;
async function loadCoupons() { try { const d = await api('/api/coupons'); COUPONS = d.rows || []; } catch { COUPONS = []; } if (VIEW.name === 'settings') render(); }
let EXPR = { range: 'month', month: null, year: null, date: null, from: null, to: null };
const FIN_REQ = { account: 0, sales: 0, expenses: 0, disc: 0 };
function discQs() {
  const p = new URLSearchParams({ range: SALR.range });
  if (SALR.range === 'day' && SALR.date) p.set('date', SALR.date);
  if (SALR.range === 'month' && SALR.month) p.set('month', SALR.month);
  if (SALR.range === 'year' && SALR.year) p.set('year', SALR.year);
  if (SALR.range === 'custom') { if (SALR.from) p.set('from', SALR.from); if (SALR.to) p.set('to', SALR.to); }
  return '?' + p.toString();
}
async function loadDiscounts() { const r = ++FIN_REQ.disc; const data = await api('/api/discounts' + discQs()); if (r !== FIN_REQ.disc) return false; DISC = data; return true; }
async function reloadSalesView() { if (SALR.tab === 'disc') { DISC = null; render(); const ok = await loadDiscounts(); if (ok && VIEW.name === 'sales') render(); return ok; } return reloadFinance('sales'); }
function accQs() {
  const p = new URLSearchParams({ range: ACCR.range });
  if (ACCR.range === 'day' && ACCR.date) p.set('date', ACCR.date);
  if (ACCR.range === 'month' && ACCR.month) p.set('month', ACCR.month);
  if (ACCR.range === 'year' && ACCR.year) p.set('year', ACCR.year);
  if (ACCR.range === 'custom') { if (ACCR.from) p.set('from', ACCR.from); if (ACCR.to) p.set('to', ACCR.to); }
  return '?' + p.toString();
}
function salQs() {
  const p = new URLSearchParams({ range: SALR.range, level: SALR.level });
  if (SALR.range === 'day' && SALR.date) p.set('date', SALR.date);
  if (SALR.range === 'month' && SALR.month) p.set('month', SALR.month);
  if (SALR.range === 'year' && SALR.year) p.set('year', SALR.year);
  if (SALR.range === 'custom') { if (SALR.from) p.set('from', SALR.from); if (SALR.to) p.set('to', SALR.to); }
  if (SALR.level === 'item' && SALR.cat) p.set('cat', SALR.cat);
  if (SALR.level === 'bills') { if (SALR.menuId) p.set('menuId', SALR.menuId); if (SALR.name) p.set('name', SALR.name); }
  return '?' + p.toString();
}
function expQs() {
  const p = new URLSearchParams(), today = dayNow();
  if (EXPR.range === 'custom') {
    p.set('from', EXPR.from || EXPR.to || today);
    p.set('to', EXPR.to || EXPR.from || today);
  } else if (EXPR.range === 'day') {
    const day = EXPR.date || today;
    p.set('from', day); p.set('to', day);
  } else if (EXPR.range === 'year') p.set('year', EXPR.year || today.slice(0, 4));
  else if (EXPR.range === 'month') p.set('month', EXPR.month || today.slice(0, 7));
  return '?' + p.toString();
}
async function loadAccount() {
  const request = ++FIN_REQ.account, qs = accQs();
  const data = await api('/api/account' + qs);
  if (request !== FIN_REQ.account) return false;
  ACC = data;
  return true;
}
async function loadSales() {
  const request = ++FIN_REQ.sales, qs = salQs();
  const data = await api('/api/sales' + qs);
  if (request !== FIN_REQ.sales) return false;
  SAL = data;
  return true;
}
async function loadExpenses() {
  const request = ++FIN_REQ.expenses, qs = expQs();
  const data = await api('/api/expenses' + qs);
  if (request !== FIN_REQ.expenses) return false;
  EXP = data;
  return true;
}
async function reloadFinance(name) {
  if (!['account', 'sales', 'expenses'].includes(name)) return false;
  if (VIEW.name === name) {
    if (name === 'account') ACC = null;
    else if (name === 'sales') SAL = null;
    else EXP = null;
    render();
  }
  const loaded = name === 'account' ? await loadAccount() : name === 'sales' ? await loadSales() : await loadExpenses();
  if (loaded && VIEW.name === name) render();
  return loaded;
}
async function loadSummary() { SUM = await api('/api/summary'); }

let SCROLL_TO = null; // element to bring into view after the next page change
async function route() {
  const h = (location.hash || '#/tables').slice(2);
  const seg = h.split('/').filter(Boolean);
  VIEW = { name: seg[0] || 'tables' };
  if (seg[0] === 't') { VIEW = { name: 'order', id: seg[1] }; }
  else if (seg[0] === 'b') VIEW = { name: 'booking', id: seg[1] };
  else if (seg[0] === 'admin') VIEW = { name: seg[1] || 'dash' };
  else if (!(VIEW.name in POS_PAGES)) VIEW = { name: 'tables' };
  const may = allowedPage(VIEW.name);
  if (may !== VIEW.name) { VIEW = { name: may }; if (may !== 'none') history.replaceState(null, '', '#' + pathOf(may)); }
  if (VIEW.name in ADMIN_PAGES || VIEW.name in SET_PAGES) {
    if (VIEW.name === 'dash') await loadSummary();
    if (['account', 'sales', 'expenses'].includes(VIEW.name)) await reloadFinance(VIEW.name);
    if (VIEW.name === 'sales' && SALR.tab === 'disc') await loadDiscounts();
    if (VIEW.name === 'recovery') { REC = null; RECALL = false; render(); await loadRecovery(); }
    if (VIEW.name === 'internet') { PCP = null; render(); await loadLink(); }
    if (VIEW.name === 'staff') { VIEW.sub = seg[1] === 'staff' && seg[2] || 'dashboard'; if (VIEW.sub === 'payroll' && !can('staff.pay')) VIEW.sub = 'dashboard'; await loadSL(); }
    if (VIEW.name === 'people' || VIEW.name === 'roles') { render(); await loadAccess(); }
    if (VIEW.name === 'settings' && can('settings.coupons') && !COUPONS) loadCoupons();
    if (VIEW.name === 'activity') { LOG = null; render(); await loadLog(); }
  }
  render();
  const to = SCROLL_TO && $(SCROLL_TO); SCROLL_TO = null;
  if (to) to.scrollIntoView({ block: 'center' });
}
window.addEventListener('hashchange', route);
document.addEventListener('click', e => { if (BELL_OPEN && !e.target.closest('.bellwrap')) { BELL_OPEN = false; render(); } });

let prevKOT = null;
async function poll() {
  if (document.hidden || MODAL_OPEN || !ST || IN_FLIGHT > 0) return;
  try {
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const kotIds = VIEW.name === 'kitchen' ? () => ST.orders.filter(o => o.status !== 'paid' && o.items.some(i => i.sentAt)).map(o => o.id) : null;
    const before = kotIds ? kotIds() : null;
    const got = await api('/api/state', ST.have ? { headers: { 'X-Have': ST.have } } : {});
    if (got.same && ST) ST.meta.link = got.link; else if (!got.same) ST = got; // nothing new: only the main computer's state comes back
    if (allowedPage(VIEW.name) !== VIEW.name) return route(); // the role was changed meanwhile
    let financeCurrent = true;
    if (VIEW.name === 'dash') await loadSummary();
    if (VIEW.name === 'account') financeCurrent = await loadAccount();
    if (VIEW.name === 'sales') { financeCurrent = await loadSales(); if (SALR.tab === 'disc') await loadDiscounts(); }
    if (VIEW.name === 'expenses') financeCurrent = await loadExpenses();
    if (VIEW.name === 'staff') await loadSL();
    if (VIEW.name === 'internet') await loadLink();
    if (financeCurrent) render();
    if (kotIds) {
      const after = kotIds();
      const fresh = after.filter(id => !before.includes(id));
      if (prevKOT && fresh.length) toast('🔔 New KOT: ' + fresh.map(id => { const o = ST.orders.find(x => x.id === id); return o ? (o.takeaway ? 'Takeaway' : placeName(o)) : ''; }).join(', '));
      prevKOT = after;
    }
    $('#offline').hidden = true;
    await autoSend(); // bookings.js: food of a booking that is due
  } catch (e) { const el = $('#offline'); el.textContent = '⚠ ' + (e.message || 'Server unreachable, retrying…'); el.hidden = false; }
}
const restRule = () => (ST && ST.meta && ST.meta.rest) || null; // online on the free plan of the database, see rest() in ../access.js
const pollDelay = () => restRule() ? restRule().poll * 1000 : (ST && ST.meta && ST.meta.cloud) ? 6000 : 2000;
/* a page nobody touches stops asking, so the database can sleep. Any touch, key or mouse move wakes it */
let TOUCHED = Date.now(), RESTING = false;
const mayRest = () => { const r = restRule(); return !!r && Date.now() - TOUCHED > r.idle * 6e4 && (!('night' in r) || (r.night && !ST.orders.some(o => o.status !== 'paid' && !o.waiting))) && !dueNow(); };
function setRest(on) { if (RESTING === on) return; RESTING = on; const el = $('#resting'); el.hidden = !on; }
function wake() { TOUCHED = Date.now(); if (!RESTING) return; setRest(false); poll(); }
['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(e => window.addEventListener(e, wake, { passive: true }));
(function pollLoop() { setTimeout(async () => { if (mayRest()) setRest(true); else if (RESTING && dueNow()) setRest(false); if (!document.hidden && !RESTING) await poll(); pollLoop(); }, pollDelay()); })();
document.addEventListener('visibilitychange', () => { if (document.hidden || !ST) return; TOUCHED = Date.now(); setRest(false); if (!MODAL_OPEN) poll(); });

(async function boot() {
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r)); // sl.js must be ready too
  for (let i = 0; i < 40; i++) {
    try {
      if (await showAuth()) await enter();
      remind();
      $('#offline').hidden = true;
      return;
    } catch (e) {
      if (e.choose) return drawChoose();
      if (e.status === 404 || e.status === 410) { $('#app').innerHTML = `<div class="boot"><div style="max-width:420px;text-align:center;line-height:20px;padding:0 20px">${esc(e.message)}</div></div>`; return; }
      $('#app').innerHTML = `<div class="boot">⚠ ${esc(e.message || 'Cannot reach the MegaPOS server.')}<br><span class="muted">Retrying… (${i + 1})</span></div>`;
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  $('#app').innerHTML = '<div class="boot">⚠ MegaPOS server is not responding. Check the deployment on Vercel (Settings → Runtime Logs) and reload this page.</div>';
})();
