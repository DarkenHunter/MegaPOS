/* MegaPOS — the main computer of a restaurant: keeps its records and the cloud the same, and works on when there is no internet.
   Only used with local storage (store.js). The other side is sync-cloud.js, the rules for one record are in rows.js.

   How syncing cannot lose or double anything
   - `base` remembers every record as it was when both sides were last the same. What differs here from base is sent; what the
     cloud reports is applied. A record changed on both sides is merged field by field, and the value that lost goes to Activity.
   - db.json is always saved before base. After a power cut at any moment the same round is simply done again, with the same result.
   - Records this computer may have sent without hearing back are in `maybe`: they are sent again, or removed when they are gone here.
   - db.json counts its saves. When it is older than base (repaired from an older copy), nothing is treated as deleted: the newer
     records come back from the cloud.

   When it calls (pace.js): the cloud says how often. On the free plan of the database all restaurants call together at the same marks of
   the clock, and not at night when nothing waits. While somebody looks at this restaurant online it calls every minute.
   When the cloud does not remember our last visit, its database was put back to an earlier day: everything is compared, ours counts.

   Time without internet is the larger of the clock difference and the time MegaPOS was running, so setting the clock back does not help.
   3 days: warning. 5 days: no new orders, open bills can be paid. It opens by itself after the first complete round with the cloud. */
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const core = require('./core');
const store = require('./store');
const access = require('./access');
const plan = require('./plan');
const qr = require('./qr');
const pace = require('./pace');
const { LISTS, flatten, place, build, travels, merge } = require('./rows');
const { unlockAnswer } = require('./store-common');
const { writeSafe } = store.local, { sha, cleanCode, WAIT, waitText } = access.secrets;

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const WARN = 3 * DAY, LOCK = 5 * DAY, CODE = 3 * DAY, EMERGENCY = 5 * DAY, EVENING = 20;
const PART = 1.5e6, MANY = 25;
const fail = (status, msg, more) => Object.assign(new Error(msg), { status, more });
const no = (code, error, more) => ({ code, body: { error, ...more } }), yes = (body = { ok: 1 }) => ({ code: 200, body });
const FILE = k => path.join(store.DATA_DIR, k + '.json');
const MUST = process.env.MEGAPOS_MUST_LINK === '1', TEST = process.env.MEGAPOS_TEST_CLOCK === '1', ROOT = process.env.MEGAPOS_ROOT || '', APP = process.env.MEGAPOS_APP || '';

/* ---------- what is remembered on this computer ---------- */
const readFile = k => { for (const f of [FILE(k), FILE(k) + '.prev']) try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch {} return null; };
const writeFile = (k, v) => { try { if (fs.existsSync(FILE(k))) fs.copyFileSync(FILE(k), FILE(k) + '.prev'); } catch {} writeSafe(FILE(k), JSON.stringify(v)); };
/* link { url, id, key, secret, rid, restaurant, name, at, first, ended } · st { since, base, maybe, seen, old, full, saves, meta, marks, app, pace, watched, skew, met, mine } · clock { wall, run, limit, number, tries, until, used } */
let link = null, st = null, clock = null, ready = false;
const fresh = () => ({ since: 0, base: {}, maybe: [], seen: {}, old: {}, full: true, saves: 0, meta: null, marks: [] });
function open() {
  if (ready) return; ready = true;
  link = readFile('link'); if (!link) return;
  st = readFile('sync') || fresh(); // both copies gone: compare everything with the cloud again
  clock = readFile('offline') || { wall: Date.now(), run: 0, used: [] };
}
const saveLink = () => writeFile('link', link), saveState = () => writeFile('sync', st), saveClock = () => writeSafe(FILE('offline'), JSON.stringify(clock));
const linked = () => { open(); return !!link; };
const active = () => linked() && !link.ended;

/* ---------- time without internet ---------- */
let pretend = null, lastTick = process.hrtime.bigint(), sinceSave = 0; // pretend: the test bar only (MEGAPOS_TEST_CLOCK)
function tick() {
  const now = process.hrtime.bigint(), ms = Number(now - lastTick) / 1e6; lastTick = now; if (!clock) return;
  clock.run += ms; sinceSave += ms; if (sinceSave > 5 * MIN) { sinceSave = 0; try { saveClock(); } catch (e) { console.error('Could not save the clock:', e.message); } }
}
const away = () => { tick(); return clock ? Math.max(0, Date.now() - clock.wall, clock.run) + ((pretend && pretend.add) || 0) : 0; };
const limit = () => clock.limit || LOCK;
function contact() { tick(); clock.wall = Date.now(); clock.run = 0; delete clock.limit; delete clock.number; delete clock.tries; delete clock.until; saveClock(); }
const level = () => { const ms = away(); return ms >= limit() ? 'lock' : ms >= WARN ? 'warn' : offline() ? 'off' : 'ok'; };
let fails = 0, trouble = '', busy = null, dirty = false, progress = '';
const offline = () => !!(pretend && pretend.off) || fails > 1 || (fails > 0 && away() > (2 + every()) * MIN);
const every = () => (st && st.pace && st.pace.every) || 1, live = () => every() <= 1 || !!st.watched;
/* how long until the next call. The marks follow the clock of the cloud, a few seconds apart for each restaurant */
const APART = Math.floor(Math.random() * 25000);
const later = () => { if (live()) return MIN; const now = Date.now() + (st.skew || 0); return Math.max(5000, pace.next(now, st.pace, waiting > 0) - now) + APART; };

/* new orders are refused for these reasons, everything else keeps working */
function block() {
  open(); const stop = (kind, text, code = 423) => no(code, text, { stop: kind });
  if (!link) return MUST ? stop('connect', 'Connect this computer to your restaurant first') : null;
  if (link.first) return stop('first', 'Your records are being downloaded. This takes a minute');
  if (link.ended) return stop(link.ended, ({ moved: 'Another computer is now the main computer', closed: 'This restaurant was closed by MegaPOS', removed: 'This computer was disconnected from your restaurant' })[link.ended] + ', so new orders are off here. Open bills can still be paid');
  return level() === 'lock' ? stop('lock', 'MegaPOS is locked because it was not connected to the internet for too long. Open bills can still be paid') : null;
}

/* ---------- comparing ---------- */
const KEEP = kind => !['orders', 'trash', 'activity', 'slAudit'].includes(kind); // these also keep the text, for merging field by field
const memo = new Map(); // kind/key → { text, h }: only changed rows are counted again
const print = (k, text) => { const m = memo.get(k); if (m && m.text === text) return m.h; const h = crypto.createHash('sha256').update(text).digest('base64').slice(0, 14); memo.set(k, { text, h }); return h; };
const entry = (kind, k, pos, text) => [print(k, text), pos, ...(KEEP(kind) ? [text] : [])];
/* rows of the db that travel, with their places */
function rowsOf(db) {
  const all = flatten(db);
  for (const [kind, m] of all) {
    const list = [...m.values()]; list.forEach(r => { const b = st.base[kind + '/' + r.key]; r.was = b && b[1]; });
    if (list[0].listed) place(list); else list.forEach(r => { r.pos = 0; });
  }
  return all;
}
function changes(db) {
  const all = rowsOf(db), ups = [], gone = [], here = new Set(), now = Date.now();
  for (const [kind, m] of all) for (const r of m.values()) {
    if (!travels(kind, r.key)) continue;
    const k = kind + '/' + r.key, b = st.base[k], h = print(k, r.text); here.add(k);
    if (b && b[0] === h && b[1] === r.pos) { delete st.seen[k]; continue; }
    ups.push([kind, r.key, r.pos, r.text]);
    if (KEEP(kind) && !(st.seen[k] && st.seen[k][0] === h)) st.seen[k] = [h, now]; // when it was changed here, for "the later change wins"
  }
  const split = k => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };
  for (const k of new Set([...Object.keys(st.base), ...st.maybe])) if (!here.has(k)) gone.push(split(k));
  return { ups, gone };
}
const QUIET = new Set(['settings/seq', 'settings/tkSeq']);
const countOf = c => [...c.ups, ...c.gone].filter(r => !['activity', 'logins', 'slAudit'].includes(r[0]) && !QUIET.has(r[0] + '/' + r[1])).length;
let waiting = 0, lastText = null;

/* db.json is older than what was already sent: it was repaired from an older copy, or replaced by hand */
function check(db) {
  open(); if (!link || link.first || (+db.saves || 0) >= st.saves) return;
  console.error('db.json is older than the last sync: the newer records come back from the cloud');
  const base = {}, old = {};
  for (const [kind, m] of flatten(db)) for (const r of m.values()) { const k = kind + '/' + r.key; if (!travels(kind, r.key)) continue; if (st.base[k]) base[k] = entry(kind, k, st.base[k][1], r.text); else old[k] = print(k, r.text); }
  st = { ...st, base, old, maybe: [], seen: {}, since: 0, full: true, mine: undefined, saves: +db.saves || 0 }; saveState(); poke(100);
}

/* ---------- applying what was changed online ---------- */
const MENU = { price: 'price', name: 'name', bn: 'Bangla name', desc: 'description', cat: 'category', sub: 'subcategory', available: 'availability' };
const show = v => v == null || v === '' ? 'empty' : v === true ? 'on' : v === false ? 'off' : typeof v === 'object' ? 'other details' : String(v).length > 60 ? String(v).slice(0, 60) + '…' : String(v);
/* down { rows: [[kind, key, pos, text, at]], gone: [[kind, key]] } · skew = cloud clock minus ours. Returns the new base */
function apply(db, down, skew) {
  const base = { ...st.base }, all = rowsOf(db), touched = new Set(), lost = [], out = new Set();
  const of = kind => { if (!all.has(kind)) all.set(kind, new Map()); return all.get(kind); };
  const binned = st.mine ? new Set((JSON.stringify(db.trash || []).match(/"id":"[^"]+"/g) || []).map(s => s.slice(6, -1))) : null; // deleted here, still in Recovery
  for (const [kind, key, pos, text, at] of down.rows) {
    const k = kind + '/' + key, b = st.base[k], cur = of(kind).get(key), mine = cur && print(k, cur.text), theirs = entry(kind, k, pos, text), put = (t, p) => { if (!cur || cur.text !== t || cur.pos !== p) { of(kind).set(key, { kind, key, pos: p, text: t }); touched.add(kind); } };
    base[k] = theirs;
    if (st.mine && !QUIET.has(k) && (cur || binned.has(key))) continue; // the cloud is older than this computer: ours stays, and is sent next
    if (!cur) { put(text, pos); continue; } // new, or deleted here but changed there: the record stays
    const p = b && b[1] !== cur.pos ? cur.pos : pos;
    if (cur.text === text) { put(text, p); continue; }
    if (QUIET.has(k)) { put(String(Math.max(+cur.text || 0, +text || 0)), 0); continue; }
    if (b && b[0] === mine) { put(text, p); continue; } // not touched here
    const us = JSON.parse(cur.text), them = JSON.parse(text);
    if (kind === 'orders' && them.status === 'paid' && us.status !== 'paid') { put(text, p); continue; }
    const ours = kind === 'orders' || (st.seen[k] ? st.seen[k][1] + skew : 0) >= (at || 0);
    const got = merge(b && b[2] !== undefined ? JSON.parse(b[2]) : undefined, us, them, ours, (f, x, y) => { if (!/(^|\.)(lastAt|at|seen|pwTries|pinTries|pwUntil|pinUntil)$/.test(f)) lost.push([kind, key, f, x, y, us]); });
    if (kind === 'logins') got.lastAt = Math.max(us.lastAt || 0, them.lastAt || 0) || undefined;
    put(JSON.stringify(got), p);
  }
  for (const [kind, key] of down.gone) {
    const k = kind + '/' + key, m = all.get(kind), cur = m && m.get(key), was = st.base[k] ? st.base[k][0] : st.old[k]; delete base[k];
    if (cur && was && print(k, cur.text) === was) { m.delete(key); touched.add(kind); } // changed here since: it stays, and is sent again
  }
  /* the changed parts back into the db object */
  const next = build(all);
  for (const kind of touched) if (LISTS.includes(kind)) db[kind] = next[kind]; else if (kind === 'settings') db.settings = next.settings; else for (const [key] of all.get('doc')) db[key] = next[key];
  settle(db);
  /* people who were turned off, deleted, or given a new password or PIN online have to sign in again */
  const secret = l => l ? (l.pw || '') + '|' + (l.pin || '') : '', was = new Map(); for (const [k, b] of Object.entries(st.base)) if (k.startsWith('logins/') && b[2]) was.set(k.slice(7), secret(JSON.parse(b[2])));
  db.sessions = db.sessions.filter(s => { const p = db.people.find(x => x.id === s.person), l = db.logins.find(x => x.id === s.person); return p && p.on && (!s.device || db.devices.some(d => d.id === s.device)) && (!was.has(s.person) || !down.rows.some(r => r[0] === 'logins' && r[1] === s.person) || was.get(s.person) === secret(l)); });
  for (const [kind, key, f, x, y, row] of lost) {
    const label = kind === 'settings' ? access.SETTING[key] : kind === 'menu' && MENU[f] ? MENU[f] + ' of ' + row.name : null, what = label || (row && typeof row === 'object' ? row.name || row.fullName || row.details || row.label : '') || key, id = what + f; if (out.has(id) || out.size > 40) continue; out.add(id);
    access.note(db, null, { kind: kind === 'menu' ? 'menu' : 'settings', text: label ? `Changed at the restaurant and online: ${label}. The later change is used` : `Changed at the restaurant and online: ${what}. The later change is used`, from: key === 'logo' ? 'a logo' : show(x), to: key === 'logo' ? 'a logo' : show(y) });
  }
  return base;
}
/* two sides can both have made what may exist only once */
function settle(db) {
  const once = (list, id, better, moved) => {
    const m = new Map(), drop = new Set();
    for (const r of db[list] || []) { const k = id(r), o = m.get(k); if (!o) { m.set(k, r); continue; } const win = better(r, o) ? r : o, lose = win === r ? o : r; m.set(k, win); drop.add(lose); if (moved) moved(lose, win); }
    if (drop.size) db[list] = db[list].filter(r => !drop.has(r));
  };
  once('slPayroll', r => r.employeeId + '|' + r.period, (a, b) => a.status === 'Paid' && b.status !== 'Paid', (from, to) => (db.slAdjustments || []).forEach(x => { if (x.payrollId === from.id) x.payrollId = to.id; }));
  once('slShifts', r => r.employeeId + '|' + r.date, () => true);
  once('slAttendance', r => r.employeeId + '|' + r.workDate, (a, b) => !!a.clockIn && !b.clockIn);
  if (Array.isArray(db.cats)) for (const m of db.menu) if (m.cat && !core.catHas(db, 'menu', m.cat)) db.cats.push([m.cat, '#8A8F99']);
  if (Array.isArray(db.expCats)) for (const e of db.expenses) if (e.cat && !core.catHas(db, 'expense', e.cat)) db.expCats.push([e.cat, '#8A8F99']);
  for (const l of [db.cats, db.expCats]) if (Array.isArray(l)) core.uncLast(l);
  const top = db.orders.reduce((n, o) => Math.max(n, +o.no || 0), 0); if (top > (+db.settings.seq || 0)) db.settings.seq = top; // a bill number is never used twice
}

/* ---------- talking to the cloud ---------- */
async function ask(way, body, { key = link && link.key, url = link && link.url, wait = 60000 } = {}) {
  if (pretend && pretend.off) throw new Error('No internet (test)');
  let r, b;
  try { r = await fetch(url + '/api/sync/' + way, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(wait) }); b = await r.json(); } catch (e) { throw Object.assign(new Error('MegaPOS online cannot be reached'), { net: true }); }
  if (!r.ok) throw fail(r.status, (b && b.error) || 'MegaPOS online answered with an error', b || {});
  return b;
}
const about = () => ({ v: core.DB_VERSION, version: core.VERSION, app: APP, met: st && st.met });
/* one round. Returns true when another one should follow at once */
async function round() {
  const learn = r => { if (r.meta) st.meta = r.meta; if (r.marks) st.marks = r.marks; if ('app' in r) st.app = r.app; st.data = r.update || 0; if (r.pace) { st.pace = r.pace; st.watched = !!r.watched; } if (r.now) st.skew = r.now - Date.now(); };
  let sent = 0, taken = null;
  if (!link.first && !st.full) {
    const text = store.local.text(), saves = text && (+(JSON.parse(text).saves) || 0);
    if (text !== lastText || waiting || st.maybe.length) {
      const c = changes(JSON.parse(text)), fresh = c.ups.filter(r => !st.base[r[0] + '/' + r[1]]).map(r => r[0] + '/' + r[1]);
      waiting = countOf(c); const all = [...c.ups.map(r => ['u', r]), ...c.gone.map(r => ['g', r])];
      if (all.length) { st.maybe = [...new Set([...st.maybe, ...fresh])]; saveState(); } // before sending, so nothing sent is ever forgotten
      while (all.length) {
        let size = 0, n = 0; while (n < all.length && n < 4000 && (!n || size < PART)) size += Buffer.byteLength(all[n++][1][3] || '') + 60;
        const part = all.splice(0, n), ups = part.filter(x => x[0] === 'u').map(x => x[1]), gone = part.filter(x => x[0] === 'g').map(x => x[1]);
        if (all.length) progress = 'Sending ' + all.length + ' records';
        const r = await ask('rows', { ...about(), since: st.since, ups, gone, last: !all.length }); learn(r); if (r.update) return done(r); if (r.rewound) return anew();
        const back = new Set(r.refused.map(x => x.join('/')));
        ups.forEach(([kind, key, pos, t]) => { const k = kind + '/' + key; if (back.has(k)) return; st.base[k] = entry(kind, k, pos, t); delete st.seen[k]; });
        gone.forEach(([kind, key]) => { const k = kind + '/' + key; if (!back.has(k)) delete st.base[k]; });
        const had = new Set([...ups, ...gone].map(x => x[0] + '/' + x[1])); st.maybe = st.maybe.filter(k => !had.has(k));
        sent += n; if (!all.length) taken = r;
      }
      lastText = text; if (sent) st.saves = saves;
    }
  }
  if (!taken) { taken = await ask('rows', { ...about(), since: st.since, full: st.full || undefined, last: true }); learn(taken); if (taken.update) return done(taken); if (taken.rewound) return anew(); }
  /* the changes made online, page by page, then all at once into db.json */
  const down = { rows: taken.rows, gone: taken.gone }; let last = taken;
  while (last.next) { progress = 'Received ' + down.rows.length + ' records'; last = await ask('rows', { ...about(), since: st.since, full: st.full || undefined, from: last.next, last: true }); down.rows.push(...last.rows); down.gone.push(...last.gone); }
  const skew = last.now - Date.now(), first = link.first;
  if (down.rows.length || down.gone.length || first) {
    let base = null;
    if (first && !down.rows.length) throw new Error('The online records of this restaurant are empty');
    const big = first || down.gone.length >= MANY || down.rows.some(r => r[0] === 'orders');
    const opts = first ? { backup: 'link' } : big && !(await store.listBackups()).some(b => b.reason === 'sync' && b.at > Date.now() - HOUR) ? { backup: 'sync' } : {};
    const { result } = await store.mutate(db => {
      const own = access.hasOwner(db);
      if (first === 'here') { // this computer's records stay: only remember what is online, so the next round sends the differences
        base = {}; down.rows.forEach(([kind, key, pos, text]) => { base[kind + '/' + key] = entry(kind, kind + '/' + key, pos, text); });
        if (!own) { const theirs = build(group(down.rows)); ['people', 'roles', 'logins', 'devices'].forEach(k => { db[k] = theirs[k]; }); }
      } else if (first) { const keep = { menuVer: db.menuVer, lastBackupDay: db.lastBackupDay, recoveries: db.recoveries, saves: db.saves }; Object.keys(db).forEach(k => delete db[k]); Object.assign(db, build(group(down.rows)), keep, { sessions: [] }); base = {}; down.rows.forEach(([kind, key, pos, text]) => { base[kind + '/' + key] = entry(kind, kind + '/' + key, pos, text); }); settle(db); core.migrateMenu(db); } else base = apply(db, down, skew);
      return { code: 200, body: {} };
    }, { action: 'sync', ...opts });
    if (result.code !== 200) throw new Error('The changes could not be saved');
    st.base = base; memo.size > 2e5 && memo.clear();
  }
  st.since = last.rev; st.full = false; st.old = {}; st.met = last.now; delete st.mine;
  const text = store.local.text(), db = JSON.parse(text); st.saves = +db.saves || 0;
  if (first) { delete link.first; saveLink(); }
  const c = changes(db); waiting = countOf(c); lastText = c.ups.length || c.gone.length ? null : text;
  saveState(); contact();
  return !!(c.ups.length || c.gone.length);
}
const group = rows => { const m = new Map(); rows.forEach(([kind, key, pos, text]) => { if (!m.has(kind)) m.set(kind, new Map()); m.get(kind).set(key, { pos, text }); }); return m; };
/* the two sides have different versions of the records: nothing is mixed, this computer updates first */
function done() { saveState(); contact(); return false; }

/* the online database was put back to an earlier day */
function anew() { console.error('MegaPOS online was put back to an earlier day: everything is compared again'); st = { ...st, since: 0, base: {}, old: {}, maybe: [], seen: {}, full: true, mine: true }; delete st.met; saveState(); return true; }

let timer = null, again = 0, started = false, nextAt = 0, counting = null, began = 0, calm = 0, used = false; // calm = how long nobody had worked when this computer started
function poke(ms = 1500) { if (!started || !active()) return; nextAt = Date.now() + ms; clearTimeout(timer); timer = setTimeout(() => sync().catch(() => {}), ms); if (timer.unref) timer.unref(); }
/* one at a time; a second caller gets the same round */
function sync() {
  if (!active()) return Promise.resolve();
  if (busy) return busy;
  dirty = false; busy = (async () => {
    try {
      let more = await round(); for (let i = 0; more && i < 5; i++) more = await round();
      fails = 0; trouble = ''; again = more ? 5000 : dirty && live() ? 1500 : later(); if (dirty && !live()) count();
    } catch (e) {
      if (e.more && e.more.ended) { link.ended = e.more.ended; saveLink(); return; }
      fails++; trouble = e.message; again = fails > 30 ? 5 * MIN : Math.min(MIN, 8000 * fails); if (!e.net && !(pretend && pretend.off)) console.error('Sync:', e.message);
      try { const t = store.local.text(); if (!link.first && !st.full && t !== lastText) waiting = countOf(changes(JSON.parse(t))); } catch {}
      throw e;
    } finally { busy = null; progress = ''; poke(again); }
    maybeUpdate();
  })();
  return busy;
}
/* something was changed here */
const saved = () => { if (!active() || busy) { dirty = true; return; } used = true; if (fails && fails < 30) poke(5000); else if (live()) poke(); else count(); };
/* it waits for the next mark: count it for the screens, and at night make sure there is a next mark */
function count() {
  clearTimeout(counting); counting = setTimeout(() => {
    if (busy || !active()) return; try { if (!link.first && !st.full) waiting = countOf(changes(JSON.parse(store.local.text()))); } catch {}
    const ms = later(); if (nextAt > Date.now() + ms || nextAt < Date.now()) poke(ms);
  }, 1500); if (counting.unref) counting.unref();
}

/* ---------- linking this computer ---------- */
const cleanUrl = u => { let s = String(u || '').trim().replace(/\/+$/, ''); if (s && !/^https?:\/\//i.test(s)) s = (/^(localhost|127\.|192\.168\.|10\.)/.test(s) ? 'http://' : 'https://') + s; try { const x = new URL(s); if (x.protocol === 'http:' && !/^(localhost|127\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(x.hostname)) x.protocol = 'https:'; return x.origin; } catch { throw fail(400, 'Type the MegaPOS address, for example megapos.vercel.app'); } };
async function connect({ url, code, name, keep, look }) {
  open(); url = cleanUrl(url); const say = e => { throw e.net ? fail(503, 'MegaPOS online cannot be reached. Check the address and the internet connection') : e.status ? fail(e.status, e.message) : e; };
  if (cleanCode(code).length < 8) throw fail(400, 'Type the code from MegaPOS online');
  if (look) { const r = await ask('start', { code, look: true }, { key: null, url }).catch(say); return { ...r, url, same: !!link && link.rid === r.rid && link.url === url && !!st && !st.full }; }
  if (busy) await busy.catch(() => {});
  const r = await ask('start', { code, name: name || os.hostname(), ...about() }, { key: null, url }).catch(say), again = link && link.rid === r.rid && link.url === url && st && !st.full && !link.first;
  /* the same restaurant again: carry on from where this computer was. Otherwise start from the online records, or keep these */
  link = { url, id: r.id, key: r.key, secret: r.secret, rid: r.rid, restaurant: r.restaurant, name: name || os.hostname(), at: Date.now(), ...(again ? {} : { first: keep === 'here' ? 'here' : 'online' }) };
  if (!again) st = { ...fresh(), saves: 0 }; clock = { wall: Date.now(), run: 0, used: [] }; fails = 0; lastText = null; waiting = 0;
  saveState(); saveClock(); saveLink(); started = true; await sync().catch(() => {}); // when the internet stops now, it goes on by itself later
  return { ok: 1, restaurant: r.restaurant, first: !!link.first };
}

/* ---------- unlock codes, without internet ---------- */
const number = () => { if (!clock.number) { clock.number = String(crypto.randomInt(1e8)).padStart(8, '0'); saveClock(); } return clock.number; };
async function unlock(typed) {
  const now = Date.now(), c = cleanCode(typed); if (!active() || !['warn', 'lock'].includes(level())) return no(409, 'MegaPOS is not locked');
  if (clock.until > now) return no(429, `Too many wrong tries. Wait ${waitText(Math.ceil((clock.until - now) / 1000))} and try again`);
  let days = 0, how = '';
  if (/^\d{8}$/.test(c) && crypto.timingSafeEqual(Buffer.from(c), Buffer.from(unlockAnswer(link.secret, number())))) { days = CODE; how = 'an unlock code from MegaPOS'; } else if (c.length >= 10 && st.marks.includes(sha(c))) {
    if ((clock.used || []).includes(sha(c))) return no(403, 'This emergency code was already used here');
    if (plan.sub(meta()).block) return no(402, 'The emergency code needs an active subscription'); days = EMERGENCY; how = 'the emergency code'; clock.used = [...(clock.used || []), sha(c)];
  }
  if (!days) { clock.tries = (clock.tries || 0) + 1; const w = clock.tries >= 5 ? WAIT[Math.min(clock.tries - 5, WAIT.length - 1)] : 0; if (w) clock.until = now + w * 1000; saveClock(); return no(403, 'This code is not right' + (w ? `. Wait ${waitText(w)} before the next try` : '')); }
  clock.limit = Math.max(away(), limit()) + days; delete clock.number; delete clock.tries; delete clock.until; saveClock();
  await store.mutate(db => { access.note(db, null, { kind: 'data', text: `Opened for ${days / DAY} more days without internet with ${how}` }); return yes(); }, { action: 'unlock' });
  return yes({ ok: 1, days: days / DAY });
}

/* ---------- updates (only when start.js runs MegaPOS) ---------- */
let updating = null;
const bad = () => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'bad.json'), 'utf8')); } catch { return []; } };
const update = () => ROOT && APP && active() && st.app && st.app !== APP && !bad().includes(st.app) ? st.app : null;
/* downloads the new version next to this one and stops; start.js starts it, and goes back to this one when it does not work */
async function install() {
  if (!update()) return no(409, 'MegaPOS is already up to date'); if (updating) return updating;
  updating = (async () => {
    const r = await fetch(link.url + '/api/sync/app', { headers: { Authorization: 'Bearer ' + link.key }, signal: AbortSignal.timeout(300000) }).catch(() => null); if (!r || !r.ok) return no(503, 'The update could not be downloaded. Try again when the internet is better');
    const id = require('./start').keep(ROOT, Buffer.from(await r.arrayBuffer())); if (id === APP) return yes();
    writeSafe(path.join(ROOT, 'next.json'), JSON.stringify({ id }));
    setTimeout(() => store.local.idle().then(() => process.exit(75)), 400); return yes({ ok: 1, restarting: true });
  })().catch(e => no(500, 'The update did not work: ' + e.message)).finally(() => { updating = null; });
  return updating;
}
/* by itself at night, right after switching the computer on before work begins, or soon when the online records already have a newer form; never while someone is working */
function maybeUpdate() {
  if (!update()) return; let quiet = 0; try { quiet = Date.now() - fs.statSync(path.join(store.DATA_DIR, 'db.json')).mtimeMs; } catch {}
  const h = +new Date().toLocaleString('en-GB', { timeZone: core.TZ, hour: '2-digit', hour12: false }) % 24;
  if ((h >= 2 && h < 6 && quiet > 30 * MIN) || (!used && calm > HOUR && Date.now() - began < 30 * MIN) || (st.data === 1 && quiet > 10 * MIN)) install().catch(() => {});
}

/* ---------- what the screens get ---------- */
const meta = () => { open(); return link && st && st.meta ? st.meta : null; };
const hour = () => +new Date().toLocaleString('en-GB', { timeZone: core.TZ, hour: '2-digit', hour12: false }) % 24;
/* a few fields with every screen refresh */
function view() {
  open(); if (!link) return MUST ? { need: true } : null;
  const ms = away(), l = level(), off = offline();
  return { pc: true, off, level: l, at: clock.wall - ((pretend && pretend.add) || 0), left: Math.max(0, limit() - ms), waiting, ended: link.ended || null, first: !!link.first, progress, evening: off && (hour() >= EVENING || hour() < 4 || !!(pretend && pretend.evening)), extra: !!clock.limit,
    number: l === 'lock' || l === 'warn' ? number() : null, test: TEST ? (pretend ? pretend.name : 'on') : null, update: !!update(), old: st.data === 1, every: every(), next: live() || off ? 0 : nextAt };
}
/* addresses tablets can use. VPNs and virtual machines have addresses too, but no tablet reaches those */
const VIRTUAL = /vpn|\btap\b|\btun\b|wsl|vethernet|virtual|vmware|vbox|hyper-v|docker|bluetooth|tailscale|zerotier|hamachi|wireguard/i, VMAC = /^(00:50:56|00:0c:29|00:05:69|08:00:27|0a:00:27|00:15:5d|00:ff:|00:00:00)/i;
function nets(all = os.networkInterfaces()) {
  const l = Object.entries(all).flatMap(([name, a]) => (a || []).filter(i => i.family === 'IPv4' && !i.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(i.address)).map(i => ({ ip: i.address, real: !VIRTUAL.test(name) && !VMAC.test(i.mac || '') && i.netmask !== '255.255.255.255' })));
  return (l.some(x => x.real) ? l.filter(x => x.real) : l).map(x => x.ip).sort((a, b) => b.startsWith('192.168.') - a.startsWith('192.168.'));
}
const page = async ({ me, req }) => { const port = (String(req.headers.host || '').match(/:(\d+)$/) || [])[1] || '80', list = nets().map(ip => `http://${ip}${port === '80' ? '' : ':' + port}`); return yes({ cloud: false, can: me.owner, nets: list, qr: list[0] ? qr.svg(list[0]) : '', version: core.VERSION, auto: !!APP, trouble: link && fails ? trouble : '', link: link && { restaurant: link.restaurant, url: link.url, name: link.name, at: link.at, ended: link.ended || null }, ...(view() || {}), sub: plan.sub(meta()) }); };
const PRETEND = { on: null, off: { off: true }, evening: { off: true, evening: true, add: 4 * HOUR }, d3: { off: true, add: WARN + HOUR }, d5: { off: true, add: LOCK + HOUR } };
const safe = fn => async c => { try { return await fn(c); } catch (e) { if (!e.status) throw e; return no(e.status, e.message); } };
const DO = {
  page,
  connect: safe(async ({ body }) => yes(await connect(body))),
  now: safe(async () => { if (!linked()) return no(409, 'This computer is not connected to a restaurant'); try { await sync(); } catch (e) { return no(503, e.net || (pretend && pretend.off) ? 'Still no connection. Check the internet and try again' : e.message); } return link.ended ? no(410, block().body.error) : yes({ ok: 1, ...view() }); }),
  unlock: safe(({ body }) => unlock(body.code)),
  update: safe(install),
  pretend: safe(async ({ body }) => { if (!TEST) return no(404, 'Unknown API'); if (!(body.name in PRETEND)) return no(400, 'Unknown'); pretend = PRETEND[body.name] && { ...PRETEND[body.name], name: body.name }; delete clock.limit; await sync().catch(() => {}); return yes(view()); }),
};

/* ---------- starting ---------- */
/* the installer leaves the address and the code; when there is no internet yet it is tried again */
async function fromInstaller() {
  const f = ROOT && path.join(ROOT, 'setup.json'); if (!f || !fs.existsSync(f)) return;
  if (link) return fs.rmSync(f, { force: true });
  let s; try { s = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return fs.rmSync(f, { force: true }); }
  defaults.url = s.url;
  try { await connect(s); fs.rmSync(f, { force: true }); } catch (e) { if (e.status === 403) return fs.rmSync(f, { force: true }); setTimeout(() => fromInstaller().catch(() => {}), 20000); }
}
const defaults = { url: process.env.MEGAPOS_CLOUD || '' };
function start() {
  open(); started = true; began = Date.now(); try { calm = began - fs.statSync(path.join(store.DATA_DIR, 'db.json')).mtimeMs; } catch {}
  if (link) defaults.url = link.url; poke(300); setInterval(tick, 30000).unref(); setInterval(maybeUpdate, 10 * MIN).unref();
  fromInstaller().catch(e => console.error('Connecting:', e.message));
}
Object.assign(store.hooks, { meta, linked, check, saved, block, view });

module.exports = { start, view, block, linked, need: () => MUST && !linked(), defaults, ...DO, _test: { sync, state: () => ({ link, st, clock }), changes, apply, settle, away, level, later, nets, next: () => nextAt, waiting: () => waiting, setPretend: p => { pretend = p; } } };
