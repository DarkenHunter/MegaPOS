/* MegaPOS — sign-in, and what each person can open.
   The server decides (../access.js); these screens only leave out what it would refuse.
   Also the pages Settings › People and devices, Roles and Activity. */

/* ---------- may I? ---------- */
const can = (...k) => !!(ST && ST.me) && k.some(x => ST.me.perms.includes(x));
const mayTake = o => o ? can(o.takeaway ? 'takeaway' : 'orders.take') : can('orders.take', 'takeaway');
const mayAct = o => mayTake(o) || can('bills.pay');
const initials = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();

/* page → who may open it; the order is also the order in which a first page is chosen */
const POS_PAGES = { tables: () => can('tables.see'), takeaway: () => can('takeaway'), bookings: () => can('book.see'), orders: () => can('tables.see', 'takeaway', 'bills.pay'), kitchen: () => can('kitchen.see'), barista: () => can('cafe.see'), bills: () => can('bills.see') };
const ADMIN_PAGES = { dash: () => can('sales.see') && can('exp.see'), account: () => can('account.see'), expenses: () => can('exp.see'), sales: () => can('sales.see'), menu: () => can('menu.see'), staff: () => can('staff.see'), notifications: () => !!ST && ST.me.how !== 'pin' };
const SET_PAGES = { settings: () => can('settings.edit', 'settings.tables', 'settings.print', 'menu.cats', 'exp.edit'), bookset: () => can('settings.tables') && can('book.see'), people: () => can('access.people'), roles: () => can('access.roles'), activity: () => can('access.activity'), recovery: () => can('access.recovery', 'access.download'), internet: () => can('settings.edit', 'access.people'), organisation: () => ST.me.owner && ((ST.meta || {}).orgs || []).length > 0 };
const firstOf = pages => Object.keys(pages).find(k => pages[k]()) || null;
const pathOf = n => n in POS_PAGES ? '/' + n : n === 'dash' ? '/admin' : '/admin/' + n;
const firstPos = () => firstOf(POS_PAGES), firstAdmin = () => firstOf(ADMIN_PAGES) || firstOf(SET_PAGES);
function mayOpen(name) {
  if (name === 'order') return can('tables.see', 'takeaway', 'bills.see', 'bills.pay');
  if (name === 'booking') return can('book.see');
  const p = POS_PAGES[name] || ADMIN_PAGES[name] || SET_PAGES[name]; return !!p && p();
}
/* tabs of the menu this person can use; Settings opens on the first page they may see */
function myTabs(tabs) {
  return tabs.filter(t => t[1] === '/admin/settings' ? firstOf(SET_PAGES) : mayOpen(t[1] === '/admin' ? 'dash' : t[1].split('/').pop()))
    .map(t => t[1] === '/admin/settings' ? [t[0], pathOf(firstOf(SET_PAGES))] : t);
}
/* a page this person may not open → the nearest one they may */
function allowedPage(name) {
  if (mayOpen(name)) return name;
  if (name in SET_PAGES && firstOf(SET_PAGES)) return firstOf(SET_PAGES);
  return (name in ADMIN_PAGES || name in SET_PAGES ? firstAdmin() || firstPos() : firstPos() || firstAdmin()) || 'none';
}
const vNothing = () => shell('', [], `<div class="head"><h1>Nothing to show yet</h1></div><p class="muted" style="font-size:13px;margin-top:10px">Your role has no access yet. Ask the owner or a manager to turn something on in Settings › Roles.</p>`);

/* what a button needs. A list = any of them; a function gets the order it belongs to and its first argument */
const BY_CAT = x => (o, a, el) => { const row = el.closest('[data-type]'), t = row ? row.dataset.type : /expense/.test(a) ? 'expense' : 'menu'; return t === 'expense' ? can(x === 'add' ? 'exp.add' : 'exp.edit') : can('menu.cats'); };
const NEED = {
  startOrder: 'orders.take', createOrder: 'orders.take', takeaway: 'takeaway', createTK: 'takeaway',
  noteModal: mayTake, qty: mayTake, rmItem: mayTake, send: mayTake, addItem: mayTake,
  guests: mayAct, waiterRm: mayAct, waiterAddOpen: mayAct, waiterAdd: mayAct, tkSave: mayAct, parcelModal: mayAct, parcelApply: mayAct, billModal: mayAct,
  bkAdd: 'book.edit', bkEdit: 'book.edit', bkHere: 'book.edit', bkBack: 'book.edit', bkNoShow: 'book.edit', bkLonger: 'book.edit', bkOk: 'book.edit', bkAuto: 'book.edit', bkCharge: 'book.edit', bkUncharge: 'book.edit', bkCancel: 'book.cancel', bkAdv: 'bills.pay', bkGive: 'book.cancel', bkMany: mayTake,
  payFirst: 'bills.pay', pay: 'bills.pay', pmethod: 'bills.pay',
  billQty: 'orders.changeSent', rmBillItem: 'orders.changeSent', voidOrder: o => can(o && o.paidEarly ? 'bills.delete' : 'orders.cancel'), discType: 'bills.discount', discApply: 'bills.discount',
  printBill: o => !!o || can('bills.reprint'), tabPaid: 'takeaway',
  ready: 'kitchen.ready', baristaReady: 'kitchen.ready', baristaServed: o => can('kitchen.ready') || mayAct(o), served: o => can('kitchen.ready') || mayAct(o), collect: o => can('kitchen.ready') || mayAct(o),
  expModal: 'exp.add', delExpense: 'exp.edit', cashModal: 'cash.edit', delCash: 'cash.edit',
  catSettings: BY_CAT('edit'), catAdd: BY_CAT('add'), catPanel: BY_CAT('add'), catColor: BY_CAT('edit'), catDelete: BY_CAT('edit'),
  itemModal: (o, a) => a ? can('menu.edit', 'menu.price', 'menu.delete') : can('menu.edit'), toggleItem: 'menu.edit', delItem: 'menu.delete', saveItem: ['menu.edit', 'menu.price'],
  rollSet: 'settings.print', billStyleSet: 'settings.print', kotStyleSet: 'settings.print', kotSendSet: 'settings.print', kotModeSet: 'settings.print', saveSettings: 'settings.edit',
  floorAdd: 'settings.tables', floorDelete: 'settings.tables', floorRename: 'settings.tables', tableAdd: 'settings.tables', tableEdit: 'settings.tables',
  demo: () => ST.me.owner, backupNow: 'access.recovery', backupRestore: 'access.recovery', trashRestore: 'access.recovery',
  slEditEmp: (o, a) => a ? can('staff.edit', 'staff.pay') : can('staff.edit'), slToggleEmp: 'staff.edit', slRules: 'staff.pay', slBatchPay: 'staff.pay', slPayOne: 'staff.pay', slAdjust: 'staff.pay', slAdjustFor: 'staff.pay', slPayslip: 'staff.pay', slPayslipById: 'staff.pay',
  slCopyWeek: 'staff.schedule', slEditShift: 'staff.schedule', slPresetsModal: 'staff.schedule', slNewLeave: 'staff.schedule', slDecide: 'staff.schedule', slPunch: 'staff.attendance', slPunchChooser: 'staff.attendance', slFix: 'staff.attendance',
  slGo: (o, a) => a !== 'payroll' || can('staff.pay'),
  go: (o, a) => { const s = String(a).split('/').filter(Boolean); return s[0] === 't' ? mayOpen('order') : s[0] === 'b' ? mayOpen('booking') : s[0] === 'admin' ? !!firstAdmin() : !(s[0] in POS_PAGES) || mayOpen(s[0]) || s[0] === 'tables'; },
};
/* after a screen is drawn: buttons this person cannot use go away; boxes and switches are greyed out */
function gate(root) {
  if (!root || !ST || !ST.me || ST.me.full) return;
  root.querySelectorAll('[onclick],[onchange]').forEach(el => {
    const code = el.getAttribute('onclick') || el.getAttribute('onchange');
    const stop = [...code.matchAll(/\bA(?:_modals)?\.(\w+)\(([^)]*)/g)].some(([, fn, args]) => {
      const n = NEED[fn]; if (!n) return false;
      if (typeof n !== 'function') return !can(...[].concat(n));
      const a = ((args.match(/'([^']*)'/) || [])[1]) || '', id = (code.match(/'(o_[\w-]+)'/) || [])[1];
      return !n(ST.orders.find(o => o.id === id) || null, a, el);
    });
    if (!stop) return;
    if (el.matches('input,select,textarea,.sw,.tc,.tchip,.seg2 button,.seg3 button,.catcol,.sl-cellbtn')) el.disabled = true; else el.remove();
  });
  if (!can('access.download')) root.querySelectorAll('a[href*="download=1"]').forEach(a => a.remove());
}
/* Edit item: someone may change only prices, or everything but prices */
function gateItem(isNew) {
  if (ST.me.owner || isNew) return;
  const price = $$('#m-price, #m-pf'), rest = $$('#modal-root .sheet input, #modal-root .sheet select, #modal-root .sheet textarea').filter(x => !price.includes(x));
  if (!can('menu.price')) price.forEach(x => { x.disabled = true; x.title = 'Your role cannot change prices'; });
  if (!can('menu.edit')) { rest.forEach(x => { x.disabled = true; }); $$('#modal-root .sheet .mini, #cat-new-btn').forEach(x => x.remove()); }
}

/* ---------- top right: who is signed in ---------- */
const LOCK = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const userButtons = () => `${ST.me.how === 'pin' ? `<button class="circ" title="Lock" aria-label="Lock this screen" onclick="A.signOut()">${LOCK}</button>` : ''}<button class="ava" title="${esc(ST.me.name)}, ${esc(ST.me.role)}" aria-label="${esc(ST.me.name)}: my account" onclick="A.userMenu()">${esc(initials(ST.me.name))}</button>`;

/* ---------- above the menu: MegaPOS is inside, or the subscription needs attention ---------- */
const longDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
function topBars() {
  const s = ST.meta.sub || {}, boss = ST.me.owner || can('settings.edit');
  const sup = ST.meta.support ? `<div class="supbar" role="status"><div><b>You are inside ${esc(ST.settings.name)} as MegaPOS</b><span>Everything you change here is live, and is noted for the restaurant.</span></div><button class="btn" onclick="A.leave()">Leave</button></div>` : '';
  const f = ST.meta.from, org = f ? `<div class="orgbar" role="status"><span>You opened <b>${esc(ST.settings.name)}</b> from ${esc(f.name)}</span><button class="btn" onclick="A.leave()">Switch</button></div>` : '';
  const asks = ST.me.how === 'support' || !SET_PAGES.organisation() ? '' : ST.meta.orgs.map(o => [o, asked(o)]).filter(x => x[1].length).map(([o, l]) => `<div class="subbar ask" role="status"><b>${esc(o.name)} asks for: ${esc(l.map(k => SHARED[k][0].toLowerCase()).join(', '))}.</b> <button class="lnk" onclick="A.go('/admin/organisation')">Answer</button></div>`).join('');
  const sub = s.state === 'due' && boss ? `<div class="subbar" role="status"><b>MegaPOS payment is due.</b> It was paid until ${longDay(s.until)}. Please pay before ${longDay(s.stop)}: from that day new orders stop. Nothing is deleted.</div>`
    : s.block ? `<div class="subbar stop" role="alert"><b>${s.state === 'paused' ? 'MegaPOS is paused for this restaurant.' : 'The MegaPOS subscription has ended.'}</b> New orders are off. You can still take payment for open bills, and see and download everything. ${boss ? 'Contact MegaPOS to continue.' : 'Please tell the owner.'}</div>` : '';
  return sup + org + sub + asks + linkBars();
}
/* several restaurants share this address and none was named */
function drawChoose() {
  $('#app').innerHTML = `<div class="au"><form class="au-box" onsubmit="event.preventDefault();A.openRest()"><div class="au-mark">${LOGO}<b>MegaPOS</b></div><h1>Open your restaurant</h1>
    ${auField('au-rest', 'Name in your MegaPOS address', 'autocapitalize="none" spellcheck="false" placeholder="for example choros-gulshan"', 'You got this address from MegaPOS. It ends in /r/ and the name.')}<button class="btn au-go">Open</button></form></div>`; $('#au-rest').focus();
}

/* ---------- sign-in screens ---------- */
let AUTH = null, AUTHV = '', WHO = null, PIN = '', AUTHBUSY = false, PINTEXT = '';
async function showAuth() {
  AUTH = await api('/api/auth'); const l = AUTH.link || {}; if (l.need) { drawConnect(); return false; } if (l.first && !l.ended) { drawFirst(l); return false; } if (AUTH.me) return true;
  AUTHV = AUTH.setup ? 'setup' : AUTH.device && AUTH.people.length ? 'pin' : 'login'; WHO = null; PIN = ''; drawAuth();
  return false;
}
const restMark = () => `<div class="au-mark">${AUTH.logo ? `<img src="${esc(AUTH.logo)}" alt="">` : LOGO}<b>${esc(AUTH.name)}</b>${AUTHV === 'pin' && AUTH.device ? `<span class="muted">${esc(AUTH.device.name)}</span>` : ''}</div>`;
/* an eye on every password box (not on 4-digit PINs); a new password is typed twice */
const pwEye = id => `<button type="button" class="eye" title="Show password" aria-label="Show password" onclick="A.pwToggle('${id}',this)">👁</button>`;
const auField = (id, label, attrs, hint) => { const pw = attrs.includes('type="password"') && !attrs.includes('inputmode="numeric"'); return `<div class="field"><label for="${id}">${label}</label>${pw ? `<div class="pwrap"><input id="${id}" ${attrs}>${pwEye(id)}</div>` : `<input id="${id}" ${attrs}>`}${hint ? `<small>${hint}</small>` : ''}</div>`; };
const pwMatch = (a, b, err) => { const x = $('#' + a), y = $('#' + b), e = $(err); if (!x || !y || !e) return; const bad = y.value && x.value !== y.value; if (bad || e.textContent === 'Passwords do not match') formErr(err, bad ? 'Passwords do not match' : ''); };
function drawAuth() {
  const err = '<div class="au-err" id="au-err" role="alert" hidden></div>';
  if (AUTHV === 'pin') {
    const p = AUTH.people.find(x => x.id === WHO);
    $('#app').innerHTML = `<div class="au"><div class="au-pin"><div>${restMark()}<h1>Who is working?</h1>
      <div class="au-people">${AUTH.people.map(x => `<button class="au-person ${x.id === WHO ? 'on' : ''}" aria-pressed="${x.id === WHO}" onclick="A.pinWho('${x.id}')"><span class="ava">${esc(initials(x.name))}</span><span>${esc(x.name)}<small>${esc(x.role)}</small></span></button>`).join('')}</div>
      <button class="lnk au-more" onclick="A.authView('login')">Sign in with a password</button></div>
      <div class="au-pad" id="au-pad"><div class="au-for">${p ? 'PIN for ' + esc(p.name) : 'Choose your name first'}</div><div class="au-dots" id="au-dots" aria-hidden="true">${[0, 1, 2, 3].map(i => `<i class="${PIN.length > i ? 'f' : ''}"></i>`).join('')}</div>
      <div class="au-err" id="au-err" role="alert" ${PINTEXT ? '' : 'hidden'}>${esc(PINTEXT)}</div>
      <div class="au-keys">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Delete'].map(k => `<button class="${k.length > 1 ? 't' : ''}" ${p ? '' : 'disabled'} onclick="A.pinKey('${k}')">${k}</button>`).join('')}</div></div></div></div>`;
    return;
  }
  if (AUTHV === 'login') {
    $('#app').innerHTML = `<div class="au"><form class="au-box" onsubmit="event.preventDefault();A.signIn()">${restMark()}<h1>Sign in</h1>
      ${auField('au-login', 'Phone or email', 'autocomplete="username" autocapitalize="none"')}${auField('au-pass', 'Password', 'type="password" autocomplete="current-password"')}${err}
      <button class="btn au-go" id="au-go">Sign in</button>
      <div class="au-links"><button type="button" class="lnk" onclick="A.forgot()">Forgot password?</button>${AUTH.device && AUTH.people.length ? '<button type="button" class="lnk" onclick="A.authView(\'pin\')">Use a staff PIN</button>' : ''}</div></form></div>`;
    $('#au-login').focus(); return;
  }
  const first = AUTH.setup, code = !(first && AUTH.here);
  $('#app').innerHTML = `<div class="au"><form class="au-box" onsubmit="event.preventDefault();A.setup()">${restMark()}<h1>${first ? 'Set up the owner of ' + esc(AUTH.name) : 'New owner password'}</h1>
    <p class="muted">${first ? 'The owner can do everything and adds the other people. Only do this if this is your restaurant.' : 'Type the one-time code, the phone or email you sign in with, and a new password.'}</p>
    ${code ? auField('au-code', 'Setup code', 'autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"', first && !AUTH.cloud ? 'Or open MegaPOS on the computer it runs on: no code is needed there.' : `You get this code from MegaPOS. It only works for ${esc(AUTH.name)}, once, within 24 hours.`) : ''}
    ${first ? auField('au-name', 'Your name', 'autocomplete="name" maxlength="40"') : ''}${auField('au-login', 'Phone or email', 'autocomplete="username" autocapitalize="none"')}${auField('au-pass', first ? 'Password' : 'New password', 'type="password" autocomplete="new-password" oninput="pwMatch(\'au-pass\',\'au-pass2\',\'#au-err\')"', 'At least 8 characters.')}${auField('au-pass2', 'Confirm password', 'type="password" autocomplete="new-password" oninput="pwMatch(\'au-pass\',\'au-pass2\',\'#au-err\')"')}${err}
    <button class="btn au-go" id="au-go">${first ? 'Create owner and sign in' : 'Save and sign in'}</button>${first ? '' : '<div class="au-links"><button type="button" class="lnk" onclick="A.authView(\'login\')">Back to sign in</button></div>'}</form></div>`;
  $('#au-box input, .au-box input').focus();
}
const authErr = m => { const e = $('#au-err'); if (e) { e.textContent = m; e.hidden = !m; } };
async function authSend(path, body, bad) {
  if (AUTHBUSY) return; AUTHBUSY = true; authErr(''); const b = $('#au-go'); if (b) b.disabled = true;
  try { await api(path, { method: 'POST', body: JSON.stringify(body) }); AUTHV = ''; await enter(); } catch (e) { if (b) b.disabled = false; bad ? bad(e.message) : authErr(e.message); } finally { AUTHBUSY = false; }
}
/* signed in: load the app and open the first page this person may see */
async function enter() { ST = await api('/api/state'); $('#offline').hidden = true; await route().catch(e => toast('⚠ ' + e.message)); }
document.addEventListener('keydown', e => {
  if (AUTHV !== 'pin' || !WHO || ST || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = /^\d$/.test(e.key) ? e.key : e.key === 'Backspace' ? 'Delete' : e.key === 'Escape' ? 'Clear' : null;
  if (k) { e.preventDefault(); A.pinKey(k); }
});

/* ---------- Settings › People and devices ---------- */
let ACS = null, ROLEID = null, LOG = null, LOGPART = '', LOGBUSY = false;
async function loadAccess() { ACS = await api('/api/access'); }
const when = t => { if (!t) return 'never'; const d = new Date(t), day = x => new Date(x).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }), hm = d.toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' }); return day(t) === day(Date.now()) ? 'today, ' + hm : day(t) === day(Date.now() - 864e5) ? 'yesterday, ' + hm : fmtWhen(t); };
const swBtn = (on, js, label, off) => `<button type="button" class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${off ? 'disabled' : ''} onclick="${js}"><i></i></button>`;
const BIN = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
const setPage = (on, body, acts) => shell('Settings', ADMIN_TABS, `${setHead(on, acts)}${body || '<div class="boot" style="height:300px"><div class="spin"></div></div>'}`, true);
function vPeople() {
  if (!ACS || !ACS.people) return setPage('people');
  const rows = ACS.people.map(p => {
    const r = ACS.roles.find(x => x.id === p.role) || { name: '?' }, how = p.pw && p.pin ? 'Password and PIN' : p.pw ? 'Password' : p.pin ? 'PIN' : 'No sign-in yet';
    return `<div class="ac-row ${p.on ? '' : 'off'}"><span class="ava">${esc(initials(p.name))}</span><div class="ac-main"><b>${esc(p.name)}${p.self ? ' <span class="ac-tag">You</span>' : ''}</b><small>${how} · ${p.on ? 'Last active ' + esc(when(p.lastAt)) : 'Turned off'}</small></div>
      <div class="ac-do">${p.self || !p.can ? `<span class="ac-tag">${esc(r.name)}</span>` : `<select class="ac-sel" aria-label="Role of ${esc(p.name)}" onchange="A.personRole('${p.id}',this)">${ACS.roles.filter(x => x.can || x.id === p.role).filter(x => x.id !== 'owner' || p.role === 'owner' || p.pw).map(x => `<option value="${x.id}" ${x.id === p.role ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`}
      ${swBtn(p.on, `A.personOn('${p.id}')`, p.name + ' can sign in', p.self || !p.can)}<button class="btn light mini2" ${p.can ? '' : 'disabled'} aria-label="Edit ${esc(p.name)}" onclick="A.personEdit('${p.id}')">Edit</button><button class="ac-del" ${p.self || !p.can ? 'disabled' : ''} title="Delete" aria-label="Delete ${esc(p.name)}" onclick="A.personDelete('${p.id}')">${BIN}</button></div></div>`;
  }).join('');
  const here = ACS.devices.some(d => d.here);
  return setPage('people', `<div class="dgrid setgrid ac-grid">
    <section class="card" id="ac-people"><div class="ch">People<span class="fcount">${ACS.people.length}</span></div><div class="muted recsub">Turning someone off signs them out everywhere. Their past orders keep their name.</div>${rows}</section>
    <section class="card" id="ac-devices"><div class="ch">Devices<span class="fcount">${ACS.devices.length}</span></div><div class="muted recsub">Staff PINs only work on tablets and computers you connected here.</div>
      ${ACS.devices.map(d => `<div class="ac-row"><div class="ac-main"><b>${esc(d.name)}${d.here ? ' <span class="ac-tag g">This device</span>' : ''}</b><small>Last used ${esc(when(d.lastAt))}</small></div><button class="btn light mini2" aria-label="Disconnect ${esc(d.name)}" onclick="A.deviceOff('${d.id}')">Disconnect</button></div>`).join('') || '<div class="empty">No connected devices yet.</div>'}
      ${here ? '' : '<button class="btn light" style="margin-top:12px" onclick="A.deviceConnect()">Connect this device</button>'}</section></div>`, '<button class="btn" onclick="A.personEdit()">Add person</button>');
}
function personForm(p) {
  const pick = ACS.roles.filter(r => r.can), role = p ? p.role : (pick.find(r => r.id === 'waiter') || pick[0] || {}).id, how = p ? (p.pw || p.role === 'owner' ? 'pw' : 'pin') : 'pin';
  modal(`<form onsubmit="event.preventDefault();A.personSave('${p ? p.id : ''}')"><h3>${p ? esc(p.name) : 'Add person'}</h3>
    <div class="field"><label for="p-name">Name</label><input id="p-name" maxlength="40" autocomplete="off" value="${p ? esc(p.name) : ''}"></div>
    <div class="field"><label for="p-role">Role</label>${p && p.self ? `<input value="${esc((ACS.roles.find(r => r.id === p.role) || {}).name || '')}" disabled><input type="hidden" id="p-role" value="${p.role}">` : `<select id="p-role" onchange="A.personHow()">${pick.map(r => `<option value="${r.id}" ${r.id === role ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`}</div>
    ${p && p.self ? '<p class="muted" style="font-size:12px;line-height:18px">Change your own password or PIN from your initials at the top right.</p>' : ''}
    <div class="field" ${p && p.self ? 'hidden' : ''}><label>Signs in with</label><div class="seg2" id="p-how" data-how="${how}"><button type="button" class="${how === 'pin' ? 'on' : ''}" onclick="A.personHow('pin')">PIN</button><button type="button" class="${how === 'pw' ? 'on' : ''}" onclick="A.personHow('pw')">Password</button></div></div>
    <div id="p-pin-box" ${how === 'pin' && !(p && p.self) ? '' : 'hidden'}>${auField('p-pin', p && p.pin ? 'New PIN (leave empty to keep the old one)' : '4-digit PIN', 'inputmode="numeric" maxlength="4" autocomplete="off"', 'Works only on connected devices.')}</div>
    <div id="p-pw-box" ${how === 'pw' || (p && p.self) ? '' : 'hidden'}>${auField('p-login', 'Phone or email', `autocomplete="off" autocapitalize="none" value="${p ? esc(p.login) : ''}"`)}${p && p.self ? '' : auField('p-pass', p && p.pw ? 'New password (leave empty to keep the old one)' : 'Password', `type="password" autocomplete="new-password" oninput="pwMatch('p-pass','p-pass2','#p-err')"`, 'At least 8 characters. Works on any device.') + auField('p-pass2', 'Confirm password', `type="password" autocomplete="new-password" oninput="pwMatch('p-pass','p-pass2','#p-err')"`)}</div>
    <div class="au-err" id="p-err" role="alert" hidden></div>
    <div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">${p ? 'Save' : 'Add person'}</button></div></form>`);
  if (!p) $('#p-name').focus();
}
const formErr = (id, m) => { const e = $(id); if (e) { e.textContent = m; e.hidden = !m; } };
const put = (url, method, body, more) => api(url, { method, body: body && JSON.stringify(body), ...more });
/* every change on these pages: send, load the page again, say what happened */
async function acsDo(job, said) { try { await job(); if (said) toast(said); } catch (e) { toast('⚠ ' + e.message); } await loadAccess().catch(() => {}); await refresh(true); }

/* ---------- Settings › Roles ---------- */
const discText = n => n >= 100 ? 'No limit' : n + '%';
function vRoles() {
  if (!ACS) return setPage('roles');
  const R = ACS.roles.find(r => r.id === ROLEID) || ACS.roles.find(r => r.can && !r.own && r.id !== 'owner') || ACS.roles[0]; ROLEID = R.id;
  const lock = R.id === 'owner' ? 'The owner always has full access, so the restaurant can never be locked out.' : R.own ? 'This is your own role, so someone else has to change it.' : !R.can ? 'This role has more access than you have, so you cannot change it.' : '';
  const has = k => R.perms.includes(k), all = ACS.groups.flatMap(g => g[1]).length, steps = [...new Set([5, 10, 15, 20, 30, 50, 100, R.discMax])].sort((a, b) => a - b);
  return setPage('roles', `<div class="ac-roles"><div class="card ac-rlist" role="group" aria-label="Roles">${ACS.roles.map(r => `<button class="${r === R ? 'on' : ''}" aria-pressed="${r === R}" onclick="A.roleOpen('${r.id}')"><span>${esc(r.name)}</span><small>${r.people} ${r.people === 1 ? 'person' : 'people'}</small></button>`).join('')}</div>
    <div class="card" id="ac-role"><div class="ac-rhead"><h2>${esc(R.name)}</h2><div class="fl"><button class="btn light mini2" onclick="A.roleForm('copy')">Copy</button>${lock ? '' : `<button class="btn light mini2" onclick="A.roleForm('name')">Rename</button><button class="btn light mini2" style="color:#C8341A" onclick="A.roleDelete()">Delete</button>`}</div></div>
    <p class="muted recsub">${lock || `Can do ${R.perms.length} of ${all} things. Changes apply at the next tap.`}</p>
    <div class="ac-groups">${ACS.groups.map(([g, list], i) => { const on = list.every(x => has(x[0])); return `<section><div class="ac-gh"><b>${esc(g)}</b>${lock ? '' : `<button class="lnk" aria-label="${on ? 'Turn off' : 'Turn on'} everything in ${esc(g)}" onclick="A.roleGroup(${i})">${on ? 'Turn all off' : 'Turn all on'}</button>`}</div>
      ${list.map(([k, l]) => `<div class="ac-perm"><span>${esc(l)}</span>${swBtn(has(k), `A.rolePerm('${k}')`, R.name + ': ' + l, !!lock)}</div>${k === 'bills.discount' && has(k) && R.id !== 'owner' ? `<div class="ac-perm sub"><label for="ac-max">Largest discount allowed</label><select id="ac-max" class="ac-sel" ${lock ? 'disabled' : ''} onchange="A.roleMax(this.value)">${steps.map(n => `<option value="${n}" ${n === R.discMax ? 'selected' : ''}>${discText(n)}</option>`).join('')}</select></div>` : ''}`).join('')}</section>`; }).join('')}</div></div></div>`, '<button class="btn" onclick="A.roleForm(\'new\')">Add role</button>');
}
const curRole = () => ACS.roles.find(r => r.id === ROLEID);
/* turning something on also turns on seeing it; turning off "See…" turns off what depends on it */
function withPerm(list, k, on) {
  const s = new Set(list); if (on) { s.add(k); if (ACS.see[k]) s.add(ACS.see[k]); } else { s.delete(k); Object.entries(ACS.see).forEach(([a, b]) => { if (b === k) s.delete(a); }); }
  return [...s];
}
async function savePerms(perms) { const R = curRole(); R.perms = perms; render(); await acsDo(() => put('/api/roles/' + R.id, 'PATCH', { perms })); }

/* ---------- Settings › Organisation: what a food court or the head office may see ---------- */
const SHARED = { sales: ['Sales', 'Sales, orders, best sellers and how customers paid'], bills: ['Bills', 'Every bill with its dishes. No customer names or phone numbers'], exp: ['Expenses', 'Every expense and the totals'], menu: ['Menu', 'Dishes and prices'], pay: ['Staff pay', 'Names and salaries of your staff'], edit: ['Can edit', 'Open your restaurant and change the parts that are turned on here'] };
const asked = o => Object.keys(SHARED).filter(k => o.show[k] === 'ask');
function vOrganisation() {
  const own = ST.me.how !== 'support' && ST.meta.cloud;
  return setPage('organisation', ST.meta.orgs.map(o => {
    const fc = o.kind === 'foodcourt', may = own && fc;
    const why = !fc ? `This restaurant is a branch. What ${esc(o.name)} sees is decided there, for all branches.` : !ST.meta.cloud ? 'To answer or change this, open MegaPOS online with your own password.' : !own ? 'Only the owner of the restaurant can change this.' : 'You decide what they may see. You can take anything back at any time.';
    return `<section class="card og"><div class="ch">${esc(o.name)}<span class="ac-tag">${fc ? 'Food court' : 'Branches'}</span></div><p class="muted recsub">${why}</p>${Object.entries(SHARED).map(([k, [l, about]]) => { const v = o.show[k], js = (on, no) => `A.orgAnswer('${o.id}','${k}',${on}${no ? ',true' : ''})`;
      return `<div class="ac-row ${v === 'ask' ? 'asks' : ''}"><div class="ac-main"><b>${l}${v === 'ask' ? ' <span class="ac-tag sup">They ask for this</span>' : ''}</b><small>${about}</small></div>${v === 'ask' && may ? `<div class="fl"><button class="btn light mini2" aria-label="No: ${l}" onclick="${js(false, true)}">No</button><button class="btn mini2" aria-label="Agree: ${l}" onclick="${js(true)}">Agree</button></div>` : may ? swBtn(v === 'on', js(v !== 'on'), `${o.name} may see: ${l}`) : `<span class="ac-tag ${v === 'on' ? 'g' : ''}">${v === 'on' ? 'On' : v === 'ask' ? 'Waiting' : 'Off'}</span>`}</div>`; }).join('')}</section>`;
  }).join(''));
}

/* ---------- Settings › Activity ---------- */
async function loadLog(more) {
  const q = new URLSearchParams(); if (LOGPART) q.set('part', LOGPART); if (more && LOG && LOG.rows.length) q.set('before', LOG.rows[LOG.rows.length - 1].at);
  const part = LOGPART, d = await api('/api/activity?' + q); if (part !== LOGPART) return;
  LOG = more && LOG ? { rows: [...LOG.rows, ...d.rows], more: d.more } : d;
}
function vActivity() {
  const head = `<div class="fl ac-parts" role="group" aria-label="Show">${[['', 'Everything'], ['money', 'Money'], ['deleted', 'Deleted'], ['settings', 'Settings and access'], ['daily', 'Orders and sign-ins'], ...(ST.meta.cloud ? [['support', 'MegaPOS support']] : []), ...((ST.meta.orgs || []).length ? [['org', 'Organisation']] : [])].map(([k, l]) => `<button class="pill ${LOGPART === k ? 'on' : ''}" aria-pressed="${LOGPART === k}" onclick="A.logPart('${k}')">${l}</button>`).join('')}</div>`;
  if (!LOG) return setPage('activity', head + '<div class="boot" style="height:260px"><div class="spin"></div></div>');
  const days = []; LOG.rows.forEach(a => { const d = new Date(a.at).toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric', month: 'long' }); if (!days.length || days[days.length - 1][0] !== d) days.push([d, []]); days[days.length - 1][1].push(a); });
  const today = new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', weekday: 'long', day: 'numeric', month: 'long' });
  return setPage('activity', head + (days.map(([d, l]) => `<section class="card ac-day"><h2>${d === today ? 'Today' : d}</h2>${l.map(a => `<div class="ac-row"><time>${new Date(a.at).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' })}</time><div class="ac-main"><b>${esc(a.text)}</b><small>${esc(a.who)}${a.role ? ', ' + esc(a.role) : ''}${a.from != null ? ` · from ${esc(a.from)} to ${esc(a.to)}` : ''}</small></div>${a.sup ? '<span class="ac-tag sup">MegaPOS</span>' : a.org ? '<span class="ac-tag org">Organisation</span>' : ''}${a.back ? `<button class="btn light mini2" aria-label="Restore: ${esc(a.text)}" onclick="A.logRestore('${a.trash}')">Restore</button>` : ''}</div>`).join('')}</section>`).join('') || `<div class="card"><div class="empty">${LOGPART === 'support' ? 'MegaPOS has not changed anything in the last 120 days.' : LOGPART === 'org' ? 'Your organisation has not changed anything in the last 120 days.' : 'Nothing here yet.'}</div></div>`)
    + (LOG.more ? '<button class="btn light" style="margin-top:12px" onclick="A.logMore()">Show older</button>' : '') + '<p class="muted" style="font-size:12px;margin-top:12px">Orders, sign-ins and clock times are kept for 7 days, everything else for 120 days.</p>');
}

Object.assign(window.A, {
  /* the eye: show or hide what was typed */
  pwToggle(id, btn) { const i = $('#' + id); if (!i) return; i.type = i.type === 'password' ? 'text' : 'password'; const on = i.type === 'text'; btn.style.color = on ? '#744CFF' : ''; btn.title = on ? 'Hide password' : 'Show password'; btn.setAttribute('aria-label', btn.title); },
  /* sign-in */
  authView(v) { AUTHV = v; PIN = ''; PINTEXT = ''; WHO = null; drawAuth(); },
  signIn() { const login = $('#au-login').value.trim(), password = $('#au-pass').value; if (!login || !password) return authErr('Type your phone or email and your password'); authSend('/api/auth/login', { login, password }, m => { authErr(m); $('#au-pass').select(); }); },
  setup() { const v = id => ($(id) || {}).value || ''; if (v('#au-pass') !== v('#au-pass2')) return authErr('Passwords do not match'); authSend('/api/auth/setup', { code: v('#au-code'), name: v('#au-name'), login: v('#au-login'), password: v('#au-pass') }); },
  forgot() {
    modal(`<h3>Forgot password?</h3><p class="ac-help"><b>Staff and managers:</b> the owner can set a new one in Settings › People and devices.</p><p class="ac-help"><b>Owner:</b> ask MegaPOS for a one-time code, then use the button below.</p>
      <div class="macts"><button class="btn light" onclick="A.close();A.authView('setup')">I have a setup code</button><button class="btn" onclick="A.close()">Close</button></div>`);
  },
  pinWho(id) { WHO = id; PIN = ''; PINTEXT = ''; drawAuth(); const pad = $('#au-pad'); if (innerWidth < 760 && pad) pad.scrollIntoView({ block: 'center' }); },
  pinKey(k) {
    if (!WHO || AUTHBUSY) return; PINTEXT = '';
    PIN = k === 'Clear' ? '' : k === 'Delete' ? PIN.slice(0, -1) : (PIN + k).slice(0, 4); drawAuth();
    if (PIN.length === 4) authSend('/api/auth/pin', { person: WHO, pin: PIN }, m => { PIN = ''; PINTEXT = m; drawAuth(); });
  },
  openRest() { const t = $('#au-rest').value.trim().toLowerCase(), way = /\/o\//.test(t) ? '/o/' : '/r/', v = t.replace(/^.*\/[or]\//, '').replace(/#.*$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); if (v) location.href = way + v; },
  async leave() { try { await api('/api/auth/leave', { method: 'POST' }); } catch {} location.href = ST && ST.meta.from ? `/o/${ST.meta.from.id}#/go` : '/console#/r' + BASE.slice(2); },
  async signOut() { try { await api('/api/auth/logout', { method: 'POST' }); } catch {} location.hash = ''; location.reload(); },
  /* my account */
  userMenu() {
    const m = ST.me, pin = m.how === 'pin', org = ST.meta.from, visit = m.how === 'support' || org;
    modal(`<h3>${esc(m.name)}</h3><p class="muted" style="font-size:12.5px;margin-top:-8px">${esc(m.role)} · ${org ? 'opened from ' + esc(org.name) : visit ? 'opened from the console' : `signed in with a ${pin ? 'PIN' : 'password'}`}${m.device ? ' on ' + esc(m.device.name) : ''}</p>
      <div class="ac-menu">${visit ? '' : `<button class="btn light" onclick="A.ownForm('${pin ? 'pin' : 'password'}')">Change my ${pin ? 'PIN' : 'password'}</button>`}<button class="btn light" onclick="A.${visit ? 'leave' : 'signOut'}()">${org ? 'Back to ' + esc(org.name) : visit ? 'Leave this restaurant' : pin ? 'Lock this screen' : 'Sign out'}</button></div>
      <div class="macts"><button class="btn" onclick="A.close()">Close</button></div>`);
  },
  ownForm(kind) {
    const pin = kind === 'pin', a = pin ? 'type="password" inputmode="numeric" maxlength="4"' : 'type="password"', live = pin ? '' : ` oninput="pwMatch('own-new','own-new2','#own-err')"`;
    modal(`<form onsubmit="event.preventDefault();A.ownSave('${kind}')"><h3>Change my ${pin ? 'PIN' : 'password'}</h3>${auField('own-old', pin ? 'Current PIN' : 'Current password', a + ' autocomplete="current-password"')}${auField('own-new', pin ? 'New PIN' : 'New password', a + ' autocomplete="new-password"' + live, pin ? '4 digits.' : 'At least 8 characters. Your other devices are signed out.')}${pin ? '' : auField('own-new2', 'Confirm new password', 'type="password" autocomplete="new-password"' + live)}
      <div class="au-err" id="own-err" role="alert" hidden></div><div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Save</button></div></form>`); $('#own-old').focus();
  },
  async ownSave(kind) { if (kind !== 'pin' && $('#own-new').value !== $('#own-new2').value) return formErr('#own-err', 'Passwords do not match'); try { await put('/api/auth/password', 'POST', { current: $('#own-old').value, [kind]: $('#own-new').value }); closeModalFn(); toast(kind === 'pin' ? 'PIN changed ✓' : 'Password changed ✓'); } catch (e) { formErr('#own-err', e.message); } },
  /* people */
  personEdit(id) { personForm(id ? ACS.people.find(p => p.id === id) : null); },
  personHow(h) {
    const box = $('#p-how'), owner = $('#p-role').value === 'owner'; if (h) box.dataset.how = h; if (owner) box.dataset.how = 'pw';
    const how = box.dataset.how; [...box.children].forEach((b, i) => { b.classList.toggle('on', (i ? 'pw' : 'pin') === how); b.disabled = owner && !i; });
    $('#p-pin-box').hidden = how !== 'pin'; $('#p-pw-box').hidden = how !== 'pw';
  },
  async personSave(id) {
    const p = id && ACS.people.find(x => x.id === id), how = $('#p-how').dataset.how, v = x => ($(x) || {}).value || '', body = { name: v('#p-name') };
    if (!p || !p.self) body.role = v('#p-role');
    if (p && p.self) { if (v('#p-login').trim() && v('#p-login') !== p.login) body.login = v('#p-login'); }
    else if (how === 'pw') { if (v('#p-pass') !== v('#p-pass2')) return formErr('#p-err', 'Passwords do not match'); if (!p || v('#p-login') !== p.login) body.login = v('#p-login'); if (v('#p-pass')) body.password = v('#p-pass'); if (!body.login && !(p && p.login)) return formErr('#p-err', 'Type a phone number or an email address'); if (!body.password && !(p && p.pw)) return formErr('#p-err', 'Type a password'); }
    else { if (v('#p-pin')) body.pin = v('#p-pin'); else if (!p || !p.pin) return formErr('#p-err', 'Type a 4-digit PIN'); }
    try { await put(p ? '/api/people/' + id : '/api/people', p ? 'PATCH' : 'POST', body); } catch (e) { return formErr('#p-err', e.message); }
    closeModalFn(); toast(p ? 'Saved ✓' : body.name.trim() + ' added ✓'); await loadAccess(); await refresh(true);
  },
  personRole(id, el) { const p = ACS.people.find(x => x.id === id), role = el.value; acsDo(() => put('/api/people/' + id, 'PATCH', { role }), `${p.name} is now ${(ACS.roles.find(r => r.id === role) || {}).name} ✓`); el.blur(); },
  async personOn(id) {
    const p = ACS.people.find(x => x.id === id);
    if (!p.on && !p.pw && !p.pin) { toast('Give a new PIN or password first, then turn on'); return personForm(p); }
    acsDo(() => put('/api/people/' + id, 'PATCH', { on: !p.on }), p.on ? `${p.name} is turned off and signed out` : `${p.name} can sign in again ✓`);
  },
  personDelete(id) {
    const p = ACS.people.find(x => x.id === id);
    ask({ t: `Delete ${p.name}?`, p: 'They are signed out everywhere and cannot sign in again. Their past orders keep their name. If you restore them later, they need a new PIN or password.', fn: () => acsDo(() => api('/api/people/' + id, DEL), p.name + ' deleted') });
  },
  deviceConnect() {
    modal(`<form onsubmit="event.preventDefault();A.deviceSave()"><h3>Connect this device</h3>${auField('d-name', 'Name', 'maxlength="40" placeholder="e.g. Front tablet"', 'Staff can then sign in here with their PIN.')}<div class="au-err" id="d-err" role="alert" hidden></div>
      <div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Connect</button></div></form>`); $('#d-name').focus();
  },
  async deviceSave() { try { await put('/api/devices', 'POST', { name: $('#d-name').value }); } catch (e) { return formErr('#d-err', e.message); } closeModalFn(); toast('This device is connected ✓'); await loadAccess(); await refresh(true); },
  deviceOff(id) { const d = ACS.devices.find(x => x.id === id); ask({ t: `Disconnect ${d.name}?`, y: 'Yes, disconnect', keep: false, p: 'Everyone using a PIN on it is signed out, and PINs stop working there. You can connect it again on the device itself.', fn: () => acsDo(() => api('/api/devices/' + id, DEL), d.name + ' disconnected') }); },
  /* roles */
  roleOpen(id) { ROLEID = id; render(); },
  rolePerm(k) { const R = curRole(); savePerms(withPerm(R.perms, k, !R.perms.includes(k))); },
  roleGroup(i) { const R = curRole(), list = ACS.groups[i][1].map(x => x[0]), on = !list.every(k => R.perms.includes(k)); savePerms(list.reduce((s, k) => withPerm(s, k, on), R.perms)); },
  roleMax(v) { const R = curRole(); acsDo(() => put('/api/roles/' + R.id, 'PATCH', { discMax: +v }), `Largest discount: ${discText(+v)} ✓`); document.activeElement.blur(); },
  roleForm(kind) {
    const R = curRole(), from = ACS.roles.filter(r => r.can);
    modal(`<form onsubmit="event.preventDefault();A.roleSave('${kind}')"><h3>${kind === 'name' ? 'Rename ' + esc(R.name) : kind === 'copy' ? 'Copy ' + esc(R.name) : 'Add role'}</h3>${auField('r-name', 'Name', `maxlength="40" autocomplete="off" value="${kind === 'name' ? esc(R.name) : kind === 'copy' ? esc(R.name) + ' 2' : ''}"`)}
      ${kind === 'new' ? `<div class="field"><label for="r-from">Start with the access of</label><select id="r-from"><option value="">Nothing, I will choose</option>${from.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div>` : ''}<div class="au-err" id="r-err" role="alert" hidden></div>
      <div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">${kind === 'name' ? 'Save' : 'Add role'}</button></div></form>`); $('#r-name').select();
  },
  async roleSave(kind) {
    const R = curRole(), name = $('#r-name').value; let id = R.id;
    try { if (kind === 'name') await put('/api/roles/' + R.id, 'PATCH', { name }); else id = (await put('/api/roles', 'POST', { name, copy: kind === 'copy' ? R.id : $('#r-from').value })).id; } catch (e) { return formErr('#r-err', e.message); }
    closeModalFn(); ROLEID = id; toast(name.trim() + ' saved ✓'); await loadAccess(); await refresh(true);
  },
  roleDelete() {
    const R = curRole(), to = ACS.roles.filter(r => r.can && r !== R && r.id !== 'owner').sort((a, b) => a.perms.length - b.perms.length), n = R.people; // the one with the least access comes first
    if (n && !to.length) return toast('Add another role first, for the people who have this one');
    ask({ t: `Delete the role ${R.name}?`, p: n ? `${n} ${n === 1 ? 'person has' : 'people have'} this role. Choose the role they get instead.` : 'Nobody has this role.',
      extra: n ? `<div class="field ask-type"><label for="ask-pick">New role</label><select id="ask-pick">${to.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></div>` : '',
      fn: v => { ROLEID = null; return acsDo(() => api(`/api/roles/${R.id}${v.pick ? '?to=' + encodeURIComponent(v.pick) : ''}`, DEL), R.name + ' deleted'); } });
  },
  /* organisation */
  orgAnswer(id, part, on, no) {
    const o = ST.meta.orgs.find(x => x.id === id), l = SHARED[part][0], send = async () => { try { await put('/api/org/answer', 'POST', { org: id, part, on }); toast(on ? `${o.name} can now see: ${l} ✓` : no ? 'You said no' : `Turned off for ${o.name}`); } catch (e) { toast('⚠ ' + e.message); } await refresh(true); };
    if (on && part === 'edit') return ask({ t: `Let ${o.name} edit?`, p: 'People from there can open your restaurant and change the parts that are turned on. You see everything they change in Activity.', y: 'Yes, allow it', n: 'Cancel', calm: true, fn: send });
    if (on || no) return send(); ask({ t: `Turn off ${l.toLowerCase()} for ${o.name}?`, p: 'They stop seeing it at once. You can turn it on again here.', y: 'Yes, turn off', n: 'Cancel', keep: false, fn: send });
  },
  /* activity */
  async logPart(k) { LOGPART = k; LOG = null; render(); try { await loadLog(); } catch (e) { toast('⚠ ' + e.message); } render(); },
  async logMore() { if (LOGBUSY) return; LOGBUSY = true; try { await loadLog(true); } catch (e) { toast('⚠ ' + e.message); } LOGBUSY = false; render(); },
  async logRestore(id) { try { await api('/api/recovery/restore', { method: 'POST', body: JSON.stringify({ id }) }); toast('Restored ✓'); } catch (e) { toast('⚠ ' + e.message); } await loadLog().catch(() => {}); await refresh(true); },
});
