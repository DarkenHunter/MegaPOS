/* MegaPOS — a copy of the whole online database, kept outside of it. The database being lost, emptied or locked away is the one
   thing the backups inside it cannot help with.

   - One file: every restaurant, organisation, the team, payments and links. Each line is a table name and one row, as the database gives it.
     Not in it: sign-ins that are open now, one-time codes, and the older backups of each restaurant.
   - The file holds everything, also secrets of sign-ins. Whoever has it can read every restaurant: keep it private.
   - Made with a button in the console (Database), with manage.js, or every night by itself in a store like Cloudflare R2.
   - It can only be put into an empty database, in one step: all of it, or nothing. Main computers find out by themselves that the
     database is older than they are, and send what is missing (sync.js). */
const zlib = require('zlib'), crypto = require('crypto'), { Readable } = require('stream');
const readline = require('readline');
const core = require('./core');
const pg = require('./store-pg');
const fail = (status, msg) => Object.assign(new Error(msg), { status });

/* in the order they have to be put back. Those with true belong to one restaurant each and are read inside its walls */
const TABLES = [['mp_restaurants'], ['mp_organisations'], ['mp_org_restaurants'], ['mp_features'], ['mp_options'], ['mp_team'], ['mp_payments'], ['mp_team_log'], ['mp_links'], ['mp_emergency'], ['mp_org_people'], ['mp_org_log'], ['mp_visits'], ['mp_org_visits'],
  ['mp_records', true], ['mp_changes', true, "AND op = 'delete'"]]; // deleted records: a main computer has to hear about them
const COUNTED = ['mp_team_log', 'mp_emergency', 'mp_org_log']; // their ids are numbers that count on

/* line by line, everything as it was at one moment */
async function* lines() {
  await pg.setup(); const c = await pg._test.getPool().connect(), counts = {}, step = 500; let done = false;
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    yield 'megapos-copy\t' + JSON.stringify({ v: 1, schema: pg.SCHEMA, data: core.DB_VERSION, version: core.VERSION, at: Date.now() }) + '\n';
    const rests = (await c.query('SELECT id FROM mp_restaurants ORDER BY id')).rows.map(r => r.id);
    for (const [t, own, more] of TABLES) for (const rid of own ? rests : [null]) {
      if (own) await c.query(pg.inner.asRestaurant(rid));
      await c.query(`DECLARE x NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS j FROM ${t} t ${own ? `WHERE restaurant_id = '${rid}' ${more || ''}` : ''}`);
      for (;;) { const r = (await c.query(`FETCH ${step} FROM x`)).rows; if (!r.length) break; counts[t] = (counts[t] || 0) + r.length; yield r.map(x => t + '\t' + x.j + '\n').join(''); }
      await c.query('CLOSE x'); if (own) await c.query('RESET ROLE');
    }
    await c.query('COMMIT'); done = true; yield 'end\t' + JSON.stringify(counts) + '\n';
  } finally { if (!done) await c.query('ROLLBACK').catch(() => {}); c.release(); }
}
/* the file, bit by bit */
const stream = () => Readable.from(lines()).pipe(zlib.createGzip());
const pipe = (from, to) => require('stream/promises').pipeline(from, to);
const whole = async () => { const l = []; const g = zlib.createGzip(), read = (async () => { for await (const b of g) l.push(b); })(); await pipe(Readable.from(lines()), g); await read; return Buffer.concat(l); };
const remember = (where, bytes, raw) => pg.office.q("INSERT INTO mp_options (key, value) VALUES ('copy', $1) ON CONFLICT (key) DO UPDATE SET value = $1, at = now()", [JSON.stringify({ at: Date.now(), where, bytes, raw })]);
const name = (t = Date.now()) => `megapos-copy-${core.dayKey(t)}.gz`;

/* ---------- into an empty database ---------- */
async function restore(input) {
  await pg.setup(true);
  if ((await pg.office.q('SELECT 1 FROM mp_restaurants LIMIT 1')).length) throw fail(409, 'This database already has restaurants. A copy can only be put into an empty database, so nothing is overwritten');
  const { inTx } = pg._test;
  return inTx("BEGIN; SELECT pg_advisory_xact_lock(6342768); SET LOCAL idle_in_transaction_session_timeout = '60s'", async c => {
    let head = null, end = null, table = null, rows = [], size = 0, rid = null; const counts = {};
    const put = async () => {
      if (!rows.length) return; const own = TABLES.find(x => x[0] === table)[1], first = JSON.parse(rows[0]), cols = Object.keys(first).filter(k => /^[a-z_]+$/.test(k)).join(', ');
      if (own) await c.query(pg.inner.asRestaurant(rid));
      await c.query(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM json_populate_recordset(NULL::${table}, $1::json)`, ['[' + rows.join() + ']']);
      if (own) await c.query('RESET ROLE'); counts[table] = (counts[table] || 0) + rows.length; rows = []; size = 0;
    };
    const lost = () => fail(422, 'This file is damaged or not complete, so nothing was changed. Use another copy');
    try {
      const plain = zlib.createGunzip(); input.on('error', e => plain.destroy(e)); input.pipe(plain);
      for await (const l of readline.createInterface({ input: plain, crlfDelay: Infinity })) {
        const i = l.indexOf('\t'), t = l.slice(0, i), j = l.slice(i + 1); if (i < 0) throw lost();
        if (!head) { if (t !== 'megapos-copy') throw fail(422, 'This is not a copy made by MegaPOS'); head = JSON.parse(j); if (head.schema > pg.SCHEMA || head.data > core.DB_VERSION) throw fail(409, 'This copy was made by a newer MegaPOS. Use that version to put it back'); continue; }
        if (t === 'end') { await put(); end = JSON.parse(j); continue; }
        const def = TABLES.find(x => x[0] === t); if (!def || end) throw lost();
        const of = def[1] ? JSON.parse(j).restaurant_id : null; if (t !== table || of !== rid || size > 1e6 || rows.length >= 1000) { await put(); table = t; rid = of; }
        rows.push(j); size += j.length;
      }
    } catch (e) { if (e.status) throw e; console.error('Putting back a copy:', e.message); throw e instanceof SyntaxError || String(e.code).startsWith('Z_') ? lost() : fail(500, 'The copy could not be put back, so nothing was changed: ' + e.message); }
    if (!end || JSON.stringify(Object.entries(end).sort()) !== JSON.stringify(Object.entries(counts).sort())) throw lost();
    for (const t of COUNTED) await c.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), (SELECT greatest(1, max(id)) FROM ${t}))`);
    return { at: head.at, counts };
  });
}

/* ---------- a store outside: Cloudflare R2, or any other that understands S3 ---------- */
/* MEGAPOS_COPY_URL https://<account>.r2.cloudflarestorage.com/<bucket> · MEGAPOS_COPY_KEY · MEGAPOS_COPY_SECRET */
const place = () => { const { MEGAPOS_COPY_URL: url, MEGAPOS_COPY_KEY: key, MEGAPOS_COPY_SECRET: secret } = process.env; return url && key && secret ? { url: url.trim().replace(/\/+$/, ''), key: key.trim(), secret: secret.trim() } : null; };
const hash = d => crypto.createHash('sha256').update(d).digest('hex'), hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
function sign(p, file, data, t = new Date()) {
  const u = new URL(p.url + '/' + file), stamp = t.toISOString().replace(/[-:]|\.\d+/g, ''), day = stamp.slice(0, 8), sum = hash(data), scope = `${day}/auto/s3/aws4_request`, names = 'host;x-amz-content-sha256;x-amz-date';
  const ask = ['PUT', u.pathname, '', `host:${u.host}`, `x-amz-content-sha256:${sum}`, `x-amz-date:${stamp}`, '', names, sum].join('\n');
  const key = ['auto', 's3', 'aws4_request'].reduce(hmac, hmac('AWS4' + p.secret, day)), sig = hmac(key, ['AWS4-HMAC-SHA256', stamp, scope, hash(ask)].join('\n')).toString('hex');
  return { url: u.href, headers: { 'x-amz-content-sha256': sum, 'x-amz-date': stamp, Authorization: `AWS4-HMAC-SHA256 Credential=${p.key}/${scope}, SignedHeaders=${names}, Signature=${sig}` } };
}
/* one name for each day of the month and one for each month: old ones are replaced, so it never grows without end */
const MONTH = 1e9; // of the 5 GB a month Neon sends for free, copies use one at most: when there are many records, not every night
async function send(t = Date.now(), night = false) {
  const p = place(); if (!p) return { off: 1 };
  if (night) { const last = (await pg.office.q("SELECT value FROM mp_options WHERE key = 'copy'"))[0], v = last && last.value; if (v && v.where === 'store' && pg.pace().plan === 'free' && t - v.at < (Math.ceil((v.raw || 0) * 30 / MONTH) - 0.5) * 86400000) return { ok: 1, later: 1 }; }
  const data = await whole(), d = core.dayKey(t), raw = zlib.gunzipSync(data).length;
  for (const file of [`day-${d.slice(8)}.gz`, `month-${d.slice(0, 7)}.gz`]) {
    const { url, headers } = sign(p, file, data), r = await fetch(url, { method: 'PUT', headers, body: data, signal: AbortSignal.timeout(60000) }).catch(() => null);
    if (!r || !r.ok) { console.error('Copy outside:', r ? r.status + ' ' + (await r.text()).slice(0, 300) : 'not reached'); throw fail(502, r ? `The outside store refused the copy (${r.status}). Check MEGAPOS_COPY_KEY and MEGAPOS_COPY_SECRET` : 'The outside store cannot be reached. Check MEGAPOS_COPY_URL'); }
  }
  await remember('store', data.length, raw); return { ok: 1, bytes: data.length };
}
/* every night by Vercel (vercel.json), which knows the CRON_SECRET */
async function nightly(req) {
  const want = process.env.CRON_SECRET || '', got = String(req.headers.authorization || ''), a = hash('Bearer ' + want), b = hash(got);
  if (!want || !crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))) throw fail(403, 'Not allowed');
  return send(Date.now(), true);
}

module.exports = { stream, pipe, restore, send, nightly, remember, place, name, _test: { sign, whole } };
