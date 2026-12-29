/* MegaPOS — storage layer.
   Cloud: Postgres when DATABASE_URL is set — see store-pg.js (many restaurants, kept apart by the database).
   Local: data/db.json (atomic, flushed writes): one computer holds one restaurant, with no database to install.

   Rules that protect the records:
   - Demo data is only created on a true first run, never in place of data that cannot be read.
   - Local: db.prev.json always holds the previous good copy; a damaged db.json is kept and
     the newest readable copy takes its place.
   - A backup is taken on the first change of each day and before every upgrade or restore. */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const core = require('./core');
const { fail, parseDb, newId, idTime, upgradeDue, BACKUP_ID, expired, applyChange } = require('./store-common');

const DATA_DIR = process.env.MEGAPOS_DATA_DIR ? path.resolve(process.env.MEGAPOS_DATA_DIR) : path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json'), PREV_FILE = path.join(DATA_DIR, 'db.prev.json'), TMP_FILE = DB_FILE + '.tmp';
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const CLOUD = !!process.env.DATABASE_URL;
let localChain = Promise.resolve(), backupError = null;
/* filled in by sync.js on a main computer: check(db) before a change, saved() after one */
const hooks = { meta: () => null, linked: () => false, check: () => {}, saved: () => {}, block: () => null, view: () => null };
let saves = 0; // how often db.json was saved; only counted when this computer is linked

/* ---------- local files ---------- */
/* antivirus tools can hold a file for a moment on Windows — try again before giving up */
function retry(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
    }
  }
}
/* write + flush to disk + rename: a power cut leaves either the old file or the new one, never half */
function writeSafe(file, data, tmp = file + '.tmp') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = retry(() => fs.openSync(tmp, 'w'));
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  retry(() => fs.renameSync(tmp, file));
}
let cache = null; // last content read or written, so frequent screen refreshes don't re-read the file
const stamp = () => { const s = fs.statSync(DB_FILE); return s.mtimeMs + ':' + s.size; };
function saveLocal(db) {
  if (hooks.linked()) db.saves = saves = Math.max(saves, +db.saves || 0) + 1;
  const text = JSON.stringify(db);
  if (fs.existsSync(DB_FILE)) {
    /* keep the current good copy as db.prev.json before replacing it */
    const hold = PREV_FILE + '.tmp';
    try {
      fs.rmSync(hold, { force: true });
      try { fs.linkSync(DB_FILE, hold); } catch { fs.copyFileSync(DB_FILE, hold); }
      retry(() => fs.renameSync(hold, PREV_FILE));
    } catch (e) { console.error('Could not keep the previous copy:', e.message); }
  }
  writeSafe(DB_FILE, text, TMP_FILE);
  cache = { stamp: stamp(), text };
}
function backupFiles() {
  let names = []; try { names = fs.readdirSync(BACKUP_DIR); } catch {}
  return names.filter(n => n.endsWith('.json.gz') && BACKUP_ID.test(n.slice(0, -8))).sort().reverse();
}
/* text of the current database; repairs a damaged file from the newest readable copy */
function loadText() {
  let raw, why;
  try {
    const st = stamp();
    if (cache && cache.stamp === st) return cache.text;
    raw = fs.readFileSync(DB_FILE, 'utf8');
    parseDb(raw);
    cache = { stamp: st, text: raw };
    return raw;
  } catch (e) {
    if (e.code && e.code !== 'ENOENT') throw fail(503, 'The data file cannot be opened right now (' + e.code + '). Nothing was changed. Please try again.');
    why = e.code === 'ENOENT' ? 'missing' : 'damaged';
  }
  const copies = [TMP_FILE, PREV_FILE].filter(f => fs.existsSync(f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const backups = backupFiles();
  if (why === 'missing' && !copies.length && !backups.length) return null; // true first run
  if (why === 'damaged') fs.copyFileSync(DB_FILE, path.join(DATA_DIR, `db.damaged-${newId('x').slice(0, -2)}.json`));
  for (const src of [...copies, ...backups.map(n => path.join(BACKUP_DIR, n))]) {
    try {
      const buf = fs.readFileSync(src), db = parseDb(src.endsWith('.gz') ? zlib.gunzipSync(buf) : buf);
      db.recoveries = [{ at: Date.now(), why, from: path.basename(src) }, ...(db.recoveries || [])].slice(0, 10);
      const text = JSON.stringify(db);
      writeSafe(DB_FILE, text, DB_FILE + '.fix'); // db.prev.json stays as it is
      cache = { stamp: stamp(), text };
      console.error(`db.json was ${why} — recovered from ${path.basename(src)}`);
      return text;
    } catch (e) { console.error('Cannot recover from ' + path.basename(src) + ':', e.message); }
  }
  throw fail(503, `The data file is ${why} and no readable copy was found. MegaPOS stopped so nothing is overwritten. Do not delete anything in ${DATA_DIR} — ask for help.`);
}

/* ---------- backups ---------- */
/* text = full JSON of the database at this moment */
function addBackup(text, reason) {
  writeSafe(path.join(BACKUP_DIR, newId(reason) + '.json.gz'), zlib.gzipSync(Buffer.from(text)));
  expired(backupFiles().map(n => n.slice(0, -8))).forEach(x => fs.rmSync(path.join(BACKUP_DIR, x + '.json.gz'), { force: true }));
}
async function listBackups() {
  return backupFiles().map(n => { const id = n.slice(0, -8); return { id, at: idTime(id), reason: id.split('-')[2], size: fs.statSync(path.join(BACKUP_DIR, n)).size }; });
}
async function readBackup(id) {
  let data;
  if (BACKUP_ID.test(id)) try { data = fs.readFileSync(path.join(BACKUP_DIR, id + '.json.gz')); } catch {}
  if (!data) throw fail(404, 'No such backup');
  try { return parseDb(zlib.gunzipSync(data)); } catch { throw fail(422, 'This backup cannot be read. Choose another one.'); }
}

/* ---------- read ---------- */
async function read() {
  const text = loadText(), db = text && JSON.parse(text);
  if (!db || upgradeDue(db)) return (await mutate(() => null)).db; // first run, or runs the upgrade
  return db;
}

/* the same data without a fresh copy: only for looking, never change what this returns */
async function peek() {
  const text = loadText();
  if (text && cache.db && cache.text === text) return cache.db;
  const db = await read();
  if (cache) cache.db = cache.text === text ? db : null;
  return db;
}

/* ---------- mutate: fn(db) mutates the object; persisted atomically after it returns ---------- */
async function mutate(fn, opts = {}) {
  const run = localChain.then(async () => {
    const text = loadText(), db = text && JSON.parse(text);
    if (db) { hooks.check(db); saves = Math.max(saves, +db.saves || 0); }
    const out = await applyChange(db, text, fn, opts, { addBackup, failed: e => { backupError = e; } });
    if (text && out.result && out.result.code >= 400) { // refused: nothing is saved, only that today's backup exists
      const old = JSON.parse(text); if (!upgradeDue(old) && old.lastBackupDay !== out.db.lastBackupDay) { old.lastBackupDay = out.db.lastBackupDay; saveLocal(old); }
    } else if (JSON.stringify(out.db) !== text) saveLocal(out.db);
    return out;
  });
  localChain = run.catch(() => {}).then(() => hooks.saved());
  return run;
}

const { restore, backupNow } = require('./store-common').backupActions({ read, mutate, readBackup });

module.exports = CLOUD ? { ...require('./store-pg').current(), within: require('./store-pg').within, DATA_DIR, CLOUD } : { meta: () => hooks.meta(), hooks, local: { text: () => { const t = loadText(); if (!t) throw fail(503, 'There are no records yet'); return t; }, writeSafe, idle: () => localChain }, read, peek, mutate, restore, listBackups, readBackup, backupNow,
  status: () => ({ backupError }), DATA_DIR, CLOUD };
