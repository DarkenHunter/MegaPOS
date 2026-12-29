/* MegaPOS — roles and permissions: the list of things a role can allow, the roles a restaurant starts with,
   and the upkeep of the access records (people, roles, logins, sessions, devices, activity).
   core.js uses this file, so nothing here may need core.js. */

/* [group, [[key, what the switch says]]] — the Roles page shows them in this order */
const GROUPS = [
  ['Tables and orders', [['tables.see', 'See tables'], ['orders.take', 'Take orders and send to kitchen'], ['takeaway', 'Take takeaway orders'], ['orders.changeSent', 'Change or remove an item already sent'], ['orders.cancel', 'Cancel an order']]],
  ['Bookings', [['book.see', 'See bookings'], ['book.edit', 'Add and change bookings'], ['book.cancel', 'Cancel a booking or give an advance back']]],
  ['Kitchen and cafe', [['kitchen.see', 'See the kitchen board'], ['cafe.see', 'See the cafe board'], ['kitchen.ready', 'Mark items ready']]],
  ['Bills and payment', [['bills.see', 'See bills'], ['bills.pay', 'Take payment'], ['bills.discount', 'Give a discount'], ['bills.reprint', 'Reprint a bill'], ['bills.delete', 'Delete a paid bill']]],
  ['Menu', [['menu.see', 'See the menu'], ['menu.edit', 'Add and change items'], ['menu.price', 'Change prices'], ['menu.cats', 'Manage categories'], ['menu.delete', 'Delete items']]],
  ['Money', [['sales.see', 'See sales'], ['exp.see', 'See expenses'], ['exp.add', 'Add expenses'], ['exp.edit', 'Change or delete expenses'], ['account.see', 'See the account balance'], ['cash.edit', 'Add cash in or out'], ['acc.store', 'Store money / give to a person']]],
  ['Staff', [['staff.see', 'See staff'], ['staff.attendance', 'Record attendance'], ['staff.schedule', 'Manage schedule and leave'], ['staff.edit', 'Change staff details'], ['staff.pay', 'See and pay salaries']]],
  ['Settings', [['settings.edit', 'Change restaurant settings'], ['settings.tables', 'Manage floors and tables'], ['settings.print', 'Change printing and kitchen tickets'], ['settings.coupons', 'Manage coupons']]],
  ['Access and recovery', [['access.people', 'Manage people and devices'], ['access.roles', 'Manage roles'], ['access.activity', 'See activity'], ['access.recovery', 'Restore deleted data'], ['access.download', 'Download data']]],
];
const ALL = GROUPS.flatMap(g => g[1].map(x => x[0]));
const LABEL = Object.fromEntries(GROUPS.flatMap(g => g[1]));

/* changing something also needs seeing it */
const SEE = { 'orders.take': 'tables.see', 'cash.edit': 'account.see', 'acc.store': 'account.see', 'book.edit': 'book.see', 'book.cancel': 'book.see' };
[['bills', ['pay', 'discount', 'reprint', 'delete']], ['menu', ['edit', 'price', 'cats', 'delete']], ['exp', ['add', 'edit']], ['staff', ['attendance', 'schedule', 'edit', 'pay']]]
  .forEach(([k, l]) => l.forEach(x => { SEE[k + '.' + x] = k + '.see'; }));
const clean = list => { const s = new Set((Array.isArray(list) ? list : []).filter(k => ALL.includes(k))); [...s].forEach(k => SEE[k] && s.add(SEE[k])); return ALL.filter(k => s.has(k)); };

/* ---------- what an organisation (branches or a food court) may see of a restaurant ----------
   Kept per restaurant as { part: 'on' | 'ask' }: 'ask' waits until the owner of the restaurant agrees. */
const SHARE = [['sales', 'Sales'], ['bills', 'Bills'], ['exp', 'Expenses'], ['menu', 'Menu'], ['pay', 'Staff pay'], ['edit', 'Can edit']], PARTS = SHARE.map(x => x[0]);
/* branches of one owner share everything from the start; a stall in a food court only this */
const firstShare = kind => Object.fromEntries((kind === 'branches' ? PARTS : ['sales', 'exp', 'menu']).map(k => [k, 'on']));
/* someone of the organisation who opened the restaurant: what the shared parts let them do. Opening needs 'edit' */
const ORG_CAN = { sales: ['sales.see'], exp: ['exp.see', 'exp.add', 'exp.edit'], menu: ['menu.see', 'menu.edit', 'menu.price', 'menu.cats', 'menu.delete'], pay: ['staff.see', 'staff.attendance', 'staff.schedule', 'staff.edit', 'staff.pay'],
  bills: ['tables.see', 'orders.take', 'takeaway', 'orders.changeSent', 'orders.cancel', 'book.see', 'book.edit', 'book.cancel', 'kitchen.see', 'cafe.see', 'kitchen.ready', 'bills.see', 'bills.pay', 'bills.discount', 'bills.reprint', 'bills.delete'], edit: ['settings.edit', 'settings.tables', 'settings.print'] };
/* full = branches with everything shared: the same as the owner */
const orgPerms = (parts, full) => full ? ALL : clean([...parts.flatMap(k => ORG_CAN[k] || []), ...(parts.includes('sales') && parts.includes('exp') ? ['account.see', 'cash.edit'] : [])]);

const group = i => GROUPS[i][1].map(x => x[0]);
const FLOOR = ['tables.see', 'orders.take', 'takeaway', 'book.see', 'book.edit', 'kitchen.see', 'cafe.see'];
/* discMax = largest discount in percent; 100 = no limit */
const defaults = () => [
  { id: 'owner', name: 'Owner', perms: [], discMax: 100 }, // always everything, see permsOf
  { id: 'manager', name: 'Manager', perms: clean([...[0, 1, 2, 3, 4, 5].flatMap(group), 'staff.see', 'staff.attendance', 'staff.schedule', 'access.activity', 'settings.coupons']), discMax: 100 },
  { id: 'cashier', name: 'Cashier', perms: clean([...FLOOR, 'bills.pay', 'bills.reprint', 'exp.add']), discMax: 5 },
  { id: 'waiter', name: 'Waiter', perms: clean(FLOOR), discMax: 5 },
  { id: 'kitchen', name: 'Kitchen', perms: ['kitchen.see', 'cafe.see', 'kitchen.ready'], discMax: 5 },
];
const permsOf = role => role.id === 'owner' ? ALL : role.perms;
const capOf = role => role.id === 'owner' ? 100 : Math.min(100, Math.max(0, +role.discMax || 0));

/* ---------- records ---------- */
const LISTS = ['people', 'roles', 'logins', 'sessions', 'devices', 'activity'];
const SECRET = ['logins', 'sessions', 'devices']; // never in a downloaded file
const keep = db => Object.fromEntries(LISTS.map(k => [k, db[k] || []]));
const strip = db => { const c = { ...db }; SECRET.forEach(k => delete c[k]); return c; };
function prepare(db) {
  LISTS.forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
  if (!db.roles.length) db.roles = defaults();
  if (!db.roles.some(r => r.id === 'owner')) db.roles.unshift(defaults()[0]);
}

/* the roles a restaurant already has: whoever takes orders may book, whoever cancels orders may cancel a booking */
function addBookings(db) {
  db.roles.forEach(r => { if (r.id === 'owner' || r.perms.includes('book.see')) return; const p = r.perms, more = [p.includes('orders.take') && 'book.edit', p.includes('orders.cancel') && 'book.cancel'].filter(Boolean); if (more.length) r.perms = clean([...p, ...more]); });
}
/* v18: whoever keeps the cash book may store money; whoever edits settings may manage coupons */
function addMoney(db) {
  db.roles.forEach(r => { if (r.id === 'owner') return; const p = r.perms, more = [(p.includes('cash.edit') || p.includes('account.see')) && 'acc.store', p.includes('settings.edit') && 'settings.coupons'].filter(Boolean); if (more.length) r.perms = clean([...p, ...more]); });
}

const DAY = 86400000, SHORT = new Set(['order', 'sign', 'clock']), MOST = 6000;
/* everyday lines stay a week, everything else and everything MegaPOS or an organisation changed 120 days */
function prune(db, now = Date.now()) {
  if (!Array.isArray(db.activity)) return;
  const old = a => a.at < now - (SHORT.has(a.kind) && !a.sup && !a.org ? 7 : 120) * DAY;
  if (db.activity.some(old)) db.activity = db.activity.filter(a => !old(a));
  if (db.activity.length > MOST) db.activity = db.activity.slice(-MOST);
  if (db.sessions.some(s => s.until < now)) db.sessions = db.sessions.filter(s => s.until >= now);
}

module.exports = { SHARE, PARTS, firstShare, orgPerms, GROUPS, ALL, LABEL, SEE, clean, defaults, permsOf, capOf, LISTS, keep, strip, prepare, addBookings, addMoney, prune };
