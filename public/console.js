/* MegaPOS console — screens for the MegaPOS team. The server (../team.js) checks every request again. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const taka = n => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const TZ = 'Asia/Dhaka', dayOf = t => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const day = d => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'No end date';
function when(t) {
  if (!t) return 'never'; const hm = new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }), d = dayOf(t);
  return d === dayOf(Date.now()) ? 'today, ' + hm : d === dayOf(Date.now() - 864e5) ? 'yesterday, ' + hm : new Date(t).toLocaleDateString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + hm;
}
const cap = s => s.charAt(0).toUpperCase() + s.slice(1), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let ME = null, INFO = {}, D = {}, FILTER = 'all', Q = '', LOGPART = 'console', LOGQ = '', LOGWHO = '', LOGRID = '', RLOGPART = 'console', RLOGQ = '', RLOGWHO = '', RLOGKIND = '', SETUP = null, BUSY = false, DKIND = 'orders', DFILTER = 'all', DQ = '';
const admin = () => ME && ME.role === 'admin';

/* ---------- talking to the server ---------- */
async function api(p, method = 'GET', body, confirmed) {
  const r = await fetch('/api/console' + p, { method, headers: { 'Content-Type': 'application/json', ...(confirmed ? { 'X-Confirm': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && ME && d.signIn) { ME = null; closeAll(); await start(); throw new Error('Please sign in again'); }
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong (' + r.status + ')'), { status: r.status });
  return d;
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800); }
/* a button works once until its answer is there */
async function once(job, bad = e => toast(e.message)) { if (BUSY) return; BUSY = true; try { await job(); } catch (e) { bad(e); } finally { BUSY = false; } }
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Select the text and copy it'); } }

/* ---------- popups ---------- */
let FROM = null, ASK = null;
function sheet(html, role = 'dialog') {
  if (!$('.ovl')) FROM = document.activeElement;
  $('#layer').innerHTML = `<div class="ovl" onclick="if(twice(event))C.close()"><div class="sheet" role="${role}" aria-modal="true" aria-labelledby="sh-t">${html}</div></div>`;
  const f = $('.sheet [autofocus]') || $('.sheet input, .sheet select, .sheet button'); if (f) f.focus();
}
function closeAll() { $('#layer').innerHTML = ''; ASK = null; if (FROM && document.contains(FROM)) FROM.focus(); FROM = null; }
/* the second question. "No" is selected first, so Enter by accident changes nothing. type = must be typed · calm = not a delete */
function ask(o) {
  ASK = o;
  sheet(`<h2 id="sh-t">${esc(o.t)}</h2><div class="p">${o.p}</div>${o.type ? `<div class="field"><label for="ask-in">Type <b>${esc(o.type)}</b> to confirm</label><input class="in" id="ask-in" autocomplete="off" oninput="document.getElementById('ask-yes').disabled=this.value.trim()!==${esc(JSON.stringify(o.type))}"></div>` : ''}<div class="err" id="sh-e" role="alert" hidden></div>
    <div class="acts"><button class="btn light" ${o.type ? '' : 'autofocus'} onclick="C.close()">${o.n || 'No, keep it'}</button><button class="btn ${o.calm ? '' : 'danger'}" id="ask-yes" ${o.type ? 'disabled' : ''} onclick="C.yes()">${o.y || 'Yes, delete'}</button></div>`, 'alertdialog');
}
const sheetErr = e => { const x = $('#sh-e'); if (!x) return toast(e.message); x.textContent = e.message; x.hidden = false; x.scrollIntoView({ block: 'nearest' }); };
document.addEventListener('keydown', e => {
  if (!$('.sheet')) { if (e.key === 'Escape' && $('.side.open')) C.menu(false); return; }
  if (e.key === 'Escape') { e.preventDefault(); C.close(); }
  if (e.key === 'Tab') { const f = $$('.sheet button, .sheet input, .sheet select, .sheet textarea, .sheet a').filter(x => !x.disabled), i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } }
});
/* an eye on every password box; a new password is typed twice */
const pwEye = id => `<button type="button" class="eye" title="Show password" aria-label="Show password" onclick="C.pwToggle('${id}',this)">👁</button>`;
const field = (id, label, attrs = '', hint = '') => `<div class="field"><label for="${id}">${label}</label>${/type="password"/.test(attrs) ? `<div class="pwrap"><input class="in" id="${id}" ${attrs}>${pwEye(id)}</div>` : `<input class="in" id="${id}" ${attrs}>`}${hint ? `<small>${hint}</small>` : ''}</div>`;
const pwMatch = (a, b) => { const x = $('#' + a), y = $('#' + b), e = $('#li-e'); if (!x || !y || !e) return; const bad = y.value && x.value !== y.value; if (bad || e.textContent === 'Passwords do not match') { e.textContent = bad ? 'Passwords do not match' : ''; e.hidden = !bad; } };
const pick = (id, label, list, on, more = '') => `<div class="field"><label for="${id}">${label}</label><select class="in" id="${id}" ${more}>${list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(on) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
const val = id => { const e = $('#' + id); return e ? e.value.trim() : ''; };
const formEnd = (yes, no = 'Cancel') => `<div class="err" id="sh-e" role="alert" hidden></div><div class="acts"><button type="button" class="btn light" onclick="C.close()">${no}</button><button class="btn">${yes}</button></div></form>`;
const form = (js, title) => `<form onsubmit="event.preventDefault();${js}"><h2 id="sh-t">${esc(title)}</h2>`;
const sw = (on, js, label, off) => `<button class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${off ? 'disabled' : ''} onclick="${js}"><i></i></button>`;

/* ---------- frame ---------- */
const MARK = c => `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8.5" cy="12" r="6" fill="none" stroke="${c}" stroke-width="3"/><circle cx="15.5" cy="12" r="6" fill="none" stroke="#8A67FF" stroke-width="3"/></svg>`;
const ic = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const MENU = [['', 'Restaurants', 'M4 10l1.500-6h13L20 10M4 10a2.700 2.700 0 0 0 5.300 0 2.700 2.700 0 0 0 5.400 0A2.700 2.700 0 0 0 20 10M5 13v7h14v-7'], ['orgs', 'Organisations', 'M9 4h6v5H9zM3 15h6v5H3zM15 15h6v5h-6zM12 9v3M6 15v-3h12v3'], ['features', 'Features', 'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7zM16 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'], ['log', 'Access log', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2'], ['database', 'Database', 'M4 6c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3zM4 6v12c0 1.700 3.600 3 8 3s8-1.300 8-3V6M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3'], ['team', 'Team', 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.500a3.500 3.500 0 0 1 0 6.500M18 14.500a6 6 0 0 1 3.500 5.500'], ['emergency', 'Emergency unlock', 'M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM8 11V8a4 4 0 0 1 7.700-1.500']];
function page(on, body) {
  $('#app').innerHTML = `<div class="lay"><div class="phonebar"><button aria-label="Menu" aria-expanded="false" onclick="C.menu(true)">${ic('M4 7h16M4 12h16M4 17h16')}</button>MegaPOS console</div>
    <nav class="side" aria-label="Main menu"><div class="brand">${MARK('#fff')}<span>MegaPOS console</span></div>${MENU.filter(x => !['emergency', 'database'].includes(x[0]) || admin()).map(([id, l, d]) => `<a href="#/${id}" class="${id === on ? 'on' : ''}" ${id === on ? 'aria-current="page"' : ''} title="${l}">${ic(d)}<span>${l}</span></a>`).join('')}
    <div class="me">${esc(ME.name)}<small>${ME.role === 'admin' ? 'Admin' : 'Support'} · ${esc(INFO.version || '')}</small></div><button class="out" title="Sign out" onclick="C.signOut()">${ic('M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9')}<span>Sign out</span></button></nav>
    <main class="main">${body}</main></div>`;
}
const head = (t, p = '', acts = '') => `<div class="head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ''}</div>${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
const wait = '<div class="boot"><div class="spin"></div></div>';
const COLOR = { Active: 'g', Trial: 'p', 'Payment due': 'a', Ended: 'r', Paused: 'r' };
const tag = r => r.deleted_at ? '<span class="tag r">Deleted</span>' : `<span class="tag ${COLOR[r.state] || ''}">${r.state}</span>`;

/* ---------- restaurants ---------- */
const FILTERS = [['all', 'All', r => !r.deleted_at], ['Active', 'Active', r => !r.deleted_at && r.state === 'Active'], ['Trial', 'Trial', r => !r.deleted_at && r.state === 'Trial'], ['look', 'Needs attention', r => !r.deleted_at && ['Payment due', 'Ended', 'Paused'].includes(r.state)], ['quiet', 'Not connecting', r => !r.deleted_at && quiet(r)], ['gone', 'Deleted', r => !!r.deleted_at]];
/* a main computer that has not connected for a day; after 5 days it takes no new orders */
const quietMs = r => r.link ? Date.now() - new Date(r.link.at) : 0, quiet = r => quietMs(r) > 864e5;
const pcCell = r => !r.link ? '<span class="muted">None</span>' : quiet(r) ? `<b class="warn">${cap(when(r.link.at))}</b>` : cap(when(r.link.at));
function rowsOf() {
  const f = FILTERS.find(x => x[0] === FILTER)[2], q = Q.trim().toLowerCase(), L = D.list.rows.filter(r => f(r) && (!q || [r.name, r.id, r.area, r.owner_name, r.phone, ...r.organisations.map(o => o.name)].join(' ').toLowerCase().includes(q)));
  return L.map(r => `<tr onclick="location.hash='#/r/${r.id}'"><td><a class="lnk" href="#/r/${r.id}" onclick="event.stopPropagation()">${esc(r.name)}</a><div class="muted">${esc([r.area, r.owner_name].filter(Boolean).join(' · ') || r.id)}</div></td><td>${tag(r)}</td><td class="num r">${r.status === 'internal' ? 'No end date' : day(r.paid_until)}</td><td class="opt org">${esc(r.organisations.map(o => o.name).join(', ')) || '<span class="muted">None</span>'}</td><td class="opt num">${pcCell(r)}</td><td class="opt num">${cap(when(r.last_at))}</td></tr>`).join('')
    || `<tr style="cursor:default"><td colspan="6" class="muted">${q ? 'No restaurant matches.' : FILTER === 'all' ? 'No restaurants yet. Add the first one.' : 'None.'}</td></tr>`;
}
function vList() {
  if (!D.list) return page('', head('Restaurants') + wait);
  page('', head('Restaurants', '', '<button class="btn" onclick="C.addForm()">Add restaurant</button>') + `<div class="acts" style="margin-bottom:14px"><input class="search" id="q" type="search" placeholder="Search name, area, owner or phone" aria-label="Search restaurants" value="${esc(Q)}" oninput="C.search(this.value)">${FILTERS.map(([k, l, f]) => `<button class="pill ${FILTER === k ? 'on' : ''}" aria-pressed="${FILTER === k}" onclick="C.filter('${k}')">${l}<small>${D.list.rows.filter(f).length}</small></button>`).join('')}</div>
    <div class="card tw"><table><thead><tr><th>Restaurant</th><th>Status</th><th>Paid until</th><th class="org">Organisation</th><th>Main computer connected</th><th>Last used</th></tr></thead><tbody id="rows">${rowsOf()}</tbody></table></div>${admin() ? '<p class="muted">To delete a restaurant, open it and choose Delete restaurant at the bottom of the page. You can restore it later.</p>' : ''}`);
}
const addrOf = r => location.origin + '/r/' + r.id;
const copyLine = text => `<div class="copy"><span>${esc(text)}</span><button type="button" class="btn light sm" onclick="C.copy(${esc(JSON.stringify(text))})">Copy</button></div>`;

/* ---------- one restaurant ---------- */
const TABS = [['', 'Overview'], ['features', 'Features'], ['history', 'Settings history'], ['backups', 'Backups'], ['data', 'Data'], ['log', 'Log'], ['computer', 'Main computer']];
const WHY = { daily: 'Automatic', upgrade: 'Before an update', restore: 'Before a restore', golive: 'Before starting with real data', demo: 'Before reloading sample data', manual: 'Made by hand', support: 'Before changes by MegaPOS', org: 'Before changes by the organisation', link: 'Before connecting a main computer', sync: 'Before many records changed at once' };
const kb = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
function subText(r) {
  const s = r.sub; if (r.status === 'internal') return 'For MegaPOS itself. It never ends.';
  if (s.state === 'due') return `Payment is late. New orders stop on ${day(s.stop)}.`; if (s.state === 'ended') return 'The subscription ended, so new orders are off. Open bills, viewing and downloads still work.';
  if (s.state === 'paused') return 'Paused by MegaPOS, so new orders are off. Open bills, viewing and downloads still work.'; return r.paid_until ? `If payment is late, the owner is reminded for 7 days. After that new orders stop. Nothing is deleted.` : 'No end date, so it never stops by itself.';
}
function vOne(id, tab) {
  const r = D.one && D.one.id === id ? D.one : null; if (!r) return page('', wait);
  const top = head(esc(r.name), `${tag(r)} ${esc([r.area, r.owner_name, r.phone].filter(Boolean).join(' · '))}`, `<a class="btn light" href="#/">All restaurants</a>${r.deleted_at ? '' : '<button class="btn" onclick="C.open()">Open restaurant</button>'}`);
  if (r.deleted_at) return page('', top + `<div class="note r"><b>Deleted ${esc(when(r.deleted_at))}.</b> Nobody can sign in, but all its data is kept.${admin() ? `<div class="acts" style="margin-top:10px"><button class="btn sm" onclick="C.restore()">Restore restaurant</button>${!r.main ? '<button class="btn light sm red" onclick="C.purge()">Delete permanently</button>' : ''}</div>` : ''}</div>${logCard(r)}`);
  const tabs = TABS.filter(([k]) => k !== 'data' || admin());
  page('', top + (r.trouble ? `<div class="note r"><b>The data of this restaurant cannot be read:</b> ${esc(r.trouble)}</div>` : '') + `<nav class="tabs" aria-label="Pages of this restaurant">${tabs.map(([k, l]) => `<a href="#/r/${r.id}${k ? '/' + k : ''}" class="${k === tab ? 'on' : ''}" ${k === tab ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>` + ({ features: tFeatures, history: tHistory, backups: tBackups, data: tData, log: tLog, computer: tComputer }[tab] || tOverview)(r));
}
const logCard = r => `<section class="card"><div class="head" style="margin:0 0 4px"><h2>What the team did here</h2>${r.id ? `<a class="btn light sm" href="#/${r.deleted_at ? 'log/r/' + r.id : 'r/' + r.id + '/log'}">View all</a>` : ''}</div>${r.log.map(l => `<div class="row"><div><b>${esc(l.text)}</b><small>${esc(l.who)} · ${esc(when(l.at))}</small></div></div>`).join('') || '<div class="empty">Nothing yet.</div>'}</section>`;
function tOverview(r) {
  const c = r.counts || {}, live = r.payments.filter(p => !p.undone_at), last = live[0];
  return `<div class="two"><div>
    <section class="card"><h2>Subscription</h2><p>${subText(r)}</p><dl class="kv"><dt>Status</dt><dd>${tag(r)}</dd><dt>Paid until</dt><dd>${r.status === 'internal' ? 'No end date' : day(r.paid_until)}</dd><dt>Price a month</dt><dd>${r.price ? taka(r.price) : 'Not set'}</dd></dl>
      ${admin() ? `<div class="acts"><button class="btn sm" onclick="C.payForm()">Record a payment</button><button class="btn light sm" onclick="C.subForm()">Change</button></div>` : ''}</section>
    <section class="card" id="pays"><h2>Payments</h2>${r.payments.map(p => `<div class="row"><div><b>${p.undone_at ? `<s>${taka(p.amount)}</s>` : taka(p.amount)} by ${esc(p.method)}</b><small>${many(p.months, 'month')}, until ${day(p.until_after)} · ${esc(p.who)}, ${esc(when(p.at))}${p.note ? ' · ' + esc(p.note) : ''}${p.undone_at ? ` · removed by ${esc(p.undone_by)}` : ''}</small></div>${p === last && admin() ? `<button class="btn light sm red" onclick="C.unpay('${p.id}')">Remove</button>` : ''}</div>`).join('') || '<div class="empty">No payments written down yet.</div>'}</section>
    ${logCard(r)}</div><div>
    <section class="card"><h2>Address</h2><p>The owner and staff open this address and sign in.</p><div style="height:12px"></div>${copyLine(addrOf(r))}${r.main ? '<p class="muted">Also the restaurant at your main address, without /r/.</p>' : ''}</section>
    <section class="card"><h2>Owner sign-in</h2>${(r.owners || []).map(o => `<div class="row"><div><b>${esc(o.name)}</b><small>${esc(o.login)}</small></div></div>`).join('') || '<p>No owner yet. Give them the address and an owner code, then they set up their own password.</p>'}
      <div class="acts"><button class="btn light sm" onclick="C.ownerCode()">${r.ready ? 'Owner forgot the password' : 'Make owner code'}</button></div></section>
    <section class="card"><h2>Details</h2><dl class="kv"><dt>Area</dt><dd>${esc(r.area) || '<span class="muted">Not set</span>'}</dd><dt>Owner</dt><dd>${esc(r.owner_name) || '<span class="muted">Not set</span>'}</dd><dt>Phone</dt><dd>${esc(r.phone) || '<span class="muted">Not set</span>'}</dd><dt>Organisation</dt><dd>${r.organisations.map(o => `<a class="lnk" href="#/o/${o.id}">${esc(o.name)}</a>`).join(', ') || 'None'}</dd><dt>Added</dt><dd>${esc(cap(when(r.created_at)))}</dd><dt>Last used</dt><dd>${esc(cap(when(r.last_at)))}</dd>${r.counts ? `<dt>Uses</dt><dd>${r.live ? 'Real data' : 'Sample data'}</dd><dt>Has</dt><dd>${[many(c.orders, 'order') + ' in 30 days', many(c.open, 'open bill'), many(c.menu, 'menu item'), many(c.tables, 'table'), many(c.people, 'person').replace('persons', 'people')].join('\n')}</dd>` : ''}${r.note ? `<dt>Team note</dt><dd>${esc(r.note)}</dd>` : ''}</dl>
      <div class="acts"><button class="btn light sm" onclick="C.editForm()">Edit</button></div></section>
    ${admin() && !r.main ? `<section class="card"><h2>Delete restaurant</h2><p>Nobody can sign in any more, and it leaves this list. The data is kept, so you can restore it.</p><div class="acts"><button class="btn light sm red" onclick="C.remove()">Delete restaurant</button></div></section>` : ''}</div></div>`;
}
const STAGE = { off: 'Off for everyone', test: 'Test only', selected: 'Selected restaurants', everyone: 'Everyone' };
function tFeatures(r) {
  return `<section class="card"><h2>Features of ${esc(r.name)}</h2><p>Changes here affect this restaurant only. A feature that is off disappears for everyone there, also the owner. Its data is kept.</p>${r.features.map(f => `<div class="row"><div><b>${esc(f.name)}</b><small>${esc(f.about)}. ${f.stage === 'off' ? 'Switched off for everyone.' : f.own === null ? `Follows the general setting: ${STAGE[f.stage].toLowerCase()}.` : `Chosen for this restaurant. <button class="lnk" onclick="C.feature('${f.id}',null)">Follow the general setting</button>`}</small></div>${sw(f.on, `C.feature('${f.id}',${!f.on})`, f.name, f.stage === 'off')}</div>`).join('')}</section>`;
}
function tHistory() {
  if (!D.history) return wait;
  return `<section class="card"><h2>Settings history</h2><p>Changes of settings and menu items, by anyone. If something was changed by mistake, put the old value back.</p>${D.history.rows.slice(0, D.histAll ? 1e9 : 60).map((h, i) => `<div class="row w x"><div><b>${esc(cap(h.what))}${h.item ? ', ' + esc(h.item) : ''}</b><small>${esc(h.from)} → ${esc(h.to)} · ${esc(h.who)}, ${esc(when(h.at))}</small></div>${h.can ? `<button class="btn light sm" onclick="C.putBack(${i})">Put back ${esc(h.from.length > 24 ? 'the old text' : h.from)}</button>` : `<span class="muted">${esc(h.why)}</span>`}</div>`).join('') || '<div class="empty">Nothing was changed yet.</div>'}
    ${!D.histAll && D.history.rows.length > 60 ? '<div class="acts"><button class="btn light sm" onclick="C.histAll()">Show older</button></div>' : ''}</section>`;
}
function tBackups(r) {
  if (!D.backups) return wait;
  return `<section class="card"><div class="head" style="margin:0"><h2>Backups</h2><button class="btn light sm" onclick="C.backupNow()">Back up now</button></div><p>Made on the first change of every day. Restoring affects ${esc(r.name)} only, and a new backup is made first, so it can be undone.</p>${D.backups.rows.map(b => `<div class="row w"><div><b>${esc(cap(when(b.at)))}</b><small>${WHY[b.reason] || ''} · ${kb(b.size)}</small></div><div class="acts"><a class="btn light sm" href="/api/console/restaurants/${r.id}/backups/${b.id}" download>Download</a><button class="btn light sm" onclick="C.backupRestore('${b.id}')">Restore</button>${admin() ? `<button class="btn light sm red" onclick="C.backupDelete('${b.id}')">Delete</button>` : ''}</div></div>`).join('') || '<div class="empty">No backups yet. The first one is made with the first change.</div>'}</section>`;
}

const DATA_ITEMS = [
  ['orders', 'All bills & orders', 'orders', 'Paid, open, and takeaway orders'],
  ['ordersPaid', 'Paid bills only', 'ordersPaid', 'Only settled bills; open orders stay'],
  ['ordersOpen', 'Open orders only', 'ordersOpen', 'Only unpaid/active orders; paid bills stay'],
  ['expenses', 'Expenses', 'expenses', 'All expense entries'],
  ['cashEntries', 'Cash entries', 'cashEntries', 'Cash-in / cash-out drawer entries'],
  ['bookings', 'Bookings', 'bookings', 'Reservations and event bookings'],
  ['recurring', 'Recurring expenses', 'recurring', 'Monthly repeating bills'],
  ['trash', 'Recovery / trash', 'trash', 'Previously deleted items kept for 120 days'],
  ['menu', 'Menu items', 'menu', 'Dishes, drinks, prices, and add-ons'],
  ['cats', 'Menu categories', 'cats', 'Keeps Uncategorized'],
  ['expCats', 'Expense categories', 'expCats', 'Keeps Uncategorized'],
  ['tables', 'Tables & floors', 'tables', 'Tables, lounges, and floor plan'],
  ['staffNames', 'Waiter call names', 'staffNames', 'Handled by quick-pick names'],
  ['staff', 'Staff records', 'staff', 'Employees, shifts, attendance, leave, payroll'],
  ['activity', 'Activity log', 'activity', 'History of edits inside the restaurant'],
];
const BROWSE_KINDS = [
  ['orders', 'Bills & orders'], ['expenses', 'Expenses'], ['cashEntries', 'Cash entries'],
  ['bookings', 'Bookings'], ['recurring', 'Recurring expenses'], ['menu', 'Menu items'],
  ['tables', 'Tables'], ['trash', 'Recovery / trash'], ['slEmployees', 'Employees'], ['activity', 'Activity log'],
];
function tData(r) {
  if (!admin()) return '<div class="note r">Only a MegaPOS admin can manage or delete restaurant data.</div>';
  if (!D.data) return wait;
  const d = D.data, c = d.counts || {};
  const listHtml = (d.rows || []).map(x => `<div class="row w"><div><b>${esc(x.label)}</b><small>${esc([x.sub, x.at ? when(x.at) : ''].filter(Boolean).join(' · '))}</small></div><div class="acts">${x.amount ? `<span class="num muted">${taka(x.amount)}</span>` : ''}<button class="btn light sm red" data-kind="${esc(DKIND)}" data-key="${esc(x.id)}" data-label="${esc(x.label)}" onclick="C.dataDelete(this)">Delete</button></div></div>`).join('')
    || `<div class="empty">${DQ ? 'No matching records.' : 'Nothing here.'}</div>`;
  return `<section class="card">
    <div class="head" style="margin:0"><div><h2>Clear data — ${esc(r.name)}</h2><p>Works even in <b>Real data</b> mode. A backup is made automatically before anything is deleted.</p></div><span class="tag ${d.live ? 'r' : 'p'}">${d.live ? 'Real data' : 'Sample data'}</span></div>
    <div class="acts" style="margin:12px 0 6px"><button type="button" class="pill" onclick="C.dataPreset('bills')">Bills only</button><button type="button" class="pill" onclick="C.dataPreset('tx')">All transactions</button><button type="button" class="pill" onclick="C.dataPreset('none')">Clear selection</button></div>
    <div class="data-grid" id="d-parts">${DATA_ITEMS.map(([k, l, ck, sub]) => `<label class="chk-row"><input type="checkbox" name="d-part" value="${k}" onchange="C.dataPartToggle(this)"><span><b>${l}</b> <span class="num muted">(${c[ck] || 0})</span><small>${sub}</small></span></label>`).join('')}</div>
    <div class="data-opts">
      <label class="chk-inline"><input type="checkbox" id="d-reset-seq" checked><span>Reset bill numbering to <b>#1001</b> when clearing orders (now next: #${(d.seq || 1000) + 1})</span></label>
      <label class="chk-inline"><input type="checkbox" id="d-reset-bk"><span>Reset booking numbering when clearing bookings</span></label>
      ${d.live ? '<label class="chk-inline"><input type="checkbox" id="d-to-sample"><span>Switch back to <b>Sample data</b> mode</span></label>' : ''}
    </div>
    <div class="acts" style="margin-top:14px"><button class="btn danger sm" onclick="C.dataClear()">Clear selected data</button><span class="muted" style="font-size:12.5px">Owner &amp; staff sign-in accounts (${c.people || 0}) and roles (${c.roles || 0}) stay untouched.</span></div>
  </section>
  <section class="card">
    <h2>Delete individual records</h2>
    <p>Search and remove any single bill (including paid bills), expense, cash entry, booking, menu item, table, or log row. A backup is made before each delete.</p>
    <div class="data-tools">
      <select class="sel" id="d-kind" aria-label="Record type" onchange="C.dataKind(this.value)">${BROWSE_KINDS.map(([k, l]) => `<option value="${k}" ${k === DKIND ? 'selected' : ''}>${l} (${c[k] || 0})</option>`).join('')}</select>
      <input class="search" id="d-q" type="search" placeholder="Search id, name, amount…" value="${esc(DQ)}" oninput="C.dataSearch(this.value)">
      ${DKIND === 'orders' ? [['all', 'All'], ['paid', 'Paid'], ['open', 'Open'], ['takeaway', 'Takeaway']].map(([k, l]) => `<button type="button" class="pill ${DFILTER === k ? 'on' : ''}" onclick="C.dataFilter('${k}')">${l}</button>`).join('') : ''}
    </div>
    ${d.total > 200 ? `<p class="muted" style="margin-bottom:8px">Showing newest 200 of ${d.total} matching records.</p>` : ''}
    <div id="d-rows">${listHtml}</div>
  </section>`;
}

const ACT_KIND = { order: 'Orders & bills', money: 'Money & expenses', menu: 'Menu', booking: 'Bookings', settings: 'Settings', staff: 'Staff & pay', people: 'Users & roles', sign: 'Sign-ins', clock: 'Clock', deleted: 'Deleted', data: 'Data & backups' };
const rLogQs = (extra = {}) => {
  const p = new URLSearchParams({ part: RLOGPART });
  if (RLOGQ.trim()) p.set('q', RLOGQ.trim());
  if (RLOGWHO) p.set('who', RLOGWHO);
  if (RLOGPART === 'activity' && RLOGKIND) p.set('kind', RLOGKIND);
  Object.entries(extra).forEach(([k, v]) => { if (v) p.set(k, v); });
  return p.toString();
};
const rLogRowHtml = v => {
  if (RLOGPART === 'console') return `<div class="row"><div><b>${esc(v.text)}</b><small>${esc(v.who)} · ${esc(when(v.at))}</small></div></div>`;
  if (RLOGPART === 'activity') return `<div class="row w"><div><b>${esc(v.text)}</b><small>${v.from != null ? `${esc(v.from)} → ${esc(v.to)} · ` : ''}${esc(v.who)} · ${esc(when(v.at))}</small></div>${v.kind ? `<span class="tag">${esc(ACT_KIND[v.kind] || cap(v.kind))}</span>` : ''}</div>`;
  return `<div class="row w"><div><b>${esc(v.who)}</b><small>${esc(cap(when(v.at)))} · ${mins(v)}${v.changes ? '' : ' · looked only'}</small></div>${v.changes ? `<button class="btn light sm" onclick="C.visit('${v.id}')">${many(v.changes, 'change')}</button>` : ''}</div>`;
};
function tLog(r) {
  const d = D.rlog, people = (d && d.people) || [], kinds = (d && d.kinds) || [];
  const exportBtn = admin() ? `<a class="btn light sm" href="/api/console/restaurants/${esc(r.id)}/log/export?${rLogQs()}" download>Export CSV</a>` : '';
  const headHtml = `<section class="card"><div class="head" style="margin:0 0 10px"><div><h2>Log — ${esc(r.name)}</h2><p>Team changes are permanent (append-only). Restaurant activity shows staff, owner, and system actions inside ${esc(r.name)}.</p></div>${exportBtn}</div>`
    + `<div class="acts" style="margin-bottom:10px">${[['console', 'Team changes'], ['activity', 'Restaurant activity'], ['visits', 'Visits']].map(([k, l]) => `<button type="button" class="pill ${RLOGPART === k ? 'on' : ''}" aria-pressed="${RLOGPART === k}" onclick="C.rLogPart('${k}')">${l}</button>`).join('')}</div>`
    + `<div class="data-tools" style="margin:0"><input class="search" id="rl-q" type="search" placeholder="${RLOGPART === 'activity' ? 'Search action, person, value…' : 'Search action or person…'}" aria-label="Search restaurant log" value="${esc(RLOGQ)}" oninput="C.rLogSearch(this.value)"><select class="sel" id="rl-who" aria-label="Filter by person" onchange="C.rLogWho(this.value)"><option value="">Everyone</option>${people.map(w => `<option value="${esc(w)}" ${w === RLOGWHO ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select>${RLOGPART === 'activity' ? `<select class="sel" id="rl-kind" aria-label="Filter by type" onchange="C.rLogKind(this.value)"><option value="">All types</option>${kinds.map(k => `<option value="${esc(k)}" ${k === RLOGKIND ? 'selected' : ''}>${esc(ACT_KIND[k] || cap(k))}</option>`).join('')}</select>` : ''}</div></section>`;
  if (!d) return headHtml + wait;
  if (d.trouble) return headHtml + `<div class="note r">${esc(d.trouble)}</div>`;
  return headHtml + `<section class="card" id="rl-rows">${d.rows.map(rLogRowHtml).join('') || `<div class="empty">${RLOGQ || RLOGWHO || RLOGKIND ? 'No matching log entries.' : 'Nothing yet.'}</div>`}${d.more ? '<div class="acts"><button class="btn light sm" onclick="C.rLogMore()">Show older</button></div>' : ''}</section>`;
}

function tComputer(r) {
  const l = r.link, days = l ? Math.floor(quietMs(r) / 864e5) : 0, late = days >= 3, make = `<button class="btn ${l ? 'light ' : ''}sm" onclick="C.linkCode()">${l ? 'Use another computer' : 'Connect a computer'}</button>`;
  if (!l) return `<section class="card"><h2>No main computer</h2><p>${esc(r.name)} works online only, so it needs the internet. With a main computer at the counter it works on without internet. The owner can connect one in Settings › Internet, or you make the code here.</p><div class="acts">${make}</div></section>`;
  return `<div class="two"><div><section class="card"><h2>${esc(l.name)}</h2><dl class="kv"><dt>Last connected</dt><dd class="${quiet(r) ? 'warn' : ''}">${esc(cap(when(l.at)))}</dd><dt>New orders</dt><dd>${days >= 5 ? 'Stopped, unless they used a code' : late ? `Stop in less than ${many(5 - days, 'day')}. They see a warning` : 'Working'}</dd><dt>Version</dt><dd>${esc(l.version)}</dd><dt>Connected by</dt><dd>${esc(l.made_by)}, ${esc(when(l.made_at))}</dd></dl>
    <div class="acts">${make}<button class="btn light sm red" onclick="C.unlink()">Disconnect</button></div></section></div>
    <div><section class="card"><h2>Unlock without internet</h2><p>After 5 days without internet no new orders can be made there. If they cannot get online, they read you the number on their screen and you read back a code. It gives 3 more days.</p><div class="acts"><button class="btn sm" onclick="C.unlockForm()">Make unlock code</button></div></section></div></div>`;
}

/* ---------- organisations: branches of one owner, or a food court ---------- */
const KIND = { branches: ['Branches', 'Restaurants of one owner. The owner sees everything at once and can open every branch.'], foodcourt: ['Food court', 'Stalls with their own owners. It sees sales, expenses and menus. For more, each stall owner has to agree.'] };
const SHARED = [['sales', 'Sales'], ['bills', 'Bills'], ['exp', 'Expenses'], ['menu', 'Menu'], ['pay', 'Staff pay'], ['edit', 'Can edit']];
function vOrgs() {
  const top = head('Organisations', 'Branches of one owner, or a food court. They see their restaurants together.', '<button class="btn" onclick="C.orgForm()">Add organisation</button>'); if (!D.orgs) return page('orgs', top + wait);
  page('orgs', top + `<div class="card tw"><table><thead><tr><th>Organisation</th><th>Kind</th><th class="r">Restaurants</th><th>Owner</th></tr></thead><tbody>${D.orgs.rows.map(o => `<tr onclick="location.hash='#/o/${o.id}'"><td><a class="lnk" href="#/o/${o.id}" onclick="event.stopPropagation()">${esc(o.name)}</a><div class="muted">${esc(o.restaurants.slice(0, 4).map(r => r.name).join(', ')) || 'No restaurants yet'}${o.restaurants.length > 4 ? ` and ${o.restaurants.length - 4} more` : ''}</div></td><td>${o.deleted_at ? '<span class="tag r">Deleted</span>' : `<span class="tag ${o.kind === 'foodcourt' ? 'a' : 'p'}">${KIND[o.kind][0]}</span>`}</td><td class="opt num r">${o.restaurants.length}</td><td class="opt">${esc(o.people.filter(p => p.owner).map(p => p.name).join(', ')) || '<span class="muted">None</span>'}</td></tr>`).join('') || '<tr style="cursor:default"><td colspan="4" class="muted">No organisations yet.</td></tr>'}</tbody></table></div>`);
}
function vOrg(id) {
  const o = D.org && D.org.id === id ? D.org : null; if (!o) return page('orgs', wait);
  const top = head(esc(o.name), o.deleted_at ? '<span class="tag r">Deleted</span>' : `<span class="tag ${o.kind === 'foodcourt' ? 'a' : 'p'}">${KIND[o.kind][0]}</span>`, `<a class="btn light" href="#/orgs">All organisations</a>${o.deleted_at ? '' : '<button class="btn" onclick="C.orgOpen()">Open organisation</button>'}`), log = logCard({ log: o.log }).replace('What the team did here', 'What was changed here');
  if (o.deleted_at) return page('orgs', top + `<div class="note r"><b>Deleted ${esc(when(o.deleted_at))}.</b> Nobody can sign in to it. Its restaurants work on as usual.${admin() ? '<div class="acts" style="margin-top:10px"><button class="btn sm" onclick="C.orgRestore()">Restore organisation</button></div>' : ''}</div>${log}`);
  const own = o.people.filter(p => p.owner), staff = o.people.filter(p => !p.owner), list = (r, v) => SHARED.filter(x => r.show[x[0]] === v).map(x => x[1]).join(', '), all = r => SHARED.every(x => r.show[x[0]] === 'on');
  const person = p => `<div class="row w"><div><b>${esc(p.name)}</b>${p.owner ? '' : ` <span class="tag">${esc(p.title || 'Person')}</span>`}<small>${esc(p.login)} · ${!p.active ? 'turned off' : p.ready ? 'last here ' + esc(when(p.last_at)) : 'has not signed in yet'}</small></div><div class="acts">${p.active ? `<button class="btn light sm" aria-label="New sign-in link for ${esc(p.name)}" onclick="C.orgCode('${p.id}')">New link</button>` : ''}<button class="btn light sm red" aria-label="Remove ${esc(p.name)}" onclick="C.orgDrop('${p.id}')">Remove</button></div></div>`;
  page('orgs', top + `<div class="two"><div>
    <section class="card"><div class="head" style="margin:0"><h2>Restaurants</h2><button class="btn light sm" onclick="C.joinForm()">Add restaurant</button></div>${o.restaurants.map(r => `<div class="row w"><div><a class="lnk" href="#/r/${r.id}">${esc(r.name)}</a><small>${esc([r.area, r.owner_name].filter(Boolean).join(' · '))}</small><small>${all(r) ? 'Shares everything' : 'Shares: ' + (list(r, 'on') || 'nothing')}${list(r, 'ask') ? '. Waiting for the owner: ' + list(r, 'ask') : ''}</small></div><button class="btn light sm red" aria-label="Take out ${esc(r.name)}" onclick="C.orgLeave('${r.id}')">Take out</button></div>`).join('') || '<div class="empty">No restaurants yet. Add the first one.</div>'}</section>
    ${log}</div><div>
    <section class="card"><h2>Address</h2><p>The owner and people of ${esc(o.name)} open this address and sign in.</p><div style="height:12px"></div>${copyLine(location.origin + '/o/' + o.id)}</section>
    <section class="card"><div class="head" style="margin:0"><h2>Owners</h2><button class="btn light sm" onclick="C.orgOwnerForm()">Add owner</button></div>${own.map(person).join('') || '<div class="empty">No owner. Add one so somebody can sign in.</div>'}</section>
    ${staff.length ? `<section class="card"><h2>Other people</h2><p>The owner added them and chooses what they see.</p>${staff.map(person).join('')}</section>` : ''}
    <section class="card"><h2>Details</h2><p>${KIND[o.kind][1]}</p><div class="acts"><button class="btn light sm" onclick="C.orgForm(1)">Change name${o.restaurants.length ? '' : ' or kind'}</button></div></section>
    ${admin() ? `<section class="card"><h2>Delete organisation</h2><p>Its people can no longer sign in. The restaurants and their data are not touched.</p><div class="acts"><button class="btn light sm red" onclick="C.orgRemove()">Delete organisation</button></div></section>` : ''}</div></div>`);
}
const orgUrl = x => '/organisations/' + D.org.id + x;

/* ---------- a long internet shutdown ---------- */
function vEmergency() {
  if (!D.emergency) return page('emergency', head('Emergency unlock') + wait);
  page('emergency', head('Emergency unlock', 'For a nationwide internet shutdown.', admin() ? '<button class="btn danger" onclick="C.emergency()">Make emergency code</button>' : '') + `<section class="card"><h2>How it works</h2><p>One code gives every restaurant with a subscription 5 more days, also while it is offline. Send it by phone or SMS. They type it at “Enter unlock code”. Each restaurant can use a code once. After a restaurant connects again, codes given before that no longer work there.</p></section>
    <section class="card"><h2>Codes of the last 30 days</h2>${D.emergency.rows.map(x => `<div class="row w"><div><b class="num">${esc(x.code)}</b><small>${esc(x.given_by)} · ${esc(when(x.given_at))}</small></div><button class="btn light sm" onclick="C.copy('${esc(x.code)}')">Copy</button></div>`).join('') || '<div class="empty">None.</div>'}</section>`);
}

/* ---------- features for everyone ---------- */
function vFeatures() {
  if (!D.features) return page('features', head('Features') + wait);
  const F = D.features;
  page('features', head('Features', 'Which parts of MegaPOS restaurants have. A new feature starts off, then goes from Test only to Selected restaurants to Everyone.') + `<section class="card">${F.rows.map(f => `<div class="row w"><div><b>${esc(f.name)}</b><small>${esc(f.about)}. On for ${f.on} of ${many(F.total, 'restaurant')}.${f.own.length ? ` Chosen separately: ${f.own.map(o => `<a class="lnk" href="#/r/${o.id}/features">${esc(o.name)}</a> (${o.on ? 'on' : 'off'})`).join(', ')}.` : ''}</small></div><select class="sel" aria-label="Who has ${esc(f.name)}" ${admin() ? '' : 'disabled'} onchange="C.stage('${f.id}',this)">${Object.entries(STAGE).map(([k, l]) => `<option value="${k}" ${k === f.stage ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</section>
    <p class="muted">Test only means restaurants with the status Internal.</p>`);
}

/* ---------- the online database ---------- */
const hourText = h => new Date(Date.UTC(2020, 0, 1, h)).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric' }), hrs = n => Math.round(n) + (Math.round(n) === 1 ? ' hour' : ' hours');
function vDatabase() {
  const d = D.database; if (!d) return page('database', head('Database') + wait);
  const free = d.plan === 'free', share = Math.min(100, d.used / d.hours * 100), full = Math.min(100, d.bytes / d.room * 100), opt = (v, l, on) => `<option value="${v}" ${on ? 'selected' : ''}>${l}</option>`, hours = on => Array.from({ length: 24 }, (_, h) => opt(h, hourText(h), h === on)).join('');
  const pc = `${d.pcs} of ${many(d.total, 'restaurant')} ${d.pcs === 1 ? 'has' : 'have'} a main computer.`;
  page('database', head('Database', 'How often restaurants wake the online database, and a copy of everything outside of it.') + `<div class="two"><div>
    <section class="card"><h2>Neon plan</h2><div class="opts" role="radiogroup" aria-label="Neon plan">${[['free', 'Free', 'Restaurants send together every few minutes and rest at night.'], ['paid', 'Paid', 'Everything is sent at once. The database is awake whenever a restaurant is open.']].map(([k, l, t]) => `<button role="radio" aria-checked="${d.plan === k}" class="opt ${d.plan === k ? 'on' : ''}" ${d.forced ? 'disabled' : ''} onclick="C.plan('${k}')"><b>${l}</b><small>${t}</small></button>`).join('')}</div>${d.forced ? '<p class="muted">Set on the server with MEGAPOS_NEON.</p>' : ''}</section>
    ${free ? `<section class="card"><h2>Day and night</h2><p>All main computers send at the same minutes, so one wake-up serves every restaurant. When someone looks at a restaurant online, it sends every minute.</p>
      <div class="field"><label for="d-every">Send every</label><select class="sel" id="d-every" onchange="C.every(this)">${opt(0, `By itself${d.own ? '' : `, now ${d.every === 1 ? 'every minute' : 'every ' + d.every + ' minutes'}`}`, !d.own)}${d.steps.map(s => opt(s, s + ' minutes', d.own === s)).join('')}</select></div>
      <div class="row"><div><b>Rest at night</b><small>Only a restaurant that is still selling sends at night.</small></div>${sw(!!d.night, `C.night(${d.night ? 'false' : '[2,8]'})`, 'Rest at night')}</div>
      ${d.night ? `<div class="f2"><div class="field"><label for="d-from">From</label><select class="sel" id="d-from" onchange="C.night()">${hours(d.night[0])}</select></div><div class="field"><label for="d-to">Until</label><select class="sel" id="d-to" onchange="C.night()">${hours(d.night[1])}</select></div></div>` : ''}</section>` : ''}</div><div>
    <section class="card"><h2>${free ? 'Free hours this month' : 'Hours awake this month'}</h2><div class="big num">${hrs(d.used)}${free ? ` <span>of ${d.hours}</span>` : ''}</div>${free ? `<div class="meter ${d.out ? 'r' : ''}" role="img" aria-label="${Math.round(share)}% used"><i style="width:${share}%"></i></div><p>${d.out ? `<b class="warn">At this pace they run out on ${esc(day(new Date(d.out).toISOString().slice(0, 10)))}.</b> Then the online part stops until ${esc(day(new Date(d.starts).toISOString().slice(0, 10)))} or until you choose a paid plan. Main computers sell on for 5 days.` : `Enough until ${esc(day(new Date(d.starts).toISOString().slice(0, 10)))}, when they start again at 0.`}</p>` : ''}<p class="muted">${pc}${d.pcs < d.total ? ' A restaurant without one keeps the database awake while it is open.' : ''} MegaPOS counts this itself. The exact number is on the Neon website.</p></section>
    <section class="card"><h2>Space</h2><div class="big num">${kb(d.bytes)}${free ? ' <span>of 1 GB</span>' : ''}</div>${free ? `<div class="meter ${full > 80 ? 'r' : ''}" role="img" aria-label="${Math.round(full)}% full"><i style="width:${full}%"></i></div>` : ''}</section>
    <section class="card"><h2>Copy outside</h2><p>A file with every restaurant, for the day the database is lost. Keep it private: it holds everything.</p><dl class="kv"><dt>Last copy</dt><dd class="${!d.copy || Date.now() - d.copy.at > 7 * 864e5 ? 'warn' : ''}">${d.copy ? esc(cap(when(d.copy.at))) + (d.copy.where === 'store' ? ', sent to the outside store' : ', downloaded') : 'None yet'}</dd><dt>By itself</dt><dd>${d.store ? 'On, at night' : 'Off. Connect a store to turn it on'}</dd></dl>
      <div class="acts"><button class="btn sm" onclick="C.copyFile()">Download a copy</button>${d.store ? '<button class="btn light sm" onclick="C.copyNow()">Send one now</button>' : ''}</div></section></div></div>`);
}

/* ---------- access log ---------- */
const mins = v => { const n = Math.round((new Date(v.ended_at || v.seen_at) - new Date(v.at)) / 60000); return n < 1 ? 'less than a minute' : n < 60 ? n + ' min' : `${Math.floor(n / 60)} h ${n % 60} min`; };
const logQs = (extra = {}) => {
  const p = new URLSearchParams({ part: LOGPART });
  if (LOGQ.trim()) p.set('q', LOGQ.trim());
  if (LOGWHO) p.set('who', LOGWHO);
  if (LOGRID) p.set('rid', LOGRID);
  Object.entries(extra).forEach(([k, v]) => { if (v) p.set(k, v); });
  return p.toString();
};
const logRowHtml = v => LOGPART === 'console'
  ? `<div class="row"><div><b>${esc(v.text)}</b><small>${esc(v.who)}${v.restaurant_id ? ` · <a class="lnk" href="#/r/${esc(v.restaurant_id)}">${esc(v.restaurant_name || v.restaurant_id)}</a>` : ''} · ${esc(when(v.at))}</small></div></div>`
  : `<div class="row w"><div><b>${esc(v.who)} in <a class="lnk" href="#/r/${esc(v.restaurant_id)}">${esc(v.name)}</a></b><small>${esc(cap(when(v.at)))} · ${mins(v)}${v.changes ? '' : ' · looked only'}</small></div>${v.changes ? `<button class="btn light sm" onclick="C.visit('${v.id}')">${many(v.changes, 'change')}</button>` : ''}</div>`;
function vLog() {
  const people = (D.log && D.log.people) || [];
  const rLabel = (D.log && D.log.restaurant && D.log.restaurant.name) || LOGRID;
  const exportBtn = admin() ? `<a class="btn light sm" href="/api/console/log/export?${logQs()}" download>Export CSV</a>` : '';
  const top = head('Access log', 'Every action and change in this console is logged permanently (append-only). Restaurants see what you changed during visits, not visits where you only looked.', exportBtn)
    + `<div class="acts" style="margin-bottom:10px">${[['console', 'Changes in this console'], ['visits', 'Visits']].map(([k, l]) => `<button class="pill ${LOGPART === k ? 'on' : ''}" aria-pressed="${LOGPART === k}" onclick="C.logPart('${k}')">${l}</button>`).join('')}${LOGRID ? `<button class="pill on" onclick="C.logClearRid()" title="Show all restaurants">${esc(rLabel)} ✕</button>` : ''}</div>`
    + `<div class="data-tools" style="margin:0 0 14px"><input class="search" id="l-q" type="search" placeholder="Search action, person, or restaurant…" aria-label="Search access log" value="${esc(LOGQ)}" oninput="C.logSearch(this.value)"><select class="sel" id="l-who" aria-label="Filter by person" onchange="C.logWho(this.value)"><option value="">Everyone</option>${people.map(w => `<option value="${esc(w)}" ${w === LOGWHO ? 'selected' : ''}>${esc(w)}</option>`).join('')}</select></div>`;
  if (!D.log) return page('log', top + wait);
  page('log', top + `<section class="card" id="l-rows">${D.log.rows.map(logRowHtml).join('') || `<div class="empty">${LOGQ || LOGWHO || LOGRID ? 'No matching log entries.' : 'Nothing yet.'}</div>`}${D.log.more ? '<div class="acts"><button class="btn light sm" onclick="C.logMore()">Show older</button></div>' : ''}</section>`);
}

/* ---------- team ---------- */
function vTeam() {
  if (!D.team) return page('team', head('Team') + wait);
  page('team', head('Team', 'Everyone here can open every restaurant.', admin() ? '<button class="btn" onclick="C.inviteForm()">Add person</button>' : '') + `<section class="card">${D.team.rows.map(m => { const self = m.id === ME.id, lock = self || !admin(); return `<div class="row w"><div><b>${esc(m.name)}</b>${self ? ' <span class="tag">You</span>' : ''}<small>${esc(m.email)} · ${!m.active ? 'turned off' : !m.ready ? 'has not signed in yet' : 'last sign-in ' + esc(when(m.last_at))}</small></div>
      <div class="acts">${lock ? `<span class="tag">${m.role === 'admin' ? 'Admin' : 'Support'}</span>` : `<select class="sel" aria-label="Role of ${esc(m.name)}" onchange="C.role('${m.id}',this)"><option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option><option value="support" ${m.role === 'support' ? 'selected' : ''}>Support</option></select>${sw(m.active, `C.active('${m.id}')`, m.name + ' can sign in')}`}
      ${self ? '<button class="btn light sm" onclick="C.selfForm()">New password or phone</button>' : admin() ? `<button class="btn light sm" onclick="C.memberCode('${m.id}')">New code</button><button class="btn light sm red" onclick="C.dropMember('${m.id}')">Delete</button>` : ''}</div></div>`; }).join('')}</section>
    <p class="muted">Admin: everything, including deleting restaurant data. Support: everything except payments, subscription dates, features for everyone, the team and deleting restaurants or data.</p>`);
}
const codeSheet = (title, text, code, message) => sheet(`<h2 id="sh-t">${esc(title)}</h2><p>${text}</p><div class="code">${esc(code)}</div><div class="acts"><button class="btn light" onclick="C.copy(${esc(JSON.stringify(message))})">Copy message</button><button class="btn" onclick="C.close()">Done</button></div>`);

/* ---------- sign-in ---------- */
const box = inner => { $('#app').innerHTML = `<div class="login"><div class="lbox"><div class="brand">${MARK('#03060E')}MegaPOS console</div>${inner}</div></div>`; const f = $('.lbox input'); if (f) f.focus(); };
const errBox = '<div class="err" id="li-e" role="alert" hidden></div>';
const loginErr = e => { const x = $('#li-e'); x.textContent = e.message; x.hidden = false; };
const vLogin = () => box(`<h1>MegaPOS team sign-in</h1><p>For the MegaPOS team only. Restaurants use their own address.</p><form onsubmit="event.preventDefault();C.login()">${field('li-mail', 'Email', 'type="email" autocomplete="username" autocapitalize="none"')}${field('li-pass', 'Password', 'type="password" autocomplete="current-password"')}${field('li-code', '6-digit code from your authenticator app', 'inputmode="numeric" maxlength="7" autocomplete="one-time-code"')}${errBox}<button class="btn">Sign in</button></form><button class="lnk" onclick="C.setup(1)">I have a code from MegaPOS</button>`);
function vSetup() {
  const s = SETUP;
  if (s.step === 1) return box(`<h1>${INFO.first ? 'Set up the console' : 'Use your code'}</h1><p>${INFO.first ? 'Nobody uses this console yet. Type the one-time code to become its first admin.' : 'For a first sign-in, a new password or a new phone.'}</p><form onsubmit="event.preventDefault();C.setupCode()">${field('su-code', 'One-time code', 'autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"')}${errBox}<button class="btn">Continue</button></form>${INFO.first ? '' : '<button class="lnk" onclick="C.setup(0)">Back to sign in</button>'}`);
  if (s.step === 2) return box(`<h1>${s.known ? 'Welcome, ' + esc(s.name) : 'Your account'}</h1><p>${s.known ? 'Choose a password for ' + esc(s.email) + '.' : 'You will use this to sign in to the console.'}</p><form onsubmit="event.preventDefault();C.setupStart()">${s.known ? '' : field('su-name', 'Your name', 'autocomplete="name" maxlength="40"') + field('su-mail', 'Email', 'type="email" autocomplete="username" autocapitalize="none"')}${field('su-pass', 'Password', `type="password" autocomplete="new-password" oninput="pwMatch('su-pass','su-pass2')"`, 'At least 8 characters.')}${field('su-pass2', 'Confirm password', `type="password" autocomplete="new-password" oninput="pwMatch('su-pass','su-pass2')"`)}${errBox}<button class="btn">Continue</button></form>`);
  box(`<h1>Connect your phone</h1><p>Signing in needs a code from your phone, because this console opens every restaurant.</p><ol class="steps"><li>Install <b>Google Authenticator</b> or a similar app.</li><li>In the app, add an account and scan this picture.</li><li>Type the 6 digits the app shows.</li></ol><div class="qr">${s.qr}</div><details style="margin-bottom:14px"><summary>I cannot scan it</summary><p class="muted" style="margin-top:6px">Type this key in the app: <b style="user-select:all">${esc(s.secret)}</b></p></details>
    <form onsubmit="event.preventDefault();C.setupFinish()">${field('su-otp', '6-digit code', 'inputmode="numeric" maxlength="7" autocomplete="one-time-code"')}${errBox}<button class="btn">Finish and sign in</button></form>`);
  $('#su-otp').focus();
}

/* ---------- pages by address ---------- */
const parts = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
function draw() { const [a, id, tab] = parts(), top = scrollY; a === 'r' && id ? vOne(id, tab || '') : a === 'o' && id ? vOrg(id) : a === 'orgs' ? vOrgs() : a === 'features' ? vFeatures() : a === 'log' ? vLog() : a === 'team' ? vTeam() : a === 'emergency' ? vEmergency() : a === 'database' ? vDatabase() : vList(); const on = $('.tabs .on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); scrollTo(0, top); }
async function load() {
  const [a, id, tab] = parts();
  if (a === 'r' && id) {
    const one = await api('/restaurants/' + id); D.one = one;
    if (!one.deleted_at && tab === 'history') D.history = await api(`/restaurants/${id}/history`);
    if (!one.deleted_at && tab === 'backups') D.backups = await api(`/restaurants/${id}/backups`);
    if (!one.deleted_at && tab === 'data' && admin()) D.data = await api(`/restaurants/${id}/data?kind=${encodeURIComponent(DKIND)}&filter=${encodeURIComponent(DFILTER)}&q=${encodeURIComponent(DQ)}`);
    if (!one.deleted_at && tab === 'log') D.rlog = await api(`/restaurants/${id}/log?${rLogQs()}`);
  }
  else if (a === 'o' && id) D.org = await api('/organisations/' + id); else if (a === 'orgs') D.orgs = await api('/organisations');
  else if (a === 'features') D.features = await api('/features');
  else if (a === 'log') {
    if (id === 'r' && tab) { LOGRID = tab; LOGPART = 'console'; }
    D.log = await api('/log?' + logQs());
  }
  else if (a === 'team') D.team = await api('/team'); else if (a === 'emergency') D.emergency = await api('/emergency'); else if (a === 'database') D.database = await api('/database'); else D.list = await api('/restaurants');
}
let AT = '';
async function route() {
  if (!ME) return; closeAll(); const here = location.hash, [a, id] = parts();
  if (!(a === 'r' && D.one && D.one.id === id)) { D.one = null; RLOGQ = ''; RLOGWHO = ''; RLOGKIND = ''; RLOGPART = 'console'; } if (!(a === 'o' && D.org && D.org.id === id)) D.org = null; D.history = D.backups = D.data = D.log = D.rlog = null; D.histAll = false; if (AT !== here) scrollTo(0, 0); AT = here; draw();
  try { await load(); if (location.hash === here) draw(); } catch (e) { if (ME && location.hash === here) $('.main').innerHTML = `<div class="note r">${esc(e.message)}</div><a class="btn light" href="#/">All restaurants</a>`; }
}
window.addEventListener('hashchange', route);
/* do something, close the popup, show the new state */
const act = (job, said, bad = sheetErr) => once(async () => { const r = await job(); closeAll(); if (said) toast(typeof said === 'function' ? said(r) : said); await load(); draw(); }, bad);
async function start() {
  try { const a = await api('/auth'); ME = a.me; INFO = a; } catch (e) { $('#app').innerHTML = `<div class="boot">${esc(e.message)}</div>`; return; }
  if (ME) return route(); if (INFO.first) { SETUP = { step: 1 }; return vSetup(); } vLogin();
}
const url = x => '/restaurants/' + D.one.id + x;

window.C = {
  /* the eye: show or hide what was typed */
  pwToggle(id, btn) { const i = $('#' + id); if (!i) return; i.type = i.type === 'password' ? 'text' : 'password'; const on = i.type === 'text'; btn.style.color = on ? '#744CFF' : ''; btn.title = on ? 'Hide password' : 'Show password'; btn.setAttribute('aria-label', btn.title); },
  close: closeAll, copy, menu(open) { $('.side').classList.toggle('open', open); $('.phonebar button').setAttribute('aria-expanded', open); const s = $('.shade'); if (s) s.remove(); if (open) { $('.lay').insertAdjacentHTML('beforeend', '<div class="shade" onclick="C.menu(false)"></div>'); $('.side a').focus(); } else $('.phonebar button').focus(); },
  yes() { const o = ASK; once(async () => { $('#ask-yes').disabled = true; await o.fn(); }, e => { sheetErr(e); const b = $('#ask-yes'); if (b) b.disabled = false; }); },
  /* sign-in */
  login() { once(async () => { await api('/auth/login', 'POST', { email: val('li-mail'), password: $('#li-pass').value, code: val('li-code') }); await start(); }, e => { loginErr(e); $('#li-code').value = ''; $('#li-code').focus(); }); },
  signOut() { once(async () => { await api('/auth/logout', 'POST'); location.reload(); }); },
  setup(on) { SETUP = on ? { step: 1 } : null; on ? vSetup() : vLogin(); },
  setupCode() { once(async () => { const code = val('su-code'), r = await api('/auth/code', 'POST', { code }); SETUP = { ...r, step: 2, code }; vSetup(); }, loginErr); },
  setupStart() { if ($('#su-pass').value !== $('#su-pass2').value) return loginErr(new Error('Passwords do not match')); once(async () => { const r = await api('/auth/start', 'POST', { code: SETUP.code, name: val('su-name'), email: val('su-mail'), password: $('#su-pass').value }); SETUP = { ...SETUP, ...r, step: 3 }; vSetup(); }, loginErr); },
  setupFinish() { once(async () => { await api('/auth/finish', 'POST', { code: SETUP.code, otp: val('su-otp') }); SETUP = null; await start(); }, loginErr); },
  /* restaurants */
  search(v) { Q = v; $('#rows').innerHTML = rowsOf(); }, filter(k) { FILTER = k; draw(); },
  /* org: the organisation it belongs to from the start */
  addForm(org = '') { once(async () => {
    const L = (await api('/organisations')).rows.filter(o => !o.deleted_at);
    sheet(form('C.add()', 'Add restaurant') + field('a-name', 'Name', 'maxlength="60" autocomplete="off" autofocus') + `<div class="f2">${field('a-area', 'Area', 'maxlength="80" autocomplete="off" placeholder="e.g. Gulshan 1"')}${field('a-phone', 'Phone', 'maxlength="80" inputmode="tel" autocomplete="off"')}</div>${field('a-owner', 'Owner’s name', 'maxlength="80" autocomplete="off"')}
      <div class="field" role="radiogroup" aria-label="Starts with"><span class="lab">Starts with</span>${[['empty', 'Empty', 'No menu and no tables. For a real restaurant.'], ['menu', 'Example menu', 'The example menu and tables, without any sales.'], ['sample', 'Full example', 'Menu, sales, expenses and staff, to show how it works.']].map(([v, l, s], i) => `<label class="opt1"><input type="radio" name="a-start" value="${v}" ${i ? '' : 'checked'}><span>${l}<small>${s}</small></span></label>`).join('')}</div>
      ${pick('a-trial', 'Free trial', [[7, '7 days'], [14, '14 days'], [30, '30 days'], [60, '60 days']], 14)}${L.length ? pick('a-org', 'Organisation', [['', 'None, a single restaurant'], ...L.map(o => [o.id, `${o.name} (${KIND[o.kind][0].toLowerCase()})`])], org) : ''}` + formEnd('Add restaurant'));
  }); },
  add() { once(async () => { const b = $('.sheet button.btn:not(.light)'); b.disabled = true; try { const r = await api('/restaurants', 'POST', { name: val('a-name'), area: val('a-area'), phone: val('a-phone'), owner_name: val('a-owner'), start: $('[name=a-start]:checked').value, trial: +val('a-trial'), org: val('a-org') || undefined }); FILTER = 'all'; Q = ''; location.hash = '#/r/' + r.id; await new Promise(ok => setTimeout(ok, 50)); C.showOwnerCode(r, r.name + ' is ready'); } finally { b.disabled = false; } }, sheetErr); },
  showOwnerCode(r, title) {
    const at = location.origin + '/r/' + r.id, had = r.owners.length;
    sheet(`<h2 id="sh-t">${esc(title)}</h2><p>${had ? `Give this code to the owner. They choose <b>Forgot password? › I have a setup code</b>, type their phone or email (${esc(r.owners.map(o => o.login).join(', '))}) and a new password.` : 'Give the owner this address and code. They open the address, type the code, and choose their own password.'}</p>${copyLine(at)}<div class="code">${esc(r.code)}</div><p class="muted" style="margin:12px 0 0">The code works once, within 24 hours, and only for this restaurant.</p>
      <div class="acts"><button class="btn light" onclick="C.copy(${esc(JSON.stringify(`MegaPOS for ${r.name}\nOpen: ${at}\nSetup code: ${r.code}\nThe code works once, within 24 hours.`))})">Copy message</button><button class="btn" onclick="C.close()">Done</button></div>`);
  },
  ownerCode() {
    const r = D.one, go = () => once(async () => { const x = await api(url('/owner-code'), 'POST'); C.showOwnerCode({ ...x, id: r.id }, 'Owner code'); await load(); }, sheetErr);
    if (!r.ready) return go(); ask({ t: 'Make a code for a new password?', p: 'Only give it to the owner. Whoever has the code can set a new owner password. An older code stops working.', y: 'Make code', n: 'Cancel', calm: true, fn: async () => { BUSY = false; await go(); } });
  },
  editForm() { const r = D.one; sheet(form('C.edit()', 'Details of ' + r.name) + field('e-name', 'Name', `maxlength="60" value="${esc(r.name)}"`, 'Also changes the name on bills.') + `<div class="f2">${field('e-area', 'Area', `maxlength="80" value="${esc(r.area)}"`)}${field('e-phone', 'Phone', `maxlength="80" value="${esc(r.phone)}"`)}</div>${field('e-owner', 'Owner’s name', `maxlength="80" value="${esc(r.owner_name)}"`)}<div class="field"><label for="e-note">Team note</label><textarea class="in" id="e-note" rows="3" maxlength="1000">${esc(r.note)}</textarea><small>Only the MegaPOS team sees this.</small></div>` + formEnd('Save')); },
  edit() { act(() => api(url(''), 'PATCH', { name: val('e-name'), area: val('e-area'), phone: val('e-phone'), owner_name: val('e-owner'), note: val('e-note') }), 'Saved'); },
  subForm() { const r = D.one; sheet(form('C.subSave()', 'Subscription of ' + r.name) + pick('s-status', 'Status', [['active', 'Active'], ['trial', 'Trial'], ['paused', 'Paused: no new orders'], ['internal', 'Internal: for MegaPOS, never ends']], r.status) + field('s-until', 'Paid until', `type="date" value="${r.paid_until || ''}"`, 'Leave empty for no end date.') + field('s-price', 'Price a month, in taka', `type="number" min="0" inputmode="numeric" value="${r.price || ''}"`) + formEnd('Save')); },
  subSave() {
    const r = D.one, b = { status: val('s-status'), paid_until: val('s-until') || null, price: +val('s-price') || 0 }, send = () => act(() => api(url(''), 'PATCH', b), 'Saved');
    if (b.status === 'paused' && r.status !== 'paused') return ask({ t: `Pause ${r.name}?`, p: 'They cannot start new orders until you change this back. Open bills, viewing and downloads still work.', y: 'Yes, pause', n: 'Cancel', fn: async () => { BUSY = false; await send(); } }); send();
  },
  payForm() { const r = D.one; sheet(form('C.pay()', 'Record a payment') + `<div class="f2">${pick('y-months', 'For', [1, 2, 3, 6, 12, 24].map(n => [n, many(n, 'month')]), 1, 'onchange="C.payMonths()"')}${field('y-amount', 'Amount, in taka', `type="number" min="0" inputmode="numeric" value="${r.price || ''}" autofocus`)}</div>${pick('y-method', 'Paid by', ['bKash', 'Nagad', 'Bank', 'Cash', 'Card'].map(x => [x, x]), 'bKash')}${field('y-note', 'Note', 'maxlength="200" autocomplete="off" placeholder="e.g. transaction number"')}<p class="muted" id="y-until">Now paid until: ${day(r.paid_until)}. After 1 month: <b>${day(r.next)}</b>.</p>` + formEnd('Save payment')); },
  payMonths() { const n = +val('y-months'), r = D.one; if (r.price) $('#y-amount').value = r.price * n; const [y, m, d] = r.next.split('-').map(Number); /* the server decides the date; this shows it for other lengths */ const last = new Date(Date.UTC(y, m - 1 + n, 0)).getUTCDate(), t = new Date(Date.UTC(y, m - 2 + n, Math.min(d, last))).toISOString().slice(0, 10); $('#y-until').innerHTML = `Now paid until: ${day(r.paid_until)}. After ${many(n, 'month')}: <b>${day(t)}</b>.`; },
  pay() { if (val('y-amount') === '') return sheetErr(new Error('Type the amount')); act(() => api(url('/payments'), 'POST', { months: +val('y-months'), amount: +val('y-amount'), method: val('y-method'), note: val('y-note') }), r => 'Saved. Paid until ' + day(r.until)); },
  unpay(id) { const p = D.one.payments.find(x => x.id === id); ask({ t: `Remove the payment of ${taka(p.amount)}?`, p: `${D.one.paid_until === p.until_after ? `The subscription goes back from ${day(p.until_after)} to ${day(p.until_before)}.` : 'The date was changed by hand since, so it stays as it is now.'} The payment stays in the list, crossed out.`, y: 'Yes, remove', fn: async () => { const r = await api('/payments/' + id, 'DELETE', null, true); closeAll(); toast('Payment removed'); await load(); draw(); return r; } }); },
  open() { once(async () => { const r = await api(url('/open'), 'POST'); location.href = r.url; }); },
  remove() { const r = D.one; ask({ t: `Delete ${r.name}?`, p: 'Everyone there is stopped at once, also in the middle of an order. The data is kept and you can restore the restaurant.', type: r.name, y: 'Yes, delete it', fn: async () => { await api(url(''), 'DELETE', { name: r.name }, true); closeAll(); toast(r.name + ' deleted'); location.hash = '#/'; } }); },
  purge() { const r = D.one; ask({ t: `Permanently delete ${r.name}?`, p: '<b>This cannot be undone.</b> All orders, menu items, expenses, staff records, backups, visits, and payment records for this restaurant will be wiped from the database.', type: r.name, y: 'Yes, wipe forever', fn: async () => { await api(url('/purge'), 'DELETE', { name: r.name }, true); closeAll(); toast(r.name + ' permanently deleted'); location.hash = '#/'; } }); },
  restore() { act(() => api(url('/restore'), 'POST'), D.one.name + ' is back', e => toast(e.message)); },
  feature(id, on) { act(() => api(url('/feature'), 'POST', { id, on }), null, e => toast(e.message)); },
  histAll() { D.histAll = true; draw(); },
  putBack(i) { const h = D.history.rows[i]; ask({ t: `Put back ${h.what}${h.item ? ' of ' + h.item : ''}?`, p: `It is <b>${esc(h.now)}</b> now and becomes <b>${esc(h.from)}</b> at once. The restaurant sees this in its Activity list.`, y: 'Yes, put back', n: 'Cancel', calm: true, fn: async () => { await api(url('/history'), 'POST', { rev: h.rev, n: h.n, field: h.field }); closeAll(); toast('Put back'); await load(); draw(); } }); },
  backupNow() { act(() => api(url('/backups'), 'POST'), 'Backup made', e => toast(e.message)); },
  backupRestore(id) { const b = D.backups.rows.find(x => x.id === id), r = D.one; ask({ t: `Go back to ${when(b.at)}?`, p: `Orders, menu, expenses and settings of <b>${esc(r.name)}</b> made after that moment disappear. People and roles stay. A new backup is made first, so this can be undone.`, type: r.name, y: 'Yes, go back', fn: async () => { await api(url('/backups/' + id), 'POST', { name: r.name }, true); closeAll(); toast('Restored'); await load(); draw(); } }); },
  backupDelete(id) { const b = D.backups.rows.find(x => x.id === id); ask({ t: 'Delete this backup?', p: `The backup from <b>${esc(when(b.at))}</b> (${kb(b.size)}) will be permanently removed.`, y: 'Yes, delete', fn: async () => { await api(url('/backups/' + id), 'DELETE', null, true); closeAll(); toast('Backup deleted'); await load(); draw(); } }); },
  /* admin data management */
  dataPartToggle(el) {
    if (!el.checked) return;
    const v = el.value;
    if (v === 'orders') $$('[name=d-part]').forEach(x => { if (x.value === 'ordersPaid' || x.value === 'ordersOpen') x.checked = false; });
    else if (v === 'ordersPaid' || v === 'ordersOpen') { const all = $('[name=d-part][value=orders]'); if (all) all.checked = false; }
  },
  dataPreset(kind) {
    const map = { bills: ['orders'], tx: ['orders', 'expenses', 'cashEntries', 'bookings', 'recurring', 'trash'], none: [] };
    const set = new Set(map[kind] || []);
    $$('[name=d-part]').forEach(x => { x.checked = set.has(x.value); });
  },
  async dataReload() {
    if (!D.one) return;
    try { D.data = await api(url(`/data?kind=${encodeURIComponent(DKIND)}&filter=${encodeURIComponent(DFILTER)}&q=${encodeURIComponent(DQ)}`)); draw(); } catch (e) { toast(e.message); }
  },
  dataKind(k) { DKIND = k; DFILTER = 'all'; C.dataReload(); },
  dataFilter(f) { DFILTER = f; C.dataReload(); },
  dataSearch(q) {
    DQ = q; clearTimeout(C._dqT);
    C._dqT = setTimeout(() => {
      if (!D.one) return;
      api(url(`/data?kind=${encodeURIComponent(DKIND)}&filter=${encodeURIComponent(DFILTER)}&q=${encodeURIComponent(DQ)}`)).then(d => {
        D.data = d; const el = $('#d-rows');
        if (el) el.innerHTML = (d.rows || []).map(x => `<div class="row w"><div><b>${esc(x.label)}</b><small>${esc([x.sub, x.at ? when(x.at) : ''].filter(Boolean).join(' · '))}</small></div><div class="acts">${x.amount ? `<span class="num muted">${taka(x.amount)}</span>` : ''}<button class="btn light sm red" data-kind="${esc(DKIND)}" data-key="${esc(x.id)}" data-label="${esc(x.label)}" onclick="C.dataDelete(this)">Delete</button></div></div>`).join('') || `<div class="empty">${DQ ? 'No matching records.' : 'Nothing here.'}</div>`;
      }).catch(e => toast(e.message));
    }, 180);
  },
  dataClear() {
    const r = D.one, parts = $$('[name=d-part]:checked').map(x => x.value);
    const resetSeq = !!($('#d-reset-seq') && $('#d-reset-seq').checked);
    const resetBkSeq = !!($('#d-reset-bk') && $('#d-reset-bk').checked);
    const toSample = !!($('#d-to-sample') && $('#d-to-sample').checked);
    if (!parts.length && !toSample) return toast('Select at least one data type');
    const names = parts.map(k => (DATA_ITEMS.find(x => x[0] === k) || [k, k])[1]);
    if (toSample) names.push('Switch back to Sample data');
    ask({ t: `Clear data from ${r.name}?`, p: `This will remove: <b>${esc(names.join(', '))}</b>.${resetSeq && parts.some(p => p.startsWith('orders')) ? ' Bill numbers will reset to <b>#1001</b>.' : ''} A backup is made automatically first.`, type: r.name, y: 'Yes, clear it', fn: async () => {
      const res = await api(url('/data/clear'), 'POST', { name: r.name, parts, resetSeq, resetBkSeq, toSample }, true);
      closeAll(); toast('Cleared: ' + res.summary); await load(); draw();
    } });
  },
  dataDelete(btn) {
    const { kind, key, label } = btn.dataset;
    ask({ t: 'Delete this record?', p: `<b>${esc(label)}</b> will be removed from <b>${esc(D.one.name)}</b> (even if it is a paid bill or in Real data mode). A backup is made automatically first.`, y: 'Yes, delete', fn: async () => {
      await api(url(`/data/${encodeURIComponent(kind)}/${encodeURIComponent(key)}`), 'DELETE', null, true);
      closeAll(); toast('Deleted'); await load(); draw();
    } });
  },
  /* the main computer */
  linkCode() {
    const r = D.one, go = async () => {
      const x = await api(url('/link'), 'POST'), file = location.origin + x.setup;
      sheet(`<h2 id="sh-t">Connect a computer</h2><p>Open this link <b>on the new main computer</b> (Windows) and open the file it downloads. MegaPOS installs itself and gets all records of ${esc(r.name)}.</p>${copyLine(file)}<p class="muted" style="margin-top:12px">Windows may say it does not know the file: <b>More info</b>, then <b>Run anyway</b>.</p><p style="margin-top:14px">If MegaPOS is already on that computer, type this code there in Settings › Internet:</p><div class="code">${esc(x.code)}</div><p class="muted" style="margin:12px 0 0">Works once, within 24 hours.</p>
        <div class="acts"><button class="btn light" onclick="C.copy(${esc(JSON.stringify(`MegaPOS for ${r.name}\nOpen this on the main computer: ${file}\nCode, if it asks: ${x.code}\nWorks once, within 24 hours.`))})">Copy message</button><button class="btn" onclick="C.close()">Done</button></div>`);
    };
    if (!r.link) return once(go); ask({ t: 'Use another computer?', p: `As soon as the code is used, <b>${esc(r.link.name)}</b> takes no new orders. It should be online first, so everything on it has arrived. It was last connected ${esc(when(r.link.at))}.`, y: 'Make code', n: 'Cancel', calm: true, fn: go });
  },
  unlink() { const r = D.one; ask({ t: `Disconnect ${r.link.name}?`, p: `New orders stop on that computer, and ${esc(r.name)} takes orders online again. Anything it did not send yet stays only there. It was last connected ${esc(when(r.link.at))}.`, y: 'Yes, disconnect', fn: async () => { await api(url('/link'), 'DELETE', null, true); closeAll(); toast('Disconnected'); await load(); draw(); } }); },
  unlockForm() { sheet(form('C.unlock()', 'Unlock code for ' + D.one.name) + field('u-num', 'The number on their screen', 'inputmode="numeric" maxlength="11" autocomplete="off" placeholder="8 digits" autofocus') + '<div id="u-out"></div>' + formEnd('Make code', 'Close')); },
  unlock() { once(async () => { const r = await api(url('/unlock'), 'POST', { number: val('u-num') }); $('#sh-e').hidden = true; $('#u-out').innerHTML = `<p style="margin-bottom:8px">Read them this code. It gives 3 more days:</p><div class="code">${esc(r.code.slice(0, 4))} ${esc(r.code.slice(4))}</div>${r.sub.block ? '<p class="warn" style="margin-top:10px">Their subscription has ended or is paused, so new orders stay off until that is changed and they connect.</p>' : ''}`; }, sheetErr); },
  emergency() { ask({ t: 'Make an emergency code for everyone?', p: 'It works in <b>every</b> restaurant with a subscription and gives 5 more days without internet. Only do this when the internet is down in the whole country.', y: 'Yes, make the code', n: 'Cancel', fn: async () => { const r = await api('/emergency', 'POST', {}, true); closeAll(); await load(); draw(); codeSheet('Emergency code', 'Send this to the restaurants by phone or SMS. It gives each of them 5 more days.', r.code, `MegaPOS emergency code: ${r.code}\nType it at "Enter unlock code". It gives 5 more days without internet.`); } }); },
  /* organisations */
  orgForm(edit) {
    const o = edit ? D.org : { name: '', kind: 'branches' }, fixed = edit && o.restaurants.length;
    sheet(form(`C.orgSave(${edit ? 1 : ''})`, edit ? 'Change ' + o.name : 'Add organisation') + field('o-name', 'Name', `maxlength="60" autocomplete="off" autofocus value="${esc(o.name)}"`, edit ? '' : 'e.g. the group of branches or the food court.')
      + (fixed ? `<p class="muted">The kind can only change while there are no restaurants in it.</p>` : `<div class="field" role="radiogroup" aria-label="Kind"><span class="lab">Kind</span>${Object.entries(KIND).map(([v, [l, s]]) => `<label class="opt1"><input type="radio" name="o-kind" value="${v}" ${v === o.kind ? 'checked' : ''}><span>${l}<small>${s}</small></span></label>`).join('')}</div>`)
      + (edit ? '' : field('o-owner', 'Owner’s name', 'maxlength="40" autocomplete="off"') + field('o-login', 'Owner’s phone or email', 'autocomplete="off" autocapitalize="none"', 'They sign in with this. You get a link to send them.')) + formEnd(edit ? 'Save' : 'Add organisation'));
  },
  orgSave(edit) {
    const b = { name: val('o-name'), kind: ($('[name=o-kind]:checked') || { value: (D.org || {}).kind }).value }; if (edit) return act(() => api(orgUrl(''), 'PATCH', b), 'Saved');
    once(async () => { const r = await api('/organisations', 'POST', { ...b, owner_name: val('o-owner'), owner_login: val('o-login') }); location.hash = '#/o/' + r.id; await new Promise(ok => setTimeout(ok, 50)); C.orgLink(r.person, r.name + ' is ready', r); }, sheetErr);
  },
  orgLink(p, title, o = D.org) {
    const at = `${location.origin}/o/${o.id}#/code/${p.code}`;
    sheet(`<h2 id="sh-t">${esc(title)}</h2><p>Send this link to ${esc(p.name)}. They choose a password, and from then on sign in with ${esc(p.login)}.</p>${copyLine(at)}<p class="muted">It works once, within 24 hours. Anyone who has it can sign in as ${esc(p.name)}, so send it only to them.</p><div class="acts"><button class="btn light" onclick="C.copy(${esc(JSON.stringify(`${o.name} on MegaPOS\nOpen this to choose your password: ${at}\nIt works once, within 24 hours.`))})">Copy message</button><button class="btn" onclick="C.close()">Done</button></div>`);
  },
  joinForm() { once(async () => {
    const o = D.org, L = (await api('/restaurants')).rows.filter(r => !r.deleted_at && !o.restaurants.some(x => x.id === r.id));
    if (!L.length) { BUSY = false; return C.addForm(o.id); }
    sheet(form('C.join()', 'Add to ' + o.name) + pick('j-r', 'Restaurant', L.map(r => [r.id, r.name + (r.area ? ', ' + r.area : '')]), '', 'autofocus') + `<p>${o.kind === 'foodcourt' ? `${esc(o.name)} sees its sales, expenses and menu at once. Ask the owner of the restaurant first. They see it in Settings › Organisation and can turn it off.` : `The owner of ${esc(o.name)} sees everything of it at once and can open and change it. Only add restaurants that belong to the same owner.`}</p>` + formEnd('Add restaurant') + `<button class="lnk" style="margin-top:14px;min-height:32px" onclick="C.addForm('${o.id}')">It is a new restaurant</button>`);
  }); },
  join() { act(() => api(orgUrl('/restaurants'), 'POST', { restaurant: val('j-r') }), 'Added'); },
  orgLeave(id) { const o = D.org, r = o.restaurants.find(x => x.id === id); ask({ t: `Take ${r.name} out of ${o.name}?`, p: `${esc(o.name)} stops seeing it at once, and anyone from there who has it open is stopped. The restaurant and its data are not touched. If you add it again later, sharing starts from the beginning.`, y: 'Yes, take out', fn: async () => { await api(orgUrl('/restaurants/' + id), 'DELETE', null, true); closeAll(); toast(r.name + ' is taken out'); await load(); draw(); } }); },
  orgOwnerForm() { sheet(form('C.orgOwner()', 'Add owner') + '<p>An owner sees everything the restaurants share and manages the other people.</p>' + field('w-name', 'Name', 'maxlength="40" autocomplete="off" autofocus') + field('w-login', 'Phone or email', 'autocomplete="off" autocapitalize="none"') + formEnd('Add owner')); },
  orgOwner() { once(async () => { const r = await api(orgUrl('/people'), 'POST', { name: val('w-name'), login: val('w-login') }); await load(); draw(); C.orgLink(r, r.name + ' is added'); }, sheetErr); },
  orgCode(id) { const p = D.org.people.find(x => x.id === id), go = async () => { C.orgLink(await api(orgUrl(`/people/${id}/code`), 'POST'), 'Sign-in link'); }; if (!p.ready) return once(go); ask({ t: `New link for ${p.name}?`, p: 'With it they choose a new password. Until they use it, the old password keeps working.', y: 'Make link', n: 'Cancel', calm: true, fn: go }); },
  orgDrop(id) { const p = D.org.people.find(x => x.id === id), last = p.owner && D.org.people.filter(x => x.owner).length === 1; ask({ t: `Remove ${p.name}?`, p: `They are signed out at once and can no longer see ${esc(D.org.name)}.${last ? ' <b>This is the only owner.</b> Without one, nobody can manage it except MegaPOS.' : ''}`, y: 'Yes, remove', n: 'No, keep them', fn: async () => { await api(orgUrl('/people/' + id), 'DELETE', null, true); closeAll(); toast(p.name + ' removed'); await load(); draw(); } }); },
  orgOpen() { once(async () => { const r = await api(orgUrl('/open'), 'POST'); location.href = r.url; }); },
  orgRemove() { const o = D.org; ask({ t: `Delete ${o.name}?`, p: `${many(o.people.length, 'person').replace('persons', 'people')} can no longer sign in. The ${many(o.restaurants.length, 'restaurant')} and all their data stay, and you can restore the organisation.`, type: o.name, y: 'Yes, delete it', fn: async () => { await api(orgUrl(''), 'DELETE', { name: o.name }, true); closeAll(); toast(o.name + ' deleted'); location.hash = '#/orgs'; } }); },
  orgRestore() { act(() => api(orgUrl('/restore'), 'POST'), D.org.name + ' is back', e => toast(e.message)); },
  /* database */
  setDb(body, said) { once(async () => { await api('/database', 'PATCH', body); closeAll(); toast(said); await load(); draw(); }, e => { toast(e.message); load().then(draw, () => {}); }); },
  plan(k) {
    if (D.database.plan === k) return; const paid = k === 'paid';
    ask({ t: paid ? 'Switch to paid?' : 'Switch to free?', p: paid ? 'Only choose this after you upgraded in Neon. On the free plan the hours would run out in about 2 weeks.' : 'Sales then arrive here every few minutes instead of at once. Nothing else changes for the restaurants.', y: 'Yes, switch', n: 'Cancel', calm: true, fn: () => C.setDb({ plan: k }, paid ? 'Paid plan' : 'Free plan') });
  },
  every(el) { C.setDb({ every: +el.value }, 'Saved. Main computers follow at their next call'); },
  night(v) { if (v !== undefined) return C.setDb({ night: v }, v ? 'Rests at night' : 'No rest at night'); const a = +val('d-from'), b = +val('d-to'); if (a === b) return toast('Choose two different times'); C.setDb({ night: [a, b] }, 'Saved'); },
  copyFile() { ask({ t: 'Download everything?', p: 'The file holds all restaurants, people and sign-in secrets. Keep it on a computer or drive that only you use.', y: 'Download', n: 'Cancel', calm: true, fn: async () => { closeAll(); location.href = '/api/console/database/copy'; setTimeout(() => load().then(draw, () => {}), 4000); } }); },
  copyNow() { once(async () => { toast('Sending…'); await api('/database/copy', 'POST'); toast('The copy is saved'); await load(); draw(); }); },
  /* features, log */
  stage(id, el) {
    const f = D.features.rows.find(x => x.id === id), to = el.value, send = async () => { await api('/features/' + id, 'PATCH', { stage: to }); closeAll(); toast(`${f.name}: ${STAGE[to]}`); await load(); draw(); };
    el.value = f.stage; if (to === f.stage) return; ask({ t: `${f.name}: ${STAGE[to]}?`, p: to === 'off' ? `It disappears from all ${D.features.total} restaurants at once, also where it was chosen separately. Data is kept.` : to === 'everyone' ? 'Every restaurant gets it at once, except where you switched it off separately.' : `Now on for ${f.on} of ${D.features.total}. Only ${to === 'test' ? 'internal' : 'chosen'} restaurants keep it.`, y: 'Yes, change', n: 'Cancel', calm: to === 'everyone', fn: send });
  },
  async logPart(k) { LOGPART = k; LOGWHO = ''; D.log = null; draw(); try { await load(); } catch (e) { toast(e.message); } draw(); },
  async logWho(w) { LOGWHO = w; D.log = null; draw(); try { D.log = await api('/log?' + logQs()); } catch (e) { toast(e.message); } draw(); },
  logClearRid() { LOGRID = ''; if (parts()[1] === 'r') { location.hash = '#/log'; return; } D.log = null; draw(); load().then(draw, e => toast(e.message)); },
  logSearch(q) {
    LOGQ = q; clearTimeout(C._lqT);
    C._lqT = setTimeout(() => {
      api('/log?' + logQs()).then(d => {
        D.log = d; const el = $('#l-rows'), exp = $('a[download][href^="/api/console/log/export"]');
        if (exp) exp.href = '/api/console/log/export?' + logQs();
        if (el) el.innerHTML = d.rows.map(logRowHtml).join('') + (d.more ? '<div class="acts"><button class="btn light sm" onclick="C.logMore()">Show older</button></div>' : '') || `<div class="empty">${LOGQ || LOGWHO || LOGRID ? 'No matching log entries.' : 'Nothing yet.'}</div>`;
      }).catch(e => toast(e.message));
    }, 180);
  },
  logMore() { once(async () => { const l = D.log.rows[D.log.rows.length - 1], d = await api('/log?' + logQs({ before: LOGPART === 'console' ? l.id : new Date(l.at).getTime() })); D.log = { ...D.log, rows: [...D.log.rows, ...d.rows], more: d.more }; draw(); }); },
  async rLogPart(k) { RLOGPART = k; RLOGWHO = ''; RLOGKIND = ''; D.rlog = null; draw(); try { await load(); } catch (e) { toast(e.message); } draw(); },
  async rLogWho(w) { const id = D.one && D.one.id; if (!id) return; RLOGWHO = w; D.rlog = null; draw(); try { D.rlog = await api(`/restaurants/${id}/log?${rLogQs()}`); } catch (e) { toast(e.message); } draw(); },
  async rLogKind(k) { const id = D.one && D.one.id; if (!id) return; RLOGKIND = k; D.rlog = null; draw(); try { D.rlog = await api(`/restaurants/${id}/log?${rLogQs()}`); } catch (e) { toast(e.message); } draw(); },
  rLogSearch(q) {
    const id = D.one && D.one.id; if (!id) return;
    RLOGQ = q; clearTimeout(C._rlqT);
    C._rlqT = setTimeout(() => {
      api(`/restaurants/${id}/log?${rLogQs()}`).then(d => {
        D.rlog = d; const el = $('#rl-rows'), exp = $(`a[download][href^="/api/console/restaurants/${id}/log/export"]`);
        if (exp) exp.href = `/api/console/restaurants/${id}/log/export?${rLogQs()}`;
        if (el) el.innerHTML = d.rows.map(rLogRowHtml).join('') + (d.more ? '<div class="acts"><button class="btn light sm" onclick="C.rLogMore()">Show older</button></div>' : '') || `<div class="empty">${RLOGQ || RLOGWHO || RLOGKIND ? 'No matching log entries.' : 'Nothing yet.'}</div>`;
      }).catch(e => toast(e.message));
    }, 180);
  },
  rLogMore() { once(async () => { const id = D.one && D.one.id; if (!id) return; const l = D.rlog.rows[D.rlog.rows.length - 1], d = await api(`/restaurants/${id}/log?${rLogQs({ before: RLOGPART === 'console' ? l.id : new Date(l.at).getTime() })}`); D.rlog = { ...D.rlog, rows: [...D.rlog.rows, ...d.rows], more: d.more }; draw(); }); },
  visit(id) { once(async () => { const all = [...((D.log && D.log.rows) || []), ...((D.rlog && D.rlog.rows) || [])], v = all.find(x => x.id === id) || { who: 'Team member', name: (D.one && D.one.name) || '' }, d = await api('/visits/' + id); sheet(`<h2 id="sh-t">${esc(v.who)} in ${esc(v.name || (D.one && D.one.name) || '')}</h2>${d.rows.map(a => `<div class="row"><div><b>${esc(a.text)}</b><small>${a.from != null ? `${esc(a.from)} → ${esc(a.to)} · ` : ''}${esc(when(a.at))}</small></div></div>`).join('') || '<p>These changes are older than 120 days.</p>'}<div class="acts"><button class="btn" onclick="C.close()">Close</button></div>`); }); },
  /* team */
  inviteForm() { sheet(form('C.invite()', 'Add person') + field('t-name', 'Name', 'maxlength="40" autocomplete="off" autofocus') + field('t-mail', 'Email', 'type="email" autocomplete="off" autocapitalize="none"') + pick('t-role', 'Role', [['support', 'Support: no payments, no team, no deleting'], ['admin', 'Admin: everything']], 'support') + formEnd('Add person')); },
  invite() { once(async () => { const r = await api('/team', 'POST', { name: val('t-name'), email: val('t-mail'), role: val('t-role') }); await load(); draw(); C.teamCode(r); }, sheetErr); },
  teamCode(r) { codeSheet('Code for ' + r.name, `${esc(r.name)} opens the console, chooses <b>I have a code from MegaPOS</b> and types this code. It works once, within 24 hours.`, r.code, `MegaPOS console\nOpen: ${location.origin}/console\nChoose "I have a code from MegaPOS" and type: ${r.code}\nThe code works once, within 24 hours.`); },
  memberCode(id) { const m = D.team.rows.find(x => x.id === id), go = async () => C.teamCode(await api(`/team/${id}/code`, 'POST')); if (!m.ready) return once(go); ask({ t: `New code for ${m.name}?`, p: 'With it they choose a new password and connect a new phone. Until they use it, the old ones keep working.', y: 'Make code', n: 'Cancel', calm: true, fn: go }); },
  selfForm() { sheet(form('C.self()', 'New password or phone') + '<p>Type your password first. Then you choose a new one and connect your phone again.</p>' + field('w-pass', 'Your password now', 'type="password" autocomplete="current-password" autofocus') + formEnd('Continue')); },
  self() { once(async () => { const { code } = await api(`/team/${ME.id}/code`, 'POST', { password: $('#w-pass').value }), r = await api('/auth/code', 'POST', { code }); closeAll(); SETUP = { ...r, step: 2, code }; vSetup(); }, sheetErr); },
  role(id, el) { const m = D.team.rows.find(x => x.id === id), role = el.value; act(() => api('/team/' + id, 'PATCH', { role }), `${m.name} is now ${role}`, e => { toast(e.message); draw(); }); },
  active(id) { const m = D.team.rows.find(x => x.id === id); act(() => api('/team/' + id, 'PATCH', { active: !m.active }), m.active ? `${m.name} is turned off and signed out` : `${m.name} can sign in again`, e => toast(e.message)); },
  dropMember(id) { const m = D.team.rows.find(x => x.id === id); ask({ t: `Delete ${m.name}?`, p: 'They are signed out at once and cannot open any restaurant. What they did stays in the access log.', fn: async () => { await api('/team/' + id, 'DELETE', null, true); closeAll(); toast(m.name + ' deleted'); await load(); draw(); } }); },
};
start();
