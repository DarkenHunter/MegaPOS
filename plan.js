/* MegaPOS — what a restaurant has bought: its subscription and the features switched on for it.
   meta = the restaurant's line in mp_restaurants (store-pg.js), or null on a restaurant's own computer, where everything is on.

   Adding a new feature: put its permissions in roles.js, add a line to FEATURES with first: 'off', and move it
   through Test only → Selected → Everyone in the MegaPOS console. Nobody sees it before that. */
const core = require('./core');

const STAGES = { off: 'Off', test: 'Test only', selected: 'Selected restaurants', everyone: 'Everyone' };
/* perms = what disappears while the feature is off, for the owner too; the roles keep them for when it comes back */
const FEATURES = [
  { id: 'takeaway', name: 'Takeaway', about: 'Takeaway orders with tokens and packing charge', first: 'everyone', perms: ['takeaway'] },
  { id: 'bookings', name: 'Bookings', about: 'Tables, lounges and whole floors booked ahead, with advances', first: 'everyone', perms: ['book.see', 'book.edit', 'book.cancel'] },
  { id: 'staff', name: 'Staff', about: 'Schedule, attendance, leave and salaries', first: 'everyone', perms: ['staff.see', 'staff.attendance', 'staff.schedule', 'staff.edit', 'staff.pay'] },
  { id: 'account', name: 'Account', about: 'Cash balance, money in and money out', first: 'everyone', perms: ['account.see', 'cash.edit', 'acc.store'] },
];
const stageOf = (f, stages) => (stages || {})[f.id] || f.first;
/* own: true | false | undefined = chosen for this restaurant. Off for everyone always wins, so a broken feature can be stopped at once */
function on(f, meta) {
  if (!meta) return true;
  const stage = stageOf(f, meta.stages), own = (meta.features || {})[f.id];
  if (stage === 'off') return false;
  if (typeof own === 'boolean') return own;
  return stage === 'everyone' || (stage === 'test' && meta.status === 'internal');
}
const offPerms = meta => new Set(meta ? FEATURES.filter(f => !on(f, meta)).flatMap(f => f.perms) : []);

/* ---------- subscription ---------- */
const STATUS = { active: 'Active', trial: 'Trial', internal: 'Internal', paused: 'Paused' };
const GRACE = 7; // days of reminders after the last paid day, then new orders stop
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const num = d => { const [y, m, x] = d.split('-').map(Number); return Date.UTC(y, m - 1, x) / 86400000; };
const text = n => new Date(n * 86400000).toISOString().slice(0, 10);
const isDate = d => DATE.test(d || '') && text(num(d)) === d;
const addDays = (d, n) => text(num(d) + n);
/* 31 January + 1 month = 28 February */
const addMonths = (d, n) => { const [y, m, x] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return text(Date.UTC(y, m - 1 + n, Math.min(x, last)) / 86400000); };
/* { state: ok | due | ended | paused, block: true = no new orders, until, stop = first day without new orders } */
function sub(meta, today = core.dayKey()) {
  if (!meta) return { state: 'ok' };
  if (meta.status === 'paused') return { state: 'paused', block: true };
  if (meta.status === 'internal' || !meta.paid_until) return { state: 'ok' };
  const until = meta.paid_until, late = num(today) - num(until);
  if (late <= 0) return { state: 'ok', until };
  return late <= GRACE ? { state: 'due', until, stop: addDays(until, GRACE + 1), left: GRACE + 1 - late } : { state: 'ended', block: true, until };
}
const label = meta => ({ due: 'Payment due', ended: 'Ended' })[sub(meta).state] || STATUS[meta.status] || meta.status;
/* a late payment continues from the last paid day; after a longer break it starts today */
const nextUntil = (until, months, today = core.dayKey()) => addMonths(until && num(today) - num(until) <= GRACE ? until : addDays(today, -1), months);

module.exports = { STAGES, FEATURES, stageOf, on, offPerms, STATUS, GRACE, isDate, addDays, addMonths, sub, label, nextUntil };
