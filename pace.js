/* MegaPOS — the day and night cycle: how often anything may wake the online database.
   Used online (store-pg.js, sync-cloud.js) and on main computers (sync.js), so both follow the same clock.

   Neon's free plan gives 400 hours a month at its smallest size. The database falls asleep 5 minutes after the last question,
   and every question wakes it. So main computers do not call when it suits them, but all together at the same marks of the clock
   (:00, :10, :20…): one wake-up serves every restaurant. At night nobody calls, unless a restaurant is still selling.
   While somebody looks at a restaurant online the database is awake anyway, so then its main computer calls every minute. */
const core = require('./core');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const FREE_HOURS = 400, AWAKE = 5.5; // minutes one wake-up costs: the question itself and the 5 minutes after it
const STEPS = [1, 10, 15, 30, 60]; // minutes between marks. 1 = at once and every minute, so the database stays awake
const NIGHT = [2, 8]; // from 2:00 to 8:00 at the restaurants
const SPARE = 20, PEOPLE = 1.5; // hours kept back for the end of the month · hours a day for people who look online

const hourOf = t => { const [h, m] = new Date(t).toLocaleTimeString('en-GB', { timeZone: core.TZ, hour: '2-digit', minute: '2-digit', hour12: false }).split(':').map(Number); return h % 24 + m / 60; };
const isNight = (t, night) => { if (!night || night[0] === night[1]) return false; const h = hourOf(t), [a, b] = night; return a < b ? h >= a && h < b : h >= a || h < b; };
const nightLength = night => night ? (night[1] - night[0] + 24) % 24 : 0;

/* the next time a main computer calls. work = something waits to be sent, so also at night */
function next(now, pace, work) {
  if (!pace || pace.every <= 1) return now + MIN;
  const step = pace.every * MIN; let t = (Math.floor(now / step) + 1) * step;
  if (!work) for (let i = 0; i < 200 && isNight(t, pace.night); i++) t += step;
  return t;
}
/* the month Neon counts, in its own time zone */
const month = t => new Date(t).toISOString().slice(0, 7);
const monthEnd = t => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
/* hours a day with this many minutes between marks */
const cost = (every, night) => (24 - nightLength(night)) * Math.min(1, every <= AWAKE ? 1 : AWAKE / every);
/* the fastest pace that lasts until the end of the month. Never at once: what was used before MegaPOS began to count is not known */
function choose(used, now, night = NIGHT, hours = FREE_HOURS) {
  const days = Math.max(1, (monthEnd(now) - now) / DAY), perDay = (hours - SPARE - used) / days;
  return STEPS.find(s => s > 1 && cost(s, night) + PEOPLE <= perDay) || STEPS[STEPS.length - 1];
}
/* a main computer missed its marks, so newer sales are only there. The night does not count */
function late(at, now, pace) {
  if (isNight(now, pace && pace.night)) return false;
  const every = pace ? pace.every : 1, night = pace && pace.night; let from = +at;
  if (night && nightLength(night)) { const since = (hourOf(now) - night[1] + 24) % 24, morning = now - since * HOUR; if (morning > from && now - from < DAY) from = morning; }
  return now - from > Math.max(15, 2 * every + 3) * MIN;
}

module.exports = { FREE_HOURS, STEPS, NIGHT, AWAKE, PEOPLE, isNight, next, month, monthEnd, cost, choose, late };
