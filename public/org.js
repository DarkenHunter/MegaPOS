/* MegaPOS — screens of an organisation: branches of one owner, or a food court. The server (../org.js) decides what each person sees. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const taka = n => (n < 0 ? '−' : '') + '৳' + Math.abs(Math.round(n || 0)).toLocaleString('en-IN'), count = n => (n || 0).toLocaleString('en-IN');
const many = (n, w) => `${count(n)} ${w}${n === 1 ? '' : 's'}`, cap = s => s.charAt(0).toUpperCase() + s.slice(1), and = l => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1];
const initials = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const TZ = 'Asia/Dhaka', dayOf = t => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ }), clock = t => new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const day = (d, o) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', ...o });
function when(t) {
  if (!t) return 'never'; const ms = Date.now() - new Date(t), d = dayOf(t); if (ms < 9e4) return 'just now'; if (ms < 36e5) return Math.round(ms / 6e4) + ' minutes ago';
  return d === dayOf(Date.now()) ? 'today, ' + clock(t) : d === dayOf(Date.now() - 864e5) ? 'yesterday, ' + clock(t) : day(d) + ', ' + clock(t);
}

const OID = (location.pathname.match(/^\/o\/([^/]+)/) || [])[1] || '';
let H = null, AUTH = {}, D = {}, PER = 'month', FIND = '', BUSY = false, ALL = false, CODE = null; // H = who I am, the organisation and its restaurants · D = the page
try { PER = sessionStorage.getItem('mp-org-per') || PER; } catch {}
const court = () => H.org.kind === 'foodcourt', mine = id => H.rests.find(r => r.id === id), may = k => H.me.can.includes(k), label = k => H.share.find(x => x[0] === k)[1];

/* ---------- talking to the server ---------- */
async function api(p, method = 'GET', body, sure) {
  let r; try { r = await fetch('/api/o/' + OID + p, { method, headers: { 'Content-Type': 'application/json', ...(sure ? { 'X-Confirm': '1' } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw new Error('No connection to MegaPOS. Check the internet'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && d.signIn && H) { H = null; close(); await start(); throw new Error('Please sign in again'); }
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong (' + r.status + ')'), { status: r.status }); return d;
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3000); }
async function once(job, bad = e => toast(e.message)) { if (BUSY) return; BUSY = true; try { await job(); } catch (e) { bad(e); } finally { BUSY = false; } }
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Select the text and copy it'); } }

/* ---------- popups ---------- */
let FROM = null, ASK = null;
function sheet(html, role = 'dialog') {
  if (!$('.ovl')) FROM = document.activeElement;
  $('#layer').innerHTML = `<div class="ovl" onclick="if(twice(event))O.close()"><div class="sheet" role="${role}" aria-modal="true" aria-labelledby="sh-t">${html}</div></div>`;
  const f = $('.sheet [autofocus]') || $('.sheet input, .sheet button'); if (f) f.focus();
}
function close() { $('#layer').innerHTML = ''; ASK = null; if (FROM && document.contains(FROM)) FROM.focus(); FROM = null; }
/* the second question; "No" is chosen first, so Enter by accident changes nothing */
function ask(o) { ASK = o; sheet(`<h3 id="sh-t">${esc(o.t)}</h3><p>${o.p}</p><div class="err" id="sh-e" role="alert" hidden></div><div class="macts"><button class="btn light" autofocus onclick="O.close()">${o.n || 'Cancel'}</button><button class="btn ${o.calm ? '' : 'danger'}" onclick="O.yes()">${o.y}</button></div>`, 'alertdialog'); }
const sheetErr = e => { const x = $('#sh-e'); if (!x) return toast(e.message); x.textContent = e.message; x.hidden = false; x.scrollIntoView({ block: 'nearest' }); };
document.addEventListener('keydown', e => {
  if (!$('.sheet')) return; if (e.key === 'Escape') { e.preventDefault(); close(); }
  if (e.key === 'Tab') { const f = $$('.sheet button, .sheet input').filter(x => !x.disabled && x.offsetParent), i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0].focus(); } }
});
const field = (id, l, attrs = '', hint = '') => `<div class="field"><label for="${id}">${l}</label><input id="${id}" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</div>`;
const val = id => { const e = $('#' + id); return e ? e.value.trim() : ''; };
const form = (js, t) => `<form onsubmit="event.preventDefault();${js}"><h3 id="sh-t">${esc(t)}</h3>`, formEnd = yes => `<div class="err" id="sh-e" role="alert" hidden></div><div class="macts"><button type="button" class="btn light" onclick="O.close()">Cancel</button><button class="btn">${yes}</button></div></form>`;
const sw = (on, js, l, off) => `<button class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}" aria-label="${esc(l)}" ${off ? 'disabled' : ''} onclick="${js}"><i></i></button>`;

/* ---------- frame: the same menu in the middle as in a restaurant ---------- */
const badge = (n, r) => `<span class="o-logo ${r ? 'r' : ''}" aria-hidden="true">${esc(initials(n))}</span>`;
function page(on, body) {
  const o = H.org, me = H.me, tabs = [['', 'Overview'], ...(me.manage ? [['access', 'Restaurants and access']] : [])];
  $('#app').innerHTML = `<div class="frame">${me.support ? `<div class="supbar" role="status"><div><b>You are inside ${esc(o.name)} as MegaPOS</b><span>You see what its owner sees. Changes are live and written in its list.</span></div><button class="btn" onclick="O.leave()">Leave</button></div>` : ''}
    <nav class="nav" aria-label="Main menu"><div class="navl">${badge(o.name)}<span class="o-name">${esc(o.name)}</span>${H.rests.some(r => r.open) ? '<button class="btn light" onclick="location.hash=\'#/go\'">Switch</button>' : ''}</div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${k === on ? 'on' : ''}" ${k === on ? 'aria-current="page"' : ''} onclick="location.hash='#/${k}'">${l}</button>`).join('')}</div>
    <div class="icons"><button class="ava" title="${esc(me.name)}" aria-label="${esc(me.name)}: my account" onclick="O.me()">${esc(initials(me.name))}</button></div></nav>${body}</div>`;
}
const wait = '<div class="boot" style="height:40vh"><div class="spin"></div></div>';
const PERIODS = [['today', 'Today'], ['week', '7 days'], ['month', 'This month'], ['last', 'Last month']];
const seg = list => `<div class="o-seg" role="group" aria-label="Period">${list.map(([k, l]) => { const on = k === PER || (list.length === 2 && k === 'month' && PER !== 'last'); return `<button class="${on ? 'on' : ''}" aria-pressed="${on}" onclick="O.per('${k}')">${l}</button>`; }).join('')}</div>`;
const chooser = id => H.rests.length < 2 ? '' : `<select class="o-sel" aria-label="Restaurant" onchange="location.hash=this.value?'#/r/'+this.value:'#/'"><option value="">All restaurants</option>${H.rests.map(r => `<option value="${r.id}" ${r.id === id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
const head = (t, p, acts) => `<div class="head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ''}</div>${acts ? `<div class="o-acts">${acts}</div>` : ''}</div>`;
const NO = '<span class="muted">Not shared</span>', loadLink = id => may('sales') || may('exp') ? `<a class="btn light" href="/api/o/${OID}/download?period=${PER}${id ? '&one=' + id : ''}" download>Download</a>` : '';

/* ---------- overview ---------- */
function stats(t) {
  const b = (l, v) => `<div><span>${l}</span>${v == null ? '<b class="none">Not shared</b>' : `<b>${v}</b>`}</div>`, S = may('sales'), E = may('exp'), money = v => v === null ? null : taka(v);
  return S || E ? `<div class="o-stats">${S ? b('Sales', money(t.sales)) : ''}${E ? b('Expenses', money(t.exp)) : ''}${S && E ? b('Sales minus expenses', money(t.left)) : ''}${S && t.orders !== null ? b('Orders', count(t.orders)) + (t.orders ? b('Average bill', taka(t.sales / t.orders)) : '') : ''}</div>` : '';
}
/* never show missing numbers as if they were complete */
function notes(rows) {
  const bad = rows.filter(r => r.trouble), late = rows.filter(r => r.pc && r.pc.late && (r.sales !== null || r.exp !== null)), part = rows.filter(r => !r.trouble && ((may('sales') && r.sales === null) || (may('exp') && r.exp === null))), all = rows.length > 1;
  return (bad.length ? `<div class="o-note r" role="alert">${esc(and(bad.map(r => r.name)))} could not be read just now, so these numbers are not complete.</div>` : '')
    + late.map(r => `<div class="o-note">${esc(r.name)} last connected ${when(r.pc.at)}. Anything after that is missing here until it connects again.</div>`).join('')
    + (all && part.length ? `<p class="o-note q">${esc(and(part.map(r => r.name)))} ${part.length === 1 ? 'does' : 'do'} not share everything. Totals leave out what is not shared.</p>` : '');
}
function cards(t) {
  if (!may('sales') || t.sales === null) return ''; const top = Math.max(1, ...t.methods.map(m => m[1]));
  return `<div class="o-two"><section class="card"><h2>Best sellers</h2>${t.best.map(x => `<div class="o-row"><div class="g"><b>${esc(x.name)}</b>${H.rests.length > 1 && court() ? `<small>${esc(x.at.join(', '))}</small>` : ''}</div><span class="num">${count(x.qty)} sold</span><span class="num v muted">${taka(x.amt)}</span></div>`).join('') || '<div class="empty">Nothing sold in this period.</div>'}</section>
    <section class="card"><h2>How customers paid</h2>${t.methods.map(([k, v]) => `<div class="o-row"><span class="k">${esc(k)}</span><div class="o-bar"><i style="width:${Math.max(1, v / top * 100)}%"></i></div><span class="num v">${taka(v)}</span></div>`).join('') || '<div class="empty">Nothing paid in this period.</div>'}</section></div>`;
}
const pcCell = r => !r.pc ? '<span class="muted">Online only</span>' : `<span class="${r.pc.late ? 'o-warn' : ''}">${cap(when(r.pc.at))}</span>`;
function vOverview() {
  const d = D.over, S = may('sales'), E = may('exp'), acts = chooser('') + seg(PERIODS) + loadLink();
  if (!H.rests.length) return page('', head('All restaurants') + '<section class="card"><h2>No restaurants yet</h2><p>MegaPOS adds the restaurants to this organisation. They appear here at once.</p></section>');
  if (!d) return page('', head('All restaurants', '', acts) + wait);
  const L = d.rows, cell = (r, v, l, f = taka) => `<td class="r num" data-l="${l}">${r.trouble ? '<span class="o-warn">Not read</span>' : v === null ? NO : f(v)}</td>`;
  page('', head('All restaurants', '', acts) + stats(d.total) + notes(L) + `<section class="card o-t"><table><thead><tr><th>Restaurant</th>${S ? '<th class="r">Sales</th>' : ''}${E ? '<th class="r">Expenses</th>' : ''}${S && E ? '<th class="r">Sales minus expenses</th>' : ''}${S ? '<th class="r">Orders</th>' : ''}<th>Main computer connected</th></tr></thead><tbody>${L.map(r => `<tr class="link" onclick="location.hash='#/r/${r.id}'"><td><a class="lnk" href="#/r/${r.id}" onclick="event.stopPropagation()">${esc(r.name)}</a>${r.area ? `<small>${esc(r.area)}</small>` : ''}</td>${S ? cell(r, r.sales, 'Sales') : ''}${E ? cell(r, r.exp, 'Expenses') : ''}${S && E ? cell(r, r.sales === null || r.exp === null ? null : r.sales - r.exp, 'Difference') : ''}${S ? cell(r, r.orders, 'Orders', count) : ''}<td class="full" ${r.pc ? 'data-l="Connected "' : ''}>${pcCell(r)}</td></tr>`).join('')}</tbody></table></section>` + cards(d.total));
}

/* ---------- one restaurant ---------- */
const PAGES = [['', 'Overview', 'sales'], ['expenses', 'Expenses', 'exp'], ['bills', 'Bills', 'bills'], ['menu', 'Menu', 'menu'], ['pay', 'Staff pay', 'pay']];
const pagesOf = r => PAGES.filter(p => p[0] ? r.parts.includes(p[2]) : r.parts.includes('sales') || r.parts.includes('exp'));
function vOne(id, tab) {
  const r = mine(id); if (!r) return page('', head('Not in your list') + '<p class="muted">This restaurant is not in your list, or was taken out.</p><button class="btn" style="margin-top:14px" onclick="location.hash=\'#/\'">All restaurants</button>');
  const P = pagesOf(r), on = (P.find(p => p[0] === tab) || P[0] || [])[0], per = on === 'menu' ? '' : seg(on === 'pay' ? PERIODS.slice(2) : PERIODS), open = r.open ? `<button class="btn" onclick="O.open('${id}')">Open restaurant</button>` : '';
  const top = head(esc(r.name), esc(r.area), chooser(id) + per + (on === '' ? loadLink(id) : '') + open) + (P.length > 1 ? `<div class="o-tabs" role="navigation" aria-label="Pages of ${esc(r.name)}">${P.map(([k, l]) => `<a class="pill ${k === on ? 'on' : ''}" ${k === on ? 'aria-current="page"' : ''} href="#/r/${id}${k ? '/' + k : ''}">${l}</a>`).join('')}</div>` : '');
  if (!P.length) return page('', top + `<section class="card"><h2>Nothing is shared</h2><p>${esc(r.name)} shares nothing you may see at the moment.</p></section>`);
  const d = D.one; if (!d) return page('', top + wait); page('', top + ({ expenses: oExp, bills: oBills, menu: oMenu, pay: oPay }[on] || oOver)(d, r));
}
const lateNote = (d, r) => d.pc && d.pc.late ? `<div class="o-note">${esc(r.name)} last connected ${when(d.pc.at)}. Anything after that is missing here until it connects again.</div>` : '';
const moreNote = d => d.more ? `<p class="o-note q" style="margin-top:12px">Only the newest ${count(d.rows.length)} are shown. ${count(d.more)} older ones are counted in the total. Choose a shorter period to see them.</p>` : '';
function oOver(d) {
  const S = may('sales') && d.rows[0].sales !== null, E = may('exp') && d.rows[0].exp !== null, L = d.days || [];
  return stats(d.total) + notes(d.rows) + (L.length > 1 && (S || E) ? `<section class="card o-t"><table><thead><tr><th>Day</th>${S ? '<th class="r">Sales</th><th class="r">Orders</th>' : ''}${E ? '<th class="r">Expenses</th>' : ''}${S && E ? '<th class="r">Sales minus expenses</th>' : ''}</tr></thead><tbody>${L.map(x => `<tr><td>${day(x.day, { weekday: 'short' })}</td>${S ? `<td class="r num" data-l="Sales">${taka(x.sales)}</td><td class="r num" data-l="Orders">${count(x.orders)}</td>` : ''}${E ? `<td class="r num" data-l="Expenses">${taka(x.exp)}</td>` : ''}${S && E ? `<td class="r num" data-l="Difference">${taka(x.sales - x.exp)}</td>` : ''}</tr>`).join('')}</tbody></table></section>` : '') + cards(d.total);
}
const none = (t, w) => `<section class="card"><div class="empty">${t} in this period.</div></section>`;
const oExp = (d, r) => `<div class="o-stats"><div><span>Expenses</span><b>${taka(d.total)}</b></div></div>` + lateNote(d, r) + (d.rows.length ? `<section class="card o-t"><table><thead><tr><th>What</th><th>Category</th><th>Date</th><th>Paid by</th><th class="r">Amount</th></tr></thead><tbody>${d.rows.map(e => `<tr><td><b class="o-plain">${esc(e.details || e.cat)}</b></td><td data-l="Category">${esc(e.cat)}</td><td class="num" data-l="Date">${day(e.date)}</td><td data-l="Paid by">${esc(e.paidBy || '')}</td><td class="r num" data-l="Amount">${taka(e.amount)}</td></tr>`).join('')}</tbody></table></section>` : none('No expenses')) + moreNote(d);
const oBills = (d, r) => `<div class="o-stats"><div><span>Paid bills</span><b>${count(d.count)}</b></div><div><span>Total</span><b>${taka(d.total)}</b></div></div>` + lateNote(d, r) + (d.rows.length ? `<section class="card o-t"><table><thead><tr><th>Bill</th><th>Dishes</th><th>Paid by</th><th class="r">Discount</th><th class="r">Total</th></tr></thead><tbody>${d.rows.map(b => `<tr><td><b class="o-plain">#${b.no}, ${esc(b.place)}</b><small>${cap(when(b.at))}</small></td><td class="full">${esc(b.items.join(', '))}</td><td data-l="Paid by">${esc(b.method || '')}</td><td class="r num ${b.disc ? '' : 'hide'}" data-l="Discount">${b.disc ? taka(b.disc) : '<span class="muted">None</span>'}</td><td class="r num" data-l="Total">${taka(b.total)}</td></tr>`).join('')}</tbody></table></section>` : none('No paid bills')) + moreNote(d);
function oMenu(d) {
  const q = FIND.trim().toLowerCase(), L = d.rows.filter(m => !q || [m.name, m.bn, m.cat, m.sub].join(' ').toLowerCase().includes(q)), cats = [...new Set(L.map(m => m.cat))];
  return `<div style="margin-bottom:12px"><input class="o-find" id="find" type="search" placeholder="Search ${many(d.rows.length, 'dish').replace('dishs', 'dishes')}" aria-label="Search the menu" value="${esc(FIND)}" oninput="O.find(this)"></div><div id="menu-list">${cats.map(c => `<section class="card"><h2>${esc(c)}</h2>${L.filter(m => m.cat === c).map(m => `<div class="o-row"><div class="g"><b>${esc(m.name)}</b><small>${esc([m.bn, m.sub].filter(Boolean).join(' · '))}</small></div>${m.on ? '' : '<span class="o-tag a">Sold out</span>'}<span class="num v">${taka(m.price)}</span></div>`).join('')}</section>`).join('') || '<section class="card"><div class="empty">No dish matches.</div></section>'}</div>`;
}
const oPay = d => { const t = d.rows.reduce((s, x) => s + (x.net || 0), 0), open = d.rows.filter(x => !x.paid).length; return `<div class="o-stats"><div><span>To pay for ${new Date(d.period.month + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' })}</span><b>${taka(t)}</b></div><div><span>Not paid yet</span><b>${open} of ${d.rows.length}</b></div></div>` + (d.rows.length ? `<section class="card o-t"><table><thead><tr><th>Person</th><th class="r">Salary</th><th class="r">To pay</th><th>Status</th></tr></thead><tbody>${d.rows.map(x => `<tr><td><b class="o-plain">${esc(x.name)}</b><small>${esc(x.role || '')}</small></td><td class="r num" data-l="Salary">${taka(x.base)}</td><td class="r num" data-l="To pay">${taka(x.net)}</td><td class="full"><span class="o-tag ${x.paid ? 'g' : 'a'}">${x.paid ? 'Paid' : 'Not paid'}</span></td></tr>`).join('')}</tbody></table></section>` : none('No staff')); };

/* ---------- restaurants and access ---------- */
const TITLES = { Accountant: ['sales', 'bills', 'exp', 'pay'], 'Area manager': ['sales', 'bills', 'exp', 'menu', 'pay', 'edit'], 'Floor manager': ['sales', 'bills', 'menu'] };
const ABOUT = { sales: 'Sales, orders and payment methods', bills: 'Every bill with its dishes', exp: 'Every expense', menu: 'Dishes and prices', pay: 'Names and salaries', edit: 'Open a restaurant and change it' };
function vAccess() {
  const d = D.access, top = head('Restaurants and access'); if (!d) return page('access', top + wait);
  const cell = (r, [k, l]) => `<td class="c sw1" data-l="${l}">${r.show[k] === 'ask' ? `<button class="o-tag a" aria-label="${esc(r.name)}: ${l}, waiting for the owner. Stop asking" ${may(k) ? '' : 'disabled'} onclick="O.share('${r.id}','${k}')">Waiting</button>` : sw(r.show[k] === 'on', `O.share('${r.id}','${k}')`, `${r.name}: ${l}`, !may(k))}</td>`;
  const what = p => p.owner ? 'Sees everything that is shared' : `${and(p.can.map(k => label(k))) || 'Sees no figures'}${p.manage ? '. Manages people and access' : ''} · ${p.only ? and(p.only.map(id => (d.rests.find(r => r.id === id) || { name: '1 more' }).name)) : 'all restaurants'}`;
  page('access', top + `<section class="card o-t"><div style="padding:12px 16px 6px"><h2>What ${esc(H.org.name)} can see</h2><p>${court() ? 'Every stall has its own owner. When you turn something on, that owner is asked first. They can also turn anything off themselves.' : 'These are your own branches, so a change works at once.'}</p></div><table><thead><tr><th>Restaurant</th>${H.share.map(x => `<th class="c">${x[1]}</th>`).join('')}</tr></thead><tbody>${d.rests.map(r => `<tr><td><b class="o-plain">${esc(r.name)}</b>${r.owner_name || r.area ? `<small>${esc([r.owner_name, r.area].filter(Boolean).join(' · '))}</small>` : ''}</td>${H.share.map(x => cell(r, x)).join('')}</tr>`).join('') || '<tr><td colspan="7" class="muted">No restaurants yet. MegaPOS adds them.</td></tr>'}</tbody></table></section>
    <section class="card"><div class="head" style="margin:0"><div><h2>People</h2><p>They see only what is turned on above, and only what you choose for them.</p></div><button class="btn" onclick="O.person()">Add person</button></div><div style="margin-top:8px">${d.people.map(p => `<div class="o-row w ${p.active ? '' : 'off'}"><span class="ava">${esc(initials(p.name))}</span><div class="g"><b>${esc(p.name)}</b>${p.self ? ' <span class="o-tag">You</span>' : ''} ${p.owner || p.title ? `<span class="o-tag">${esc(p.title || 'Owner')}</span>` : ''}<small>${esc(what(p))}</small><small>${esc(p.login)} · ${!p.active ? 'turned off' : p.ready ? 'last here ' + when(p.last_at) : 'has not signed in yet'}</small></div>${p.edit ? `<div class="o-do">${sw(p.active, `O.active('${p.id}')`, p.name + ' can sign in')}<button class="btn light mini2" onclick="O.person('${p.id}')" aria-label="Change ${esc(p.name)}">Change</button><button class="btn light mini2" onclick="O.link('${p.id}')" aria-label="New sign-in link for ${esc(p.name)}">New link</button><button class="btn light mini2" style="color:#B3270B" onclick="O.drop('${p.id}')" aria-label="Remove ${esc(p.name)}">Remove</button></div>` : ''}</div>`).join('')}</div></section>
    <section class="card"><h2>What was changed here</h2>${d.log.slice(0, ALL ? 30 : 6).map(l => `<div class="o-row"><div class="g"><b>${esc(l.text)}</b><small>${esc(l.who)} · ${when(l.at)}</small></div></div>`).join('') || '<div class="empty">Nothing yet.</div>'}${!ALL && d.log.length > 6 ? '<button class="lnk" style="min-height:36px;margin-top:6px" onclick="O.all()">Show older</button>' : ''}</section>`);
}

/* ---------- where do you want to go? ---------- */
const boxed = (inner, wide) => { $('#app').innerHTML = `<div class="au"><div class="au-box ${wide ? 'wide' : ''}"><div class="au-mark">${badge(H ? H.org.name : AUTH.name)}<b>${esc(H ? H.org.name : AUTH.name)}</b></div>${inner}</div></div>`; };
function vGo() {
  const L = H.rests.filter(r => r.open), rest = H.rests.length - L.length;
  boxed(`<h1>Where do you want to go?</h1><button class="place" onclick="location.hash='#/'">${badge(H.org.name)}<span><b>All restaurants</b><small>Figures of ${H.rests.length === 1 ? 'your restaurant' : 'all ' + H.rests.length + ' together'}</small></span></button>
    ${L.length ? `<div class="o-sec">Open one restaurant to work in it</div>${L.map(r => `<button class="place" onclick="O.open('${r.id}')">${badge(r.name, 1)}<span><b>${esc(r.name)}</b><small>${esc(r.area) || 'Tables, menu, bills and settings'}</small></span></button>`).join('')}` : ''}${rest ? `<p class="muted" style="line-height:19px;margin-top:12px">${court() ? `The ${L.length ? 'other ' : ''}${rest === 1 ? 'stall is' : rest + ' stalls are'} run by ${rest === 1 ? 'its own owner' : 'their own owners'}. You see the figures, but only the owner can let you open ${rest === 1 ? 'it' : 'them'}.` : `“Can edit” is off for ${rest === 1 ? 'one' : rest} ${L.length ? 'other ' : ''}restaurant${rest === 1 ? '' : 's'}.`}</p>` : ''}`, true);
}

/* ---------- sign-in ---------- */
const errBox = '<div class="err" id="li-e" role="alert" hidden></div>', loginErr = e => { const x = $('#li-e'); if (!x) return toast(e.message); x.textContent = e.message; x.hidden = false; };
function vLogin() { boxed(`<h1>Sign in</h1><form onsubmit="event.preventDefault();O.login()">${field('li-login', 'Phone or email', 'autocomplete="username" autocapitalize="none"')}${field('li-pass', 'Password', 'type="password" autocomplete="current-password"')}${errBox}<button class="btn au-go">Sign in</button></form><div class="au-links"><button class="lnk" onclick="O.forgot()">Forgot password?</button><button class="lnk" onclick="location.hash='#/code'">I have a code</button></div>`); $('#li-login').focus(); }
function vCode() {
  if (CODE.ok) { boxed(`<h1>${CODE.first ? 'Welcome, ' + esc(CODE.name) : 'New password for ' + esc(CODE.name)}</h1><p class="muted">You sign in with <b>${esc(CODE.login)}</b> and this password.</p><form onsubmit="event.preventDefault();O.finish()"><input type="hidden" autocomplete="username" value="${esc(CODE.login)}">${field('co-pass', 'Password', 'type="password" autocomplete="new-password"', 'At least 8 characters.')}${errBox}<button class="btn au-go">Save and sign in</button></form>`); return $('#co-pass').focus(); }
  boxed(`<h1>Type your code</h1><p class="muted">You got it with your link. It works once, within 24 hours.</p><form onsubmit="event.preventDefault();O.code()">${field('co-code', 'Code', `autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX" value="${esc(CODE.code || '')}"`)}${errBox}<button class="btn au-go">Continue</button></form><div class="au-links"><button class="lnk" onclick="location.hash='#/'">Back to sign in</button></div>`); $('#co-code').focus();
}

/* ---------- pages by address ---------- */
const parts = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
function draw() { const [a, id, tab] = parts(), top = scrollY; a === 'go' ? vGo() : a === 'access' && H.me.manage ? vAccess() : a === 'r' && id ? vOne(id, tab || '') : vOverview(); $$('.o-tabs .on, .tabs .on').forEach(e => { const b = e.parentElement; b.scrollLeft = e.offsetLeft - (b.clientWidth - e.offsetWidth) / 2; }); scrollTo(0, top); }
let TURN = 0;
async function load() {
  const [a, id, tab] = parts(), turn = ++TURN; H = await api('/home'); if (a === 'go' || !H.rests.length && a !== 'access') return true; let k, d;
  if (a === 'access' && H.me.manage) [k, d] = ['access', await api('/access')];
  else if (a === 'r' && id) { const r = mine(id), P = r ? pagesOf(r) : [], on = (P.find(p => p[0] === (tab || '')) || P[0] || [])[0]; [k, d] = ['one', on === undefined ? null : await api(on ? `/restaurants/${id}/${on}?period=${PER}` : `/overview?period=${PER}&one=${id}`)]; }
  else [k, d] = ['over', await api('/overview?period=' + PER)];
  if (turn !== TURN) return false; D[k] = d; return true; // another page was opened meanwhile
}
let AT = '';
async function route() {
  close(); const [a, code] = parts();
  if (a === 'code') { CODE = { code: code || '' }; H && !H.me.support ? H = null : 0; vCode(); if (code) O.code(); return; }
  if (!H) return start(); if (AT !== location.hash) { scrollTo(0, 0); FIND = ''; D.one = null; } AT = location.hash; draw(); await show();
}
/* load the page again and draw it */
async function show() { try { if (await load()) draw(); } catch (e) { if (H) page(parts()[0] === 'access' ? 'access' : '', `<div class="o-note r" style="margin-top:16px">${esc(e.message)}</div><button class="btn light" onclick="location.reload()">Try again</button>`); } }
window.addEventListener('hashchange', route);
/* after 5 minutes without a touch it stops asking, so the database can sleep */
let TOUCHED = Date.now(), RESTING = false;
function wake() { TOUCHED = Date.now(); if (!RESTING) return; RESTING = false; $('#resting').hidden = true; show(); }
['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(e => window.addEventListener(e, wake, { passive: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
setInterval(async () => { if (H && H.rest && !document.hidden && Date.now() - TOUCHED > 3e5) { RESTING = true; $('#resting').hidden = false; } if (RESTING || document.hidden || !H || BUSY || $('.sheet') || parts()[0] === 'go' || /INPUT|SELECT/.test((document.activeElement || {}).tagName)) return; try { if (await load() && !$('.sheet')) draw(); } catch {} }, 60000);
async function start() {
  if (parts()[0] === 'code') return route(); try { AUTH = await api('/auth'); document.title = AUTH.name + ' · MegaPOS'; if (!AUTH.signedIn) return vLogin(); H = await api('/home'); } catch (e) { $('#app').innerHTML = `<div class="boot">${esc(e.message)}</div>`; return; }
  AT = ''; if (!location.hash && H.rests.some(r => r.open)) { location.hash = '#/go'; return; } route();
}
const act = (job, said, bad = sheetErr) => once(async () => { const r = await job(); close(); if (said) toast(said); await show(); return r; }, bad);
const linkSheet = (p, t) => { const at = `${location.origin}/o/${OID}#/code/${p.code}`; sheet(`<h3 id="sh-t">${esc(t)}</h3><p>Send this link to ${esc(p.name)}. They choose a password, and from then on sign in with ${esc(p.login)}.</p><div class="o-code"><span>${esc(at)}</span><button class="btn light mini2" onclick="O.copy(${esc(JSON.stringify(at))})">Copy</button></div><p class="muted">It works once, within 24 hours. Anyone who has it can sign in as ${esc(p.name)}, so send it only to them.</p><div class="macts"><button class="btn light" onclick="O.copy(${esc(JSON.stringify(`${H.org.name} on MegaPOS\nOpen this to choose your password: ${at}\nIt works once, within 24 hours.`))})">Copy message</button><button class="btn" onclick="O.close()">Done</button></div>`); };

window.O = {
  close, copy, yes() { const o = ASK; once(o.fn, sheetErr); },
  /* sign-in */
  login() { const login = val('li-login'), password = $('#li-pass').value; if (!login || !password) return loginErr(new Error('Type your phone or email and your password')); once(async () => { await api('/auth/login', 'POST', { login, password }); await start(); }, e => { loginErr(e); const p = $('#li-pass'); if (p) p.select(); }); },
  forgot() { sheet(`<h3 id="sh-t">Forgot password?</h3><p>Ask the person who added you to ${esc(AUTH.name)} for a new link. They make it at Restaurants and access.</p><p>If you are the owner, ask MegaPOS.</p><div class="macts"><button class="btn" onclick="O.close()">Close</button></div>`); },
  code() { const code = val('co-code'); once(async () => { const r = await api('/auth/code', 'POST', { code }); CODE = { ...r, code, ok: 1 }; vCode(); }, loginErr); },
  finish() { once(async () => { await api('/auth/finish', 'POST', { code: CODE.code, password: $('#co-pass').value }); CODE = null; history.replaceState(null, '', location.pathname); H = null; await start(); }, loginErr); },
  me() { const m = H.me; sheet(`<h3 id="sh-t">${esc(m.name)}</h3><p class="muted">${esc([m.title, m.login].filter(Boolean).join(' · '))}</p><div class="ac-menu">${m.support ? '' : '<button class="btn light" onclick="O.pass()">Change my password</button>'}<button class="btn light" onclick="O.${m.support ? 'leave' : 'out'}()">${m.support ? 'Leave' : 'Sign out'}</button></div><div class="macts"><button class="btn" onclick="O.close()">Close</button></div>`); },
  out() { once(async () => { await api('/auth/logout', 'POST'); location.href = location.pathname; }); },
  leave() { once(async () => { await api('/auth/logout', 'POST'); location.href = '/console#/o/' + OID; }); },
  pass() { sheet(form('O.passSave()', 'Change my password') + field('pw-old', 'Current password', 'type="password" autocomplete="current-password" autofocus') + field('pw-new', 'New password', 'type="password" autocomplete="new-password"', 'At least 8 characters. Your other devices are signed out.') + formEnd('Save')); },
  passSave() { once(async () => { await api('/password', 'POST', { current: $('#pw-old').value, password: $('#pw-new').value }); close(); toast('Password changed'); }, sheetErr); },
  /* figures */
  per(k) { PER = k; try { sessionStorage.setItem('mp-org-per', k); } catch {} D.over = null; D.one = null; draw(); show(); },
  find(el) { FIND = el.value; const at = el.selectionStart; draw(); const n = $('#find'); n.focus(); n.setSelectionRange(at, at); },
  open(id) { once(async () => { const r = await api(`/restaurants/${id}/open`, 'POST'); location.href = r.url; }); },
  /* sharing */
  share(id, k) {
    const r = D.access.rests.find(x => x.id === id), v = r.show[k], l = label(k), send = on => () => act(() => api(`/restaurants/${id}/share`, 'POST', { part: k, on }), on && court() ? `${r.owner_name || 'The owner'} is asked in MegaPOS` : null), who = esc(r.owner_name || 'its owner'), go = fn => async () => { BUSY = false; await fn(); };
    if (!court()) return send(v !== 'on')();
    if (v === 'ask') return ask({ t: 'Stop asking for this?', p: `${who} was asked to share <b>${l}</b> of ${esc(r.name)} and has not answered yet.`, y: 'Stop asking', calm: true, fn: go(send(false)) });
    if (v === 'on') return ask({ t: `Turn off ${l} for ${r.name}?`, p: `You stop seeing it at once. To see it again, ${who} has to agree again.`, y: 'Yes, turn off', fn: go(send(false)) });
    ask({ t: `Ask for ${l} of ${r.name}?`, p: `${cap(who)} sees the question when they open MegaPOS. ${k === 'edit' ? 'If they agree, you can open this restaurant and change what they share.' : 'You see it as soon as they agree.'}`, y: 'Ask the owner', calm: true, fn: go(send(true)) });
  },
  /* people */
  person(id) {
    const p = id ? D.access.people.find(x => x.id === id) : { name: '', login: '', title: '', can: ['sales', 'exp'], manage: false, only: null }, R = D.access.rests.filter(r => mine(r.id));
    sheet(form(`O.personSave('${id || ''}')`, id ? 'Change ' + p.name : 'Add person') + field('p-name', 'Name', `maxlength="40" autocomplete="off" value="${esc(p.name)}" autofocus`) + field('p-login', 'Phone or email', `autocomplete="off" autocapitalize="none" value="${esc(p.login)}"`, id ? '' : 'They sign in with this. You get a link to send them.')
      + `<div class="field"><label for="p-title">What they do</label><input id="p-title" maxlength="40" autocomplete="off" value="${esc(p.title)}" oninput="O.marks()"><div class="o-pre">${Object.keys(TITLES).map(t => `<button type="button" class="pill ${t === p.title ? 'on' : ''}" onclick="O.preset(this.textContent)">${t}</button>`).join('')}</div></div>
      <div class="o-lab" id="p-l1">They may see</div><div class="o-grid" role="group" aria-labelledby="p-l1">${H.share.map(([k, l]) => `<label class="o-chk"><input type="checkbox" name="p-can" value="${k}" ${p.can.includes(k) ? 'checked' : ''} ${may(k) ? '' : 'disabled'}><span>${l}<small>${ABOUT[k]}</small></span></label>`).join('')}</div>
      <label class="o-chk"><input type="checkbox" id="p-man" ${p.manage ? 'checked' : ''}><span>Manage people and access<small>Add people and choose what restaurants share</small></span></label>
      ${R.length > 1 ? `<div class="o-lab" style="margin-top:10px" id="p-l2">Restaurants</div><div role="group" aria-labelledby="p-l2"><label class="o-chk"><input type="checkbox" id="p-all" ${p.only ? '' : 'checked'} onchange="O.allRests()"><span>All restaurants<small>Also ones that are added later</small></span></label><div id="p-only" ${p.only ? '' : 'hidden'} class="o-grid" style="padding-left:27px">${R.map(r => `<label class="o-chk"><input type="checkbox" name="p-r" value="${r.id}" ${p.only && p.only.includes(r.id) ? 'checked' : ''}><span>${esc(r.name)}</span></label>`).join('')}</div></div>` : ''}` + formEnd(id ? 'Save' : 'Add person'));
  },
  preset(t) { $('#p-title').value = t; $$('[name=p-can]').forEach(c => { c.checked = TITLES[t].includes(c.value) && !c.disabled; }); O.marks(); }, marks() { $$('.o-pre .pill').forEach(b => b.classList.toggle('on', b.textContent === val('p-title'))); },
  allRests() { $('#p-only').hidden = $('#p-all').checked; },
  personSave(id) {
    const b = { name: val('p-name'), login: val('p-login'), title: val('p-title'), can: $$('[name=p-can]:checked').map(x => x.value), manage: $('#p-man').checked }; if ($('#p-all')) b.only = $('#p-all').checked ? null : $$('[name=p-r]:checked').map(x => x.value);
    if (id) return act(() => api('/people/' + id, 'PATCH', b), 'Saved');
    once(async () => { const r = await api('/people', 'POST', b); close(); await show(); linkSheet(r, r.name + ' is added'); }, sheetErr);
  },
  active(id) { const p = D.access.people.find(x => x.id === id); act(() => api('/people/' + id, 'PATCH', { active: !p.active }), p.active ? `${p.name} is turned off and signed out` : `${p.name} can sign in again`, e => toast(e.message)); },
  link(id) { const p = D.access.people.find(x => x.id === id), go = async () => linkSheet(await api(`/people/${id}/code`, 'POST'), 'Sign-in link'); p.ready ? ask({ t: `New link for ${p.name}?`, p: 'With it they choose a new password. Until they use it, the old password keeps working.', y: 'Make link', calm: true, fn: go }) : once(go); },
  drop(id) { const p = D.access.people.find(x => x.id === id); ask({ t: `Remove ${p.name}?`, p: 'They are signed out at once and can no longer see anything. You can add them again later.', y: 'Yes, remove', n: 'No, keep them', fn: async () => { await api('/people/' + id, 'DELETE', null, true); close(); toast(p.name + ' removed'); await show(); } }); },
  all() { ALL = true; draw(); },
};
start();
