/* MegaPOS — cloud storage: many restaurants in one Postgres database.

   How restaurants are kept apart
   - Every row carries restaurant_id, and Postgres row-level security only shows rows of the restaurant
     set for the current transaction. A forgotten WHERE cannot reach another restaurant.
   - All restaurant work goes through tx(): it switches to the restricted role megapos_app first.
     That matters because the login in DATABASE_URL usually skips row-level security (Neon, Supabase).
   - Which restaurant a request is for comes from its address: /r/<id> (api.js calls within()), or the one this
     deployment serves. Knowing an address opens nothing: people sign in to one restaurant only (access.js).
   - The tables of the MegaPOS team (mp_team…, mp_payments, mp_visits) and of organisations (mp_org_people…) are closed to megapos_app,
     so no restaurant can read them. An organisation reads its restaurants one by one, each inside its own walls (org.js).

   How records are kept
   - One row per order, bill, menu item, expense, setting... The app still works with one db object:
     tx loads it (only rows changed since last time), the rules in core.js run, and only changed rows are written.
   - Each change raises the restaurant's rev. Rows remember their rev; mp_changes keeps what changed.
   - A server that just started has nothing in memory. It takes the compressed copy in mp_packs and only the rows that are newer,
     so waking up costs a tenth of the traffic. The rows are always the truth: a pack that does not add up is not used.

   How often the database may be woken is decided in pace.js; here the time it is awake is counted. */
const zlib = require('zlib');
const { AsyncLocalStorage } = require('async_hooks');
const core = require('./core');
const rhythm = require('./pace');
const { firstShare } = require('./roles');
const { QUIET, HUSH, flatten, build, place, delta, label, diff } = require('./rows');
const { fail, isDb, parseDb, newId, idTime, upgradeDue, BACKUP_ID, expired, applyChange, backupActions } = require('./store-common');

const SCHEMA = 6;
const RID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/* ---------- connection ---------- */
let pool = null;
function getPool() {
  if (!pool) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      ssl: /sslmode=(require|verify)/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
    });
    pool.on('error', e => console.error('Database connection lost:', e.message)); // an idle connection closed: the next request opens a new one
  }
  return pool;
}
async function inTx(begin, fn) {
  const c = await getPool().connect();
  let broken = false;
  try {
    await c.query(begin);
    const out = await fn(c);
    await c.query(out && out.undo ? 'ROLLBACK' : 'COMMIT');
    return out;
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch { broken = true; }
    if (e.code === '55P03') throw fail(503, 'Another device is saving right now. Please try again');
    throw e;
  } finally { c.release(broken); }
}
/* from here on this transaction can only see and change one restaurant */
const asRestaurant = rid => {
  if (!RID.test(rid)) throw fail(400, 'Bad restaurant id');
  return `SET LOCAL ROLE megapos_app; SET LOCAL megapos.restaurant = '${rid}'; SET LOCAL lock_timeout = '10s'; SET LOCAL idle_in_transaction_session_timeout = '20s'`;
};
const tx = (rid, write, fn) => inTx(`BEGIN${write ? '' : ' ISOLATION LEVEL REPEATABLE READ READ ONLY'}; ${asRestaurant(rid)}`, fn);

/* ---------- tables ---------- */
const mine = 'restaurant_id = current_setting(\'megapos.restaurant\', true)';
const DDL = `
CREATE TABLE mp_schema (v int NOT NULL);
CREATE TABLE mp_restaurants (id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'), name text NOT NULL, status text NOT NULL DEFAULT 'active', rev bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mp_organisations (id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,39}$'), name text NOT NULL, kind text NOT NULL CHECK (kind IN ('branches', 'foodcourt')), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mp_org_restaurants (org_id text NOT NULL REFERENCES mp_organisations, restaurant_id text NOT NULL REFERENCES mp_restaurants, added_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id, restaurant_id));
CREATE TABLE mp_records (restaurant_id text NOT NULL REFERENCES mp_restaurants, kind text NOT NULL, key text NOT NULL, pos float8 NOT NULL, rev bigint NOT NULL, data json NOT NULL, PRIMARY KEY (restaurant_id, kind, key));
CREATE INDEX mp_records_rev ON mp_records (restaurant_id, rev);
CREATE TABLE mp_changes (restaurant_id text NOT NULL REFERENCES mp_restaurants, rev bigint NOT NULL, n int NOT NULL, at timestamptz NOT NULL DEFAULT now(), actor text, action text, kind text NOT NULL, key text NOT NULL, op text NOT NULL CHECK (op IN ('add', 'edit', 'delete', 'import')), delta json, PRIMARY KEY (restaurant_id, rev, n));
CREATE TABLE mp_backups (restaurant_id text NOT NULL REFERENCES mp_restaurants, id text NOT NULL, size int NOT NULL, data bytea NOT NULL, PRIMARY KEY (restaurant_id, id));

DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'megapos_app') THEN CREATE ROLE megapos_app NOLOGIN; END IF; END $$;
DO $$ BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN IF NOT pg_has_role(current_user, 'megapos_app', 'SET') THEN GRANT megapos_app TO CURRENT_USER; END IF;
  ELSIF NOT pg_has_role(current_user, 'megapos_app', 'MEMBER') THEN GRANT megapos_app TO CURRENT_USER; END IF;
END $$;
DO $$ BEGIN EXECUTE format('GRANT USAGE ON SCHEMA %I TO megapos_app', current_schema()); END $$;
REVOKE ALL ON mp_schema, mp_restaurants, mp_organisations, mp_org_restaurants, mp_records, mp_changes, mp_backups FROM PUBLIC;
ALTER TABLE mp_schema ENABLE ROW LEVEL SECURITY;
ALTER TABLE mp_restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE mp_organisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE mp_org_restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE mp_records ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_records FORCE ROW LEVEL SECURITY;
ALTER TABLE mp_changes ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_changes FORCE ROW LEVEL SECURITY;
ALTER TABLE mp_backups ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_backups FORCE ROW LEVEL SECURITY;
CREATE POLICY own ON mp_restaurants TO megapos_app USING (id = current_setting('megapos.restaurant', true)) WITH CHECK (id = current_setting('megapos.restaurant', true));
CREATE POLICY own ON mp_records TO megapos_app USING (${mine}) WITH CHECK (${mine});
CREATE POLICY own ON mp_changes TO megapos_app USING (${mine}) WITH CHECK (${mine});
CREATE POLICY own ON mp_backups TO megapos_app USING (${mine}) WITH CHECK (${mine});
GRANT SELECT, UPDATE (rev, name) ON mp_restaurants TO megapos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON mp_records TO megapos_app;
GRANT SELECT, INSERT ON mp_changes TO megapos_app;
GRANT SELECT, INSERT, DELETE ON mp_backups TO megapos_app;
INSERT INTO mp_schema VALUES (1);`;

/* version 2: subscriptions, features and the MegaPOS team (team.js). Only adds, so restaurants keep working as they were */
const DDL2 = `
ALTER TABLE mp_restaurants ADD area text NOT NULL DEFAULT '', ADD owner_name text NOT NULL DEFAULT '', ADD phone text NOT NULL DEFAULT '', ADD note text NOT NULL DEFAULT '',
  ADD price int NOT NULL DEFAULT 0, ADD paid_until date, ADD features json NOT NULL DEFAULT '{}', ADD main boolean NOT NULL DEFAULT false, ADD last_at timestamptz, ADD deleted_at timestamptz;
UPDATE mp_restaurants SET main = true WHERE (SELECT count(*) FROM mp_restaurants) = 1;
CREATE UNIQUE INDEX mp_restaurants_main ON mp_restaurants (main) WHERE main;
GRANT UPDATE (last_at) ON mp_restaurants TO megapos_app;
CREATE TABLE mp_features (id text PRIMARY KEY, stage text NOT NULL CHECK (stage IN ('off', 'test', 'selected', 'everyone')), at timestamptz NOT NULL DEFAULT now());
CREATE TABLE mp_team (id text PRIMARY KEY, name text NOT NULL, email text NOT NULL, role text NOT NULL CHECK (role IN ('admin', 'support')), active boolean NOT NULL DEFAULT true, pw text, totp text, totp_step bigint NOT NULL DEFAULT 0, tries int NOT NULL DEFAULT 0, wait_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz, deleted_at timestamptz);
CREATE UNIQUE INDEX mp_team_email ON mp_team (email) WHERE deleted_at IS NULL;
CREATE TABLE mp_team_codes (h text PRIMARY KEY, member_id text REFERENCES mp_team, until timestamptz NOT NULL, draft json);
CREATE TABLE mp_team_sessions (h text PRIMARY KEY, member_id text NOT NULL REFERENCES mp_team, at timestamptz NOT NULL DEFAULT now(), until timestamptz NOT NULL);
CREATE TABLE mp_visits (id text PRIMARY KEY, h text NOT NULL UNIQUE, session text NOT NULL, member_id text NOT NULL REFERENCES mp_team, who text NOT NULL, restaurant_id text NOT NULL REFERENCES mp_restaurants, at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, changes int NOT NULL DEFAULT 0);
CREATE INDEX mp_visits_at ON mp_visits (at);
CREATE TABLE mp_payments (id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES mp_restaurants, at timestamptz NOT NULL DEFAULT now(), who text NOT NULL, amount int NOT NULL, method text NOT NULL, months int NOT NULL, note text NOT NULL DEFAULT '', until_before date, until_after date NOT NULL, status_before text NOT NULL, undone_at timestamptz, undone_by text);
CREATE INDEX mp_payments_r ON mp_payments (restaurant_id, at);
CREATE TABLE mp_team_log (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), who text NOT NULL, restaurant_id text REFERENCES mp_restaurants, text text NOT NULL);
REVOKE ALL ON mp_features, mp_team, mp_team_codes, mp_team_sessions, mp_visits, mp_payments, mp_team_log FROM PUBLIC;
${['features', 'team', 'team_codes', 'team_sessions', 'visits', 'payments', 'team_log'].map(t => `ALTER TABLE mp_${t} ENABLE ROW LEVEL SECURITY;`).join(' ')}
CREATE POLICY everyone ON mp_features FOR SELECT TO megapos_app USING (true);
GRANT SELECT ON mp_features TO megapos_app;
INSERT INTO mp_schema VALUES (2);`;

/* version 3: the main computer of a restaurant (sync-cloud.js). src = the computer that wrote a row last, null when it was changed online */
const DDL3 = `
ALTER TABLE mp_records ADD src text, ADD at timestamptz NOT NULL DEFAULT now();
CREATE TABLE mp_links (id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES mp_restaurants, name text NOT NULL, h text NOT NULL UNIQUE, secret text NOT NULL, made_by text NOT NULL, made_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), rev bigint NOT NULL DEFAULT 0, version text NOT NULL DEFAULT '', app text NOT NULL DEFAULT '', ended_at timestamptz, ended_by text);
CREATE UNIQUE INDEX mp_links_one ON mp_links (restaurant_id) WHERE ended_at IS NULL;
CREATE TABLE mp_link_codes (h text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES mp_restaurants, who text NOT NULL, until timestamptz NOT NULL);
CREATE TABLE mp_emergency (id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, at timestamptz NOT NULL DEFAULT now(), given_at timestamptz, given_by text);
REVOKE ALL ON mp_links, mp_link_codes, mp_emergency FROM PUBLIC;
ALTER TABLE mp_links ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_link_codes ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_emergency ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON mp_links FOR SELECT TO megapos_app USING (${mine});
GRANT SELECT (id, restaurant_id, name, seen_at, rev, ended_at) ON mp_links TO megapos_app;
INSERT INTO mp_schema VALUES (3);`;

/* version 4: organisations (org.js): what each restaurant shares with them, their people, visits and log */
const ORG_TABLES = ['people', 'codes', 'sessions', 'visits', 'log'].map(t => 'mp_org_' + t);
const DDL4 = `
ALTER TABLE mp_organisations ADD deleted_at timestamptz;
ALTER TABLE mp_org_restaurants ADD show json NOT NULL DEFAULT '{}';
UPDATE mp_org_restaurants x SET show = (CASE o.kind WHEN 'branches' THEN '${JSON.stringify(firstShare('branches'))}' ELSE '${JSON.stringify(firstShare('foodcourt'))}' END)::json FROM mp_organisations o WHERE o.id = x.org_id;
CREATE TABLE mp_org_people (id text PRIMARY KEY, org_id text NOT NULL REFERENCES mp_organisations, name text NOT NULL, login text NOT NULL, title text NOT NULL DEFAULT '', owner boolean NOT NULL DEFAULT false, manage boolean NOT NULL DEFAULT false, can json NOT NULL DEFAULT '[]', only_rests json, active boolean NOT NULL DEFAULT true, pw text, tries int NOT NULL DEFAULT 0, wait_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz, deleted_at timestamptz);
CREATE UNIQUE INDEX mp_org_people_login ON mp_org_people (org_id, login) WHERE deleted_at IS NULL;
CREATE TABLE mp_org_codes (h text PRIMARY KEY, person_id text NOT NULL REFERENCES mp_org_people, until timestamptz NOT NULL);
CREATE TABLE mp_org_sessions (h text PRIMARY KEY, org_id text NOT NULL REFERENCES mp_organisations, person_id text REFERENCES mp_org_people, team_session text, until timestamptz NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(), CHECK ((person_id IS NULL) <> (team_session IS NULL)));
CREATE TABLE mp_org_visits (id text PRIMARY KEY, h text NOT NULL UNIQUE, session text NOT NULL, org_id text NOT NULL REFERENCES mp_organisations, person_id text NOT NULL REFERENCES mp_org_people, restaurant_id text NOT NULL REFERENCES mp_restaurants, at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, changes int NOT NULL DEFAULT 0);
CREATE TABLE mp_org_log (id bigserial PRIMARY KEY, org_id text NOT NULL REFERENCES mp_organisations, at timestamptz NOT NULL DEFAULT now(), who text NOT NULL, text text NOT NULL);
CREATE INDEX mp_org_log_o ON mp_org_log (org_id, id);
REVOKE ALL ON ${ORG_TABLES.join(', ')} FROM PUBLIC;
${ORG_TABLES.map(t => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join(' ')}
CREATE POLICY own ON mp_org_restaurants FOR SELECT TO megapos_app USING (${mine});
CREATE POLICY own ON mp_organisations FOR SELECT TO megapos_app USING (id IN (SELECT x.org_id FROM mp_org_restaurants x WHERE x.${mine}));
GRANT SELECT (org_id, restaurant_id, show) ON mp_org_restaurants TO megapos_app;
GRANT SELECT (id, name, kind, deleted_at) ON mp_organisations TO megapos_app;
INSERT INTO mp_schema VALUES (4);`;

/* version 5: the day and night cycle (pace.js). watched_at = somebody looked at this restaurant online */
const DDL5 = `
CREATE TABLE IF NOT EXISTS mp_options (key text PRIMARY KEY, value json NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS mp_usage (month text PRIMARY KEY, seconds float8 NOT NULL DEFAULT 0, last_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS mp_packs (restaurant_id text PRIMARY KEY REFERENCES mp_restaurants, rev bigint NOT NULL, data bytea NOT NULL);
ALTER TABLE mp_links ADD COLUMN IF NOT EXISTS watched_at timestamptz;
REVOKE ALL ON mp_options, mp_usage, mp_packs FROM PUBLIC;
ALTER TABLE mp_options ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE mp_packs ENABLE ROW LEVEL SECURITY; ALTER TABLE mp_packs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own ON mp_packs;
CREATE POLICY own ON mp_packs TO megapos_app USING (${mine}) WITH CHECK (${mine});
GRANT SELECT, INSERT, UPDATE ON mp_packs TO megapos_app;
INSERT INTO mp_schema VALUES (5);`;

/* version 6: trusted computers for the console (skip the 6-digit code for 30 days on the same computer) */
const DDL6 = `
CREATE TABLE IF NOT EXISTS mp_team_devices (h text NOT NULL, member_id text NOT NULL REFERENCES mp_team, at timestamptz NOT NULL DEFAULT now(), until timestamptz NOT NULL, last_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (h, member_id));
CREATE INDEX IF NOT EXISTS mp_team_devices_m ON mp_team_devices (member_id);
REVOKE ALL ON mp_team_devices FROM PUBLIC;
ALTER TABLE mp_team_devices ENABLE ROW LEVEL SECURITY;
INSERT INTO mp_schema VALUES (6);`;

const EMPTY = 'The cloud database is connected but has no MegaPOS data in it. If this is a new restaurant, set MEGAPOS_SETUP=1 and redeploy. If you already had data, do not do that — check that DATABASE_URL points to the right database.';
const oneRow = async (c, sql, p) => (await c.query(sql, p)).rows[0];
/* pg_tables, not to_regclass: that one may answer from a memory older than the lock we just waited for */
const has = async (c, table) => !!await oneRow(c, 'SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename = $1', [table]);

async function version(c) {
  if (!await has(c, 'mp_schema')) return 0;
  const v = (await oneRow(c, 'SELECT max(v) v FROM mp_schema')).v;
  if (v > SCHEMA) throw fail(503, 'This database was updated by a newer MegaPOS. Please update this one too');
  return v;
}
/* creates the tables when needed, and moves the single restaurant of older versions into them. create = also on an empty database */
let ready = null;
function setup(create = process.env.MEGAPOS_SETUP === '1') {
  if (!ready) ready = prepare(create).catch(e => { ready = null; throw e; });
  return ready.then(beat);
}
/* ---------- day and night (pace.js) ---------- */
/* everything that asks the database something passes here: at most once a minute it adds the time since the last question */
let beaten = 0, plan = null, planUntil = 0;
async function beat() {
  const t = Date.now(), count = t - beaten >= 60000, look = t >= planUntil; if (!count && !look) return;
  if (count) beaten = t; if (look) planUntil = t + 5 * 60000;
  try {
    if (count) await getPool().query(`INSERT INTO mp_usage AS u (month, seconds) VALUES ($1, $2) ON CONFLICT (month) DO UPDATE SET seconds = u.seconds + least($2, extract(epoch FROM now() - u.last_at)), last_at = now()
      WHERE u.last_at < now() - interval '50 seconds'`, [rhythm.month(t), rhythm.AWAKE * 60]);
    if (look || !plan) { const r = (await getPool().query("SELECT (SELECT value FROM mp_options WHERE key = 'database') AS set, (SELECT seconds FROM mp_usage WHERE month = $1) AS s", [rhythm.month(t)])).rows[0]; plan = decide(r.set || {}, (r.s || 0) / 3600, t); }
  } catch (e) { planUntil = t + 60000; console.error('Counting the hours of the database:', e.message); } // never worth an error on screen
}
/* set { plan, every, night } is what the console chose. every 0 = by itself · night null = the usual one, false = none */
function decide(set, used, t) {
  const forced = ['paid', 'free'].includes(process.env.MEGAPOS_NEON) ? process.env.MEGAPOS_NEON : '', kind = forced || (set.plan === 'paid' ? 'paid' : 'free');
  const night = set.night === false ? null : Array.isArray(set.night) ? set.night : rhythm.NIGHT;
  return { plan: kind, forced: !!forced, used, own: set.every || 0, ownNight: night, every: kind === 'paid' ? 1 : set.every || rhythm.choose(used, t, night), night: kind === 'paid' ? null : night };
}
const pace = () => plan || decide({}, 0, Date.now());
async function setPace(set) {
  await setup(); await getPool().query("INSERT INTO mp_options (key, value) VALUES ('database', $1) ON CONFLICT (key) DO UPDATE SET value = $1, at = now()", [JSON.stringify(set)]);
  planUntil = 0; await beat(); return pace();
}
async function prepare(create) {
  const c = await getPool().connect();
  try { if (await version(c) === SCHEMA) return await checkRole(c); } finally { c.release(); }
  await inTx('BEGIN; SELECT pg_advisory_xact_lock(6342767)', async c => { // two servers starting together: one waits
    const v = await version(c), run = async sql => {
      try { await c.query(sql); } catch (e) { throw fail(503, 'The database could not be prepared, so nothing was changed: ' + e.message + (e.code === '42501' ? '. The login in DATABASE_URL must be allowed to create roles' : '')); }
    };
    if (v === SCHEMA) return;
    if (v) return run([DDL2, DDL3, DDL4, DDL5, DDL6].slice(v - 1).join(''));
    const old = await has(c, 'megapos_state') ? await oneRow(c, 'SELECT data FROM megapos_state WHERE id = 1') : null;
    if (!old && !create) throw fail(503, EMPTY);
    await run(DDL + DDL2 + DDL3 + DDL4 + DDL5 + DDL6);
    if (old) {
      let db; try { db = parseDb(zlib.gunzipSync(old.data)); } catch { throw fail(503, 'The existing MegaPOS data cannot be read, so nothing was changed. Ask for help'); }
      await insertRestaurant(c, db.settings.name, db, 'moved from the single-restaurant version'); // megapos_state itself stays as it was
    }
  });
  const c2 = await getPool().connect();
  try { await checkRole(c2); } finally { c2.release(); }
}
async function checkRole(c) {
  const r = await oneRow(c, "SELECT rolsuper OR rolbypassrls AS open FROM pg_roles WHERE rolname = 'megapos_app'");
  if (!r || r.open) throw fail(503, 'The database role megapos_app is missing or can see every restaurant. MegaPOS stopped to keep restaurants apart. Ask for help');
}

/* src = the main computer these rows come from */
async function writeRows(c, rid, rev, { write, gone, log }, { action, actor, src }) {
  for (let i = 0; i < write.length; i += 1000) {
    const w = write.slice(i, i + 1000);
    await c.query(`INSERT INTO mp_records (restaurant_id, kind, key, pos, rev, data, src) SELECT $1, k, id, p, $2, d::json, $7 FROM unnest($3::text[], $4::text[], $5::float8[], $6::text[]) AS t(k, id, p, d)
      ON CONFLICT (restaurant_id, kind, key) DO UPDATE SET pos = EXCLUDED.pos, rev = EXCLUDED.rev, data = EXCLUDED.data, src = EXCLUDED.src, at = now()`, [rid, rev, w.map(r => r.kind), w.map(r => r.key), w.map(r => r.pos), w.map(r => r.text), src || null]);
  }
  if (gone.length) await c.query('DELETE FROM mp_records r USING unnest($2::text[], $3::text[]) AS t(k, id) WHERE r.restaurant_id = $1 AND r.kind = t.k AND r.key = t.id', [rid, gone.map(r => r.kind), gone.map(r => r.key)]);
  for (let i = 0; i < log.length; i += 1000) {
    const l = log.slice(i, i + 1000);
    await c.query(`INSERT INTO mp_changes (restaurant_id, rev, n, actor, action, kind, key, op, delta) SELECT $1, $2, n, $3, $4, k, id, op, d::json FROM unnest($5::int[], $6::text[], $7::text[], $8::text[], $9::text[]) AS t(n, k, id, op, d)`,
      [rid, rev, actor || null, action || null, l.map((_, j) => i + j), l.map(r => r.kind), l.map(r => r.key), l.map(r => r.op), l.map(r => r.delta && JSON.stringify(r.delta))]);
  }
}

/* ---------- rows kept in memory, so a screen refresh only fetches what changed ---------- */
const cache = new Map(); // restaurant → { rev, rows }; rows are never changed in place
function remember(rid, entry) {
  const old = cache.get(rid);
  if (old && old.rev > entry.rev && !entry.whole) return; // a slower, older request finished later
  cache.delete(rid); cache.set(rid, entry);
  if (cache.size > 20) cache.delete(cache.keys().next().value);
}
async function load(c, rid, rev) {
  const from = cache.get(rid);
  if (from && from.rev === rev) return from;
  if (from && from.rev < rev) return newer(c, rid, rev, from);
  const packed = await unpack(c, rid, rev); // nothing in memory, or rev went back: the database itself was put back to an earlier moment
  if (packed) {
    const got = await newer(c, rid, rev, packed), n = [...got.rows.values()].reduce((s, m) => s + m.size, 0);
    if (n === (await oneRow(c, 'SELECT count(*)::int AS n FROM mp_records WHERE restaurant_id = $1', [rid])).n) return { ...got, whole: true };
    console.error('The packed records of', rid, 'do not add up, so every row is read');
  }
  return { ...await newer(c, rid, rev, NONE), whole: true };
}
const NONE = { rev: -1, rows: new Map() }, PACK = 150000;
async function unpack(c, rid, rev) {
  const p = await oneRow(c, 'SELECT rev::int AS rev, data FROM mp_packs WHERE restaurant_id = $1 AND rev <= $2', [rid, rev]); if (!p) return null;
  try { return { rev: p.rev, rows: new Map(JSON.parse(zlib.gunzipSync(p.data)).map(([kind, l]) => [kind, new Map(l.map(([key, pos, text, r]) => [key, { pos, text, rev: r }]))])) }; } catch { return null; }
}
/* a new pack, when much was newer than the old one. Without it everything still works */
async function repack(rid, { rev, rows }) {
  const data = zlib.gzipSync(JSON.stringify([...rows].map(([kind, m]) => [kind, [...m].map(([key, r]) => [key, r.pos, r.text, r.rev])])));
  await tx(rid, true, c => c.query('INSERT INTO mp_packs (restaurant_id, rev, data) VALUES ($1, $2, $3) ON CONFLICT (restaurant_id) DO UPDATE SET rev = $2, data = $3', [rid, rev, data]));
}
/* the rows of `from` and everything that changed since. extra = how much text that was */
async function newer(c, rid, rev, from) {
  const rows = new Map(from.rows), own = new Set(); let extra = 0;
  const kindOf = k => { if (!own.has(k)) { own.add(k); rows.set(k, new Map(rows.get(k))); } return rows.get(k); };
  if (from.rev >= 0) for (const d of (await c.query("SELECT DISTINCT kind, key FROM mp_changes WHERE restaurant_id = $1 AND rev > $2 AND op = 'delete'", [rid, from.rev])).rows) kindOf(d.kind).delete(d.key);
  for (const r of (await c.query('SELECT kind, key, pos, data::text AS text, rev::int AS rev FROM mp_records WHERE restaurant_id = $1 AND rev > $2', [rid, from.rev])).rows) { kindOf(r.kind).set(r.key, { pos: r.pos, text: r.text, rev: r.rev }); extra += r.text.length; }
  return { rev, rows, extra };
}
const after = ({ rows }, d, rev) => {
  const next = new Map(rows), own = new Set();
  const kindOf = k => { if (!own.has(k)) { own.add(k); next.set(k, new Map(next.get(k))); } return next.get(k); };
  d.gone.forEach(r => kindOf(r.kind).delete(r.key)); d.write.forEach(r => kindOf(r.kind).set(r.key, { pos: r.pos, text: r.text, rev }));
  return { rev, rows: next };
};
const dbOf = ({ rows }) => {
  const db = build(rows);
  if (!rows.size || !isDb(db)) throw fail(503, 'The records of this restaurant are missing or incomplete. MegaPOS stopped so nothing is overwritten. Ask for help');
  return db;
};

/* ---------- one restaurant, same functions as the local storage ---------- */
/* what is read about the restaurant itself with every request; the team's notes and prices stay out of it */
const META = `rev, name, status, paid_until::text AS paid_until, features, deleted_at IS NOT NULL AS gone, (SELECT json_object_agg(id, stage) FROM mp_features) AS stages,
  (SELECT json_build_object('id', l.id, 'name', l.name, 'at', (extract(epoch FROM l.seen_at) * 1000)::float8, 'waiting', (SELECT count(*) FROM mp_records x WHERE x.restaurant_id = l.restaurant_id AND x.rev > l.rev AND x.src IS NULL
    AND x.kind NOT IN ('sessions', 'logins', 'devices', 'activity', 'slAudit') AND NOT (x.kind = 'doc' AND x.key IN ('menuVer', 'lastBackupDay', 'recoveries')))) FROM mp_links l WHERE l.restaurant_id = mp_restaurants.id AND l.ended_at IS NULL) AS link,
  (SELECT json_agg(json_build_object('id', o.id, 'name', o.name, 'kind', o.kind, 'show', x.show) ORDER BY o.name, o.id) FROM mp_org_restaurants x JOIN mp_organisations o ON o.id = x.org_id WHERE x.restaurant_id = mp_restaurants.id AND o.deleted_at IS NULL) AS orgs`;
function open(rid) {
  if (!RID.test(rid)) throw fail(400, 'Bad restaurant id');
  let backupError = null, info = null;
  const known = r => {
    if (!r) throw fail(scope.getStore() ? 404 : 503, 'There is no restaurant with the id ' + rid);
    if (r.gone) throw fail(410, 'This restaurant was closed. Its data is kept: ask MegaPOS to open it again');
    info = { name: r.name, status: r.status, paid_until: r.paid_until, features: r.features, stages: r.stages, link: r.link, orgs: r.orgs || [] }; return r;
  };
  async function fetchRows() {
    await setup();
    const got = await tx(rid, false, async c => {
      const r = known(await oneRow(c, `SELECT ${META} FROM mp_restaurants WHERE id = $1`, [rid]));
      return load(c, rid, +r.rev);
    });
    remember(rid, got); const much = got.whole && got.extra > PACK; got.whole = false;
    if (much) await repack(rid, got).catch(e => console.error('Packing the records:', e.message));
    return got;
  }
  const upgraded = async db => upgradeDue(db) ? (await mutate(() => null, { action: 'upgrade' })).db : db;
  const read = async () => upgraded(dbOf(await fetchRows()));
  /* the same data without a fresh copy: only for looking, never change what this returns */
  async function peek() { const got = await fetchRows(); return got.db || (got.db = await upgraded(dbOf(got))); }
  async function mutate(fn, opts = {}) {
    await setup();
    let entry, whole, failed = backupError;
    const out = await tx(rid, true, async c => {
      const r = known(await oneRow(c, `SELECT ${META} FROM mp_restaurants WHERE id = $1 FOR UPDATE`, [rid])); // this restaurant's changes wait in line; others do not
      const cur = await load(c, rid, +r.rev), db = dbOf(cur); if (cur.whole && cur.extra > PACK) whole = cur;
      const o = await applyChange(db, JSON.stringify(db), fn, opts, {
        failed: e => { failed = e; },
        addBackup: async (text, reason) => {
          await c.query('SAVEPOINT backup');
          try { await addBackup(c, text, reason); } catch (e) { await c.query('ROLLBACK TO SAVEPOINT backup'); throw e; }
        } });
      if (o.result && o.result.code >= 400) return { ...o, undo: true }; // refused: nothing is saved
      const d = diff(cur.rows, o.db), rev = cur.rev + 1, name = String(o.db.settings.name || r.name).slice(0, 200);
      if (!d.write.length && !d.gone.length) { entry = cur; return o; }
      await writeRows(c, rid, rev, d, opts);
      await c.query(`UPDATE mp_restaurants SET rev = $2, name = $3${opts.support ? '' : ', last_at = now()'} WHERE id = $1`, [rid, rev, name]); // last_at: when the restaurant itself last used it
      entry = after(cur, d, rev);
      return o;
    });
    if (entry) { remember(rid, entry); backupError = failed; }
    if (whole) { whole.whole = false; await repack(rid, whole).catch(e => console.error('Packing the records:', e.message)); }
    return { db: out.db, result: out.result };
  }
  async function addBackup(c, text, reason) {
    const data = zlib.gzipSync(Buffer.from(text));
    await c.query('INSERT INTO mp_backups (restaurant_id, id, size, data) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [rid, newId(reason), data.length, data]);
    const old = expired((await c.query('SELECT id FROM mp_backups WHERE restaurant_id = $1 ORDER BY id DESC', [rid])).rows.map(x => x.id));
    if (old.length) await c.query('DELETE FROM mp_backups WHERE restaurant_id = $1 AND id = ANY($2)', [rid, old]);
  }
  async function listBackups() {
    await setup();
    return tx(rid, false, async c => (await c.query('SELECT id, size FROM mp_backups WHERE restaurant_id = $1 ORDER BY id DESC', [rid])).rows.map(r => ({ id: r.id, at: idTime(r.id), reason: r.id.split('-')[2], size: r.size })));
  }
  async function readBackup(id) {
    await setup();
    const r = BACKUP_ID.test(id) && await tx(rid, false, c => oneRow(c, 'SELECT data FROM mp_backups WHERE restaurant_id = $1 AND id = $2', [rid, id]));
    if (!r) throw fail(404, 'No such backup');
    try { return parseDb(zlib.gunzipSync(r.data)); } catch { throw fail(422, 'This backup cannot be read. Choose another one.'); }
  }
  async function deleteBackup(id) {
    await setup();
    if (!BACKUP_ID.test(id)) throw fail(400, 'Bad backup id');
    return tx(rid, true, async c => (await c.query('DELETE FROM mp_backups WHERE restaurant_id = $1 AND id = $2', [rid, id])).rowCount > 0);
  }
  /* newest first */
  const history = async (limit = 50) => { await setup(); return tx(rid, false, async c => (await c.query('SELECT rev, at, actor, action, kind, key, op, delta FROM mp_changes WHERE restaurant_id = $1 ORDER BY rev DESC, n LIMIT $2', [rid, limit])).rows); };
  /* changes of settings and menu items that can be put back one by one */
  const edits = (limit = 300) => tx(rid, false, async c => (await c.query("SELECT rev::int, n, at, actor, action, kind, key, delta FROM mp_changes WHERE restaurant_id = $1 AND kind IN ('settings', 'menu') AND op = 'edit' ORDER BY rev DESC, n LIMIT $2", [rid, limit])).rows);
  return { id: rid, read, peek, mutate, listBackups, readBackup, deleteBackup, history, edits, meta: () => info && { ...info, pace: pace() }, known, // known: sync-cloud.js
    ...backupActions({ read, mutate, readBackup }), status: () => ({ backupError }) };
}

/* ---------- the restaurant of this request ---------- */
const scope = new AsyncLocalStorage(), stores = new Map();
const store = rid => { if (!stores.has(rid)) { if (stores.size > 500) stores.clear(); stores.set(rid, open(rid)); } return stores.get(rid); };
/* everything fn does belongs to this restaurant */
const within = (rid, fn) => { if (!RID.test(rid)) throw fail(400, 'Bad restaurant id'); return scope.run(rid, fn); };
/* the one a deployment with a plain address serves: MEGAPOS_RESTAURANT, else the main one (the first in the database) */
let chosen = null;
const now = () => scope.getStore() ? store(scope.getStore()) : chosen;
async function which() {
  if (scope.getStore()) return now();
  if (chosen) return chosen;
  await setup();
  const want = (process.env.MEGAPOS_RESTAURANT || '').trim();
  const list = (await getPool().query('SELECT id FROM mp_restaurants ORDER BY main DESC, created_at LIMIT 2')).rows, main = (await getPool().query('SELECT id FROM mp_restaurants WHERE main')).rows[0];
  if (!want && !list.length) {
    if (process.env.MEGAPOS_SETUP !== '1') throw fail(503, EMPTY);
    return chosen = store(await createRestaurant({ onlyFirst: true }));
  }
  if (!want && list.length > 1 && !main) throw Object.assign(fail(503, 'This address serves several restaurants. Open the address you got from MegaPOS'), { choose: 1 });
  return chosen = store(want || (main || list[0]).id);
}
const current = () => Object.fromEntries(['read', 'peek', 'mutate', 'restore', 'listBackups', 'readBackup', 'backupNow'].map(k => [k, async (...a) => (await which())[k](...a)]).concat([['status', () => now() ? now().status() : { backupError: null }], ['meta', () => now() ? now().meta() : null]]));

/* ---------- managing restaurants and organisations (manage.js and the MegaPOS console) ---------- */
const slug = name => String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
async function freeId(c, table, name, first) {
  const base = slug(name) || first;
  for (let n = 1; ; n++) { const id = n === 1 ? base : base + '-' + n; if (!await oneRow(c, `SELECT 1 FROM ${table} WHERE id = $1`, [id])) return id; }
}
/* writes the records, then reads them back and compares before the transaction may finish */
async function insertRestaurant(c, name, db, why) {
  const id = await freeId(c, 'mp_restaurants', name, 'restaurant');
  await c.query('INSERT INTO mp_restaurants (id, name, rev, main) SELECT $1, $2, 1, NOT EXISTS (SELECT FROM mp_restaurants)', [id, String(name || 'Restaurant').slice(0, 200)]);
  await c.query(asRestaurant(id));
  const d = diff(new Map(), db);
  await writeRows(c, id, 1, { ...d, log: [{ kind: 'restaurant', key: id, op: 'import', delta: { records: d.write.length } }] }, { action: why });
  const back = build((await load(c, id, 1)).rows), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(db), ...Object.keys(back)])) {
    const a = db[k], b = back[k], ok = k === 'settings' ? same(Object.entries(a).filter(e => e[1] !== undefined).sort(), Object.entries(b).sort()) : same(a, b) || (a === undefined && Array.isArray(b) && !b.length);
    if (!ok) throw fail(500, `Checking the saved records failed at "${k}", so nothing was changed`);
  }
  await c.query('RESET ROLE');
  return id;
}
const clean = v => { const s = String(v || '').trim().replace(/\s+/g, ' '); if (!s || s.length > 100) throw fail(400, 'Give a name of 1 to 100 characters'); return s; };
/* start: sample = the example data, the restaurant removes it with "Start with real data" · menu = only the example menu and tables · empty */
async function createRestaurant({ name, onlyFirst, start = 'sample', also }) {
  await setup();
  const db = core.seed(); core.migrateMenu(db);
  if (name !== undefined) db.settings.name = clean(name);
  if (start !== 'sample') core.goLive(db, { staff: true, menu: start === 'empty' });
  return inTx('BEGIN; SELECT pg_advisory_xact_lock(6342768)', async c => {
    const first = onlyFirst && await oneRow(c, 'SELECT id FROM mp_restaurants ORDER BY created_at LIMIT 1'); // another server was quicker
    if (first) return first.id;
    const id = await insertRestaurant(c, db.settings.name, db, 'created');
    if (also) await also(c, id); // details that must be saved together with it, or not at all
    return id;
  });
}
async function createOrganisation({ name, kind, also }) {
  await setup(); name = clean(name);
  if (!['branches', 'foodcourt'].includes(kind)) throw fail(400, 'The kind must be branches or foodcourt');
  return inTx('BEGIN; SELECT pg_advisory_xact_lock(6342768)', async c => { const id = await freeId(c, 'mp_organisations', name, 'organisation'); await c.query('INSERT INTO mp_organisations (id, name, kind) VALUES ($1, $2, $3)', [id, name, kind]); if (also) await also(c, id); return id; });
}
/* the restaurant joins an organisation, which sees at first what its kind says */
const join = (c, org, restaurant, kind) => c.query('INSERT INTO mp_org_restaurants (org_id, restaurant_id, show) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [org, restaurant, JSON.stringify(firstShare(kind))]);
async function link(restaurant, org) {
  await setup();
  for (const [t, id, what] of [['mp_restaurants', restaurant, 'restaurant'], ['mp_organisations', org, 'organisation']]) if (!(await getPool().query(`SELECT 1 FROM ${t} WHERE id = $1`, [id])).rows.length) throw fail(404, `There is no ${what} with the id ${id}`);
  const o = (await getPool().query('SELECT kind, deleted_at FROM mp_organisations WHERE id = $1', [org])).rows[0]; if (o.deleted_at) throw fail(410, 'This organisation was deleted. Restore it in the console first');
  await join(getPool(), org, restaurant, o.kind);
}
async function list() {
  await setup();
  const q = async s => (await getPool().query(s)).rows;
  return { restaurants: await q("SELECT r.id, r.name, r.status, r.main, r.deleted_at, r.rev::int AS changes, r.created_at, coalesce((SELECT array_agg(org_id ORDER BY org_id) FROM mp_org_restaurants o WHERE o.restaurant_id = r.id), '{}') AS organisations FROM mp_restaurants r ORDER BY r.created_at"),
    organisations: await q('SELECT id, name, kind, created_at, deleted_at FROM mp_organisations ORDER BY created_at') };
}
const forget = rid => { cache.delete(rid); stores.delete(rid); };
const close = async () => { const p = pool; pool = null; ready = null; chosen = null; cache.clear(); stores.clear(); beaten = planUntil = 0; plan = null; if (p) await p.end(); };

/* the tables of the MegaPOS team, reached with the database login itself: only team.js, org.js and manage.js use this */
const office = { q: async (sql, p) => { await setup(); return (await getPool().query(sql, p)).rows; }, tx: async fn => { await setup(); return inTx('BEGIN; SET LOCAL lock_timeout = \'10s\'', fn); } };

/* what sync-cloud.js needs to take in the rows of a main computer */
const inner = { tx, META, oneRow, writeRows, asRestaurant };

module.exports = { SCHEMA, inner, pace, setPace, rid: async () => (await which()).id, open: store, forget, within, office, current, setup, createRestaurant, createOrganisation, join, link, list, close, _test: { tx, inTx, getPool, flatten, build, diff, place, delta, cache } };
