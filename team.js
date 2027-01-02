/* MegaPOS — the console at /console, for the MegaPOS team only.
   - Signing in needs a password and a 6-digit code from a phone on a new computer or once every 30 days, because it opens every restaurant.
   - Opening a restaurant starts a visit. access.js then treats the person as "MegaPOS support" with full access,
     and everything they change is written in that restaurant's own Activity list.
   - Admin: everything. Support: everything except money (payments, dates), feature rollout, the team, and deleting a restaurant.
   - A delete without the second question (X-Confirm) is refused here too. A deleted restaurant is only hidden. */
const crypto = require('crypto');
const core = require('./core');
const access = require('./access');
const roles = require('./roles');
const plan = require('./plan');
const pg = require('./store-pg');
const qr = require('./qr');
const rhythm = require('./pace');
const outside = require('./outside');
const link = require('./sync-cloud');
const orgs = require('./org');
const { q, tx } = pg.office;
const { sha, token, hash, verify, badPassword, cleanName, cleanLogin, ownerCode, cleanCode, WAIT, waitText, ipOf, blocked, missed, cookies, cookie, name } = access.secrets;

const HOURS = 12, TRUST_DAYS = 30, NEW_PHONE = 60; // a sign-in lasts 12 hours; a verified computer skips the 6-digit code for 30 days; setting up the phone may take an hour
const fail = (status, msg, more) => Object.assign(new Error(msg), { status, more });
const json = (res, code, obj, set) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(set ? { 'Set-Cookie': set } : {}) }); res.end(JSON.stringify(obj)); };
const one = async (c, sql, p) => (await c.query(sql, p)).rows[0];
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 120;
const email = v => String(v || '').trim().toLowerCase();
const line = (v, max = 120) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const whole = v => Math.round(+v || 0);
const safeIp = ip => { const s = String(ip || '').replace(/[^\w.:-]/g, '').slice(0, 64); return s && s !== 'unknown' ? s : ''; };
const log = (c, who, rid, text, ip) => {
  const s = safeIp(ip), body = String(text) + (s ? ` · IP ${s}` : '');
  return c.query('INSERT INTO mp_team_log (who, restaurant_id, text) VALUES ($1, $2, $3)', [String(who || 'System').slice(0, 80), rid || null, body.slice(0, 1000)]);
};
const logQuiet = (who, rid, text, ip) => log({ query: q }, who, rid, text, ip).catch(e => console.error('Console log write failed:', e.message));
const fmtVal = (k, v) => v == null || v === '' ? 'empty' : k === 'status' ? (plan.STATUS[v] || String(v)) : k === 'paid_until' ? day(v) : k === 'price' ? access.taka(v) : k === 'note' ? (String(v).length > 80 ? String(v).slice(0, 80) + '…' : String(v)) : String(v);
const csvCell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };

/* ---------- 6-digit codes (TOTP, the standard every authenticator app uses) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const newSecret = () => Array.from({ length: 32 }, () => B32[crypto.randomInt(32)]).join('');
function digits(secret, step) {
  let bits = ''; for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))), t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(t).digest(), at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const stepNow = () => Math.floor(Date.now() / 30000);
/* the step of a right code, or 0. One step early or late is fine; a code used before is not */
function codeStep(secret, typed, used) {
  const t = String(typed || '').replace(/\s/g, ''), s = stepNow(); if (!/^\d{6}$/.test(t)) return 0;
  return [s, s - 1, s + 1].find(x => x > used && crypto.timingSafeEqual(Buffer.from(digits(secret, x)), Buffer.from(t))) || 0;
}

/* ---------- who is asking ---------- */
const teamCookie = (req, v, days) => cookie({ headers: req.headers, socket: req.socket }, 'team', v, days).replace('Path=/;', 'Path=/api/console;');
const teamDeviceCookie = (req, v, days) => cookie({ headers: req.headers, socket: req.socket }, 'teamd', v, days).replace('Path=/;', 'Path=/api/console;');
const rawDeviceToken = req => { const t = cookies(req)[name({ headers: req.headers }, 'teamd')]; return t && /^[A-Za-z0-9_-]{32,128}$/.test(t) ? t : ''; };
async function computerTrusted(req, memberId, c) {
  const t = rawDeviceToken(req); if (!t) return false;
  const run = c ? (sql, p) => c.query(sql, p).then(r => r.rows) : q;
  const rows = memberId
    ? await run('SELECT 1 FROM mp_team_devices d JOIN mp_team m ON m.id = d.member_id WHERE d.h = $1 AND d.member_id = $2 AND d.until > now() AND m.active AND m.deleted_at IS NULL LIMIT 1', [sha(t), memberId])
    : await run('SELECT 1 FROM mp_team_devices d JOIN mp_team m ON m.id = d.member_id WHERE d.h = $1 AND d.until > now() AND m.active AND m.deleted_at IS NULL LIMIT 1', [sha(t)]);
  return !!rows.length;
}
async function trustDevice(c, req, memberId) {
  const oldT = rawDeviceToken(req), nextT = token(), nextH = sha(nextT);
  await c.query('DELETE FROM mp_team_devices WHERE until < now()');
  if (oldT) {
    const oldH = sha(oldT);
    await c.query('DELETE FROM mp_team_devices WHERE h = $1 AND member_id = $2', [oldH, memberId]);
    await c.query('UPDATE mp_team_devices SET h = $2 WHERE h = $1 AND until > now()', [oldH, nextH]);
  }
  await c.query(`INSERT INTO mp_team_devices (h, member_id, until, last_at) VALUES ($1, $2, now() + $3 * interval '1 day', now())
    ON CONFLICT (h, member_id) DO UPDATE SET until = now() + $3 * interval '1 day', last_at = now()`, [nextH, memberId, TRUST_DAYS]);
  return teamDeviceCookie(req, nextT, TRUST_DAYS);
}
const endDevices = (c, id) => c.query('DELETE FROM mp_team_devices WHERE member_id = $1', [id]);
async function memberOf(req) {
  const t = cookies(req)[name({ headers: req.headers }, 'team')]; if (!t) return null;
  return (await q('SELECT m.id, m.name, m.email, m.role, s.h AS session FROM mp_team_sessions s JOIN mp_team m ON m.id = s.member_id WHERE s.h = $1 AND s.until > now() AND m.active AND m.deleted_at IS NULL', [sha(t)]))[0] || null;
}
async function signIn(c, req, m) {
  const t = token();
  await c.query('DELETE FROM mp_team_sessions WHERE until < now()');
  await c.query("INSERT INTO mp_team_sessions (h, member_id, until) VALUES ($1, $2, now() + $3 * interval '1 hour')", [sha(t), m.id, HOURS]);
  await c.query('UPDATE mp_team SET last_at = now(), tries = 0, wait_until = NULL WHERE id = $1', [m.id]);
  return teamCookie(req, t, HOURS / 24);
}
const endSessions = (c, id) => c.query('DELETE FROM mp_team_sessions WHERE member_id = $1', [id]);

/* ---------- visits: a team member inside one restaurant ---------- */
/* the visit this request belongs to, or null. It ends with the sign-in of the console */
async function visitOf(req) {
  const t = cookies(req)[name(req, 'v')]; if (!t) return null;
  const v = (await q(`SELECT v.id, v.changes, v.seen_at, m.id AS member, m.name FROM mp_visits v JOIN mp_team m ON m.id = v.member_id JOIN mp_team_sessions s ON s.h = v.session
    WHERE v.h = $1 AND v.restaurant_id = $2 AND v.ended_at IS NULL AND s.until > now() AND m.active AND m.deleted_at IS NULL`, [sha(t), req.rid]))[0];
  if (v && Date.now() - v.seen_at > 60000) await q('UPDATE mp_visits SET seen_at = now() WHERE id = $1', [v.id]);
  return v || null;
}
const changed = v => q('UPDATE mp_visits SET changes = changes + 1, seen_at = now() WHERE id = $1', [v.id]);
async function leave(req) {
  await q('UPDATE mp_visits SET ended_at = now() WHERE id = $1', [req.visit.id]);
  await logQuiet(req.visit.name, req.rid, 'Left the restaurant visit', ipOf(req));
  return cookie(req, 'v', '', 0);
}

/* ---------- one-time codes: the first admin, an invitation, a new phone ---------- */
async function makeCode(member) {
  const code = ownerCode();
  await tx(async c => { if (member) await c.query('DELETE FROM mp_team_codes WHERE member_id = $1', [member]); await c.query("INSERT INTO mp_team_codes (h, member_id, until) VALUES ($1, $2, now() + interval '1 day')", [sha(cleanCode(code)), member || null]); });
  return code;
}
const hasAdmin = async () => !!(await q("SELECT 1 FROM mp_team WHERE role = 'admin' AND active AND deleted_at IS NULL AND pw IS NOT NULL LIMIT 1")).length;
async function findCode(typed) {
  const c = cleanCode(typed), h = sha(c), env = cleanCode(process.env.MEGAPOS_TEAM_CODE); if (c.length < 8) return null;
  const row = (await q('SELECT c.h, c.draft, m.id, m.name, m.email FROM mp_team_codes c LEFT JOIN mp_team m ON m.id = c.member_id WHERE c.h = $1 AND c.until > now() AND m.deleted_at IS NULL', [h]))[0];
  if (row) return row;
  return env.length >= 12 && sha(env) === h && !await hasAdmin() ? { h, env: true } : null;
}

const AUTH = {
  async login({ req, body, ip }) {
    const wrong = 'The email, password or 6-digit code is not right', wrongPw = 'The email or password is not right', typed = email(body.email), typedCode = String(body.code || '').replace(/\s/g, ''), r = await tx(async c => {
      const m = await one(c, 'SELECT * FROM mp_team WHERE email = $1 AND deleted_at IS NULL FOR UPDATE', [typed]), good = await verify(String(body.password || '').slice(0, 200), m && m.pw);
      if (!m || !m.active || !m.pw) {
        await log(c, typed || 'Unknown', null, `Failed console sign-in (${!m ? 'unknown email' : !m.active ? 'account turned off' : 'not set up yet'})`, ip);
        return { bad: typedCode ? wrong : wrongPw };
      }
      const wait = m.wait_until ? Math.ceil((m.wait_until - Date.now()) / 1000) : 0;
      if (wait > 0) {
        await log(c, m.name, null, `Blocked console sign-in attempt (waiting ${waitText(wait)})`, ip);
        return { code: 429, bad: `Too many wrong tries. Wait ${waitText(wait)} and try again` };
      }
      const trusted = await computerTrusted(req, m.id, c);
      if (!typedCode) {
        if (!good) {
          const n = m.tries + 1, pause = n >= 5 ? WAIT[Math.min(n - 5, WAIT.length - 1)] : 0;
          await c.query("UPDATE mp_team SET tries = $2, wait_until = now() + $3 * interval '1 second' WHERE id = $1", [m.id, n, pause]);
          await log(c, m.name, null, `Failed console sign-in (wrong password, try ${n}${pause ? `, paused ${waitText(pause)}` : ''})`, ip);
          return { bad: wrongPw + (pause ? `. Wait ${waitText(pause)} before the next try` : '') };
        }
        if (!trusted) {
          return { code: 401, bad: 'Enter the 6-digit code from your authenticator app to verify this computer', more: { needsCode: true } };
        }
        await c.query('UPDATE mp_team_devices SET last_at = now() WHERE h = $1 AND member_id = $2', [sha(rawDeviceToken(req)), m.id]);
        await log(c, m.name, null, `Signed in to console (${m.role}, trusted computer)`, ip);
        return { set: await signIn(c, req, m) };
      }
      const step = good && codeStep(m.totp, typedCode, +m.totp_step);
      if (!step) {
        const n = m.tries + 1, pause = n >= 5 ? WAIT[Math.min(n - 5, WAIT.length - 1)] : 0;
        await c.query("UPDATE mp_team SET tries = $2, wait_until = now() + $3 * interval '1 second' WHERE id = $1", [m.id, n, pause]);
        await log(c, m.name, null, `Failed console sign-in (${good ? 'wrong 6-digit code' : 'wrong password'}, try ${n}${pause ? `, paused ${waitText(pause)}` : ''})`, ip);
        return { bad: wrong + (pause ? `. Wait ${waitText(pause)} before the next try` : '') };
      }
      await c.query('UPDATE mp_team SET totp_step = $2 WHERE id = $1', [m.id, step]);
      const devSet = await trustDevice(c, req, m.id);
      await log(c, m.name, null, `Signed in to console (${m.role}, verified computer for ${TRUST_DAYS} days)`, ip);
      return { set: [await signIn(c, req, m), devSet] };
    });
    if (r.bad) { if (!r.more || !r.more.needsCode) missed(ip); throw fail(r.code || 401, r.bad, r.more); }
    return r;
  },
  async code({ body, ip }) {
    const row = await findCode(body.code); if (!row) { missed(ip); await logQuiet('Unknown', null, 'Failed console setup code attempt', ip); throw fail(403, 'This code is not right, or it is older than 24 hours'); }
    return { name: row.name || '', email: row.email || '', known: !!row.id };
  },
  /* password first, then the phone: the account is only made when the phone shows the right code */
  async start({ body, ip }) {
    const row = await findCode(body.code); if (!row) { missed(ip); await logQuiet('Unknown', null, 'Failed console setup start attempt', ip); throw fail(403, 'This code is not right, or it is older than 24 hours'); }
    const nm = row.id ? row.name : cleanName(body.name), mail = row.id ? row.email : email(body.email), bad = badPassword(body.password);
    if (!nm) throw fail(400, 'Type your name'); if (!isEmail(mail)) throw fail(400, 'Type an email address'); if (bad) throw fail(400, bad);
    const secret = newSecret(), draft = JSON.stringify({ name: nm, email: mail, pw: await hash(body.password), totp: secret });
    await q("INSERT INTO mp_team_codes (h, until, draft) VALUES ($1, now() + $2 * interval '1 minute', $3) ON CONFLICT (h) DO UPDATE SET draft = EXCLUDED.draft", [row.h, NEW_PHONE, draft]);
    return { secret: secret.replace(/(.{4})(?=.)/g, '$1 '), qr: qr.svg(`otpauth://totp/MegaPOS:${encodeURIComponent(mail)}?secret=${secret}&issuer=MegaPOS`) };
  },
  async finish({ req, body, ip }) {
    const row = await findCode(body.code); if (!row || !row.draft) { missed(ip); await logQuiet('Unknown', null, 'Failed console setup finish attempt', ip); throw fail(403, 'Start again with a new code'); }
    const d = row.draft, step = codeStep(d.totp, body.otp, 0); if (!step) { missed(ip); await logQuiet(d.name || d.email || 'Unknown', null, 'Failed 6-digit phone setup check', ip); throw fail(401, 'That is not the code on your phone now. Check that the clock of your phone is set automatically'); }
    return tx(async c => {
      if (!(await c.query('DELETE FROM mp_team_codes WHERE h = $1', [row.h])).rowCount) throw fail(403, 'This code was already used');
      /* a code from the command line, typed with the email of an existing person, gives that person a new password and phone */
      const old = await one(c, 'SELECT id, name FROM mp_team WHERE deleted_at IS NULL AND (id = $1 OR email = $2)', [row.id || '', d.email]), m = old || { id: core.uid('m_'), name: d.name };
      if (old) { await endSessions(c, old.id); await endDevices(c, old.id); await c.query(`UPDATE mp_team SET pw = $2, totp = $3, totp_step = $4${row.id ? '' : ", role = 'admin', active = true"} WHERE id = $1`, [old.id, d.pw, d.totp, step]); }
      else await c.query("INSERT INTO mp_team (id, name, email, role, pw, totp, totp_step) VALUES ($1, $2, $3, 'admin', $4, $5, $6)", [m.id, d.name, d.email, d.pw, d.totp, step]);
      const devSet = await trustDevice(c, req, m.id);
      await log(c, m.name, null, old ? 'Set a new password and phone' : 'Joined the MegaPOS team as admin', ip);
      return { set: [await signIn(c, req, m), devSet] };
    });
  },
};

/* ---------- restaurants ---------- */
const ROW = `r.id, r.name, r.area, r.owner_name, r.phone, r.note, r.price, r.status, r.main, r.features, r.paid_until::text AS paid_until, r.created_at, r.last_at, r.deleted_at, (SELECT json_object_agg(id, stage) FROM mp_features) AS stages,
  (SELECT json_build_object('name', l.name, 'at', l.seen_at, 'made_at', l.made_at, 'made_by', l.made_by, 'version', l.version, 'app', l.app) FROM mp_links l WHERE l.restaurant_id = r.id AND l.ended_at IS NULL) AS link,
  coalesce((SELECT json_agg(json_build_object('id', o.id, 'name', o.name) ORDER BY lower(o.name)) FROM mp_org_restaurants x JOIN mp_organisations o ON o.id = x.org_id WHERE x.restaurant_id = r.id AND o.deleted_at IS NULL), '[]') AS organisations`;
const brief = ({ stages, features, ...r }) => ({ ...r, state: plan.label(r), sub: plan.sub(r) });
async function restaurant(id, c) {
  const r = c ? await one(c, `SELECT ${ROW} FROM mp_restaurants r WHERE id = $1 FOR UPDATE OF r`, [id]) : (await q(`SELECT ${ROW} FROM mp_restaurants r WHERE id = $1`, [id]))[0];
  if (!r) throw fail(404, 'There is no restaurant with the id ' + id); return r;
}
const openOne = r => { if (r.deleted_at) throw fail(410, r.name + ' is deleted. Restore it first'); return pg.open(r.id); };
const asSupport = me => ({ id: 'mp_' + me.id, name: me.name, role: access.SUPPORT, how: 'support' }); // how it is signed in the restaurant's Activity
const mark = me => ({ actor: me.name + ', ' + access.SUPPORT, support: true });
const names = l => l.join(', ');
const day = d => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'no end date';

const FIELD = { area: 'area', owner_name: 'owner', phone: 'phone', note: 'note', price: 'price', status: 'status', paid_until: 'paid until' };
function details(b, me, was = {}) {
  const set = {};
  for (const k of ['area', 'owner_name', 'phone']) if (k in b) set[k] = line(b[k], 80); if ('note' in b) set.note = String(b.note || '').trim().slice(0, 1000);
  if ('price' in b) { set.price = whole(b.price); if (set.price < 0 || set.price > 1e7) throw fail(400, 'Check the price'); }
  if ('status' in b) { if (!plan.STATUS[b.status]) throw fail(400, 'Choose a status'); set.status = b.status; }
  if ('paid_until' in b) { if (b.paid_until && !plan.isDate(b.paid_until)) throw fail(400, 'Check the date'); set.paid_until = b.paid_until || null; }
  Object.keys(set).forEach(k => { if (k in was && (set[k] ?? '') === (was[k] ?? '')) delete set[k]; });
  if (me.role !== 'admin' && ['price', 'status', 'paid_until'].some(k => k in set)) throw fail(403, 'Only a MegaPOS admin can change the subscription');
  return set;
}
const saveFields = (c, id, set) => Object.keys(set).length && c.query(`UPDATE mp_restaurants SET ${Object.keys(set).map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...Object.values(set)]);
async function newOwnerCode(id, me) {
  const { code, row } = access.makeCode(), { db } = await pg.open(id).mutate(db => { db.logins = [...db.logins.filter(l => l.id !== '_code'), row]; return { code: 200 }; }, { action: 'owner code', ...mark(me) });
  return { code, owners: ownersOf(db) };
}
const ownersOf = db => db.people.filter(p => p.role === 'owner' && p.login).map(p => ({ name: p.name, login: p.login }));

/* ---------- organisations: branches and food courts (their own pages are in org.js) ---------- */
const KINDS = { branches: 'Branches', foodcourt: 'Food court' };
const ORG = `o.id, o.name, o.kind, o.created_at, o.deleted_at, coalesce((SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'area', r.area, 'owner_name', r.owner_name, 'show', x.show) ORDER BY lower(r.name)) FROM mp_org_restaurants x JOIN mp_restaurants r ON r.id = x.restaurant_id WHERE x.org_id = o.id AND r.deleted_at IS NULL), '[]') AS restaurants,
  coalesce((SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'login', p.login, 'title', p.title, 'owner', p.owner, 'active', p.active, 'ready', p.pw IS NOT NULL, 'last_at', p.last_at) ORDER BY p.owner DESC, p.created_at) FROM mp_org_people p WHERE p.org_id = o.id AND p.deleted_at IS NULL), '[]') AS people`;
async function organisation(id, c, gone) {
  const o = c ? await one(c, 'SELECT * FROM mp_organisations WHERE id = $1 FOR UPDATE', [id]) : (await q(`SELECT ${ORG} FROM mp_organisations o WHERE o.id = $1`, [id]))[0];
  if (!o) throw fail(404, 'There is no organisation with the id ' + id); if (o.deleted_at && !gone) throw fail(410, o.name + ' is deleted. Restore it first'); return o;
}
const ownerInput = b => { const nm = cleanName(b.name), login = cleanLogin(b.login); if (!nm) throw fail(400, 'Type the name of the owner'); if (!login) throw fail(400, 'Type the phone or email of the owner'); return { name: nm, login, title: '', owner: true }; };
const orgOwner = (id, body, who) => { const x = ownerInput(body); return tx(async c => { const o = await organisation(id, c), r = await orgs.insertPerson(c, id, x); await orgs.log(c, id, who, `Added ${x.name} as an owner`); await log(c, who, null, `Added ${x.name} as an owner of ${o.name}`); return r; }); };
const saw = kind => orgs.partNames(Object.keys(roles.firstShare(kind)));
async function joinOrg(c, me, o, r) { await pg.join(c, o.id, r.id, o.kind); await orgs.log(c, o.id, me.name, `Added ${r.name}`); await log(c, me.name, r.id, `Added ${r.name} to ${o.name}`); }

const DO = {
  async orgs() { return { rows: await q(`SELECT ${ORG} FROM mp_organisations o ORDER BY lower(o.name), o.id`) }; },
  async org({ id }) { return { ...await organisation(id, null, true), log: await q('SELECT at, who, text FROM mp_org_log WHERE org_id = $1 ORDER BY id DESC LIMIT 20', [id]) }; },
  async orgAdd({ me, body }) {
    const nm = line(body.name, 60); if (!nm) throw fail(400, 'Type the name of the organisation'); if (!KINDS[body.kind]) throw fail(400, 'Choose what it is'); const x = ownerInput({ name: body.owner_name, login: body.owner_login });
    let person; const id = await pg.createOrganisation({ name: nm, kind: body.kind, also: async (c, id) => { person = await orgs.insertPerson(c, id, x); await orgs.log(c, id, me.name, `Made ${nm}, owner ${x.name}`); await log(c, me.name, null, `Added the organisation ${nm}, ${KINDS[body.kind].toLowerCase()}`); } });
    return { id, name: nm, person };
  },
  async orgEdit({ me, id, body }) {
    const nm = line(body.name, 60); if (!nm) throw fail(400, 'Type the name of the organisation'); if (!KINDS[body.kind]) throw fail(400, 'Choose what it is');
    await tx(async c => {
      const o = await organisation(id, c); if (o.kind !== body.kind && await one(c, 'SELECT 1 FROM mp_org_restaurants WHERE org_id = $1', [id])) throw fail(409, 'The kind can only change while it has no restaurants');
      if (o.name === nm && o.kind === body.kind) return; await c.query('UPDATE mp_organisations SET name = $2, kind = $3 WHERE id = $1', [id, nm, body.kind]); await log(c, me.name, null, o.name === nm ? `${nm} is now ${KINDS[body.kind].toLowerCase()}` : `Renamed the organisation ${o.name} to ${nm}`);
    }); return { ok: 1 };
  },
  async orgJoin({ me, id, body }) {
    let o, r; await tx(async c => { o = await organisation(id, c); r = await restaurant(String(body.restaurant || ''), c); openOne(r); if (await one(c, 'SELECT 1 FROM mp_org_restaurants WHERE org_id = $1 AND restaurant_id = $2', [id, r.id])) throw fail(409, `${r.name} is already in ${o.name}`); await joinOrg(c, me, o, r); });
    await orgs.tell(r.id, asSupport(me), `${o.name} can now see: ${saw(o.kind)}`); return { ok: 1 };
  },
  async orgLeave({ me, id, id2 }) {
    let o, r; await tx(async c => { o = await organisation(id, c); r = await restaurant(id2, c); if (!(await c.query('DELETE FROM mp_org_restaurants WHERE org_id = $1 AND restaurant_id = $2', [id, id2])).rowCount) throw fail(404, `${r.name} was already taken out`); await c.query('UPDATE mp_org_visits SET ended_at = now() WHERE org_id = $1 AND restaurant_id = $2 AND ended_at IS NULL', [id, id2]); await orgs.log(c, id, me.name, `Took out ${r.name}`); await log(c, me.name, id2, `Took ${r.name} out of ${o.name}`); });
    if (!r.deleted_at) await orgs.tell(id2, asSupport(me), `${o.name} can no longer see anything here`); return { ok: 1 };
  },
  async orgOwnerAdd({ me, id, body }) { return orgOwner(id, body, me.name); },
  async orgCode({ me, id, id2 }) { return tx(async c => { const o = await organisation(id, c), p = await one(c, 'SELECT id, name, login FROM mp_org_people WHERE id = $1 AND org_id = $2 AND active AND deleted_at IS NULL', [id2, id]); if (!p) throw fail(404, 'This person was removed or is turned off'); await log(c, me.name, null, `Made a sign-in link for ${p.name}, ${o.name}`); return { ...p, code: await orgs.makeCode(c, p.id) }; }); },
  async orgDrop({ me, id, id2 }) { await tx(async c => { const o = await organisation(id, c), p = await one(c, 'SELECT id, name FROM mp_org_people WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL', [id2, id]); if (!p) throw fail(404, 'This person was already removed'); await orgs.dropPerson(c, p.id); await orgs.log(c, id, me.name, `Removed ${p.name}`); await log(c, me.name, null, `Removed ${p.name} from ${o.name}`); }); return { ok: 1 }; },
  async orgOpen({ me, id, req }) { const o = await organisation(id); await log({ query: q }, me.name, null, 'Opened the organisation ' + o.name); return { set: await orgs.openAs(req, id, me.session), url: '/o/' + id }; },
  async orgRemove({ me, id, body }) { await tx(async c => { const o = await organisation(id, c); if (line(body.name, 200) !== o.name) throw fail(400, 'Type the name exactly: ' + o.name); await c.query('UPDATE mp_organisations SET deleted_at = now() WHERE id = $1', [id]); await c.query('DELETE FROM mp_org_sessions WHERE org_id = $1', [id]); await log(c, me.name, null, 'Deleted the organisation ' + o.name); }); return { ok: 1 }; },
  async orgRestore({ me, id }) { await tx(async c => { const o = await organisation(id, c, true); await c.query('UPDATE mp_organisations SET deleted_at = NULL WHERE id = $1', [id]); await log(c, me.name, null, 'Restored the organisation ' + o.name); }); return { ok: 1 }; },

  async list() { return { rows: (await q(`SELECT ${ROW} FROM mp_restaurants r ORDER BY lower(r.name), r.id`)).map(brief), today: core.dayKey() }; },
  async add({ me, body }) {
    const nm = line(body.name, 60); if (!nm) throw fail(400, 'Type the name of the restaurant');
    if (!['sample', 'menu', 'empty'].includes(body.start)) throw fail(400, 'Choose what it starts with');
    const days = whole(body.trial); if (days < 0 || days > 365) throw fail(400, 'Choose the length of the trial');
    const set = { ...details({ area: body.area, owner_name: body.owner_name, phone: body.phone }, me), status: 'trial', paid_until: plan.addDays(core.dayKey(), Math.max(1, days) - 1) };
    const o = body.org ? await organisation(String(body.org)) : null;
    const id = await pg.createRestaurant({ name: nm, start: body.start, also: async (c, id) => { await saveFields(c, id, set); if (o) await joinOrg(c, me, o, { id, name: nm }); await log(c, me.name, id, `Added ${nm}, trial until ${day(set.paid_until)}`); } });
    if (o) await orgs.tell(id, asSupport(me), `${o.name} can now see: ${saw(o.kind)}`);
    return { id, name: nm, ...await newOwnerCode(id, me) };
  },
  async one({ id }) {
    const r = await restaurant(id), pays = await q('SELECT id, at, who, amount, method, months, note, until_before::text, until_after::text, undone_at, undone_by FROM mp_payments WHERE restaurant_id = $1 ORDER BY at DESC', [id]);
    const out = { ...brief(r), payments: pays, features: plan.FEATURES.map(f => ({ id: f.id, name: f.name, about: f.about, stage: plan.stageOf(f, r.stages), own: (r.features || {})[f.id] ?? null, on: plan.on(f, r) })), today: core.dayKey(), next: plan.nextUntil(r.paid_until, 1) };
    out.log = await q('SELECT at, who, text FROM mp_team_log WHERE restaurant_id = $1 ORDER BY id DESC LIMIT 25', [id]);
    if (r.deleted_at) return out;
    try {
      const db = await pg.open(id).peek(), from = Date.now() - 30 * 86400000;
      out.owners = ownersOf(db); out.ready = access.hasOwner(db); out.live = !!db.settings.live;
      out.counts = { orders: db.orders.filter(o => (o.createdAt || 0) > from).length, open: db.orders.filter(o => o.status !== 'paid' && !o.waiting).length, menu: db.menu.length, tables: db.tables.length, people: db.people.length };
    } catch (e) { out.trouble = e.message; }
    return out;
  },
  async edit({ me, id, body, ip }) {
    const nm = 'name' in body ? line(body.name, 60) : null; if (nm === '') throw fail(400, 'Type the name of the restaurant');
    const before = await tx(async c => {
      const r = await restaurant(id, c), set = details(body, me, r), said = Object.keys(set).filter(k => FIELD[k]);
      if (r.deleted_at) throw fail(410, r.name + ' is deleted. Restore it first');
      await saveFields(c, id, set);
      if (said.length) {
        const diffText = said.map(k => `${FIELD[k]}: ${fmtVal(k, r[k])} → ${fmtVal(k, set[k])}`).join('; ');
        await log(c, me.name, id, `Changed ${r.name}: ${diffText}`, ip);
      }
      return r;
    });
    if (nm && nm !== before.name) {
      await pg.open(id).mutate(db => { access.note(db, asSupport(me), { kind: 'settings', text: 'Changed Restaurant name', from: db.settings.name, to: nm }); db.settings.name = nm; return { code: 200 }; }, { action: 'rename', ...mark(me) });
      await log({ query: q }, me.name, id, `Renamed ${before.name} → ${nm}`, ip);
    }
    return { ok: 1 };
  },
  async feature({ me, id, body, ip }) {
    const f = plan.FEATURES.find(x => x.id === body.id); if (!f || ![true, false, null].includes(body.on)) throw fail(400, 'Unknown feature');
    await tx(async c => {
      const r = await restaurant(id, c), own = { ...r.features }, prev = own[f.id] ?? null;
      if (body.on === null) delete own[f.id]; else own[f.id] = body.on;
      const lbl = v => v === null ? 'general' : v ? 'on' : 'off';
      await c.query('UPDATE mp_restaurants SET features = $2 WHERE id = $1', [id, JSON.stringify(own)]);
      await log(c, me.name, id, `${f.name} for ${r.name}: ${lbl(prev)} → ${lbl(body.on)}`, ip);
    });
    return { ok: 1 };
  },
  async ownerCode({ me, id, ip }) { const r = await restaurant(id); openOne(r); const x = await newOwnerCode(id, me); await log({ query: q }, me.name, id, 'Made an owner code for ' + r.name, ip); return { ...x, name: r.name }; },
  async open({ me, id, req, ip }) {
    const r = await restaurant(id); openOne(r); const t = token();
    await tx(async c => {
      await c.query('UPDATE mp_visits SET ended_at = seen_at WHERE session = $1 AND restaurant_id = $2 AND ended_at IS NULL', [me.session, id]);
      await c.query('INSERT INTO mp_visits (id, h, session, member_id, who, restaurant_id) VALUES ($1, $2, $3, $4, $5, $6)', [core.uid('v_'), sha(t), me.session, me.id, me.name, id]);
      await log(c, me.name, id, `Opened ${r.name}`, ip);
    });
    const at = { headers: req.headers, socket: req.socket, rid: id }; return { set: [cookie(at, 'v', t, HOURS / 24), cookie(at, 'w', '', 0)], url: '/r/' + id }; // w: a visit from an organisation (org.js)
  },
  async remove({ me, id, body }) {
    await tx(async c => {
      const r = await restaurant(id, c); if (line(body.name, 200) !== line(r.name, 200)) throw fail(400, 'Type the restaurant name exactly: ' + r.name);
      if (r.main) throw fail(409, `${r.name} is the restaurant at your main address, so it cannot be deleted here`);
      if (r.deleted_at) throw fail(404, r.name + ' was already deleted');
      await c.query('UPDATE mp_restaurants SET deleted_at = now() WHERE id = $1', [id]); await c.query('UPDATE mp_visits SET ended_at = now() WHERE restaurant_id = $1 AND ended_at IS NULL', [id]);
      await log(c, me.name, id, 'Deleted ' + r.name);
    });
    return { ok: 1 };
  },
  async restore({ me, id }) { await tx(async c => { const r = await restaurant(id, c); await c.query('UPDATE mp_restaurants SET deleted_at = NULL WHERE id = $1', [id]); await log(c, me.name, id, 'Restored ' + r.name); }); return { ok: 1 }; },

  /* ---------- the main computer at the restaurant ---------- */
  async linkCode({ me, id, req }) { const r = await restaurant(id); openOne(r); const code = await link.makeCode(id, me.name); await log({ query: q }, me.name, id, 'Made a code to connect a main computer for ' + r.name); return { code, name: r.name, setup: '/api/sync/setup.bat?code=' + code }; },
  async unlink({ me, id }) { const r = await restaurant(id); openOne(r); await link.end(id, asSupport(me)); await log({ query: q }, me.name, id, 'Disconnected the main computer of ' + r.name); return { ok: 1 }; },
  /* they read out the number on their locked screen */
  async unlock({ me, id, body }) {
    const r = await restaurant(id), l = await link.linkOf(id), number = String(body.number || '').replace(/\D/g, ''); if (!l) throw fail(409, r.name + ' has no main computer'); if (number.length !== 8) throw fail(400, 'The number has 8 digits');
    await log({ query: q }, me.name, id, `Gave ${r.name} an unlock code for 3 more days`); return { code: link.unlockAnswer(l.secret, number), sub: plan.sub(r) };
  },
  async emergencies() { return { rows: await q("SELECT code, given_at, given_by FROM mp_emergency WHERE given_at > now() - interval '30 days' ORDER BY given_at DESC") }; },
  async emergency({ me }) { const code = await link.emergency(me.name); await log({ query: q }, me.name, null, 'Made an emergency unlock code for every restaurant'); return { code }; },

  /* ---------- payments, written down by hand ---------- */
  async pay({ me, id, body }) {
    const amount = whole(body.amount), months = whole(body.months), method = line(body.method, 30);
    if (amount < 0 || amount > 1e7 || body.amount === '' || body.amount == null) throw fail(400, 'Type the amount'); if (months < 1 || months > 36) throw fail(400, 'Choose 1 to 36 months'); if (!method) throw fail(400, 'Choose how it was paid');
    return tx(async c => {
      const r = await restaurant(id, c); if (r.deleted_at) throw fail(410, r.name + ' is deleted. Restore it first');
      const until = plan.nextUntil(r.paid_until, months);
      if (body.next && body.next !== until) throw fail(409, 'Someone else just changed this subscription. Look again before you save');
      await c.query('INSERT INTO mp_payments (id, restaurant_id, at, who, amount, method, months, note, until_before, until_after, status_before) VALUES ($1, $2, clock_timestamp(), $3, $4, $5, $6, $7, $8, $9, $10)', [core.uid('pay_'), id, me.name, amount, method, months, line(body.note, 200), r.paid_until, until, r.status]);
      await c.query("UPDATE mp_restaurants SET paid_until = $2, status = CASE WHEN status = 'internal' THEN status ELSE 'active' END WHERE id = $1", [id, until]);
      await log(c, me.name, id, `Recorded ${access.taka(amount)} by ${method} from ${r.name}, paid until ${day(until)}`);
      return { ok: 1, until };
    });
  },
  async unpay({ me, id }) {
    return tx(async c => {
      const p = await one(c, 'SELECT *, until_before::text, until_after::text FROM mp_payments WHERE id = $1 FOR UPDATE', [id]); if (!p || p.undone_at) throw fail(404, 'This payment was already removed');
      const r = await restaurant(p.restaurant_id, c), last = await one(c, 'SELECT id FROM mp_payments WHERE restaurant_id = $1 AND undone_at IS NULL ORDER BY at DESC LIMIT 1', [r.id]);
      if (last.id !== p.id) throw fail(409, 'Remove the newest payment first');
      const back = r.paid_until === p.until_after; // someone may have set another date by hand since
      await c.query('UPDATE mp_payments SET undone_at = now(), undone_by = $2 WHERE id = $1', [id, me.name]);
      if (back) await c.query("UPDATE mp_restaurants SET paid_until = $2, status = CASE WHEN status = 'active' THEN $3 ELSE status END WHERE id = $1", [r.id, p.until_before, p.status_before]);
      await log(c, me.name, r.id, `Removed the payment of ${access.taka(p.amount)} from ${r.name}` + (back ? `, paid until ${day(p.until_before)}` : ''));
      return { ok: 1, back };
    });
  },

  /* ---------- settings history ---------- */
  async history({ id }) { return { rows: await edits(id, openOne(await restaurant(id))) }; },
  async putBack({ me, id, body }) {
    const st = openOne(await restaurant(id)), h = (await edits(id, st)).find(x => x.rev === +body.rev && x.n === +body.n && x.field === body.field); if (!h) throw fail(404, 'This change is no longer in the list'); if (!h.can) throw fail(409, h.why);
    const { result } = await st.mutate(db => {
      const row = h.item ? db.menu.find(x => x.id === h.key) : db.settings; if (!row) return { code: 404, body: { error: 'This menu item was deleted. Restore it first' } };
      if (h.field === 'cat' && !core.catHas(db, 'menu', h.old)) return { code: 409, body: { error: `The category ${h.old} was deleted` } };
      if (h.old == null) delete row[h.field]; else row[h.field] = h.old;
      access.note(db, asSupport(me), { kind: h.item ? 'menu' : 'settings', text: `Put back ${h.what}${h.item ? ' of ' + row.name : ''}`, from: h.now, to: h.from }); return { code: 200, body: { ok: 1 } };
    }, { action: 'put back', ...mark(me) });
    if (result.code !== 200) throw fail(result.code, result.body.error);
    await q('INSERT INTO mp_team_log (who, restaurant_id, text) VALUES ($1, $2, $3)', [me.name, id, `Put back ${h.what}${h.item ? ' of ' + h.item : ''}: ${h.now} to ${h.from}`]);
    return { ok: 1 };
  },

  /* ---------- backups ---------- */
  async backups({ id }) { return { rows: await openOne(await restaurant(id)).listBackups() }; },
  async backupNow({ me, id, ip }) { const r = await restaurant(id); await openOne(r).backupNow(undefined, mark(me)); await log({ query: q }, me.name, id, `Created a manual backup of ${r.name}`, ip); return { ok: 1 }; },
  async backupRestore({ me, id, id2, body }) {
    const r = await restaurant(id), when = new Date(require('./store-common').idTime(id2)).toLocaleString('en-GB', { timeZone: core.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const { result } = await openOne(r).restore(id2, db => line(body.name, 200) === line(db.settings.name, 200) ? null : { code: 400, body: { error: 'Type the restaurant name exactly: ' + db.settings.name } },
      fn => async db => { const out = await fn(db); access.note(db, asSupport(me), { kind: 'data', text: 'Went back to the backup of ' + when }); return out; }, mark(me));
    if (result.code !== 200) throw fail(result.code, result.body.error);
    await q('INSERT INTO mp_team_log (who, restaurant_id, text) VALUES ($1, $2, $3)', [me.name, id, `Restored the backup of ${when} for ${r.name}`]); return { ok: 1 };
  },
  async backupFile({ me, id, id2 }) {
    const r = await restaurant(id), b = await openOne(r).readBackup(id2);
    await q('INSERT INTO mp_team_log (who, restaurant_id, text) VALUES ($1, $2, $3)', [me.name, id, 'Downloaded a backup of ' + r.name]);
    return { file: `megapos-${id}-${id2}.json`, data: JSON.stringify(roles.strip(b)) };
  },
  async backupDelete({ me, id, id2, ip }) {
    const r = await restaurant(id), ok = await openOne(r).deleteBackup(id2);
    if (!ok) throw fail(404, 'No such backup');
    await log({ query: q }, me.name, id, `Deleted backup ${id2} of ${r.name}`, ip);
    return { ok: 1 };
  },

  /* ---------- admin data management (works even in Real data mode; always takes a backup first) ---------- */
  async data({ id, query }) {
    const r = await restaurant(id), db = await openOne(r).peek();
    const out = { id: r.id, name: r.name, live: !!db.settings.live, seq: db.settings.seq || 1000, bkSeq: db.settings.bkSeq || 100, counts: dataCounts(db) };
    const kind = query.get('kind');
    if (kind) {
      if (!DATA_KINDS.has(kind)) throw fail(400, 'Unknown data kind');
      const filter = query.get('filter') || 'all', needle = line(query.get('q'), 100).toLowerCase();
      let list = Array.isArray(db[kind]) ? [...db[kind]] : [];
      if (kind === 'orders') {
        if (filter === 'paid') list = list.filter(x => x.status === 'paid');
        else if (filter === 'open') list = list.filter(x => x.status !== 'paid');
        else if (filter === 'takeaway') list = list.filter(x => x.takeaway);
      }
      if (['orders', 'expenses', 'cashEntries', 'bookings', 'trash', 'activity'].includes(kind)) {
        list.sort((a, b) => (rowTime(b) - rowTime(a)) || ((b.no || 0) - (a.no || 0)));
      }
      let rows = list.map(x => rowView(kind, x)).filter(x => x.id);
      if (needle) rows = rows.filter(x => `${x.id} ${x.label} ${x.sub} ${x.amount ?? ''}`.toLowerCase().includes(needle));
      out.kind = kind; out.total = rows.length; out.rows = rows.slice(0, 200);
    }
    return out;
  },
  async dataClear({ me, id, body, ip }) {
    const r = await restaurant(id); openOne(r);
    if (line(body.name, 200) !== line(r.name, 200)) throw fail(400, 'Type the restaurant name exactly: ' + r.name);
    const wanted = new Set(Array.isArray(body.parts) ? body.parts.filter(p => DATA_PARTS.has(p)) : []);
    const toSample = body.toSample === true;
    if (!wanted.size && !toSample) throw fail(400, 'Choose at least one data type to clear');
    const resetSeq = !!body.resetSeq, resetBkSeq = !!body.resetBkSeq;
    const { result } = await openOne(r).mutate(db => {
      const removed = {}, noteParts = [];
      const dropList = (key, label) => {
        const n = Array.isArray(db[key]) ? db[key].length : 0;
        if (n) { db[key] = []; removed[key] = n; noteParts.push(`${n} ${label}`); }
      };
      if (wanted.has('orders')) {
        dropList('orders', 'bills/orders');
      } else {
        if (wanted.has('ordersPaid')) {
          const before = (db.orders || []).length;
          db.orders = (db.orders || []).filter(o => o.status !== 'paid');
          const n = before - db.orders.length;
          if (n) { removed.ordersPaid = n; noteParts.push(`${n} paid bills`); }
        }
        if (wanted.has('ordersOpen')) {
          const before = (db.orders || []).length;
          db.orders = (db.orders || []).filter(o => o.status === 'paid');
          const n = before - db.orders.length;
          if (n) { removed.ordersOpen = n; noteParts.push(`${n} open orders`); }
        }
      }
      if (resetSeq && (wanted.has('orders') || wanted.has('ordersPaid') || wanted.has('ordersOpen'))) {
        db.settings.seq = 1000; noteParts.push('bill counter reset to #1001');
      }
      if (wanted.has('expenses')) dropList('expenses', 'expenses');
      if (wanted.has('cashEntries')) dropList('cashEntries', 'cash entries');
      if (wanted.has('bookings')) {
        dropList('bookings', 'bookings');
        if (resetBkSeq) { db.settings.bkSeq = 100; noteParts.push('booking counter reset'); }
      }
      if (wanted.has('recurring')) dropList('recurring', 'recurring expenses');
      if (wanted.has('trash')) dropList('trash', 'recovery items');
      if (wanted.has('menu')) dropList('menu', 'menu items');
      if (wanted.has('cats')) {
        const n = (db.cats || []).filter(c => c[0] !== core.UNCATEGORIZED).length;
        db.cats = [[core.UNCATEGORIZED, core.UNC_COLOR]];
        (db.menu || []).forEach(m => { m.cat = core.UNCATEGORIZED; m.sub = ''; });
        if (n) { removed.cats = n; noteParts.push(`${n} menu categories`); }
      }
      if (wanted.has('expCats')) {
        const n = (db.expCats || []).filter(c => c[0] !== core.UNCATEGORIZED).length;
        db.expCats = [[core.UNCATEGORIZED, core.UNC_COLOR]];
        (db.expenses || []).forEach(e => { e.cat = core.UNCATEGORIZED; });
        if (n) { removed.expCats = n; noteParts.push(`${n} expense categories`); }
      }
      if (wanted.has('tables')) {
        const nt = (db.tables || []).length, nl = (db.lounges || []).length;
        db.tables = []; db.lounges = [];
        if (db.bk && db.bk.floors) db.bk.floors = {};
        if (nt || nl) { removed.tables = nt; removed.lounges = nl; noteParts.push(`${nt} tables`); }
      }
      if (wanted.has('staffNames')) {
        const n = (db.settings.staff || []).length;
        db.settings.staff = [];
        if (n) { removed.staffNames = n; noteParts.push(`${n} waiter names`); }
      }
      if (wanted.has('staff')) {
        let total = 0;
        STAFF_KEYS.forEach(k => { const n = Array.isArray(db[k]) ? db[k].length : 0; total += n; db[k] = []; });
        if (total) { removed.staff = total; noteParts.push(`${total} staff records`); }
      }
      if (wanted.has('activity')) dropList('activity', 'activity rows');
      if (toSample && db.settings.live) { db.settings.live = false; noteParts.push('switched back to Sample data'); }
      const summary = noteParts.length ? noteParts.join(', ') : 'nothing to clear';
      if (!wanted.has('activity') && noteParts.length) {
        access.note(db, asSupport(me), { kind: 'data', text: 'MegaPOS admin cleared: ' + summary });
      }
      return { code: 200, body: { ok: 1, removed, summary, live: !!db.settings.live } };
    }, { backup: 'support', action: 'admin clear data', ...mark(me) });
    await log({ query: q }, me.name, id, `Cleared data in ${r.name}: ${result.body.summary}`, ip);
    return result.body;
  },
  async dataDelete({ me, id, id2: kind, id3: key, ip }) {
    const r = await restaurant(id); openOne(r);
    if (!DATA_KINDS.has(kind)) throw fail(400, 'Unknown data kind');
    const { result } = await openOne(r).mutate(db => {
      const list = db[kind];
      if (!Array.isArray(list)) return { code: 404, body: { error: 'Not found' } };
      const idx = list.findIndex(x => x && x.id === key);
      if (idx < 0) return { code: 404, body: { error: 'This record was already deleted' } };
      const row = list[idx], info = rowView(kind, row);
      list.splice(idx, 1);
      if (kind !== 'activity') {
        access.note(db, asSupport(me), { kind: 'data', text: `MegaPOS admin deleted ${kind}: ${info.label}` });
      }
      return { code: 200, body: { ok: 1, label: info.label, amount: info.amount } };
    }, { backup: 'support', action: `admin delete ${kind}`, ...mark(me) });
    if (result.code !== 200) throw fail(result.code, result.body.error);
    await log({ query: q }, me.name, id, `Deleted ${kind} ${key} (${result.body.label}${result.body.amount ? `, ${access.taka(result.body.amount)}` : ''}) in ${r.name}`, ip);
    return result.body;
  },
  async purge({ me, id, body, ip }) {
    await tx(async c => {
      const r = await restaurant(id, c);
      if (line(body.name, 200) !== line(r.name, 200)) throw fail(400, 'Type the restaurant name exactly: ' + r.name);
      if (r.main) throw fail(409, `${r.name} is the restaurant at your main address, so it cannot be permanently deleted`);
      if (!r.deleted_at) throw fail(409, `Delete ${r.name} first before removing it permanently`);
      for (const tbl of ['mp_org_visits', 'mp_org_restaurants', 'mp_link_codes', 'mp_links', 'mp_visits', 'mp_payments', 'mp_packs', 'mp_backups', 'mp_changes', 'mp_records']) {
        await c.query(`DELETE FROM ${tbl} WHERE restaurant_id = $1`, [id]);
      }
      await c.query('UPDATE mp_team_log SET restaurant_id = NULL WHERE restaurant_id = $1', [id]);
      await c.query('DELETE FROM mp_restaurants WHERE id = $1', [id]);
      await log(c, me.name, null, `Permanently deleted restaurant ${r.name} (${id})`, ip);
    });
    if (pg.forget) pg.forget(id);
    return { ok: 1 };
  },

  /* ---------- features for everyone ---------- */
  async features() {
    const rs = await q('SELECT r.id, r.name, r.status, r.features, (SELECT json_object_agg(id, stage) FROM mp_features) AS stages FROM mp_restaurants r WHERE deleted_at IS NULL ORDER BY lower(name)');
    return { stages: plan.STAGES, total: rs.length, rows: plan.FEATURES.map(f => ({ id: f.id, name: f.name, about: f.about, stage: rs.length ? plan.stageOf(f, rs[0].stages) : f.first, on: rs.filter(r => plan.on(f, r)).length, own: rs.filter(r => typeof (r.features || {})[f.id] === 'boolean').map(r => ({ id: r.id, name: r.name, on: r.features[f.id] })) })) };
  },
  async stage({ me, id, body, ip }) {
    const f = plan.FEATURES.find(x => x.id === id); if (!f || !plan.STAGES[body.stage]) throw fail(400, 'Unknown feature');
    await tx(async c => {
      const prev = await one(c, 'SELECT stage FROM mp_features WHERE id = $1', [id]);
      const from = prev ? plan.STAGES[prev.stage] : plan.STAGES[f.first];
      await c.query('INSERT INTO mp_features (id, stage) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET stage = EXCLUDED.stage, at = now()', [id, body.stage]);
      await log(c, me.name, null, `${f.name}: ${from} → ${plan.STAGES[body.stage]}`, ip);
    });
    return { ok: 1 };
  },

  /* ---------- the online database: day and night (pace.js), and the copy outside (outside.js) ---------- */
  async database() {
    const t = Date.now(), p = pg.pace(), k = rhythm.month(t), r = (await q(`SELECT pg_database_size(current_database())::float8 AS bytes, coalesce((SELECT seconds FROM mp_usage WHERE month = $1), 0) / 3600 AS used, (SELECT value FROM mp_options WHERE key = 'copy') AS copy,
      (SELECT count(*)::int FROM mp_links l JOIN mp_restaurants x ON x.id = l.restaurant_id WHERE l.ended_at IS NULL AND x.deleted_at IS NULL) AS pcs, (SELECT count(*)::int FROM mp_restaurants WHERE deleted_at IS NULL) AS total`, [k]))[0];
    const day = 86400000, start = Date.parse(k + '-01T00:00:00Z'), end = rhythm.monthEnd(t), perDay = r.used / Math.max(1, (t - start) / day), left = rhythm.FREE_HOURS - r.used;
    return { plan: p.plan, forced: p.forced, own: p.own, every: p.every, night: p.ownNight, steps: rhythm.STEPS.filter(s => s > 1), hours: rhythm.FREE_HOURS, used: r.used, starts: end, out: r.used > 1 && perDay > 0 && t + left / perDay * day < end ? t + Math.max(0, left / perDay * day) : null, bytes: r.bytes, room: 1e9, pcs: r.pcs, total: r.total, copy: r.copy, store: !!outside.place() };
  },
  async databaseSet({ me, body, ip }) {
    const p = pg.pace(), set = { plan: p.plan, every: p.own, night: p.ownNight || false }, changed = [];
    if ('plan' in body) {
      if (!['free', 'paid'].includes(body.plan)) throw fail(400, 'Choose free or paid');
      if (p.forced) throw fail(409, 'This is set by MEGAPOS_NEON on the server');
      changed.push(`plan: ${p.plan} → ${body.plan}`); set.plan = body.plan;
    }
    if ('every' in body) {
      const n = +body.every; if (n !== 0 && !rhythm.STEPS.includes(n)) throw fail(400, 'Choose how often');
      changed.push(`sync interval: ${p.own ? p.own + 'm' : 'auto'} → ${n ? n + 'm' : 'auto'}`); set.every = n;
    }
    if ('night' in body) {
      const n = body.night; if (n !== false && !(Array.isArray(n) && n.length === 2 && n.every(h => Number.isInteger(h) && h >= 0 && h < 24) && n[0] !== n[1])) throw fail(400, 'Choose the hours of the night');
      const fmtN = v => Array.isArray(v) ? `${v[0]}:00–${v[1]}:00` : 'off';
      changed.push(`night sleep: ${fmtN(p.ownNight)} → ${fmtN(n)}`); set.night = n;
    }
    const now = await pg.setPace(set);
    if (changed.length) await log({ query: q }, me.name, null, `Database settings: ${changed.join('; ')}`, ip);
    return { every: now.every };
  },
  async copyFile({ me, ip }) { await log({ query: q }, me.name, null, 'Downloaded a copy of the whole database', ip); return { file: outside.name(), stream: outside.stream(), after: () => outside.remember('download', 0) }; },
  async copyNow({ me, ip }) { const r = await outside.send(); if (r.off) throw fail(409, 'No outside store is connected yet'); await log({ query: q }, me.name, null, 'Sent a copy of the whole database to the outside store', ip); return r; },

  /* ---------- access log (append-only; no delete/edit routes exist) ---------- */
  async log({ query }) {
    const part = query.get('part') === 'console' ? 'console' : 'visits';
    const before = +query.get('before') || 0, needle = line(query.get('q'), 100), who = line(query.get('who'), 80), rid = line(query.get('rid'), 40);
    const { sql, params } = logQuery(part, { before, needle, who, rid, limit: 101 });
    const rows = await q(sql, params);
    const out = { rows: rows.slice(0, 100), more: rows.length > 100 };
    if (!before) {
      const tbl = part === 'console' ? 'mp_team_log' : 'mp_visits';
      out.people = (await q(`SELECT DISTINCT who FROM ${tbl} ORDER BY who LIMIT 200`)).map(x => x.who);
      if (rid) out.restaurant = (await q('SELECT id, name FROM mp_restaurants WHERE id = $1', [rid]))[0] || { id: rid, name: rid };
    }
    return out;
  },
  async logExport({ me, query, ip }) {
    const part = query.get('part') === 'console' ? 'console' : 'visits';
    const needle = line(query.get('q'), 100), who = line(query.get('who'), 80), rid = line(query.get('rid'), 40);
    const { sql, params } = logQuery(part, { before: 0, needle, who, rid, limit: 10000 });
    const rows = await q(sql, params);
    await log({ query: q }, me.name, rid || null, `Exported ${rows.length} ${part} log rows (CSV)`, ip);
    const lines = part === 'console'
      ? [['ID', 'Time', 'Who', 'Restaurant', 'Restaurant ID', 'Action'].map(csvCell).join(','), ...rows.map(r => [r.id, new Date(r.at).toISOString(), r.who, r.restaurant_name || '', r.restaurant_id || '', r.text].map(csvCell).join(','))]
      : [['Visit ID', 'Time', 'Who', 'Restaurant', 'Restaurant ID', 'Changes', 'Ended At'].map(csvCell).join(','), ...rows.map(r => [r.id, new Date(r.at).toISOString(), r.who, r.name || '', r.restaurant_id || '', r.changes || 0, r.ended_at ? new Date(r.ended_at).toISOString() : ''].map(csvCell).join(','))];
    return { file: `megapos-${part}-log-${core.dayKey()}.csv`, type: 'text/csv; charset=utf-8', data: lines.join('\r\n') };
  },
  /* what was changed during one visit, from the restaurant's own Activity (kept 120 days) */
  async visit({ id }) {
    const v = (await q('SELECT restaurant_id FROM mp_visits WHERE id = $1', [id]))[0]; if (!v) throw fail(404, 'No such visit');
    const db = await openOne(await restaurant(v.restaurant_id)).peek();
    return { rows: db.activity.filter(a => a.visit === id).map(({ at, text, from, to }) => ({ at, text, from, to })) };
  },
  /* ---------- per-restaurant log (team changes + restaurant activity + visits; append-only) ---------- */
  async rLog({ id, query }) {
    const r = await restaurant(id);
    const part = ['console', 'activity', 'visits'].includes(query.get('part')) ? query.get('part') : 'console';
    const before = +query.get('before') || 0, needle = line(query.get('q'), 100), who = line(query.get('who'), 80), kind = line(query.get('kind'), 40);
    if (part === 'activity') {
      if (r.deleted_at) return { rows: [], more: false, people: [], kinds: [], trouble: 'Restore this restaurant to view its internal activity log.' };
      try { return await activityLog(r, { before, needle, who, kind, limit: 100 }); }
      catch (e) { return { rows: [], more: false, people: [], kinds: [], trouble: e.message }; }
    }
    const { sql, params } = logQuery(part, { before, needle, who, rid: id, limit: 101 });
    const rows = await q(sql, params);
    const out = { rows: rows.slice(0, 100), more: rows.length > 100 };
    if (!before) {
      const tbl = part === 'console' ? 'mp_team_log' : 'mp_visits';
      out.people = (await q(`SELECT DISTINCT who FROM ${tbl} WHERE restaurant_id = $1 ORDER BY who LIMIT 200`, [id])).map(x => x.who);
    }
    return out;
  },
  async rLogExport({ me, id, query, ip }) {
    const r = await restaurant(id);
    const part = ['console', 'activity', 'visits'].includes(query.get('part')) ? query.get('part') : 'console';
    const needle = line(query.get('q'), 100), who = line(query.get('who'), 80), kind = line(query.get('kind'), 40);
    if (part === 'activity') {
      openOne(r);
      const res = await activityLog(r, { before: 0, needle, who, kind, limit: 10000 });
      await log({ query: q }, me.name, id, `Exported ${res.rows.length} activity log rows for ${r.name} (CSV)`, ip);
      const lines = [
        ['ID', 'Time', 'Who', 'Kind', 'Action', 'From', 'To', 'Visit ID'].map(csvCell).join(','),
        ...res.rows.map(a => [a.id, a.at ? new Date(a.at).toISOString() : '', a.who, a.kind, a.text, a.from ?? '', a.to ?? '', a.visit || ''].map(csvCell).join(',')),
      ];
      return { file: `megapos-${id}-activity-log-${core.dayKey()}.csv`, type: 'text/csv; charset=utf-8', data: lines.join('\r\n') };
    }
    const { sql, params } = logQuery(part, { before: 0, needle, who, rid: id, limit: 10000 });
    const rows = await q(sql, params);
    await log({ query: q }, me.name, id, `Exported ${rows.length} ${part} log rows for ${r.name} (CSV)`, ip);
    const lines = part === 'console'
      ? [['ID', 'Time', 'Who', 'Restaurant', 'Restaurant ID', 'Action'].map(csvCell).join(','), ...rows.map(x => [x.id, new Date(x.at).toISOString(), x.who, x.restaurant_name || r.name, x.restaurant_id || id, x.text].map(csvCell).join(','))]
      : [['Visit ID', 'Time', 'Who', 'Restaurant', 'Restaurant ID', 'Changes', 'Ended At'].map(csvCell).join(','), ...rows.map(x => [x.id, new Date(x.at).toISOString(), x.who, x.name || r.name, x.restaurant_id || id, x.changes || 0, x.ended_at ? new Date(x.ended_at).toISOString() : ''].map(csvCell).join(','))];
    return { file: `megapos-${id}-${part}-log-${core.dayKey()}.csv`, type: 'text/csv; charset=utf-8', data: lines.join('\r\n') };
  },

  /* ---------- the MegaPOS team ---------- */
  async team() { return { rows: (await q('SELECT id, name, email, role, active, pw IS NOT NULL AS ready, last_at FROM mp_team WHERE deleted_at IS NULL ORDER BY created_at')) }; },
  async invite({ me, body }) {
    const nm = cleanName(body.name), mail = email(body.email); if (!nm) throw fail(400, 'Type a name'); if (!isEmail(mail)) throw fail(400, 'Type an email address'); if (!['admin', 'support'].includes(body.role)) throw fail(400, 'Choose a role');
    const id = core.uid('m_');
    await tx(async c => { if (await one(c, 'SELECT 1 FROM mp_team WHERE email = $1 AND deleted_at IS NULL', [mail])) throw fail(409, 'Someone in the team already uses this email'); await c.query('INSERT INTO mp_team (id, name, email, role) VALUES ($1, $2, $3, $4)', [id, nm, mail, body.role]); await log(c, me.name, null, `Added ${nm} to the team as ${body.role}`); });
    return { id, name: nm, code: await makeCode(id) };
  },
  async member({ me, id, body, ip }) {
    if (id === me.id) throw fail(403, 'Someone else has to change your own access');
    await tx(async c => {
      const m = await one(c, 'SELECT * FROM mp_team WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]); if (!m) throw fail(404, 'This person was already deleted');
      if ('role' in body) { if (!['admin', 'support'].includes(body.role)) throw fail(400, 'Choose a role'); await c.query('UPDATE mp_team SET role = $2 WHERE id = $1', [id, body.role]); await log(c, me.name, null, `Role of ${m.name}: ${m.role} → ${body.role}`, ip); }
      if ('active' in body) { await c.query('UPDATE mp_team SET active = $2 WHERE id = $1', [id, !!body.active]); if (!body.active) { await endSessions(c, id); await endDevices(c, id); } await log(c, me.name, null, `${m.name}: ${m.active ? 'on' : 'off'} → ${body.active ? 'on' : 'off'}`, ip); }
    });
    return { ok: 1 };
  },
  /* a new password and phone. Someone else's: an admin. Your own: type your password first */
  async memberCode({ me, id, body }) {
    const m = (await q('SELECT id, name, pw FROM mp_team WHERE id = $1 AND deleted_at IS NULL', [id]))[0]; if (!m) throw fail(404, 'This person was already deleted');
    if (id !== me.id && me.role !== 'admin') throw fail(403, 'Only a MegaPOS admin can do this');
    if (id === me.id && !await verify(String(body.password || '').slice(0, 200), m.pw)) throw fail(400, 'Your password is not right');
    await log({ query: q }, me.name, null, id === me.id ? 'Asked for a new password and phone' : `Made a code for ${m.name}: new password and phone`);
    return { name: m.name, code: await makeCode(id) };
  },
  async dropMember({ me, id }) {
    if (id === me.id) throw fail(403, 'You cannot delete yourself');
    await tx(async c => { const m = await one(c, 'UPDATE mp_team SET deleted_at = now(), active = false, pw = NULL, totp = NULL WHERE id = $1 AND deleted_at IS NULL RETURNING name', [id]); if (!m) throw fail(404, 'This person was already deleted'); await endSessions(c, id); await endDevices(c, id); await c.query('DELETE FROM mp_team_codes WHERE member_id = $1', [id]); await log(c, me.name, null, `Deleted ${m.name} from the team`); });
    return { ok: 1 };
  },
};

/* one line per changed value; menu items only their simple fields */
const MENU_FIELD = { price: 'price', name: 'name', bn: 'Bangla name', desc: 'description', cat: 'category', sub: 'subcategory', parcelFee: 'packing charge', available: 'availability' };
const show = (f, v) => v == null || v === '' ? 'empty' : f === 'available' ? (v ? 'available' : 'sold out') : ['price', 'parcelFee', 'tkParcelFee', 'openingBalance'].includes(f) ? access.taka(v) : f === 'vatRate' ? v + '%' : v === true ? 'on' : v === false ? 'off' : f === 'logo' ? 'a logo' : String(v);
const cut = v => typeof v === 'string' && /^\(\d+ characters\)$/.test(v); // too long to be kept in the history
async function edits(id, st) {
  const db = await st.peek(), item = Object.fromEntries(db.menu.map(m => [m.id, m])), out = [];
  for (const h of await st.edits()) for (const [k, pair] of Object.entries(h.delta || {})) {
    const menu = h.kind === 'menu', field = menu ? k : h.key; if (!Array.isArray(pair) || (menu ? !MENU_FIELD[k] : !access.SETTING[h.key] || k !== 'value')) continue;
    const row = menu ? item[h.key] : db.settings, [old, next] = pair, now = row && row[field], same = !!row && (now ?? null) === (old ?? null);
    const why = !row ? 'This menu item was deleted' : cut(old) ? 'The old value was too long to keep here. Use a backup' : same ? 'It has this value now' : '';
    out.push({ rev: h.rev, n: h.n, field, key: h.key, item: menu ? (row || {}).name || 'a deleted item' : null, what: menu ? MENU_FIELD[k] : access.SETTING[h.key], who: h.actor || 'MegaPOS', at: h.at, old, from: show(field, old), to: show(field, next), now: row ? show(field, now) : '', can: !why, why });
  }
  return out;
}

/* ---------- admin data helpers ---------- */
const STAFF_KEYS = ['slEmployees', 'slShifts', 'slAttendance', 'slLeave', 'slPayroll', 'slAdjustments', 'slAudit'];
const DATA_PARTS = new Set(['orders', 'ordersPaid', 'ordersOpen', 'expenses', 'cashEntries', 'bookings', 'recurring', 'trash', 'menu', 'cats', 'expCats', 'tables', 'staffNames', 'staff', 'activity']);
const DATA_KINDS = new Set(['orders', 'expenses', 'cashEntries', 'bookings', 'recurring', 'menu', 'tables', 'trash', 'slEmployees', 'activity']);
const len = v => Array.isArray(v) ? v.length : 0;
function dataCounts(db) {
  const orders = Array.isArray(db.orders) ? db.orders : [];
  return {
    orders: orders.length,
    ordersPaid: orders.filter(o => o.status === 'paid').length,
    ordersOpen: orders.filter(o => o.status !== 'paid').length,
    ordersTakeaway: orders.filter(o => o.takeaway).length,
    expenses: len(db.expenses),
    cashEntries: len(db.cashEntries),
    bookings: len(db.bookings),
    recurring: len(db.recurring),
    trash: len(db.trash),
    menu: len(db.menu),
    cats: (db.cats || []).filter(c => c[0] !== core.UNCATEGORIZED).length,
    expCats: (db.expCats || []).filter(c => c[0] !== core.UNCATEGORIZED).length,
    tables: len(db.tables),
    lounges: len(db.lounges),
    staffNames: len(db.settings && db.settings.staff),
    slEmployees: len(db.slEmployees),
    staff: STAFF_KEYS.reduce((s, k) => s + len(db[k]), 0),
    activity: len(db.activity),
    people: len(db.people),
    roles: len(db.roles),
  };
}
function rowTime(x) {
  if (!x) return 0;
  const v = x.paidAt || x.createdAt || x.at || (x.date ? Date.parse(x.date + 'T12:00:00Z') : 0);
  return typeof v === 'number' ? v : (Date.parse(v) || 0);
}
function rowView(kind, x) {
  if (!x) return { id: '' };
  if (kind === 'orders') {
    const label = core.orderLabel(x);
    const sub = [x.status === 'paid' ? 'Paid' : (x.status || 'Open'), x.method, x.customerName, x.customerPhone, `${len(x.items)} item${len(x.items) === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    return { id: x.id, label, sub, amount: Math.round(+x.total || 0), at: x.paidAt || x.createdAt || null, status: x.status || 'open', takeaway: !!x.takeaway };
  }
  if (kind === 'expenses') return { id: x.id, label: x.details || x.cat || 'Expense', sub: [x.date, x.cat, x.paidBy].filter(Boolean).join(' · '), amount: Math.round(+x.amount || 0), at: x.date || null };
  if (kind === 'cashEntries') return { id: x.id, label: x.note || x.details || x.type || 'Cash entry', sub: [x.date, x.type, x.method].filter(Boolean).join(' · '), amount: Math.round(+x.amount || 0), at: x.date || x.at || null };
  if (kind === 'bookings') return { id: x.id, label: x.name || ('Booking ' + (x.no || x.id)), sub: [x.date, x.time, x.phone, x.status].filter(Boolean).join(' · '), amount: Math.round(+x.adv || 0), at: x.createdAt || x.date || null, status: x.status || '' };
  if (kind === 'recurring') return { id: x.id, label: x.label || 'Recurring cost', sub: [x.cat, x.dom ? 'Day ' + x.dom : ''].filter(Boolean).join(' · '), amount: Math.round(+x.amount || 0) };
  if (kind === 'menu') return { id: x.id, label: x.name || 'Item', sub: [x.cat, x.sub, x.available === false ? 'sold out' : ''].filter(Boolean).join(' · '), amount: Math.round(+x.price || 0) };
  if (kind === 'tables') return { id: x.id, label: x.name || 'Table', sub: [x.floor, x.cap ? x.cap + ' seats' : ''].filter(Boolean).join(' · ') };
  if (kind === 'trash') return { id: x.id, label: x.name || x.kind || 'Deleted item', sub: x.kind || '', amount: Math.round(+x.amount || 0), at: x.at || null };
  if (kind === 'slEmployees') return { id: x.id, label: x.fullName || x.callName || 'Employee', sub: [x.roleTitle, x.department, x.phone, x.status].filter(Boolean).join(' · '), amount: Math.round(+x.baseRate || 0) };
  if (kind === 'activity') return { id: x.id, label: x.text || 'Activity', sub: [x.who, x.role, x.from != null ? `${x.from} → ${x.to}` : ''].filter(Boolean).join(' · '), at: x.at || null };
  return { id: x.id || '', label: String(x.name || x.label || x.id || '') };
}

async function activityLog(r, { before = 0, needle = '', who = '', kind = '', limit = 100 }) {
  const db = await openOne(r).peek();
  const all = Array.isArray(db.activity) ? db.activity : [];
  const people = [...new Set(all.map(a => a && a.who).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b))).slice(0, 200);
  const kinds = [...new Set(all.map(a => a && a.kind).filter(Boolean))].sort();
  const qLower = needle.toLowerCase();
  const sorted = all.slice().sort((a, b) => ((b && b.at) || 0) - ((a && a.at) || 0));
  const filtered = sorted.filter(a => {
    if (!a) return false;
    if (before > 0 && (a.at || 0) >= before) return false;
    if (who && a.who !== who) return false;
    if (kind && a.kind !== kind) return false;
    if (qLower) {
      const hay = [a.text, a.who, a.kind, a.from, a.to, a.id].filter(v => v != null).join(' ').toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });
  const rows = filtered.slice(0, limit).map(a => ({
    id: a.id || '', at: a.at || 0, who: a.who || 'System', kind: a.kind || '',
    text: a.text || '', from: a.from ?? null, to: a.to ?? null, visit: a.visit || '',
  }));
  return { rows, more: filtered.length > limit, people, kinds };
}

function logQuery(part, { before = 0, needle = '', who = '', rid = '', limit = 101 }) {
  const conds = [], params = [];
  const add = (expr, val) => { params.push(val); conds.push(expr.replace(/\?/g, '$' + params.length)); };
  if (part === 'console') {
    if (before > 0) add('l.id < ?::float8', before);
    if (who) add('l.who = ?', who);
    if (rid) add('l.restaurant_id = ?', rid);
    if (needle) add("(l.text ILIKE ? OR l.who ILIKE ? OR coalesce(r.name, '') ILIKE ? OR coalesce(l.restaurant_id, '') ILIKE ?)", '%' + needle + '%');
    const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
    return { sql: `SELECT l.id, l.at, l.who, l.restaurant_id, r.name AS restaurant_name, l.text FROM mp_team_log l LEFT JOIN mp_restaurants r ON r.id = l.restaurant_id ${where} ORDER BY l.id DESC LIMIT ${limit}`, params };
  }
  if (before > 0) add('v.at < to_timestamp(?::float8 / 1000)', before);
  if (who) add('v.who = ?', who);
  if (rid) add('v.restaurant_id = ?', rid);
  if (needle) add('(v.who ILIKE ? OR r.name ILIKE ? OR v.restaurant_id ILIKE ?)', '%' + needle + '%');
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  return { sql: `SELECT v.id, v.who, v.at, v.seen_at, v.ended_at, v.changes, v.restaurant_id, r.name FROM mp_visits v JOIN mp_restaurants r ON r.id = v.restaurant_id ${where} ORDER BY v.at DESC LIMIT ${limit}`, params };
}

/* ---------- requests: [method, route, what, admin only, confirm] ---------- */
const ID = '([a-z0-9][a-z0-9-]{0,39})', KEY = '([\\w-]+)', at = p => new RegExp('^/api/console' + p + '$');
const ROUTES = [
  ['GET', at('/restaurants'), 'list'], ['POST', at('/restaurants'), 'add'], ['GET', at('/restaurants/' + ID), 'one'], ['PATCH', at('/restaurants/' + ID), 'edit'], ['DELETE', at('/restaurants/' + ID), 'remove', true], ['POST', at(`/restaurants/${ID}/restore`), 'restore', true], ['DELETE', at(`/restaurants/${ID}/purge`), 'purge', true, true],
  ['POST', at(`/restaurants/${ID}/open`), 'open'], ['POST', at(`/restaurants/${ID}/owner-code`), 'ownerCode'], ['POST', at(`/restaurants/${ID}/feature`), 'feature'], ['POST', at(`/restaurants/${ID}/payments`), 'pay', true], ['DELETE', at('/payments/' + KEY), 'unpay', true],
  ['GET', at(`/restaurants/${ID}/history`), 'history'], ['POST', at(`/restaurants/${ID}/history`), 'putBack'], ['GET', at(`/restaurants/${ID}/backups`), 'backups'], ['POST', at(`/restaurants/${ID}/backups`), 'backupNow'], ['GET', at(`/restaurants/${ID}/backups/${KEY}`), 'backupFile'], ['POST', at(`/restaurants/${ID}/backups/${KEY}`), 'backupRestore', false, true], ['DELETE', at(`/restaurants/${ID}/backups/${KEY}`), 'backupDelete', true, true],
  ['GET', at(`/restaurants/${ID}/data`), 'data', true], ['POST', at(`/restaurants/${ID}/data/clear`), 'dataClear', true, true], ['DELETE', at(`/restaurants/${ID}/data/${KEY}/${KEY}`), 'dataDelete', true, true],
  ['GET', at(`/restaurants/${ID}/log`), 'rLog'], ['GET', at(`/restaurants/${ID}/log/export`), 'rLogExport', true],
  ['POST', at(`/restaurants/${ID}/link`), 'linkCode'], ['DELETE', at(`/restaurants/${ID}/link`), 'unlink'], ['POST', at(`/restaurants/${ID}/unlock`), 'unlock'], ['GET', at('/emergency'), 'emergencies', true], ['POST', at('/emergency'), 'emergency', true, true],
  ['GET', at('/organisations'), 'orgs'], ['POST', at('/organisations'), 'orgAdd'], ['GET', at('/organisations/' + ID), 'org'], ['PATCH', at('/organisations/' + ID), 'orgEdit'], ['DELETE', at('/organisations/' + ID), 'orgRemove', true], ['POST', at(`/organisations/${ID}/restore`), 'orgRestore', true], ['POST', at(`/organisations/${ID}/open`), 'orgOpen'],
  ['POST', at(`/organisations/${ID}/restaurants`), 'orgJoin'], ['DELETE', at(`/organisations/${ID}/restaurants/${ID}`), 'orgLeave'], ['POST', at(`/organisations/${ID}/people`), 'orgOwnerAdd'], ['POST', at(`/organisations/${ID}/people/${KEY}/code`), 'orgCode'], ['DELETE', at(`/organisations/${ID}/people/${KEY}`), 'orgDrop'],
  ['GET', at('/features'), 'features'], ['PATCH', at('/features/' + KEY), 'stage', true], ['GET', at('/log'), 'log'], ['GET', at('/log/export'), 'logExport', true], ['GET', at('/visits/' + KEY), 'visit'],
  ['GET', at('/database'), 'database', true], ['PATCH', at('/database'), 'databaseSet', true], ['GET', at('/database/copy'), 'copyFile', true], ['POST', at('/database/copy'), 'copyNow', true],
  ['GET', at('/team'), 'team'], ['POST', at('/team'), 'invite', true], ['PATCH', at('/team/' + KEY), 'member', true], ['DELETE', at('/team/' + KEY), 'dropMember', true], ['POST', at(`/team/${KEY}/code`), 'memberCode'],
];
async function handle(req, res, url, readBody) {
  try { await answer(req, res, url, readBody); } catch (e) { if (!e.more) throw e; json(res, e.status, { error: e.message, ...e.more }); }
}
async function answer(req, res, url, readBody) {
  const p = url.pathname, m = req.method, ip = ipOf(req), me = await memberOf(req), body = ['POST', 'PATCH', 'DELETE'].includes(m) ? await readBody(req) : {};
  if (p === '/api/console/auth' && m === 'GET') return json(res, 200, { me: me && { id: me.id, name: me.name, email: me.email, role: me.role }, first: !await hasAdmin(), version: core.VERSION, trusted: !me && await computerTrusted(req) });
  if (p === '/api/console/auth/logout' && m === 'POST') { if (me) { await q('UPDATE mp_visits SET ended_at = now() WHERE session = $1 AND ended_at IS NULL', [me.session]); await q('DELETE FROM mp_team_sessions WHERE h = $1', [me.session]); await logQuiet(me.name, null, 'Signed out of console', ip); } return json(res, 200, { ok: 1 }, teamCookie(req, '', 0)); }
  const way = m === 'POST' && (p.match(/^\/api\/console\/auth\/(login|code|start|finish)$/) || [])[1];
  if (way) {
    if (blocked(ip)) throw fail(429, 'Too many wrong tries from this device. Wait 10 minutes and try again');
    const { set, ...out } = await AUTH[way]({ req, body, ip }); return json(res, 200, { ok: 1, ...out }, set);
  }
  if (!me) return json(res, 401, { error: 'Please sign in', signIn: 1 });
  for (const [method, re, what, admin, confirm] of ROUTES) {
    const mt = method === m && p.match(re); if (!mt) continue;
    if (admin && me.role !== 'admin') throw fail(403, 'Only a MegaPOS admin can do this');
    if ((m === 'DELETE' || confirm) && req.headers['x-confirm'] !== '1') return json(res, 428, { error: 'Please confirm it first', needsConfirm: 1 });
    const { set, file, type, data, stream, after, ...out } = await DO[what]({ req, me, body, ip, id: mt[1], id2: mt[2], id3: mt[3], query: url.searchParams });
    if (stream) { res.writeHead(200, { 'Content-Type': 'application/gzip', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${file}"` }); try { await outside.pipe(stream, res); } catch (e) { if (e.code === 'ERR_STREAM_PREMATURE_CLOSE') return; throw e; } return after(); }
    if (file) { res.writeHead(200, { 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${file}"` }); return res.end(data); }
    return json(res, 200, out, set);
  }
  return json(res, 404, { error: 'Unknown API' });
}

module.exports = { handle, visitOf, changed, leave, makeCode, orgOwner, _test: { digits, stepNow, codeStep, ROUTES } };
