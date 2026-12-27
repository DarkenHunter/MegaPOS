/* MegaPOS — storage layer.
   Cloud: Postgres (Vercel Postgres / Neon / Supabase / Railway) when DATABASE_URL is set —
          one gzipped JSONB blob per restaurant, writes serialized with SELECT ... FOR UPDATE.
   Local: data/db.json (atomic writes) so the mini-PC / offline mode stays dependency-free. */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const core = require('./core');

const DB_FILE = path.join(__dirname, 'data', 'db.json');
const CLOUD = !!process.env.DATABASE_URL;
let pool = null, localChain = Promise.resolve(), tableReady = false;

function getPool() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ssl: /sslmode=(require|verify)/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

/* ---------- read (auto-seeds an empty store) ---------- */
async function read() {
  if (!CLOUD) {
    try {
      const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if ((db.menuVer || 0) < 13) { await mutate(() => null, { prune: false }); return read(); } // runs migration without deleting history
      return db;
    } catch { return initLocal(); }
  }
  const p = getPool();
  try {
    const r = await p.query('SELECT data FROM megapos_state WHERE id = 1');
    if (!r.rows.length) { await mutate(() => null); return read(); }
    const db = JSON.parse(zlib.gunzipSync(r.rows[0].data).toString('utf8'));
    if ((db.menuVer || 0) < 13) { await mutate(() => null, { prune: false }); return read(); } // runs migration without deleting history
    return db;
  } catch (e) {
    if (String(e.code) === '42P01') { await mutate(() => null); return read(); } // table missing yet
    throw e;
  }
}
async function initLocal() {
  await mutate(() => null);
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

/* ---------- mutate: fn(db) mutates the object; persisted atomically after it returns ---------- */
async function mutate(fn, opts = {}) {
  if (!CLOUD) {
    const run = localChain.then(async () => {
      let db; try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = core.seed(); }
      core.migrateMenu(db); if (opts.prune !== false) core.prune(db);
      const result = await fn(db);
      fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
      return { db, result };
    });
    localChain = run.catch(() => {});
    return run;
  }
  const p = getPool();
  const c = await p.connect();
  try {
    await c.query('BEGIN');
    if (!tableReady) {
      await c.query('CREATE TABLE IF NOT EXISTS megapos_state (id int PRIMARY KEY, data bytea NOT NULL)');
      tableReady = true;
    }
    const r = await c.query('SELECT data FROM megapos_state WHERE id = 1 FOR UPDATE');
    let db = r.rows.length ? JSON.parse(zlib.gunzipSync(r.rows[0].data).toString('utf8')) : core.seed();
    core.migrateMenu(db); if (opts.prune !== false) core.prune(db);
    const result = await fn(db);
    const blob = zlib.gzipSync(Buffer.from(JSON.stringify(db)));
    await c.query('INSERT INTO megapos_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [blob]);
    await c.query('COMMIT');
    return { db, result };
  } catch (e) {
    if (String(e.code) === '42P01') tableReady = false;
    try { await c.query('ROLLBACK'); } catch {}
    throw e;
  } finally { c.release(); }
}

module.exports = { read, mutate, CLOUD };
