/* MegaPOS — cloud side of syncing: the main computer of a restaurant sends its changes here and takes the changes made online.

   - A main computer is linked with a one-time code, and has a key of its own from then on. A restaurant has one at a time.
   - One request = one transaction on one restaurant, inside the same walls as everything else (store-pg.js).
   - A row the computer has not seen the newest version of is not overwritten: it goes back to the computer, which merges it (sync.js)
     and sends the result. Rows the computer wrote itself carry its id (src), so an answer that got lost on the way does no harm:
     the same rows are simply sent again.
   - Only the rows that were sent, and rows that are newer, are read from the database. All records of the restaurant are not:
     that would be most of the traffic of the free plan. Each answer also says how often to call (pace.js).
   - The computer says when it was here last (met). If this database does not know about that, it was put back to an earlier day:
     the computer then compares everything, and its records are the ones that count.
   - Unlock codes: the 8-digit answer to the number on a locked screen, and emergency codes that work for every restaurant.
     Computers get the fingerprints of the next emergency codes while they are online, never the codes. */
const crypto = require('crypto');
const core = require('./core');
const access = require('./access');
const pg = require('./store-pg');
const bundle = require('./bundle');
const { QUIET, HUSH, KINDS, OWN, delta, label, travels } = require('./rows');
const { backupDue, unlockAnswer } = require('./store-common');
const { q, tx } = pg.office, { sha, token, ownerCode, cleanCode, ipOf, blocked, missed } = access.secrets;
const fail = (status, msg, more) => Object.assign(new Error(msg), { status, more });
const line = (v, max) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const HOUR = 3600000, PAGE = 2.5e6, MANY = 25; // one answer holds 2.5 MB of rows; removing 25 or more rows makes a backup first

/* ---------- codes ---------- */
async function makeCode(rid, who) {
  const code = ownerCode();
  await tx(async c => { await c.query('DELETE FROM mp_link_codes WHERE restaurant_id = $1 OR until < now()', [rid]); await c.query("INSERT INTO mp_link_codes (h, restaurant_id, who, until) VALUES ($1, $2, $3, now() + interval '1 day')", [sha(cleanCode(code)), rid, who]); });
  return code;
}
const only = () => (process.env.MEGAPOS_RESTAURANT || '').trim();
async function findCode(typed, ip) {
  const c = cleanCode(typed), r = c.length < 8 ? null : (await q('SELECT c.h, c.who, c.restaurant_id AS rid, r.name FROM mp_link_codes c JOIN mp_restaurants r ON r.id = c.restaurant_id WHERE c.h = $1 AND c.until > now() AND r.deleted_at IS NULL', [sha(c)]))[0];
  if (!r || (only() && r.rid !== only())) { missed(ip); throw fail(403, 'This code is not right, or it is older than 24 hours. Make a new one online in Settings'); }
  return r;
}
/* the codes for emergencies that nobody has given out yet: there are always three */
const NEXT = 3;
async function spare() {
  const list = () => q('SELECT id, code FROM mp_emergency WHERE given_at IS NULL ORDER BY id LIMIT $1', [NEXT]);
  let l = await list(); if (l.length < NEXT) { for (let i = l.length; i < NEXT; i++) await q('INSERT INTO mp_emergency (code) VALUES ($1)', [ownerCode()]); l = await list(); }
  return l;
}
let marks = null; // fingerprints, asked for by every computer every minute, so kept for a moment
async function fingerprints() { if (!marks || marks.until < Date.now()) marks = { until: Date.now() + 10000, list: (await spare()).map(x => sha(cleanCode(x.code))) }; return marks.list; }
async function emergency(who) {
  await spare();
  const x = await tx(async c => (await c.query('UPDATE mp_emergency SET given_at = now(), given_by = $1 WHERE id = (SELECT id FROM mp_emergency WHERE given_at IS NULL ORDER BY id LIMIT 1 FOR UPDATE) RETURNING code', [who])).rows[0]);
  await spare(); marks = null; return x.code;
}

/* ---------- linking ---------- */
const linkOf = rid => q('SELECT id, name, secret, made_by, made_at, seen_at, rev::int AS rev, version, app FROM mp_links WHERE restaurant_id = $1 AND ended_at IS NULL', [rid]).then(l => l[0] || null);
const say = (rid, who, text, action) => pg.open(rid).mutate(db => { access.note(db, who, { kind: 'data', text }); return { code: 200 }; }, { action });
async function start(body, ip) {
  const r = await findCode(body.code, ip), name = line(body.name, 40) || 'Main computer', st = pg.open(r.rid);
  if (body.look) { const db = await st.peek(); return { restaurant: r.name, rid: r.rid, orders: db.orders.length, menu: db.menu.length, people: db.people.length, linked: !!st.meta().link }; }
  const key = token(), secret = crypto.randomBytes(32).toString('hex'), id = core.uid('pc_');
  await st.mutate(() => ({ code: 200 }), { backup: 'link', action: 'backup' }); // whatever happens next, the records as they were online are kept
  const old = await tx(async c => {
    if (!(await c.query('DELETE FROM mp_link_codes WHERE h = $1', [r.h])).rowCount) throw fail(403, 'This code was already used. Make a new one online in Settings');
    await c.query('SELECT 1 FROM mp_restaurants WHERE id = $1 FOR UPDATE', [r.rid]);
    const was = (await c.query("UPDATE mp_links SET ended_at = now(), ended_by = 'new computer' WHERE restaurant_id = $1 AND ended_at IS NULL RETURNING name", [r.rid])).rows[0];
    await c.query('INSERT INTO mp_links (id, restaurant_id, name, h, secret, made_by, version, app) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [id, r.rid, name, sha(key), secret, r.who, line(body.version, 20), line(body.app, 40)]);
    return was;
  });
  await say(r.rid, null, `${name} is now the main computer` + (old ? `. ${old.name} was replaced` : ''), 'link');
  return { id, key, secret, rid: r.rid, restaurant: r.name };
}
async function end(rid, who) {
  const l = await tx(async c => (await c.query('UPDATE mp_links SET ended_at = now(), ended_by = $2 WHERE restaurant_id = $1 AND ended_at IS NULL RETURNING name', [rid, who.name])).rows[0]);
  if (!l) throw fail(404, 'There is no main computer to disconnect');
  await say(rid, who, `Disconnected the main computer ${l.name}`, 'unlink'); return { ok: 1 };
}

/* ---------- one exchange ---------- */
const pick = m => ({ name: m.name, status: m.status, paid_until: m.paid_until, features: m.features, stages: m.stages, orgs: m.orgs || [] });
async function whoIs(req) {
  const t = String(req.headers.authorization || '').replace(/^Bearer /, ''), l = t && (await q('SELECT l.id, l.name, l.restaurant_id AS rid, l.rev::int AS rev, l.seen_at, l.watched_at, l.version, l.app, l.ended_at, l.ended_by, r.rev::int AS now, r.deleted_at FROM mp_links l JOIN mp_restaurants r ON r.id = l.restaurant_id WHERE l.h = $1', [sha(t)]))[0];
  if (!l || (only() && l.rid !== only())) throw fail(401, 'This computer is not known here');
  if (l.ended_at) throw fail(410, 'This computer is no longer the main computer', { ended: l.ended_by === 'new computer' ? 'moved' : 'removed' });
  if (l.deleted_at) throw fail(410, 'This restaurant was closed by MegaPOS', { ended: 'closed' });
  return l;
}
const okRow = r => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string' && r[1].length <= 200 && travels(r[0], r[1]);
/* body: v data version · since = the newest change this computer has · full = also what it wrote itself · from = where the last page ended
   ups [[kind, key, pos, text]] · gone [[kind, key]] · last = this is the last part, so changes may come back */
const OFF = [...OWN], WATCH = 180000; // someone looks at the restaurant online: its page asks every 30 seconds or so
const old = (c, rid, l) => l.length ? c.query('SELECT r.kind, r.key, r.pos, r.data::text AS text, r.rev::int AS rev, r.src FROM mp_records r JOIN unnest($2::text[], $3::text[]) AS t(k, id) ON r.kind = t.k AND r.key = t.id WHERE r.restaurant_id = $1', [rid, l.map(x => x[0]), l.map(x => x[1])]).then(r => new Map(r.rows.map(x => [x.kind + '/' + x.key, x]))) : new Map();
/* what changed online since then, oldest first, in pages. "C": the same order in every database */
const PAGES = `SELECT kind, key, pos, text, rev, at, n FROM (SELECT x.*, sum(size) OVER (ORDER BY rev, k, i) - size AS before, count(*) OVER ()::int AS n FROM (
    SELECT kind, key, kind COLLATE "C" AS k, key COLLATE "C" AS i, pos, data::text AS text, octet_length(data::text) + 60 AS size, rev::int AS rev, (extract(epoch FROM at) * 1000)::float8 AS at FROM mp_records
    WHERE restaurant_id = $1 AND rev > $2 AND rev >= $3 AND (rev, kind COLLATE "C", key COLLATE "C") > ($3, $4 COLLATE "C", $5 COLLATE "C") AND ($6 OR src IS DISTINCT FROM $7) AND kind = ANY($8) AND kind || '/' || key <> ALL($9)) x) y WHERE before < $10 ORDER BY rev, k, i`;
const dueNow = async rid => { const r = await pg.inner.tx(rid, false, c => c.query("SELECT key, data FROM mp_records WHERE restaurant_id = $1 AND kind = 'doc' AND key IN ('menuVer', 'lastBackupDay')", [rid])); return backupDue(Object.fromEntries(r.rows.map(x => [x.key, x.data]))); };
async function exchange(link, body) {
  const st = pg.open(link.rid), since = Math.max(0, +body.since || 0), ups = Array.isArray(body.ups) ? body.ups : [], drop = Array.isArray(body.gone) ? body.gone : [];
  if (body.v !== core.DB_VERSION) return { update: body.v < core.DB_VERSION ? 1 : -1 };
  if (![...ups, ...drop].every(okRow) || !ups.every(r => typeof r[2] === 'number' && typeof r[3] === 'string')) throw fail(400, 'These changes cannot be read');
  for (const u of ups) try { JSON.parse(u[3]); } catch { throw fail(400, 'These changes cannot be read'); }
  const seen = (rev, more = '') => q(`UPDATE mp_links SET seen_at = now(), rev = $2, version = $3, app = $4${more} WHERE id = $1`, [link.id, rev, line(body.version, 20), line(body.app, 40)]);
  if (!body.full && !body.from && (since > link.now || +body.met > +link.seen_at + 120000)) return { rewound: true };
  /* nothing new on either side: no locks and almost no writing */
  if (!ups.length && !drop.length && since === link.now && !body.full && !body.from) {
    if (link.rev !== since || Date.now() - link.seen_at > 60000 || link.version !== body.version || link.app !== body.app) await seen(since);
    const m = (await q(`SELECT ${pg.inner.META} FROM mp_restaurants WHERE id = $1`, [link.rid]))[0];
    return { rows: [], gone: [], refused: [], rev: since, meta: pick(m) };
  }
  if (ups.length || drop.length) { const big = drop.length >= MANY && !(await st.listBackups()).some(b => b.reason === 'sync' && b.at > Date.now() - HOUR); if (big || await dueNow(link.rid)) await st.mutate(() => ({ code: 200 }), { action: 'backup', ...(big ? { backup: 'sync' } : {}) }); }
  const { inner } = pg; let meta;
  const out = await inner.tx(link.rid, true, async c => {
    const r = st.known(await inner.oneRow(c, `SELECT ${inner.META} FROM mp_restaurants WHERE id = $1 FOR UPDATE`, [link.rid])); meta = r;
    if (!r.link || r.link.id !== link.id) throw fail(410, 'This computer is no longer the main computer', { ended: 'moved' });
    let rev = +r.rev; const now = await old(c, link.rid, [...ups, ...drop]), at = (k, id) => now.get(k + '/' + id), unseen = x => x.rev > since && x.src !== link.id, d = { write: [], gone: [], log: [] }, refused = [];
    for (const [kind, key, pos, text] of ups) {
      const was = at(kind, key); if (was && unseen(was) && was.text !== text) { refused.push([kind, key]); continue; }
      if (was && was.text === text && was.pos === pos) continue;
      d.write.push({ kind, key, pos, text });
      if ((!was || was.text !== text) && !QUIET.has(kind + '/' + key) && !HUSH.has(kind)) d.log.push({ kind, key, op: was ? 'edit' : 'add', delta: was ? delta(JSON.parse(was.text), JSON.parse(text)) : null });
    }
    for (const [kind, key] of drop) {
      const was = at(kind, key); if (!was) continue; if (unseen(was)) { refused.push([kind, key]); continue; }
      d.gone.push({ kind, key }); d.log.push({ kind, key, op: 'delete', delta: HUSH.has(kind) ? null : label(JSON.parse(was.text)) });
    }
    if (d.write.length || d.gone.length) {
      rev++; const name = d.write.find(w => w.kind === 'settings' && w.key === 'name');
      await inner.writeRows(c, link.rid, rev, d, { action: 'sync:' + link.id, actor: link.name, src: link.id });
      await c.query('UPDATE mp_restaurants SET rev = $2, name = coalesce($3, name), last_at = now() WHERE id = $1', [link.rid, rev, name ? String(JSON.parse(name.text)).slice(0, 200) : null]);
    }
    if (!body.last) return { refused };
    const from = Array.isArray(body.from) ? body.from : [since, '', ''];
    const page = (await c.query(PAGES, [link.rid, since, Math.trunc(+from[0]) || 0, String(from[1]), String(from[2]), !!body.full, link.id, KINDS, OFF, PAGE])).rows, end = page[page.length - 1], more = !!end && end.n > page.length;
    const gone = more ? [] : (await c.query(`SELECT DISTINCT kind, key FROM mp_changes d WHERE restaurant_id = $1 AND rev > $2 AND op = 'delete' AND ($4 OR action IS DISTINCT FROM $3)
      AND NOT EXISTS (SELECT FROM mp_records r WHERE r.restaurant_id = $1 AND r.kind = d.kind AND r.key = d.key)`, [link.rid, since, 'sync:' + link.id, !!body.full])).rows.filter(x => travels(x.kind, x.key)).map(x => [x.kind, x.key]);
    return { refused, rows: page.map(x => [x.kind, x.key, x.pos, x.text, x.at]), gone, next: more ? [end.rev, end.kind, end.key] : null, rev };
  });
  if (body.last && !out.next) await seen(since); // the rows in this answer count as arrived when the computer asks from there next time
  return { ...out, meta: pick(meta) };
}

/* a screen of this restaurant is open online: its main computer calls every minute as long as that lasts */
const looked = new Map(), watchHere = async info => info && info.link && watch(await pg.rid());
async function watch(rid) {
  if (pg.pace().plan === 'paid' || Date.now() - (looked.get(rid) || 0) < 60000) return;
  looked.set(rid, Date.now()); if (looked.size > 1000) looked.clear();
  await q('UPDATE mp_links SET watched_at = now() WHERE restaurant_id = $1 AND ended_at IS NULL', [rid]).catch(() => {});
}

/* ---------- requests of a main computer: /api/sync/… (no person is signed in here, the code or the key decides) ---------- */
async function handle(req, res, url, readBody, json) {
  const p = url.pathname, m = req.method, ip = ipOf(req);
  try {
    if (blocked(ip)) throw fail(429, 'Too many wrong tries from this place. Wait 10 minutes and try again');
    if (p === '/api/sync/start' && m === 'POST') return json(res, 200, await start(await readBody(req), ip));
    if (p === '/api/sync/rows' && m === 'POST') {
      const link = await whoIs(req), out = await exchange(link, await readBody(req));
      const { every, night } = pg.pace(), watched = Date.now() - (+link.watched_at || 0) < WATCH;
      return json(res, 200, { ...out, now: Date.now(), marks: await fingerprints(), app: bundle.id(), pace: { every, night }, watched });
    }
    if (m === 'GET' && ['/api/sync/app', '/api/sync/start.js', '/api/sync/setup.bat'].includes(p)) {
      const code = url.searchParams.get('code'); if (code) await findCode(code, ip); else if (p !== '/api/sync/setup.bat') await whoIs(req); // without a code the installer asks for it
      const send = (type, data, file) => { res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...(file ? { 'Content-Disposition': `attachment; filename="${file}"` } : {}) }); res.end(data); };
      if (p === '/api/sync/app') return send('application/gzip', bundle.pack());
      if (p === '/api/sync/start.js') return send('text/javascript', bundle.starter());
      return send('application/octet-stream', bundle.installer(origin(req), code || ''), 'MegaPOS-Setup.bat');
    }
    throw fail(404, 'Unknown API');
  } catch (e) { if (!e.more) throw e; json(res, e.status, { error: e.message, ...e.more }); }
}
const origin = req => (req.headers['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http')) + '://' + (req.headers['x-forwarded-host'] || req.headers.host);

/* ---------- Settings › Internet and backup, seen online ---------- */
const mine = async () => pg.rid();
const page = async ({ req }) => { const l = await linkOf(await mine()); return { code: 200, body: { cloud: true, address: origin(req), can: true, pc: l && { name: l.name, made_at: l.made_at, made_by: l.made_by, seen_at: l.seen_at, version: l.version }, waiting: l ? ((await pg.current().peek()) && pg.current().meta().link || {}).waiting || 0 : 0 } }; };
const code = async ({ me, req }) => { const rid = await mine(), code = await makeCode(rid, me.name); await say(rid, me, 'Made a code to connect a main computer', 'link code'); return { code: 200, body: { code, address: origin(req), file: '/api/sync/setup.bat?code=' + code } }; };
const unlink = async ({ me }) => ({ code: 200, body: await end(await mine(), me) });

module.exports = { handle, watch, watchHere, page, code, unlink, makeCode, end, linkOf, emergency, unlockAnswer, _test: { exchange, spare } };
