/* MegaPOS — who may do what: sign-in, the rule for every request, what each person gets to see, and the activity list.
   - A request without a rule here is refused, so a new route cannot be left open by mistake.
   - Rules run on the server, before anything is saved. The screens only hide what the server would refuse anyway. */
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const core = require('./core');
const BK = require('./bookings');
const R = require('./roles');
const plan = require('./plan');
const pace = require('./pace');
const store = require('./store');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const PASS_DAYS = 14, PIN_HOURS = 16, DEVICE_DAYS = 400;
const fail = (status, msg) => Object.assign(new Error(msg), { status });
const no = (code, error, more) => ({ code, body: { error, ...more } });
const yes = (body = { ok: 1 }, more) => ({ code: 200, body, ...more });

/* ---------- secrets ---------- */
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => crypto.randomBytes(32).toString('base64url');
const scrypt = (s, salt) => new Promise((ok, bad) => crypto.scrypt(String(s).normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => e ? bad(e) : ok(k)));
const hash = async s => { const salt = crypto.randomBytes(16); return 's1$' + salt.toString('base64') + '$' + (await scrypt(s, salt)).toString('base64'); };
async function verify(s, stored) {
  const [v, salt, want] = String(stored || '').split('$');
  const got = await scrypt(s, Buffer.from(salt || 'none', 'base64')), w = Buffer.from(want || '', 'base64'); // unknown people take just as long
  return v === 's1' && w.length === got.length && crypto.timingSafeEqual(got, w);
}
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const ownerCode = () => { const c = Array.from({ length: 12 }, () => ABC[crypto.randomInt(ABC.length)]).join(''); return c.replace(/(.{4})(?=.)/g, '$1-'); };
const cleanCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ---------- checking what people type ---------- */
/* phone or email, always written the same way so it can be found again */
function cleanLogin(v) {
  let s = String(v || '').trim();
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 120 ? s.toLowerCase() : null;
  s = s.replace(/[\s().-]/g, '').replace(/^(\+|00)?880(?=1\d{9}$)/, '0');
  return /^\+?\d{6,15}$/.test(s) ? s : null;
}
const badPassword = p => typeof p !== 'string' || p.length < 8 ? 'Use a password with at least 8 characters' : p.length > 200 ? 'That password is too long' : /^(.)\1+$/.test(p) ? 'Choose a password that is harder to guess' : null;
const badPin = p => !/^\d{4}$/.test(String(p)) ? 'A PIN has 4 digits' : /^(\d)\1{3}$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p) ? 'That PIN is too easy to guess. Choose another one' : null;
const cleanName = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);

/* ---------- the request ---------- */
const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c.length === 2));
const port = req => (String(req.headers.host || '').match(/:(\d+)$/) || [0, 'x'])[1]; // cookies are shared between ports, so the name says which
const name = (req, k) => `mp_${k}_${port(req)}${req.rid ? '_' + req.rid : ''}`; // and which restaurant, where one address serves many
const cookie = (req, k, v, days) => `${name(req, k)}=${v}; Path=${req.rid ? '/api/r/' + req.rid : '/'}; HttpOnly; SameSite=Strict; Max-Age=${Math.round(days * 86400)}${req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : ''}`;
const ipOf = req => (process.env.VERCEL && String(req.headers['x-real-ip'] || '')) || req.socket.remoteAddress || '?';
/* the person is sitting at the computer MegaPOS runs on */
function atComputer(req) {
  const h = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  return !store.CLOUD && /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress || '') && (['localhost', '127.0.0.1', '[::1]'].includes(h) || h.endsWith('.localhost'))
    && !Object.keys(req.headers).some(k => k.startsWith('x-forwarded') || k === 'forwarded' || k === 'via');
}
/* another website must not be able to press buttons in here */
function crossSite(req) {
  const s = req.headers['sec-fetch-site'];
  if (s) return s !== 'same-origin' && s !== 'none';
  const o = req.headers.origin; if (!o) return false;
  try { return new URL(o).host !== req.headers.host; } catch { return true; }
}
/* too many wrong tries from one place, whatever the name */
const tries = new Map();
const blocked = ip => { const t = tries.get(ip); return t && t.at > Date.now() - 10 * MIN && t.n >= 40; };
const missed = ip => { const t = tries.get(ip), now = Date.now(); if (t && t.at > now - 10 * MIN) t.n++; else { if (tries.size > 5000) tries.clear(); tries.set(ip, { n: 1, at: now }); } };

/* ---------- who is asking ---------- */
/* permissions of features that are switched off for this restaurant: nobody has them, not even the owner */
const off = () => plan.offPerms(store.meta());
/* a restaurant with a main computer: orders and payments happen there only, so online nobody has these. The roles keep them */
const AWAY = new Set(['orders.take', 'takeaway', 'orders.changeSent', 'orders.cancel', 'kitchen.ready', 'bills.pay', 'bills.discount', 'bills.delete', 'book.edit', 'book.cancel']), NONE = new Set();
const away = () => store.CLOUD && (store.meta() || {}).link ? AWAY : NONE;
const person = (db, p) => { const role = db.roles.find(r => r.id === p.role), gone = off(), far = away(); return role && { id: p.id, name: p.name, roleId: role.id, role: role.name, owner: role.id === 'owner', perms: new Set(R.permsOf(role).filter(k => !gone.has(k) && !far.has(k))), cap: R.capOf(role), off: gone, away: far }; };
/* someone of MegaPOS who opened this restaurant from the console (team.js checked the visit): may do everything */
const SUPPORT = 'MegaPOS support';
/* or someone of an organisation with "Can edit" (org.js): only the parts this restaurant shares with it */
const visitor = v => {
  const gone = off(), far = away(), all = v.org ? R.orgPerms(v.parts, v.full) : R.ALL;
  return { id: (v.org ? 'og_' : 'mp_') + v.member, name: v.name, roleId: v.org ? 'org' : 'support', role: v.org ? [v.title, v.org.name].filter(Boolean).join(', ') : SUPPORT, owner: v.org ? v.full : true, perms: new Set(all.filter(k => !gone.has(k) && !far.has(k))), cap: 100, off: gone, away: far, how: v.org ? 'org' : 'support', seen: Date.now(), device: null, visit: v };
};
const deviceOf = (db, req) => { const t = cookies(req)[name(req, 'd')]; return (t && db.devices.find(d => d.h === sha(t))) || null; };
function who(db, req) {
  if (req.visit) return visitor(req.visit);
  const t = cookies(req)[name(req, 's')]; if (!t) return null;
  const h = sha(t), s = db.sessions.find(x => x.h === h); if (!s || s.until < Date.now()) return null;
  const p = db.people.find(x => x.id === s.person); if (!p || !p.on) return null;
  const device = deviceOf(db, req);
  if (s.how === 'pin' && (!device || device.id !== s.device)) return null;
  const me = person(db, p); return me && { ...me, how: s.how, session: s.id, seen: s.seen, device: device && { id: device.id, name: device.name } };
}
const publicMe = me => ({ id: me.id, name: me.name, role: me.role, roleId: me.roleId, owner: me.owner, perms: [...me.perms], cap: me.cap, how: me.how, device: me.device, full: me.owner && !me.off.size && !me.away.size });
/* once an hour: "last active", and a password sign-in in daily use never runs out */
const stale = me => Date.now() - (me.seen || 0) > HOUR;
function touch(db, me) {
  const now = Date.now(), s = db.sessions.find(x => x.id === me.session), l = db.logins.find(x => x.id === me.id), d = me.device && db.devices.find(x => x.id === me.device.id);
  if (s) { s.seen = now; if (s.how === 'password') s.until = now + PASS_DAYS * DAY; } if (l) l.lastAt = now; if (d) d.lastAt = now;
  return yes();
}
function startSession(db, req, p, how, device) {
  const t = token(), now = Date.now(), life = how === 'pin' ? PIN_HOURS * HOUR : PASS_DAYS * DAY;
  db.sessions.push({ id: core.uid('s_'), h: sha(t), person: p.id, how, device: device ? device.id : null, at: now, seen: now, until: now + life });
  const own = db.sessions.filter(s => s.person === p.id); if (own.length > 20) { const drop = new Set(own.slice(0, own.length - 20)); db.sessions = db.sessions.filter(s => !drop.has(s)); }
  loginOf(db, p.id).lastAt = now; if (device) device.lastAt = now;
  return cookie(req, 's', t, how === 'pin' ? life / DAY : DEVICE_DAYS);
}
const loginOf = (db, id) => { let l = db.logins.find(x => x.id === id); if (!l) db.logins.push(l = { id }); return l; };
const endSessions = (db, id, but) => { db.sessions = db.sessions.filter(s => s.person !== id || s.id === but); };

/* ---------- wrong passwords and PINs ---------- */
const WAIT = [30, 60, 120, 240, 480, 900]; // seconds, after the 5th wrong try in a row
/* kind pw | pin. The count must be saved, so a wrong try is not an error here: { fail } */
async function check(l, kind, typed) {
  const until = l[kind + 'Until'] || 0, now = Date.now();
  if (until > now) return { code: 429, wait: Math.ceil((until - now) / 1000) };
  if (await verify(typed, l[kind])) { delete l[kind + 'Tries']; delete l[kind + 'Until']; return null; }
  const n = l[kind + 'Tries'] = (l[kind + 'Tries'] || 0) + 1;
  if (n >= 5) l[kind + 'Until'] = now + WAIT[Math.min(n - 5, WAIT.length - 1)] * 1000;
  return { code: 401, wait: n >= 5 ? WAIT[Math.min(n - 5, WAIT.length - 1)] : 0 };
}
const waitText = s => s < 90 ? s + ' seconds' : Math.ceil(s / 60) + ' minutes';
const refusal = (f, text) => no(f.code, f.code === 429 ? 'Too many wrong tries. Wait ' + waitText(f.wait) + ' and try again' : text + (f.wait ? '. Wait ' + waitText(f.wait) + ' before the next try' : ''), { wait: f.wait || 0 });

/* ---------- one-time code for the owner (node manage.js owner-code) ---------- */
const CODE_FILE = path.join(store.DATA_DIR, 'owner-code.json'); // local only; the cloud keeps it in logins/_code
const makeCode = () => { const code = ownerCode(); return { code, row: { id: '_code', h: sha(cleanCode(code)), until: Date.now() + DAY } }; };
function codeOk(db, typed, firstTime, req) {
  const c = cleanCode(typed); if (c.length < 8) return false;
  const env = req.rid ? '' : process.env.MEGAPOS_OWNER_CODE || ''; // only for the restaurant at the plain address, not for every one at /r/<id>
  if (firstTime && env.length >= 12 && sha(cleanCode(env)) === sha(c)) return true;
  let row = db.logins.find(l => l.id === '_code');
  if (!store.CLOUD) try { row = JSON.parse(fs.readFileSync(CODE_FILE, 'utf8')); } catch { row = null; }
  return !!row && row.until > Date.now() && row.h === sha(c);
}
function useCode(db) { db.logins = db.logins.filter(l => l.id !== '_code'); if (!store.CLOUD) fs.rmSync(CODE_FILE, { force: true }); }

/* ---------- activity ---------- */
/* kind: order, sign, clock (kept 7 days) · money, menu, settings, staff, people, deleted, data (120 days) */
function note(db, me, e) {
  db.activity.push({ id: core.uid('a_'), at: Date.now(), by: me ? me.id : null, who: me ? me.name : 'MegaPOS', role: me ? me.role : '', ...(me && ['support', 'org'].includes(me.how) ? { [me.how === 'org' ? 'org' : 'sup']: true, visit: me.visit ? me.visit.id : undefined } : {}), ...e });
}
const WORD = { item: 'menu item', expense: 'expense', cash: 'cash entry', category: 'category', table: 'table', floor: 'floor', order: 'order', line: 'order item', person: 'person', role: 'role', booking: 'booking', lounge: 'lounge', charge: 'charge' };

/* ---------- sign-in routes: open to everyone who can reach the address ---------- */
const hasOwner = db => db.people.some(p => p.role === 'owner' && db.logins.some(l => l.id === p.id && l.pw));
const canPin = (db, p) => p.on && p.role !== 'owner' && db.logins.some(l => l.id === p.id && l.pin);
async function auth(req, p, m, readBody) {
  if (p === '/api/auth' && m === 'GET') {
    const db = await store.peek(), me = who(db, req), device = deviceOf(db, req), setup = !hasOwner(db);
    return yes({ setup, here: atComputer(req), cloud: store.CLOUD, name: db.settings.name, logo: db.settings.logo || '', version: core.VERSION, me: me && publicMe(me), device: device && { name: device.name },
      people: device ? db.people.filter(x => canPin(db, x)).map(x => ({ id: x.id, name: x.name, role: (db.roles.find(r => r.id === x.role) || {}).name || '' })) : [] });
  }
  if (m !== 'POST') return no(404, 'Unknown API');
  const ip = ipOf(req), save = (fn, action) => store.mutate(fn, { action }).then(r => r.result);
  if (p === '/api/auth/logout') {
    const me = who(await store.peek(), req);
    if (me) await save(db => { db.sessions = db.sessions.filter(s => s.id !== me.session); return yes(); }, 'sign out');
    return yes({ ok: 1 }, { cookies: [cookie(req, 's', '', 0)] });
  }
  if (blocked(ip)) return no(429, 'Too many wrong tries from this device. Wait 10 minutes and try again', { wait: 600 });
  const body = await readBody(req);

  if (p === '/api/auth/login') {
    const login = cleanLogin(body.login), typed = String(body.password || '').slice(0, 200), wrong = 'The phone, email or password is not right';
    const db0 = await store.peek(), known = login && db0.people.find(x => x.login === login && x.on);
    if (!known || !(db0.logins.find(l => l.id === known.id) || {}).pw) { await verify(typed, ''); missed(ip); return no(401, wrong, { wait: 0 }); }
    const r = await save(async db => {
      const x = db.people.find(q => q.id === known.id); if (!x || !x.on || x.login !== login) return yes({}, { fail: { code: 401 } });
      const f = await check(loginOf(db, x.id), 'pw', typed); if (f) return yes({}, { fail: f });
      const c = startSession(db, req, x, 'password', deviceOf(db, req)); note(db, person(db, x), { kind: 'sign', text: 'Signed in with a password' });
      return yes({ ok: 1 }, { cookies: [c] });
    }, 'sign in');
    if (r.fail) { missed(ip); return refusal(r.fail, wrong); }
    return r;
  }
  if (p === '/api/auth/pin') {
    const db0 = await store.peek(), d0 = deviceOf(db0, req);
    if (!d0) return no(403, 'PINs only work on a connected device. Sign in with a password first');
    const x0 = db0.people.find(x => x.id === body.person); if (!x0 || !canPin(db0, x0)) { missed(ip); return no(401, 'This person cannot sign in with a PIN', { wait: 0 }); }
    const r = await save(async db => {
      const d = deviceOf(db, req), x = db.people.find(q => q.id === x0.id); if (!d || !x || !canPin(db, x)) return yes({}, { fail: { code: 401 } });
      const f = await check(loginOf(db, x.id), 'pin', String(body.pin || '').slice(0, 20)); if (f) return yes({}, { fail: f });
      const c = startSession(db, req, x, 'pin', d); note(db, person(db, x), { kind: 'sign', text: 'Signed in with a PIN on ' + d.name });
      return yes({ ok: 1 }, { cookies: [c] });
    }, 'sign in');
    if (r.fail) { missed(ip); return refusal(r.fail, 'Wrong PIN'); }
    return r;
  }
  /* the first owner; with a new one-time code also a new password for an owner who forgot it */
  if (p === '/api/auth/setup') {
    const here = atComputer(req);
    const r = await save(async db => {
      const first = !hasOwner(db), byCode = codeOk(db, body.code, first, req);
      if (!byCode && !(first && here)) return yes({}, { fail: first || body.code ? `This code is not right for ${db.settings.name}, or it is older than 24 hours. Every restaurant has its own code` : 'This restaurant already has an owner. Please sign in' });
      const login = cleanLogin(body.login), pass = badPassword(body.password), nm = cleanName(body.name);
      if (!login) return no(400, 'Type a phone number or an email address');
      if (pass) return no(400, pass);
      let x;
      if (first) {
        if (!nm) return no(400, 'Type your name');
        if (db.people.some(q => q.login === login)) return no(409, 'Someone else already uses this phone or email');
        db.people.push(x = { id: core.uid('u_'), name: nm, login, role: 'owner', on: true, at: Date.now() });
      } else {
        x = db.people.find(q => q.login === login && q.role === 'owner'); if (!x) return no(404, 'No owner of this restaurant uses this phone or email');
        endSessions(db, x.id); x.on = true;
      }
      const l = loginOf(db, x.id); l.pw = await hash(body.password); ['pwTries', 'pwUntil'].forEach(k => delete l[k]);
      if (byCode) useCode(db);
      const c = startSession(db, req, x, 'password', deviceOf(db, req));
      note(db, person(db, x), { kind: 'people', text: first ? 'Set up MegaPOS as the owner' : 'Set a new owner password with a one-time code' });
      return yes({ ok: 1 }, { cookies: [c] });
    }, 'owner setup');
    if (r.fail) { missed(ip); return no(403, r.fail); }
    return r;
  }
  return no(404, 'Unknown API');
}

/* ---------- giving access ---------- */
/* nobody can hand out, change or remove more than they have themselves */
const covers = (me, role) => me.owner || (!!role && role.id !== 'owner' && role.perms.every(k => me.perms.has(k) || me.off.has(k) || me.away.has(k)) && (!role.perms.includes('bills.discount') || role.discMax <= me.cap));
const ABOVE = no(403, 'This role has more access than you have, so only someone with more access can do this');
const roleOf = (db, id) => db.roles.find(r => r.id === id);

async function setSecrets(db, x, b, role) {
  const l = loginOf(db, x.id);
  if ('login' in b && b.login !== '') {
    const login = cleanLogin(b.login); if (!login) return no(400, 'Type a phone number or an email address');
    if (db.people.some(q => q !== x && q.login === login)) return no(409, 'Someone else already uses this phone or email');
    x.login = login;
  }
  if (b.password) { const bad = badPassword(b.password); if (bad) return no(400, bad); if (!x.login) return no(400, 'A password also needs a phone number or email'); l.pw = await hash(b.password); delete l.pwTries; delete l.pwUntil; }
  if (b.pin) { const bad = badPin(b.pin); if (bad) return no(400, bad); l.pin = await hash(String(b.pin)); delete l.pinTries; delete l.pinUntil; }
  if (b.login === '' || b.password === '') { delete l.pw; delete x.login; }
  if (b.pin === '' || role.id === 'owner') delete l.pin;
  if (role.id === 'owner' && !l.pw) return no(400, 'An owner needs a phone or email and a password');
  if (!l.pw && !l.pin) return no(400, 'Give a PIN, or a phone or email with a password');
  return null;
}
const DO = {
  async addPerson({ db, me, body }) {
    const nm = cleanName(body.name), role = roleOf(db, body.role);
    if (!nm) return no(400, 'Type a name'); if (!role) return no(400, 'Choose a role'); if (!covers(me, role)) return ABOVE;
    if (db.people.some(p => p.name.toLowerCase() === nm.toLowerCase())) return no(409, 'There is already someone named ' + nm + '. Add a second name so staff can tell them apart');
    const x = { id: core.uid('u_'), name: nm, role: role.id, on: true, at: Date.now() }; db.people.push(x);
    const bad = await setSecrets(db, x, body, role); if (bad) return bad;
    note(db, me, { kind: 'people', text: `Added ${nm} as ${role.name}` }); return yes({ ok: 1, id: x.id });
  },
  async editPerson({ db, me, body, id }) {
    const x = db.people.find(p => p.id === id); if (!x) return no(404, 'This person was already deleted');
    if (!covers(me, roleOf(db, x.role))) return ABOVE;
    const was = { ...x }, wasRole = (roleOf(db, x.role) || {}).name, self = x.id === me.id;
    if ('name' in body) { const nm = cleanName(body.name); if (!nm) return no(400, 'Type a name'); if (db.people.some(p => p !== x && p.name.toLowerCase() === nm.toLowerCase())) return no(409, 'There is already someone named ' + nm); x.name = nm; }
    if ('role' in body && body.role !== x.role) {
      if (self) return no(403, 'You cannot change your own role'); const role = roleOf(db, body.role);
      if (!role) return no(400, 'Choose a role'); if (!covers(me, role)) return ABOVE; x.role = role.id;
    }
    if ('on' in body && !!body.on !== x.on) { if (self) return no(403, 'You cannot turn yourself off'); x.on = !!body.on; }
    const secrets = ['login', 'password', 'pin'].filter(k => k in body), role = roleOf(db, x.role);
    if (secrets.length && self && (body.password || body.pin)) return no(403, 'Change your own password or PIN from your name at the top');
    if (secrets.length || role.id === 'owner' || x.on) { const bad = await setSecrets(db, x, body, role); if (bad) return bad; }
    if (!x.on || body.password !== undefined || body.pin !== undefined) endSessions(db, x.id, self ? me.session : null);
    const say = (text, more) => note(db, me, { kind: 'people', text, ...more });
    if (was.name !== x.name) say(`Renamed ${was.name}`, { from: was.name, to: x.name });
    if (was.role !== x.role) say(`Changed the role of ${x.name}`, { from: wasRole, to: role.name });
    if (was.on !== x.on) say(`Turned ${x.name} ${x.on ? 'on' : 'off'}`);
    if (was.login !== x.login) say(`Changed the sign-in of ${x.name}`, { from: was.login || 'none', to: x.login || 'none' });
    if (body.password) say(`Set a new password for ${x.name}`); if (body.pin) say(`Set a new PIN for ${x.name}`); if (body.pin === '') say(`Removed the PIN of ${x.name}`);
    return yes();
  },
  deletePerson({ db, me, id }) {
    const at = db.people.findIndex(p => p.id === id), x = db.people[at]; if (!x) return no(404, 'This person was already deleted');
    if (x.id === me.id) return no(403, 'You cannot delete yourself'); if (!covers(me, roleOf(db, x.role))) return ABOVE;
    db.people.splice(at, 1); db.logins = db.logins.filter(l => l.id !== id); endSessions(db, id);
    const { login, ...row } = x; core.toTrash(db, 'person', x.name + ', ' + (roleOf(db, x.role) || {}).name, 0, { row: { ...row, on: false }, at }); // comes back turned off, without PIN or password
    return yes();
  },
  roleInput(db, me, body, x) {
    if ('name' in body) {
      const nm = cleanName(body.name); if (!nm) return no(400, 'Type a name for the role');
      if (db.roles.some(r => r !== x && r.name.toLowerCase() === nm.toLowerCase())) return no(409, 'There is already a role named ' + nm); x.name = nm;
    }
    if ('perms' in body) x.perms = R.clean([...(Array.isArray(body.perms) ? body.perms : []), ...x.perms.filter(k => me.off.has(k))]); // a feature that is switched off keeps its place in the role
    if ('discMax' in body) { const n = +body.discMax; if (!(n >= 0 && n <= 100)) return no(400, 'The discount limit is a number from 0 to 100'); x.discMax = n; }
    return covers(me, x) ? null : ABOVE;
  },
  addRole({ db, me, body }) {
    const from = body.copy && roleOf(db, body.copy), x = { id: core.uid('r_'), name: '', perms: from ? R.clean(R.permsOf(from)) : [], discMax: from ? R.capOf(from) : 5 };
    const bad = DO.roleInput(db, me, { name: '', ...body }, x); if (bad) return bad;
    db.roles.push(x); note(db, me, { kind: 'people', text: `Added the role ${x.name}` }); return yes({ ok: 1, id: x.id });
  },
  editRole({ db, me, body, id }) {
    const x = roleOf(db, id); if (!x) return no(404, 'This role was already deleted');
    if (x.id === 'owner') return no(403, 'The owner always has full access'); if (x.id === me.roleId) return no(403, 'You cannot change your own role');
    if (!covers(me, x)) return ABOVE;
    const was = { ...x }, bad = DO.roleInput(db, me, body, x); if (bad) { Object.assign(x, was); return bad; }
    const names = l => l.map(k => R.LABEL[k]).join(', '), more = x.perms.filter(k => !was.perms.includes(k)), less = was.perms.filter(k => !x.perms.includes(k));
    if (was.name !== x.name) note(db, me, { kind: 'people', text: `Renamed the role ${was.name}`, from: was.name, to: x.name });
    if (more.length) note(db, me, { kind: 'people', text: `${x.name} can now: ${names(more)}` });
    if (less.length) note(db, me, { kind: 'people', text: `${x.name} can no longer: ${names(less)}` });
    if (was.discMax !== x.discMax) note(db, me, { kind: 'people', text: `Changed the largest discount for ${x.name}`, from: limit(was.discMax), to: limit(x.discMax) });
    return yes();
  },
  deleteRole({ db, me, id, q }) {
    const at = db.roles.findIndex(r => r.id === id), x = db.roles[at]; if (!x) return no(404, 'This role was already deleted');
    if (x.id === 'owner') return no(403, 'The owner role cannot be deleted'); if (x.id === me.roleId) return no(403, 'You cannot delete your own role'); if (!covers(me, x)) return ABOVE;
    const has = db.people.filter(p => p.role === id), to = roleOf(db, q.get('to'));
    if (has.length) { if (!to || to === x || to.id === 'owner') return no(409, `${has.length} ${has.length === 1 ? 'person has' : 'people have'} this role. Choose another role for them first`, { people: has.length }); if (!covers(me, to)) return ABOVE; has.forEach(p => { p.role = to.id; }); }
    db.roles.splice(at, 1); core.toTrash(db, 'role', x.name, 0, { row: x, at, moved: has.map(p => p.id), to: to ? to.id : null }); return yes();
  },
  connect({ db, me, body, req }) {
    const nm = cleanName(body.name); if (!nm) return no(400, 'Give this device a name, for example Front tablet');
    if (deviceOf(db, req)) return no(409, 'This device is already connected as ' + deviceOf(db, req).name);
    const t = token(), d = { id: core.uid('d_'), h: sha(t), name: nm, at: Date.now(), lastAt: Date.now() }; db.devices.push(d);
    note(db, me, { kind: 'people', text: 'Connected the device ' + nm }); return yes({ ok: 1, id: d.id }, { cookies: [cookie(req, 'd', t, DEVICE_DAYS)] });
  },
  disconnect({ db, me, id }) {
    const d = db.devices.find(x => x.id === id); if (!d) return no(404, 'This device was already disconnected');
    db.devices = db.devices.filter(x => x !== d); db.sessions = db.sessions.filter(s => s.device !== id || s.id === me.session);
    note(db, me, { kind: 'people', text: 'Disconnected the device ' + d.name }); return yes();
  },
  /* my own password or PIN; the current one is asked first */
  async own({ db, me, body }) {
    if (me.visit) return no(403, me.visit.org ? `You came here from ${me.visit.org.name}. Change your own password there` : 'You are here as MegaPOS. Change your own password in the console');
    const x = db.people.find(p => p.id === me.id), l = loginOf(db, me.id), kind = me.how === 'pin' ? 'pin' : 'pw';
    const bad = body.password ? badPassword(body.password) : body.pin ? badPin(body.pin) : 'Nothing to change'; if (bad) return no(400, bad);
    if (body.password && !l.pw) return no(400, 'You sign in with a PIN. Ask the owner or a manager for a password'); if (body.pin && me.owner) return no(400, 'An owner signs in with a password only');
    const f = await check(l, kind, String(body.current || '').slice(0, 200)); if (f) return yes({}, { fail: refusal({ ...f, code: f.code === 401 ? 400 : f.code }, kind === 'pin' ? 'Your current PIN is not right' : 'Your current password is not right') });
    if (body.password) l.pw = await hash(body.password); else l.pin = await hash(String(body.pin));
    endSessions(db, x.id, me.session); note(db, me, { kind: 'people', text: `Changed their own ${body.password ? 'password' : 'PIN'}` }); return yes();
  },
  addCoupon({ db, me, body }) {
    const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    if (code.length < 3) return no(400, 'A coupon code needs at least 3 letters or numbers');
    if (db.coupons.some(c => c.code === code && !c.deletedAt)) return no(409, 'There is already a coupon called ' + code);
    const cp = couponBody(db, body, { id: core.uid('cp_'), code, createdAt: Date.now() });
    if (cp.code === 400 || cp.error) return cp.error ? no(400, cp.error) : cp;
    db.coupons.push(cp); note(db, me, { kind: 'settings', text: `Added the coupon ${code}` }); return yes(cp);
  },
  editCoupon({ db, me, body, id }) {
    const cp = db.coupons.find(c => c.id === id && !c.deletedAt); if (!cp) return no(404, 'This coupon was already deleted');
    const next = couponBody(db, body, cp); if (next.error) return no(400, next.error);
    Object.assign(cp, next); note(db, me, { kind: 'settings', text: `Changed the coupon ${cp.code}` }); return yes(cp);
  },
  deleteCoupon({ db, me, id }) {
    const at = db.coupons.findIndex(c => c.id === id && !c.deletedAt); if (at < 0) return no(404, 'This coupon was already deleted');
    const cp = db.coupons[at]; cp.deletedAt = Date.now(); core.toTrash(db, 'coupon', cp.code, 0, { row: cp, at });
    note(db, me, { kind: 'settings', text: `Deleted the coupon ${cp.code}` }); return yes({ ok: 1 });
  },
  addStored({ db, me, body }) {
    const person = String(body.person || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!person) return no(400, 'Write the name of the person');
    const method = core.METHODS.includes(body.method) ? body.method : 'Cash', amount = Math.round(+body.amount || 0);
    if (amount <= 0) return no(400, 'Write the amount');
    const have = core.pots(db)[method].available;
    if (amount > have) return no(409, `${method} only holds \u09f3${have.toLocaleString('en-IN')} \u2014 you cannot store \u09f3${amount.toLocaleString('en-IN')}`);
    const st = { id: core.uid('st_'), person, why: String(body.why || '').trim().slice(0, 80), method, amount, at: Date.now(), by: me.name, returns: [] };
    db.stored.push(st); note(db, me, { kind: 'money', text: `Stored \u09f3${amount.toLocaleString('en-IN')} with ${person} from ${method}` }); return yes(core.storedView(st));
  },
  returnStored({ db, me, body, id }) {
    const st = db.stored.find(x => x.id === id); if (!st) return no(404, 'This stored entry no longer exists');
    const left = core.storedLeft(st), back = Math.round(+body.back || 0), receipt = Math.round(+body.receipt || 0);
    if (back < 0 || receipt < 0 || back + receipt <= 0) return no(400, 'Write how much comes back');
    if (back + receipt > left) return no(409, `Only \u09f3${left.toLocaleString('en-IN')} is still with ${st.person}`);
    const at = Date.now();
    if (back) st.returns.push({ amount: back, kind: 'back', at, by: me.name });
    if (receipt) {
      st.returns.push({ amount: receipt, kind: 'receipt', at, by: me.name });
      const cat = core.catHas(db, 'expense', body.cat) ? body.cat : core.UNCATEGORIZED;
      db.expenses.push({ id: core.uid('e_'), date: core.dayKey(), cat, details: `Stored receipt \u00b7 ${st.person}`, sub: '', paidBy: 'Stored', fromStored: st.id, amount: receipt, receipt: true, recurring: null, createdAt: at });
    }
    note(db, me, { kind: 'money', text: `${st.person} returned \u09f3${(back + receipt).toLocaleString('en-IN')}${receipt ? ` (\u09f3${receipt.toLocaleString('en-IN')} as a receipt)` : ''}` });
    return yes(core.storedView(st));
  },
  deleteStored({ db, me, id }) {
    const at = db.stored.findIndex(x => x.id === id); if (at < 0) return no(404, 'This stored entry was already deleted');
    const st = db.stored[at]; if ((st.returns || []).length) return no(409, 'This entry already has returns. It cannot be deleted');
    db.stored.splice(at, 1); core.toTrash(db, 'stored', `${st.person} \u00b7 ${st.why || 'stored'}`, st.amount, { row: st, at });
    note(db, me, { kind: 'money', text: `Deleted the stored entry for ${st.person}` }); return yes({ ok: 1 });
  },
  payExpense({ db, me, body, id }) {
    const e = db.expenses.find(x => x.id === id); if (!e) return no(404, 'This expense was already deleted');
    if (!e.due) return no(409, 'This expense is already paid');
    if (e.paidOn) return no(409, 'This expense was already paid on ' + e.paidOn);
    e.paidOn = /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : core.dayKey();
    e.paidBy = core.METHODS.includes(body.method) ? body.method : 'Cash';
    note(db, me, { kind: 'money', text: `Paid the due expense ${e.details || e.cat}, \u09f3${e.amount.toLocaleString('en-IN')} by ${e.paidBy}` }); return yes(e);
  },
  addRecurring({ db, me, body }) {
    const v = recBody(db, body, null); if (v.error) return no(400, v.error);
    const r = { id: core.uid('rc_'), ...v }; db.recurring.push(r);
    note(db, me, { kind: 'money', text: `Added the recurring cost ${r.label}, ৳${r.amount.toLocaleString('en-IN')} on day ${r.dom}` }); return yes(r);
  },
  editRecurring({ db, me, body, id }) {
    const r = db.recurring.find(x => x.id === id); if (!r) return no(404, 'This recurring cost was already deleted');
    const v = recBody(db, body, r); if (v.error) return no(400, v.error);
    Object.assign(r, v);
    note(db, me, { kind: 'money', text: `Changed the recurring cost ${r.label}` }); return yes(r);
  },
  deleteRecurring({ db, me, id }) {
    const at = db.recurring.findIndex(x => x.id === id); if (at < 0) return no(404, 'This recurring cost was already deleted');
    const r = db.recurring[at]; db.recurring.splice(at, 1); core.toTrash(db, 'recurring', r.label, r.amount, { row: r, at });
    note(db, me, { kind: 'money', text: `Deleted the recurring cost ${r.label}` }); return yes({ ok: 1 });
  },
};
/* a recurring cost's fields, checked the same way when added and changed */
function recBody(db, body, base) {
  const b = base || {};
  const label = String(body.label == null ? b.label || '' : body.label).trim().slice(0, 60);
  if (!label) return { error: 'Give the recurring cost a name' };
  const amount = Math.round(+(body.amount == null ? b.amount : body.amount) || 0);
  if (!(amount > 0)) return { error: 'Write the amount' };
  const dom = Math.round(+(body.dom == null ? b.dom : body.dom) || 0);
  if (!(dom >= 1 && dom <= 31)) return { error: 'Day of month must be between 1 and 31' };
  const cat = String(body.cat || b.cat || 'Other');
  if (!core.catHas(db, 'expense', cat)) return { error: 'Unknown category' };
  return { label, amount, dom, cat, note: String(body.note == null ? b.note || '' : body.note).trim().slice(0, 120) };
}
/* a coupon's fields, checked the same way when added and changed */
function couponBody(db, body, base) {
  const type = body.type === 'amt' ? 'amt' : 'pct', val = Math.round(+body.val || 0);
  if (val <= 0) return { error: 'Write the discount value' };
  if (type === 'pct' && val > 100) return { error: 'A percent cannot be more than 100' };
  const channels = {}; let anyCh = false;
  core.CHANNELS.forEach(k => { channels[k] = !!(body.channels || {})[k]; if (channels[k]) anyCh = true; });
  if (!anyCh) return { error: 'Choose where the coupon works' };
  const day = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '';
  return { ...base, type, val, campaign: String(body.campaign || '').trim().slice(0, 40),
    max: type === 'pct' && +body.max > 0 ? Math.round(+body.max) : null, min: Math.max(0, Math.round(+body.min || 0)),
    channels, from: day(body.from), until: day(body.until), usesMax: Math.max(0, Math.round(+body.usesMax || 0)) || null,
    perPhone: Math.max(0, Math.round(+body.perPhone || 0)) || null, on: body.on !== false };
}
const limit = n => n >= 100 ? 'No limit' : n + '%';

function accessPage({ db, me }) {
  const count = id => db.people.filter(p => p.role === id).length, l = id => db.logins.find(x => x.id === id) || {};
  const on = k => !me.off.has(k), groups = R.GROUPS.map(([g, l]) => [g, l.filter(x => on(x[0]))]).filter(g => g[1].length);
  const out = { groups, see: R.SEE, roles: db.roles.map(r => ({ id: r.id, name: r.name, perms: R.permsOf(r).filter(on), discMax: R.capOf(r), people: count(r.id), can: covers(me, r), own: r.id === me.roleId })) };
  if (me.perms.has('access.people')) {
    out.people = db.people.map(p => ({ id: p.id, name: p.name, role: p.role, on: p.on, login: covers(me, roleOf(db, p.role)) ? p.login || '' : '', pw: !!l(p.id).pw, pin: !!l(p.id).pin, lastAt: l(p.id).lastAt || null, can: covers(me, roleOf(db, p.role)), self: p.id === me.id }));
    out.devices = db.devices.map(d => ({ id: d.id, name: d.name, at: d.at, lastAt: d.lastAt, here: !!me.device && me.device.id === d.id }));
  }
  return out;
}
const PART = { money: ['money'], deleted: ['deleted'], settings: ['settings', 'menu', 'people', 'staff', 'data'], daily: ['order', 'booking', 'sign', 'clock'] };
function activityPage({ db, me, q }) {
  const part = PART[q.get('part')], from = { support: 'sup', org: 'org' }[q.get('part')], before = +q.get('before') || Infinity, bin = new Set(db.trash.map(t => t.id)), out = [];
  for (let i = db.activity.length - 1; i >= 0 && out.length <= 100; i--) {
    const a = db.activity[i];
    if (a.at >= before || (part && !part.includes(a.kind)) || (from && !a[from]) || (a.pay && !me.perms.has('staff.pay'))) continue;
    out.push({ ...a, back: !!a.trash && bin.has(a.trash) && me.perms.has('access.recovery') });
  }
  return { rows: out.slice(0, 100), more: out.length > 100 };
}

/* ---------- rules ----------
   [method, route, rule]. A rule is a permission, a list (all of them), or { p, … }:
     p(c)    → true, or the permission that is missing, or { code, body }     do(c) → the change itself     get(c) → the answer
     snap(c) → something to remember before the change                        note(c, result) → activity line(s)
     out(body, me) → what this person may see of the answer
   c = { db, me, body, id, id2, act, q, confirmed, req } */
const any = (...l) => c => l.some(k => c.me.perms.has(k)) || l[0];
const need = (c, k) => c.me.perms.has(k) || k;
const taka = n => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const order = c => c.db.orders.find(o => o.id === c.id);
const take = o => o.takeaway ? 'takeaway' : 'orders.take';
const settled = o => o.status === 'paid' || o.paidEarly;
const place = o => core.orderLabel(o).replace(/^t/, 'T');
const booking = c => c.db.bookings.find(b => b.id === c.id);
const emp = (db, id) => (db.slEmployees.find(e => e.id === id) || {}).fullName || 'someone';

function discount(c, o) {
  const b = c.body, keys = ['discType', 'discVal', 'discCoupon', 'discMax'];
  if (!keys.some(k => k in b) && !('discRef' in b)) return true;
  if (!c.me.perms.has('bills.discount')) return 'bills.discount';
  /* a booking's food discount is given on the final bill — or on the pre-bill when there is no rent */
  if (o.bookingId && o.waiting && o.rent && keys.some(k => k in b)) return no(409, 'The food discount is given on the final bill, when the guests are here');
  if ('discCoupon' in b && b.discCoupon) {
    const ch = o.bookingId ? 'Booking food' : o.takeaway ? 'Takeaway' : 'Table';
    const r = core.couponCheck(c.db, String(b.discCoupon).toUpperCase(), { sub: o.sub, channel: ch, phone: o.customerPhone });
    if (r.error) return no(400, r.error);
  }
  const type = 'discType' in b ? (['pct', 'amt'].includes(b.discType) ? b.discType : null) : o.discType || null, val = type ? ('discVal' in b ? Math.max(0, Math.round(+b.discVal || 0)) : +o.discVal || 0) : 0;
  if (type === (o.discType || null) && val === (type ? +o.discVal || 0 : 0)) return true;
  /* only the type changed: the amount is dropped when it would be too much (see api.js) */
  return !('discVal' in b) || !overCap(o, type, val, c.me.cap) || no(403, `The largest discount for your role is ${limit(c.me.cap)}`);
}
const overCap = (o, type, val, cap) => cap < 100 && (type === 'pct' ? val > cap : type === 'amt' ? val > Math.round(o.sub * cap / 100) : false);

/* prices of options: a changed price, or a new option that costs extra, counts as a price change */
const optPrices = opts => { const m = {}; core.saneOpts(opts).forEach(g => g.c.forEach(x => { m[g.g + '|' + x.l] = x.d; })); return m; };
const optsPriced = (a, b) => { const x = optPrices(a), y = optPrices(b); return Object.keys(y).some(k => k in x ? x[k] !== y[k] : y[k] > 0); };
function menuEdit(c) {
  const mi = c.db.menu.find(x => x.id === c.id); if (!mi) return any('menu.edit', 'menu.price')(c);
  const b = c.body, num = v => Math.round(+v || 0), same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const price = ('price' in b && num(b.price) !== mi.price) || ('parcelFee' in b && Math.max(0, num(b.parcelFee)) !== (mi.parcelFee || 0)) || ('opts' in b && optsPriced(mi.opts, b.opts));
  const comps = l => (l || []).map(x => [x.name, x.station || 'kitchen', +x.qty || 1]);
  const other = ['name', 'bn', 'cat', 'sub', 'desc', 'station', 'available'].some(k => k in b && String(b[k] ?? '').trim() !== String(mi[k] ?? '').trim()) || ('components' in b && !same(comps(b.components), comps(mi.components)))
    || ('opts' in b && !same(core.saneOpts(b.opts).map(g => [g.g, g.station, g.c.map(x => x.l)]), core.saneOpts(mi.opts).map(g => [g.g, g.station, g.c.map(x => x.l)])));
  return price && !c.me.perms.has('menu.price') ? 'menu.price' : other && !c.me.perms.has('menu.edit') ? 'menu.edit' : any('menu.edit', 'menu.price')(c);
}

const SETTING = { name: 'Restaurant name', vatRate: 'VAT', svcRate: 'Service charge', logo: 'Logo', tkLabel: 'Takeaway label', tkParcelFee: 'Packing charge', tkPayFirst: 'Takeaway pays first', kotMode: 'Kitchen tickets', kotSend: 'What prints on send', rollSize: 'Roll size', billStyle: 'Bill style', kotStyle: 'Kitchen ticket style', addr: 'Address', phone: 'Phone', openingBalance: 'Opening balance' };
const PRINT = ['kotMode', 'kotSend', 'rollSize', 'billStyle', 'kotStyle'];
const settingsRule = c => {
  const changed = Object.keys(c.body).filter(k => SETTING[k] && String(c.body[k]) !== String(c.db.settings[k] ?? ''));
  const miss = changed.map(k => need(c, PRINT.includes(k) ? 'settings.print' : 'settings.edit')).find(x => x !== true);
  return miss || (changed.length ? true : any('settings.edit', 'settings.print')(c));
};
/* salary fields only count when they change: the form always sends them */
const staffEdit = c => {
  const e = c.id ? c.db.slEmployees.find(x => x.id === c.id) : { baseRate: 0, hourlyRate: 0 }; if (!e) return need(c, 'staff.edit');
  const n = v => Math.max(0, Math.round(+v || 0)), pay = ['baseRate', 'hourlyRate'].some(k => k in c.body && n(c.body[k]) !== (e[k] || 0));
  const other = Object.keys(c.body).some(k => !['baseRate', 'hourlyRate'].includes(k) && String(c.body[k] ?? '') !== String(e[k] ?? ''));
  return pay && !c.me.perms.has('staff.pay') ? 'staff.pay' : other || !c.id ? need(c, 'staff.edit') : any('staff.edit', 'staff.pay')(c);
};
const readOrder = c => { const o = order(c); return !o || (settled(o) && o.status === 'paid' ? need(c, 'bills.reprint') : !!viewOrder(o, c.me) || 'bills.see'); };
/* a deleted person or role comes back only through someone who could have given that access */
function restoreRule(c) {
  const t = c.db.trash.find(x => x.id === String(c.body.id || '')); if (!c.me.perms.has('access.recovery')) return 'access.recovery';
  if (t && t.kind === 'person') return c.me.perms.has('access.people') ? !roleOf(c.db, t.data.row.role) || covers(c.me, roleOf(c.db, t.data.row.role)) || ABOVE : 'access.people';
  if (t && t.kind === 'role') return c.me.perms.has('access.roles') ? covers(c.me, t.data.row) || ABOVE : 'access.roles';
  return true;
}
const actRule = c => {
  const o = order(c), k = c.act; if (k === 'ready') return need(c, 'kitchen.ready'); if (k === 'pay' || k === 'payfirst') return need(c, 'bills.pay');
  const t = o ? take(o) : 'orders.take'; if (k === 'send') return o ? need(c, t) : any('orders.take', 'takeaway')(c);
  return any(...(k === 'bill' ? [t, 'bills.pay'] : ['kitchen.ready', t, 'bills.pay']))(c);
};
const lineRule = c => { const o = order(c), it = o && o.items.find(i => i.id === c.id2); return it ? need(c, it.sentAt ? 'orders.changeSent' : take(o)) : any('orders.take', 'takeaway', 'orders.changeSent')(c); };

const orderOut = (o, me) => o && o.items ? viewOrder(o, me) || { ok: 1 } : o;
const staffNote = (kind, text) => c => ({ kind, text: typeof text === 'function' ? text(c) : text });
const payNote = text => c => ({ kind: 'staff', pay: true, text: text(c) });

/* no new orders: the main computer was offline for too long, or the subscription ended */
const newOrders = c => {
  const stop = store.hooks && store.hooks.block(); if (stop) return stop; const s = plan.sub(store.meta());
  return !s.block || no(402, s.state === 'paused' ? 'MegaPOS is paused for this restaurant, so new orders are off. Open bills can still be paid' : 'The MegaPOS subscription has ended, so new orders are off. Open bills can still be paid');
};
const advance = c => +c.body.adv > 0 ? need(c, 'bills.pay') : true;
const first = (...l) => l.find(x => x !== true) || true;
const BOOKED = { ok: 'Confirmed', here: 'The guests are here for', back: 'Took back', noshow: 'The guests did not come for', longer: 'One hour more for', auto: 'Changed when the food of' };
const bookNote = (c, b) => {
  const n = BK.about(b), k = c.act, p = b.pays[b.pays.length - 1]; if (k === 'pay') return { kind: 'money', text: `Took an advance for ${n}, ${taka(p.amount)} by ${p.method}` };
  if (k === 'giveback' || (k === 'cancel' && +c.body.back > 0)) return { kind: 'money', text: `Gave back an advance of ${n}, ${taka(-p.amount)} by ${p.method}` };
  if (k === 'charge') return { kind: 'booking', text: `Added ${b.extras[b.extras.length - 1].name}, ${taka(b.extras[b.extras.length - 1].amount)}, to ${n}` };
  return !BOOKED[k] ? null : { kind: 'booking', text: k === 'auto' ? `Food of ${n} ${b.auto ? 'goes to the kitchen by itself' : 'waits until someone sends it'}` : `${BOOKED[k]} ${n}` };
};

const owner = c => c.me.owner || no(403, 'Only the owner can do this');
const RULES = [
  ['GET', /^\/api\/state$/, () => true],
  ['GET', /^\/api\/summary$/, ['sales.see', 'exp.see']],
  ['GET', /^\/api\/account$/, 'account.see'],
  ['GET', /^\/api\/sales$/, 'sales.see'],
  ['GET', /^\/api\/categories$/, c => need(c, c.q.get('type') === 'expense' ? 'exp.edit' : 'menu.cats')],
  ['POST', /^\/api\/categories$/, { p: c => { const exp = c.body.type === 'expense', del = c.body.op === 'delete', k = exp ? (c.body.op === 'create' ? 'exp.add' : 'exp.edit') : 'menu.cats'; const r = need(c, k); return r === true && !exp && del && c.body.mode === 'delete' ? need(c, 'menu.delete') : r; },
    note: c => c.body.op === 'delete' ? null : { kind: 'menu', text: `${({ create: 'Added', move: 'Moved' })[c.body.op] || 'Changed the color of'} the ${c.body.type === 'expense' ? 'expense ' : ''}category ${c.body.name}` } }],
  ['GET', /^\/api\/expenses$/, { p: 'exp.see', out: (b, me) => me.perms.has('sales.see') ? b : { ...b, salesNet: null } }],
  ['POST', /^\/api\/expenses$/, { p: 'exp.add', note: (c, e) => ({ kind: 'money', text: `Added the expense ${e.details || e.cat}, ${taka(e.amount)}` }) }],
  ['DELETE', /^\/api\/expenses\/([\w-]+)$/, 'exp.edit'],
  ['POST', /^\/api\/cash-entries$/, { p: 'cash.edit', note: (c, e) => ({ kind: 'money', text: `${e.dir === 'out' ? 'Took out' : 'Added'} cash, ${e.label}, ${taka(e.amount)}` }) }],
  ['DELETE', /^\/api\/cash-entries\/([\w-]+)$/, 'cash.edit'],

  ['POST', /^\/api\/menu$/, { p: 'menu.edit', note: (c, x) => ({ kind: 'menu', text: `Added ${x.name}, ${taka(x.price)}` }) }],
  ['PATCH', /^\/api\/menu\/([\w-]+)$/, { p: menuEdit, snap: c => { const x = c.db.menu.find(q => q.id === c.id); return x && JSON.parse(JSON.stringify(x)); },
    note: (c, x) => {
      const w = c.was, out = []; if (!w) return null;
      if (w.price !== x.price) out.push({ kind: 'menu', text: `Changed the price of ${x.name}`, from: taka(w.price), to: taka(x.price) });
      if ((w.parcelFee || 0) !== (x.parcelFee || 0)) out.push({ kind: 'menu', text: `Changed the packing charge of ${x.name}`, from: taka(w.parcelFee), to: taka(x.parcelFee) });
      if (optsPriced(w.opts, x.opts)) out.push({ kind: 'menu', text: `Changed option prices of ${x.name}` });
      if (w.name !== x.name) out.push({ kind: 'menu', text: `Renamed ${w.name}`, from: w.name, to: x.name });
      if (w.available !== x.available) out.push({ kind: 'menu', text: `Marked ${x.name} as ${x.available ? 'available' : 'sold out'}` });
      if (!out.length && JSON.stringify(w) !== JSON.stringify(x)) out.push({ kind: 'menu', text: `Changed ${x.name}` });
      return out;
    } }],
  ['DELETE', /^\/api\/menu\/([\w-]+)$/, 'menu.delete'],
  ['POST', /^\/api\/menu\/import$/, { p: c => { const r = need(c, 'menu.edit'); if (r !== true) return r; return c.body.op === 'commit' ? need(c, 'menu.cats') : true; },
    note: (c, b) => c.body.op === 'commit' ? { kind: 'menu', text: `Imported ${b.added} menu item${b.added === 1 ? '' : 's'} from a spreadsheet` } : null }],

  ['POST', /^\/api\/settings$/, { p: settingsRule, snap: c => ({ ...c.db.settings }), out: viewSettings,
    note: c => Object.keys(SETTING).filter(k => k in c.body && String(c.was[k] ?? '') !== String(c.db.settings[k] ?? '')).map(k => { const v = x => k === 'logo' ? (x ? 'a logo' : 'none') : x === true ? 'on' : x === false ? 'off' : String(x ?? ''); return { kind: 'settings', text: `Changed ${SETTING[k]}`, from: v(c.was[k]) || 'empty', to: v(c.db.settings[k]) || 'empty' }; }) }],
  ['POST', /^\/api\/demo$/, { p: owner, note: c => ({ kind: 'data', text: c.body.op === 'seed' ? 'Loaded the sample data again' : 'Removed the sample data and started with real data' }) }],
  ['GET', /^\/api\/recovery$/, any('access.recovery', 'access.download')],
  ['POST', /^\/api\/recovery\/restore$/, { p: restoreRule, snap: c => c.db.trash.find(t => t.id === c.body.id), note: c => c.was && { kind: 'data', text: `Restored the ${WORD[c.was.kind] || 'record'} ${c.was.name}` } }],
  ['POST', /^\/api\/backups$/, { p: 'access.recovery', note: () => ({ kind: 'data', text: 'Made a backup' }) }],
  ['GET', /^\/api\/backups\/([\w-]+)$/, c => need(c, c.q.get('download') === '1' ? 'access.download' : 'access.recovery')],
  ['POST', /^\/api\/backups\/([\w-]+)\/restore$/, { p: 'access.recovery', note: c => ({ kind: 'data', text: 'Went back to the backup of ' + new Date(require('./store-common').idTime(c.id)).toLocaleString('en-GB', { timeZone: core.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) }],

  ['POST', /^\/api\/tables$/, { p: 'settings.tables', note: (c, b) => ({ kind: 'settings', text: `Added table ${b.table.name} on ${b.table.floor}` }) }],
  ['PATCH', /^\/api\/tables\/([\w-]+)$/, { p: 'settings.tables', note: (c, b) => ({ kind: 'settings', text: `Changed table ${b.table.name}` }) }],
  ['DELETE', /^\/api\/tables\/([\w-]+)$/, 'settings.tables'],
  ['POST', /^\/api\/floors$/, { p: 'settings.tables', note: c => c.body.op === 'delete' ? null : { kind: 'settings', text: 'Renamed a floor', from: c.body.from, to: c.body.to } }],

  ['GET', /^\/api\/staff\/dashboard$/, { p: 'staff.see', out: (b, me) => me.perms.has('staff.pay') ? b : { ...b, netPayroll: null, base: null, bonusOT: null, deductions: null, trend: [], trendBonus: [], depts: b.depts.map(({ base, ...d }) => d) } }],
  ['GET', /^\/api\/staff\/(schedule|presets|attendance|leave)$/, 'staff.see'],
  ['GET', /^\/api\/staff\/rules$/, { p: 'staff.see', out: viewRules }],
  ['PUT', /^\/api\/staff\/rules$/, { p: 'staff.pay', note: payNote(() => 'Changed the attendance and salary rules') }],
  ['PUT', /^\/api\/staff\/presets$/, { p: 'staff.schedule', note: staffNote('staff', 'Changed the shift times') }],
  ['POST', /^\/api\/staff\/schedule\/cell$/, { p: 'staff.schedule', note: staffNote('staff', c => `Changed the shift of ${emp(c.db, c.body.employeeId)} on ${c.body.date}`) }],
  ['POST', /^\/api\/staff\/schedule\/copy-week$/, { p: 'staff.schedule', note: staffNote('staff', 'Copied last week to the schedule') }],
  ['POST', /^\/api\/staff\/attendance\/punch$/, { p: 'staff.attendance', note: staffNote('clock', c => `Clocked ${c.body.type === 'in' ? 'in' : 'out'} ${emp(c.db, c.body.employeeId)}`) }],
  ['PATCH', /^\/api\/staff\/attendance\/([\w-]+)$/, { p: 'staff.attendance', note: (c, l) => ({ kind: 'staff', text: `Corrected the attendance of ${emp(c.db, l.employeeId)} on ${l.workDate}: ${String(c.body.note).slice(0, 120)}` }) }],
  ['POST', /^\/api\/staff\/leave$/, { p: 'staff.schedule', note: (c, l) => ({ kind: 'staff', text: `Added ${l.leaveType.toLowerCase()} for ${emp(c.db, l.employeeId)} from ${l.fromDate}` }) }],
  ['PATCH', /^\/api\/staff\/leave\/([\w-]+)\/decide$/, { p: 'staff.schedule', note: (c, l) => ({ kind: 'staff', text: `${l.status} the leave of ${emp(c.db, l.employeeId)} from ${l.fromDate}` }) }],
  ['GET', /^\/api\/staff\/payroll$/, 'staff.pay'],
  ['POST', /^\/api\/staff\/payroll\/batch-pay$/, { p: 'staff.pay', note: payNote(c => 'Paid all open salaries for ' + (c.body.period || core.monthKey())) }],
  ['POST', /^\/api\/staff\/payroll\/([\w-]+)\/adjustment$/, { p: 'staff.pay', note: (c, r) => ({ kind: 'staff', pay: true, text: `Added ${c.body.category} ${taka(c.body.amount)} for ${emp(c.db, r.employeeId)}` }) }],
  ['POST', /^\/api\/staff\/payroll\/([\w-]+)\/pay$/, { p: 'staff.pay', note: (c, r) => ({ kind: 'staff', pay: true, text: `Paid ${emp(c.db, r.employeeId)} ${taka(r.netPay)} for ${r.period}` }) }],
  ['POST', /^\/api\/staff\/employees$/, { p: staffEdit, out: viewEmp, note: (c, e) => ({ kind: 'staff', text: `Added ${e.fullName} to the staff list` }) }],
  ['PATCH', /^\/api\/staff\/employees\/([\w-]+)$/, { p: staffEdit, out: viewEmp, snap: c => ({ ...c.db.slEmployees.find(e => e.id === c.id) }), note: (c, e) => {
    const out = []; if (c.was.baseRate !== e.baseRate) out.push({ kind: 'staff', pay: true, text: `Changed the salary of ${e.fullName}`, from: taka(c.was.baseRate), to: taka(e.baseRate) });
    if (c.was.status !== e.status) out.push({ kind: 'staff', text: `Marked ${e.fullName} as ${e.status}` });
    if (['fullName', 'callName', 'roleTitle', 'phone', 'department', 'joinDate'].some(k => c.was[k] !== e[k])) out.push({ kind: 'staff', text: `Changed the details of ${e.fullName}` }); return out; } }],

  ['GET', /^\/api\/orders\/([\w-]+)$/, { p: readOrder, out: orderOut }],
  ['POST', /^\/api\/orders$/, { p: c => { const stop = store.hooks && store.hooks.block(); return stop || first(need(c, c.body.tableId ? 'orders.take' : 'takeaway'), newOrders(c)); }, out: orderOut }],
  ['PATCH', /^\/api\/orders\/([\w-]+)$/, { out: orderOut, snap: c => { const o = order(c); return o && { type: o.discType || null, val: +o.discVal || 0, disc: o.disc }; },
    p: c => { const o = order(c); if (!o) return any('orders.take', 'takeaway', 'bills.pay')(c); const d = discount(c, o); if (d !== true) return d; return Object.keys(c.body).every(k => ['discType', 'discVal', 'discRef', 'discCoupon', 'discMax'].includes(k)) ? any('bills.discount', take(o), 'bills.pay')(c) : any(take(o), 'bills.pay')(c); },
    note: (c, o) => c.was && (c.was.type !== (o.discType || null) || c.was.val !== (+o.discVal || 0)) && (o.disc || c.was.disc) ? { kind: 'money', text: `Changed the discount on bill #${o.no}`, from: taka(c.was.disc), to: taka(o.disc) + (o.discType === 'pct' ? ` (${o.discVal}%)` : '') } : null }],
  ['DELETE', /^\/api\/orders\/([\w-]+)$/, c => { const o = order(c); return !o ? any('orders.take', 'takeaway', 'orders.cancel')(c) : settled(o) ? need(c, 'bills.delete') : o.items.length ? need(c, 'orders.cancel') : need(c, take(o)); }],
  ['POST', /^\/api\/orders\/([\w-]+)\/items$/, { p: c => { const o = order(c); return o ? need(c, take(o)) : any('orders.take', 'takeaway')(c); }, out: orderOut }],
  ['PATCH', /^\/api\/orders\/([\w-]+)\/items\/([\w-]+)$/, { p: lineRule, out: orderOut, snap: c => { const o = order(c), i = o && o.items.find(x => x.id === c.id2); return i && { ...i }; },
    note: (c, o) => { const i = o.items && o.items.find(x => x.id === c.id2); return c.was && c.was.sentAt && i && i.qty !== c.was.qty ? { kind: 'order', text: `Changed ${i.name} on ${place(o)}`, from: '× ' + c.was.qty, to: '× ' + i.qty } : null; } }],
  ['DELETE', /^\/api\/orders\/([\w-]+)\/items\/([\w-]+)$/, { p: lineRule, out: orderOut }],
  ['POST', /^\/api\/orders\/([\w-]+)\/(send|ready|bill|served|pay|payfirst|collect|barista)$/, { p: actRule, out: orderOut,
    note: (c, o) => ({ send: { kind: 'order', text: `Sent an order to the kitchen, ${place(o)}` }, pay: { kind: 'order', text: `Took payment for bill #${o.no}, ${taka(o.total)} by ${o.method}` }, payfirst: { kind: 'order', text: `Took payment for ${place(o)}, ${taka(o.total)} by ${o.method}` } }[c.act] || null) }],

  /* bookings (bookings.js) */
  ['GET', /^\/api\/bookings$/, { p: 'book.see', get: BK.list }],
  ['POST', /^\/api\/bookings$/, { p: c => first(need(c, 'book.edit'), advance(c), newOrders(c)), do: BK.DO.add, note: (c, b) => [{ kind: 'booking', text: `Booked ${BK.about(b)}, ${b.guests} guests${b.status === 'hold' ? ', on hold' : ''}` }, ...(b.pays.length ? [{ kind: 'money', text: `Took an advance for ${BK.about(b)}, ${taka(b.pays[0].amount)} by ${b.pays[0].method}` }] : [])] }],
  ['PATCH', /^\/api\/bookings\/([\w-]+)$/, { p: 'book.edit', do: BK.DO.edit, snap: c => { const b = booking(c); return b && { about: BK.about(b), rent: b.rent }; }, note: (c, b) => [{ kind: 'booking', text: `Changed ${BK.about(b)}`, ...(c.was.about !== BK.about(b) ? { from: c.was.about, to: BK.about(b) } : {}) }, ...(c.was.rent !== b.rent ? [{ kind: 'money', text: `Changed the rent of ${BK.about(b)}`, from: taka(c.was.rent), to: taka(b.rent) }] : [])] }],
  ['POST', new RegExp(`^\\/api\\/bookings\\/([\\w-]+)\\/(${BK.ACTS})$`), { do: BK.DO.act, note: bookNote, p: c => ({
    pay: () => need(c, 'bills.pay'), giveback: () => first(need(c, 'book.cancel'), need(c, 'bills.pay')), cancel: () => first(need(c, 'book.cancel'), +c.body.back > 0 ? need(c, 'bills.pay') : true),
    here: () => first(need(c, 'book.edit'), newOrders(c)), back: () => need(c, 'book.edit') }[c.act] || (() => need(c, 'book.edit')))() }],
  ['POST', /^\/api\/lounges$/, { p: 'settings.tables', do: BK.DO.addLounge, note: (c, l) => ({ kind: 'settings', text: `Added the lounge ${l.name}` }) }],
  ['PATCH', /^\/api\/lounges\/([\w-]+)$/, { p: 'settings.tables', do: BK.DO.editLounge, note: (c, l) => ({ kind: 'settings', text: `Changed the lounge ${l.name}` }) }],
  ['DELETE', /^\/api\/lounges\/([\w-]+)$/, { p: 'settings.tables', do: BK.DO.deleteLounge }],
  ['POST', /^\/api\/bookset$/, { p: 'settings.tables', do: BK.DO.settings, note: c => { const b = c.body, on = v => v ? 'on' : 'off'; return { kind: 'settings', text: 'lockT' in b ? `Switched Lock booked tables ${on(b.lockT)}` : 'lockF' in b ? `Switched Lock booked floors ${on(b.lockF)}` : 'rentVat' in b ? `Switched VAT on rent ${on(b.rentVat)}` : b.floor ? `Changed the booking of the whole ${b.floor.name}` : 'Changed the rules for bookings' }; } }],

  /* discounts report, coupons, stored money, paying a due expense (v0.3) */
  ['GET', /^\/api\/discounts$/, { p: 'sales.see', get: c => core.discounts(c.db, { range: c.q.get('range') || 'month', date: c.q.get('date'), month: c.q.get('month'), year: c.q.get('year'), from: c.q.get('from'), to: c.q.get('to') }) }],
  ['GET', /^\/api\/coupon-check$/, { p: 'bills.discount', get: c => { const r = core.couponCheck(c.db, String(c.q.get('code') || '').toUpperCase(), { sub: +c.q.get('sub') || 0, channel: c.q.get('channel') || 'Table', phone: c.q.get('phone') || '' }); return r.error ? { error: r.error } : { ok: 1, cp: r.cp }; } }],
  ['GET', /^\/api\/coupons$/, { p: 'settings.coupons', get: c => ({ rows: c.db.coupons.filter(x => !x.deletedAt).map(cp => ({ ...cp, uses: c.db.orders.filter(o => o.discCoupon === cp.code).length + (c.db.bookings || []).filter(b => b.spaceDisc && b.spaceDisc.coupon === cp.code).length })) }) }],
  ['POST', /^\/api\/coupons$/, { p: 'settings.coupons', do: DO.addCoupon }],
  ['PATCH', /^\/api\/coupons\/([\w-]+)$/, { p: 'settings.coupons', do: DO.editCoupon }],
  ['DELETE', /^\/api\/coupons\/([\w-]+)$/, { p: 'settings.coupons', do: DO.deleteCoupon }],
  ['POST', /^\/api\/stored$/, { p: 'acc.store', do: DO.addStored }],
  ['POST', /^\/api\/stored\/([\w-]+)\/return$/, { p: 'acc.store', do: DO.returnStored }],
  ['DELETE', /^\/api\/stored\/([\w-]+)$/, { p: 'acc.store', do: DO.deleteStored }],
  ['POST', /^\/api\/expenses\/([\w-]+)\/pay$/, { p: 'exp.edit', do: DO.payExpense }],
  ['POST', /^\/api\/recurring$/, { p: 'exp.add', do: DO.addRecurring }],
  ['PATCH', /^\/api\/recurring\/([\w-]+)$/, { p: 'exp.edit', do: DO.editRecurring }],
  ['DELETE', /^\/api\/recurring\/([\w-]+)$/, { p: 'exp.edit', do: DO.deleteRecurring }],
  ['POST', /^\/api\/auth\/password$/, { p: () => true, do: DO.own }],
  ['GET', /^\/api\/access$/, { p: any('access.people', 'access.roles'), get: accessPage }],
  ['POST', /^\/api\/people$/, { p: 'access.people', do: DO.addPerson }],
  ['PATCH', /^\/api\/people\/([\w-]+)$/, { p: 'access.people', do: DO.editPerson }],
  ['DELETE', /^\/api\/people\/([\w-]+)$/, { p: 'access.people', do: DO.deletePerson }],
  ['POST', /^\/api\/roles$/, { p: 'access.roles', do: DO.addRole }],
  ['PATCH', /^\/api\/roles\/([\w-]+)$/, { p: 'access.roles', do: DO.editRole }],
  ['DELETE', /^\/api\/roles\/([\w-]+)$/, { p: 'access.roles', do: DO.deleteRole }],
  ['POST', /^\/api\/devices$/, { p: 'access.people', do: DO.connect }],
  ['DELETE', /^\/api\/devices\/([\w-]+)$/, { p: 'access.people', do: DO.disconnect }],
  /* Settings › Internet and backup: sync.js on a main computer, sync-cloud.js online */
  ['GET', /^\/api\/link$/, { p: any('settings.edit', 'access.people'), direct: 'page' }],
  ['DELETE', /^\/api\/link$/, { p: owner, direct: 'unlink' }],
  ['POST', /^\/api\/link\/code$/, { p: owner, direct: 'code' }],
  ['POST', /^\/api\/link\/connect$/, { p: owner, direct: 'connect', sure: true }],
  ['POST', /^\/api\/link\/now$/, { p: () => true, direct: 'now' }],
  ['POST', /^\/api\/link\/unlock$/, { p: () => true, direct: 'unlock' }],
  ['POST', /^\/api\/link\/update$/, { p: any('settings.edit', 'access.people'), direct: 'update' }],
  ['POST', /^\/api\/link\/pretend$/, { p: () => true, direct: 'pretend' }],
  /* Settings › Organisation: only the owner decides, not someone who came in from outside (org.js) */
  ['POST', /^\/api\/org\/answer$/, { p: c => c.me.visit ? no(403, 'Only the owner of the restaurant can decide this, after signing in here') : owner(c), direct: 'answer', org: true }],
  ['GET', /^\/api\/activity$/, { p: 'access.activity', get: activityPage }],
];
/* the rule for a request, or null (= refused) */
function ruleFor(m, p) {
  for (const [method, re, r] of RULES) {
    const mt = method === m && p.match(re); if (!mt) continue;
    const rule = typeof r === 'object' && !Array.isArray(r) ? r : { p: r };
    return { ...rule, id: mt[1], id2: /items/.test(p) ? mt[2] : undefined, act: /items/.test(p) ? undefined : mt[2] };
  }
  return null;
}
/* null when allowed, else the answer to give */
function refuse(rule, c) {
  let r = rule.p; r = typeof r === 'function' ? r(c) : (Array.isArray(r) ? r : [r]).map(k => need(c, k)).find(x => x !== true) || true;
  if (r === true) return null;
  return typeof r === 'object' ? r : c.me.away.has(r) ? no(409, 'Orders and payments are taken on the main computer at the restaurant', { away: 1 }) : c.me.off.has(r) ? no(403, 'This part of MegaPOS is switched off for your restaurant', { off: r }) : no(403, `Your role does not allow this: ${R.LABEL[r] || r}`, { need: r });
}
/* wraps a change: the rule is checked again on the records about to change, and what happened is written down */
const guard = (req, rule, c0) => fn => async db => {
  const me = who(db, req); if (!me) return SIGN_IN;
  const c = { ...c0, db, me, req }, bad = refuse(rule, c); if (bad) return bad;
  const had = new Set(db.trash.map(t => t.id)), lines0 = db.activity.length; c.was = rule.snap ? rule.snap(c) : null; c0.me = me;
  const result = await fn(db);
  if (result && result.code === 200 && !result.fail) {
    const lines = rule.note ? rule.note(c, result.body) : null; [].concat(lines || []).filter(Boolean).forEach(e => note(db, me, e));
    if (!/restore$/.test(c0.path)) db.trash.filter(t => !had.has(t.id) && !t.by).forEach(t => { t.by = me.name; note(db, me, { kind: 'deleted', text: `Deleted the ${WORD[t.kind] || 'record'} ${t.name}${t.amount ? ', ' + taka(t.amount) : ''}`, trash: t.id }); });
    /* the restaurant can see everything MegaPOS or an organisation changed, also the small things that are not listed for its own staff */
    if (me.visit && db.activity.length === lines0) { const o = /^\/api\/orders/.test(c0.path) && (order(c) || (result.body && result.body.items ? result.body : null)); note(db, me, { kind: 'order', text: o ? `Changed the order for ${place(o)}` : 'Changed ' + (c0.path.split('/')[2] || 'something').replace(/-/g, ' ') }); }
  }
  return result;
};
const SIGN_IN = no(401, 'Please sign in', { signIn: 1 });

/* ---------- what each person gets to see ---------- */
function viewOrder(o, me) {
  const has = k => me.perms.has(k);
  if (has('bills.see') || has('bills.pay') || (o.takeaway ? has('takeaway') : has('tables.see'))) return o;
  if (!has('kitchen.see') && !has('cafe.see')) return null;
  /* kitchen screens: what to cook, no money and no phone numbers */
  const { sub, vat, disc, discType, discVal, discCap, discMax, discCoupon, discRef, discBy, sdisc, spaceDisc, parcel, parcelFlat, total, paidAmt, change, method, customerPhone, svc, rent, rentDue, extra, extras, freeAt, adv, advs, ...k } = o;
  return { ...k, items: o.items.map(({ price, pf, ...i }) => ({ ...i, sel: (i.sel || []).map(({ d, ...s }) => s) })) };
}
function viewSettings(s, me) { if (me.perms.has('account.see') || me.perms.has('settings.edit')) return s; const { openingBalance, openingByMethod, icsToken, ...rest } = s; return rest; }
function viewEmp(e, me) { if (me.perms.has('staff.pay')) return e; const { baseRate, hourlyRate, payType, ...rest } = e; return rest; }
function viewRules(r, me) { return me.perms.has('staff.pay') ? r : { graceMinutes: r.graceMinutes, weeklyHoursCap: r.weeklyHoursCap }; }
function view(db, me) {
  const s = core.state(db), has = k => me.perms.has(k), takes = has('orders.take') || has('takeaway');
  const out = { ...s, me: publicMe(me), settings: viewSettings(s.settings, me), orders: s.orders.map(o => viewOrder(o, me)).filter(Boolean) };
  if (!has('tables.see') && !has('bills.see')) out.tables = s.tables.map(({ id, name, seats, floor }) => ({ id, name, seats, floor, status: 'free' }));
  if (!has('book.see')) out.bookings = [];
  out.reminders = (s.reminders || []).filter(r => r.kind === 'booking' ? has('book.see') : has('exp.see'));
  if (!takes && !has('menu.see')) out.menu = [];
  if (!has('exp.see')) { out.expCats = []; out.expUse = {}; }
  if (!has('bills.see')) { out.todayTotal = out.todayBills = out.todayAdv = 0; out.todayPaid = has('takeaway') ? s.todayPaid.filter(x => x.takeaway).map(({ total, method, ...x }) => x) : []; }
  if (!takes && !has('bills.pay')) out.staffList = [];
  if (!has('staff.see')) out.sl = null;
  else if (!has('staff.pay')) out.sl = { ...s.sl, employees: s.sl.employees.map(e => viewEmp(e, me)), rules: viewRules(s.sl.rules, me),
    audit: s.sl.audit.filter(a => !['payroll', 'rules'].includes(a.action)).map(a => ({ ...a, summary: String(a.summary).replace(/ — penalty .*$/, '') })) };
  return { ...out, meta: { cloud: store.CLOUD, version: core.VERSION, sub: plan.sub(store.meta()), support: me.how === 'support', from: me.how === 'org' ? me.visit.org : null, orgs: me.owner && me.how !== 'org' ? (store.meta() || {}).orgs || [] : [], link: store.hooks ? store.hooks.view() : online(), ...(store.CLOUD ? { rest: rest() } : {}) } };
}

/* online: when the main computer was last connected, and how many changes made here still wait for it */
const online = () => { const { link: l, pace: p } = store.meta() || {}; return l ? { name: l.name, at: l.at, waiting: l.waiting, every: p.every, late: pace.late(l.at, Date.now(), p) } : null; };
/* on the free plan of the database a page left open stops asking (pace.js). With a main computer it is only looked at; without one it
   is where orders are taken, so then it only rests at night when nothing is open */
const rest = () => { const { link: l, pace: p } = store.meta() || {}; return !p || p.plan === 'paid' ? null : l ? { poll: 30, idle: 5 } : { poll: 10, idle: 30, night: pace.isNight(Date.now(), p.night) }; };

/* wrong passwords are counted the same way everywhere */
const secrets = { sha, token, hash, verify, badPassword, cleanName, cleanLogin, ownerCode, cleanCode, WAIT, waitText, ipOf, blocked, missed, cookies, cookie, name };
module.exports = { auth, atComputer, secrets, hasOwner, note, SETTING, SUPPORT, taka, who, view, ruleFor, refuse, guard, crossSite, stale, touch, overCap, makeCode, CODE_FILE, SIGN_IN, fail, _test: { RULES, tries, hash, covers, cleanLogin, badPin } };
