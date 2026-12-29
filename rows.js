/* MegaPOS — records as rows. Both the cloud (store-pg.js) and syncing (sync.js) look at the db object this way:
   one row per order, menu item, setting..., known by its kind and key. Also: merging one record that was changed in two places. */

/* lists stored one row per record; every other field is one row of kind "doc", settings are one row per setting */
const LISTS = ['menu', 'tables', 'lounges', 'bookings', 'orders', 'expenses', 'cashEntries', 'trash', 'slEmployees', 'slShifts', 'slAttendance', 'slLeave', 'slPayroll', 'slAdjustments', 'slAudit', 'people', 'roles', 'logins', 'sessions', 'devices', 'activity'];
const QUIET = new Set(['settings/seq', 'settings/tkSeq', 'settings/bkSeq', 'doc/lastBackupDay']); // counters: not worth a line in the history
const HUSH = new Set(['logins', 'sessions', 'devices', 'activity']); // secrets, or a history of their own: only that a row went away is written down

/* ---------- db object ⇄ rows ---------- */
/* rows of one kind, in order: [{ kind, key, text }] */
function flatten(db) {
  const out = new Map(), put = (kind, key, v, i) => {
    const text = JSON.stringify(v); if (text === undefined) return;
    if (!out.has(kind)) out.set(kind, new Map());
    const m = out.get(kind); let k = key;
    for (let n = 2; m.has(k); n++) k = key + '~' + n; // two old records with the same id: keep both
    m.set(k, { kind, key: k, text, listed: i });
  };
  for (const [k, v] of Object.entries(db)) {
    if (LISTS.includes(k) && Array.isArray(v)) v.forEach((x, i) => put(k, x && typeof x.id === 'string' && x.id ? x.id : '#' + i, x, true));
    else if (k === 'settings') Object.entries(v).forEach(([name, val]) => put('settings', name, val, false));
    else put('doc', k, v, false);
  }
  return out;
}
function build(rows) {
  const db = { settings: {} };
  for (const k of LISTS) {
    const m = rows.get(k);
    db[k] = m ? JSON.parse('[' + [...m.values()].sort((a, b) => a.pos - b.pos).map(r => r.text).join() + ']') : [];
  }
  for (const [k, r] of rows.get('settings') || []) db.settings[k] = JSON.parse(r.text);
  for (const [k, r] of rows.get('doc') || []) db[k] = JSON.parse(r.text);
  return db;
}
/* give every row a position; rows that are already in order keep theirs, so an insert writes one row */
function place(list) {
  let last = -Infinity;
  const kept = list.map(r => r.was !== undefined && r.was > last ? (last = r.was) : null);
  for (let i = 0; i < list.length;) {
    if (kept[i] !== null) { i++; continue; }
    let j = i; while (j < list.length && kept[j] === null) j++;
    const a = i ? kept[i - 1] : null, b = j < list.length ? kept[j] : null, n = j - i;
    for (let k = i; k < j; k++) kept[k] = a === null ? (b === null ? k - i + 1 : b - (j - k)) : b === null ? a + (k - i + 1) : a + (b - a) * (k - i + 1) / (n + 1);
    i = j;
  }
  const good = kept.every((p, i) => !i || p > kept[i - 1]); // so many inserts in one spot that numbers ran out
  list.forEach((r, i) => { r.pos = good ? kept[i] : i + 1; });
}
/* what a history line shows: { field: [before, after] }, following ids inside lists */
function delta(a, b) {
  const short = v => typeof v === 'string' && v.length > 300 ? `(${v.length} characters)` : v, isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const ids = v => Array.isArray(v) && v.every(x => isObj(x) && typeof x.id === 'string') ? Object.fromEntries(v.map(x => [x.id, x])) : null;
  const walk = (x, y, at, out) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return out;
    const X = isObj(x) ? x : ids(x), Y = isObj(y) ? y : ids(y);
    if (X && Y) new Set([...Object.keys(X), ...Object.keys(Y)]).forEach(k => walk(X[k], Y[k], at ? at + '.' + k : k, out));
    else out[at || 'value'] = [short(x === undefined ? null : x), short(y === undefined ? null : y)];
    return out;
  };
  return walk(a, b, '', {});
}
/* a deleted record leaves only its name here; its content is in Recovery for 120 days */
const label = v => { const o = {}; if (v && typeof v === 'object') ['no', 'name', 'details', 'label', 'total', 'amount'].forEach(k => { if (['string', 'number'].includes(typeof v[k])) o[k] = v[k]; }); return o; };

function diff(rows, db) {
  const next = flatten(db), write = [], gone = [], log = [];
  for (const [kind, m] of next) {
    const was = rows.get(kind) || new Map(), list = [...m.values()];
    list.forEach(r => { const o = was.get(r.key); r.old = o; r.was = o && o.pos; });
    if (list[0].listed) place(list); else list.forEach(r => { r.pos = 0; });
    for (const r of list) {
      if (r.old && r.old.text === r.text && r.old.pos === r.pos) continue;
      write.push(r);
      if (r.old && r.old.text === r.text) continue; // only its place changed
      if (!QUIET.has(kind + '/' + r.key) && !HUSH.has(kind)) log.push({ kind, key: r.key, op: r.old ? 'edit' : 'add', delta: r.old ? delta(JSON.parse(r.old.text), JSON.parse(r.text)) : null });
    }
  }
  for (const [kind, was] of rows) for (const [key, r] of was) if (!(next.get(kind) || new Map()).has(key)) {
    gone.push({ kind, key }); log.push({ kind, key, op: 'delete', delta: HUSH.has(kind) ? null : label(JSON.parse(r.text)) });
  }
  return { write, gone, log };
}

/* ---------- syncing ---------- */
/* these belong to one place only and never travel between the main computer and the cloud */
const OWN = new Set(['logins/_code', 'doc/menuVer', 'doc/lastBackupDay', 'doc/recoveries', 'doc/saves']);
const KINDS = [...LISTS.filter(k => k !== 'sessions'), 'settings', 'doc'];
const travels = (kind, key) => KINDS.includes(kind) && !OWN.has(kind + '/' + key);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);
/* lists whose entries can be told apart: objects by id, categories ([name, color]) by name */
const keyed = v => { if (!Array.isArray(v)) return null; const m = new Map(); for (const x of v) { const k = plain(x) ? x.id : Array.isArray(x) && typeof x[0] === 'string' ? x[0] : undefined; if (typeof k !== 'string' || m.has(k)) return null; m.set(k, x); } return m; };
/* base = as it was when both sides were last the same (undefined when not known). A field changed on one side keeps that change;
   changed on both sides differently: ours when `ours` is true. Every value that lost goes to lost(path, lost, kept) */
function merge(base, us, them, ours, lost, at = '') {
  if (same(us, them) || same(base, them)) return us;
  if (same(base, us)) return them;
  if (plain(us) && plain(them)) {
    const b = plain(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(us), ...Object.keys(them)])) { const v = merge(b[k], us[k], them[k], ours, lost, at ? at + '.' + k : k); if (v !== undefined) out[k] = v; }
    return out;
  }
  const U = keyed(us), T = keyed(them);
  if (U && T) {
    const B = keyed(base) || new Map(), out = [];
    /* the order: of the side that moved something; moved on both sides, of the side that wins */
    const both = m => [...m.keys()].filter(k => B.has(k) && U.has(k) && T.has(k)).join('\n'), was = both(B), first = both(T) !== was && (both(U) === was || !ours) ? T : U;
    for (const k of new Set([...first.keys(), ...U.keys(), ...T.keys()])) {
      const b = B.get(k), u = U.get(k), t = T.get(k);
      if (u === undefined || t === undefined) { const x = u === undefined ? t : u; if (b === undefined || !same(b, x)) out.push(x); } // new or changed on one side: stays. Unchanged here and removed there: goes
      else out.push(merge(b, u, t, ours, lost, at ? at + '.' + k : k));
    }
    return out;
  }
  const keep = ours ? us : them; lost(at, ours ? them : us, keep); return keep;
}

module.exports = { LISTS, QUIET, HUSH, flatten, build, place, delta, label, diff, KINDS, OWN, travels, same, merge };
