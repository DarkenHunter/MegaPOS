/* MegaPOS — organisations at /o/<id>: an owner with branches, or a food court with stalls of different owners.
   - An organisation keeps no copy of any record. Its pages read the restaurants one by one, each inside its own walls (store-pg.js).
   - What someone sees = what the restaurant shares, and what they may see themselves, and only the restaurants chosen for them.
   - Branches share everything at first and changes apply at once. A stall in a food court shares sales, expenses and menu;
     for anything more its own owner has to agree first, in Settings › Organisation, and can take any part back.
   - Opening a restaurant to work in it starts a visit: access.js then allows only the shared parts, and checks that on every request.
   - Nobody can give someone else more than they have themselves. Owners are made by MegaPOS, in the console. */
const core = require('./core');
const access = require('./access');
const roles = require('./roles');
const pg = require('./store-pg');
const pace = require('./pace');
const { q, tx } = pg.office, { PARTS, SHARE } = roles;
const { sha, token, hash, verify, badPassword, cleanName, cleanLogin, ownerCode, cleanCode, WAIT, waitText, ipOf, blocked, missed, cookies, cookie, name } = access.secrets;

const DAYS = 14, HOUR = 3600000; // a sign-in in use never runs out
const fail = (status, msg, more) => Object.assign(new Error(msg), { status, more });
const json = (res, code, obj, set) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(set ? { 'Set-Cookie': set } : {}) }); res.end(JSON.stringify(obj)); };
const one = async (c, sql, p) => (await c.query(sql, p)).rows[0];
const line = (v, max = 60) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
const log = (c, org, who, text) => c.query('INSERT INTO mp_org_log (org_id, who, text) VALUES ($1, $2, $3)', [org, who, String(text).slice(0, 400)]);
const LABEL = Object.fromEntries(SHARE), partNames = l => l.map(k => LABEL[k]).join(', ');
const partsOf = show => PARTS.filter(k => (show || {})[k] === 'on');

/* ---------- who is asking ---------- */
const bare = req => ({ headers: req.headers, socket: req.socket });
const orgCookie = (req, id, v, days) => cookie(bare(req), 'o_' + id, v, days).replace('Path=/;', `Path=/api/o/${id};`);
const orgOf = async id => (await q('SELECT id, name, kind FROM mp_organisations WHERE id = $1 AND deleted_at IS NULL', [id]))[0] || null;
const meOf = p => ({ id: p.id, name: p.name, login: p.login, title: p.title || (p.owner ? 'Owner' : ''), owner: p.owner, manage: p.owner || p.manage, can: p.owner ? PARTS : PARTS.filter(k => p.can.includes(k)), only: p.owner ? null : p.only_rests });
async function who(req, org) {
  const t = cookies(req)[name(bare(req), 'o_' + org.id)]; if (!t) return null;
  const s = (await q('SELECT h, person_id, team_session, seen_at FROM mp_org_sessions WHERE h = $1 AND org_id = $2 AND until > now()', [sha(t), org.id]))[0]; if (!s) return null;
  if (s.team_session) {
    const m = (await q('SELECT m.id, m.name FROM mp_team_sessions t JOIN mp_team m ON m.id = t.member_id WHERE t.h = $1 AND t.until > now() AND m.active AND m.deleted_at IS NULL', [s.team_session]))[0];
    return m ? { id: 'mp_' + m.id, name: m.name, title: access.SUPPORT, owner: true, manage: true, can: PARTS, only: null, session: s.h, support: true } : null;
  }
  const p = (await q('SELECT * FROM mp_org_people WHERE id = $1 AND active AND deleted_at IS NULL', [s.person_id]))[0]; if (!p) return null;
  if (Date.now() - s.seen_at > HOUR) { await q("UPDATE mp_org_sessions SET seen_at = now(), until = now() + $2 * interval '1 day' WHERE h = $1", [s.h, DAYS]); await q('UPDATE mp_org_people SET last_at = now() WHERE id = $1', [p.id]); }
  return { ...meOf(p), session: s.h };
}
async function startSession(c, req, org, p) {
  const t = token();
  await c.query('DELETE FROM mp_org_sessions WHERE until < now()');
  await c.query("INSERT INTO mp_org_sessions (h, org_id, person_id, until) VALUES ($1, $2, $3, now() + $4 * interval '1 day')", [sha(t), org, p.id, DAYS]);
  await c.query('UPDATE mp_org_people SET last_at = now(), tries = 0, wait_until = NULL WHERE id = $1', [p.id]);
  return orgCookie(req, org, t, 400);
}
const endSessions = (c, id, but = '') => c.query('DELETE FROM mp_org_sessions WHERE person_id = $1 AND h <> $2', [id, but]);
/* the console opened this organisation: lasts as long as that sign-in */
async function openAs(req, id, session) {
  const t = token(); await q("INSERT INTO mp_org_sessions (h, org_id, team_session, until) VALUES ($1, $2, $3, now() + interval '1 day')", [sha(t), id, session]);
  return orgCookie(req, id, t, 1);
}

/* ---------- its restaurants ---------- */
const LIST = `SELECT r.id, r.name, r.area, r.owner_name, r.last_at, x.show, x.added_at, (SELECT l.seen_at FROM mp_links l WHERE l.restaurant_id = r.id AND l.ended_at IS NULL) AS pc
  FROM mp_org_restaurants x JOIN mp_restaurants r ON r.id = x.restaurant_id WHERE x.org_id = $1 AND r.deleted_at IS NULL ORDER BY lower(r.name), r.id`;
const restsOf = async (org, me) => (await q(LIST, [org])).filter(r => !me || !me.only || me.only.includes(r.id));
const may = (me, r, part) => r.show[part] === 'on' && me.can.includes(part);
/* opening needs "Can edit", and something to work on */
const openable = (me, r) => may(me, r, 'edit') && PARTS.some(k => k !== 'edit' && may(me, r, k));
const pick = (list, id) => { const r = list.find(x => x.id === id); if (!r) throw fail(404, 'This restaurant is not in your list'); return r; };
/* 'late': its main computer has not connected for a while, so sales after that are only there */
const pcOf = (r, p) => r.pc ? { at: r.pc, late: pace.late(r.pc, Date.now(), pg.pace()) && core.dayKey(+r.pc) <= p.to } : null;

/* ---------- periods ---------- */
const PERIOD = { today: 'Today', week: '7 days', month: 'This month', last: 'Last month' };
function period(k) {
  const d = core.dayKey(), mk = core.monthKey(), [y, m] = mk.split('-').map(Number), before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const key = PERIOD[k] ? k : 'today', whole = key === 'last' ? before : mk;
  const [from, to] = key === 'today' ? [d, d] : key === 'week' ? [core.dayKey(Date.parse(d + 'T06:00:00Z') - 6 * 86400000), d] : [whole + '-01', whole + '-31']; // like the Account page
  return { key, from, to, label: PERIOD[key], month: from.slice(0, 7) };
}
/* every day of the period until today */
function daysOf({ from, to }) {
  const out = [], today = core.dayKey();
  for (let t = Date.parse(from + 'T06:00:00Z'); ; t += 86400000) { const d = core.dayKey(t); if (d > to || d > today || d.slice(0, 7) > to.slice(0, 7)) return out; out.push(d); }
}

/* one row per restaurant: only what is shared and allowed. null = not shared · trouble = could not be read, so the totals are not complete */
async function figures(me, list, p) {
  return Promise.all(list.map(async r => {
    const s = may(me, r, 'sales'), e = may(me, r, 'exp'), row = { id: r.id, name: r.name, area: r.area, pc: pcOf(r, p), last_at: r.last_at, sales: null, orders: null, exp: null, days: {}, methods: {}, sold: [] };
    if (!s && !e) return row;
    try {
      const f = core.figures(await pg.open(r.id).peek(), p.from, p.to);
      for (const [d, x] of Object.entries(f.days)) row.days[d] = { sales: s ? x.sales : null, orders: s ? x.orders : null, exp: e ? x.exp : null };
      if (s) Object.assign(row, { sales: f.sales, orders: f.orders, methods: f.methods, sold: f.sold }); if (e) row.exp = f.exp;
    } catch (err) { console.error('Organisation figures of ' + r.id + ':', err.message); row.trouble = true; }
    return row;
  }));
}
function together(rows, kind) {
  const S = rows.filter(r => r.sales !== null), E = rows.filter(r => r.exp !== null), B = S.filter(r => r.exp !== null), sum = (l, k) => l.reduce((s, r) => s + r[k], 0), methods = {}, best = new Map();
  S.forEach(r => {
    Object.entries(r.methods).forEach(([k, v]) => { methods[k] = (methods[k] || 0) + v; });
    r.sold.forEach(x => { const own = kind === 'foodcourt', k = (own ? r.id : '') + '|' + x.name.trim().toLowerCase(), b = best.get(k) || { name: x.name, qty: 0, amt: 0, at: [] }; b.qty += x.qty; b.amt += x.amt; if (!b.at.includes(r.name)) b.at.push(r.name); best.set(k, b); });
  });
  return { sales: S.length ? sum(S, 'sales') : null, orders: S.length ? sum(S, 'orders') : null, exp: E.length ? sum(E, 'exp') : null, left: B.length ? sum(B, 'sales') - sum(B, 'exp') : null, of: { sales: S.length, exp: E.length, left: B.length },
    methods: Object.entries(methods).filter(x => x[1]).sort((a, b) => b[1] - a[1]), best: [...best.values()].sort((a, b) => b.qty - a.qty || b.amt - a.amt).slice(0, 8) };
}

/* ---------- sign-in ---------- */
async function findCode(typed, org) {
  const c = cleanCode(typed); if (c.length < 8) return null;
  return (await q('SELECT c.h, p.* FROM mp_org_codes c JOIN mp_org_people p ON p.id = c.person_id WHERE c.h = $1 AND c.until > now() AND p.org_id = $2 AND p.active AND p.deleted_at IS NULL', [sha(c), org.id]))[0] || null;
}
const BAD_CODE = 'This link or code is not right, was already used, or is older than 24 hours';
const AUTH = {
  async login({ req, org, body, ip }) {
    const wrong = 'The phone, email or password is not right', r = await tx(async c => {
      const p = await one(c, 'SELECT * FROM mp_org_people WHERE org_id = $1 AND login = $2 AND deleted_at IS NULL FOR UPDATE', [org.id, cleanLogin(body.login) || '']), good = await verify(String(body.password || '').slice(0, 200), p && p.pw);
      if (!p || !p.active || !p.pw) return { bad: wrong };
      const wait = p.wait_until ? Math.ceil((p.wait_until - Date.now()) / 1000) : 0; if (wait > 0) return { code: 429, bad: `Too many wrong tries. Wait ${waitText(wait)} and try again` };
      if (!good) {
        const n = p.tries + 1, pause = n >= 5 ? WAIT[Math.min(n - 5, WAIT.length - 1)] : 0;
        await c.query("UPDATE mp_org_people SET tries = $2, wait_until = now() + $3 * interval '1 second' WHERE id = $1", [p.id, n, pause]);
        return { bad: wrong + (pause ? `. Wait ${waitText(pause)} before the next try` : '') };
      }
      return { set: await startSession(c, req, org.id, p) };
    });
    if (r.bad) { missed(ip); throw fail(r.code || 401, r.bad); }
    return r;
  },
  async code({ org, body, ip }) { const p = await findCode(body.code, org); if (!p) { missed(ip); throw fail(403, BAD_CODE); } return { name: p.name, login: p.login, first: !p.pw }; },
  async finish({ req, org, body, ip }) {
    const p = await findCode(body.code, org); if (!p) { missed(ip); throw fail(403, BAD_CODE); }
    const bad = badPassword(body.password); if (bad) throw fail(400, bad); const pw = await hash(body.password);
    return tx(async c => {
      if (!(await c.query('DELETE FROM mp_org_codes WHERE h = $1', [p.h])).rowCount) throw fail(403, BAD_CODE);
      await endSessions(c, p.id); await c.query('UPDATE mp_org_people SET pw = $2 WHERE id = $1', [p.id, pw]); await log(c, org.id, p.name, p.pw ? 'Set a new password' : 'Signed in for the first time');
      return { set: await startSession(c, req, org.id, p) };
    });
  },
};
/* a link for a first or a new password. An older one stops working */
async function makeCode(c, person) {
  const code = ownerCode(); await c.query('DELETE FROM mp_org_codes WHERE person_id = $1 OR until < now()', [person]);
  await c.query("INSERT INTO mp_org_codes (h, person_id, until) VALUES ($1, $2, now() + interval '1 day')", [sha(cleanCode(code)), person]); return code;
}

/* ---------- people of the organisation ---------- */
const covers = (me, p) => me.owner || (!p.owner && (!p.manage || me.manage) && p.can.every(k => me.can.includes(k)) && (!me.only || (!!p.only && p.only.every(id => me.only.includes(id)))));
const ABOVE = 'You can only give what you may do yourself';
const personOut = (me, p, ready) => ({ id: p.id, name: p.name, login: p.login, title: p.title, owner: p.owner, manage: p.manage, can: p.can, only: p.only, self: p.id === me.id, edit: !p.owner && p.id !== me.id && covers(me, p), ...ready });
const peopleOf = async org => q('SELECT * FROM mp_org_people WHERE org_id = $1 AND deleted_at IS NULL ORDER BY owner DESC, created_at', [org]);
function personInput(me, body, was, rests) {
  const x = { ...was };
  if ('name' in body) { x.name = cleanName(body.name); if (!x.name) throw fail(400, 'Type a name'); } if ('title' in body) x.title = line(body.title, 40);
  if ('login' in body) { x.login = cleanLogin(body.login); if (!x.login) throw fail(400, 'Type a phone number or an email address'); }
  if ('manage' in body) x.manage = !!body.manage; if ('can' in body) x.can = PARTS.filter(k => Array.isArray(body.can) && body.can.includes(k));
  if ('only' in body) { const ids = rests.map(r => r.id); x.only = body.only === null ? null : Array.isArray(body.only) ? [...new Set(body.only)].filter(id => ids.includes(id)) : []; if (x.only && !x.only.length) throw fail(400, 'Choose at least one restaurant'); }
  if (!x.can.length && !x.manage) throw fail(400, 'Choose at least one thing they may see');
  if (!covers(me, x)) throw fail(403, ABOVE); return x;
}
const newId = () => core.uid('op_');
async function insertPerson(c, org, x) {
  if (await one(c, 'SELECT 1 FROM mp_org_people WHERE org_id = $1 AND login = $2 AND deleted_at IS NULL', [org, x.login])) throw fail(409, 'Someone in this organisation already uses this phone or email');
  const id = newId(); await c.query('INSERT INTO mp_org_people (id, org_id, name, login, title, owner, manage, can, only_rests) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [id, org, x.name, x.login, x.title || '', !!x.owner, !!x.manage, JSON.stringify(x.can || []), x.only ? JSON.stringify(x.only) : null]);
  return { id, name: x.name, login: x.login, code: await makeCode(c, id) };
}
async function lockPerson(c, me, org, id) {
  const p = await one(c, 'SELECT * FROM mp_org_people WHERE id = $1 AND org_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, org]); if (!p) throw fail(404, 'This person was already removed');
  if (p.id === me.id) throw fail(403, 'Someone else has to change your own access'); if (p.owner) throw fail(403, 'An owner of the organisation is changed by MegaPOS'); if (!covers(me, meOf(p))) throw fail(403, 'This person may do more than you, so only someone with more access can do this');
  return p;
}
async function dropPerson(c, id) { await c.query('UPDATE mp_org_people SET deleted_at = now(), active = false, pw = NULL WHERE id = $1', [id]); await endSessions(c, id); await c.query('DELETE FROM mp_org_codes WHERE person_id = $1', [id]); }

/* the restaurant sees in its own Activity what an organisation may see and who decided it */
const asOrg = (me, org) => me.support ? { id: me.id, name: me.name, role: access.SUPPORT, how: 'support' } : { id: 'og_' + me.id, name: me.name, role: [me.title, org.name].filter(Boolean).join(', '), how: 'org' };
const tell = (rid, who, text) => pg.open(rid).mutate(db => { access.note(db, who, { kind: 'people', text }); return { code: 200 }; }, { action: 'organisation', actor: who ? who.name : 'MegaPOS' });

const DO = {
  async home({ org, me }) {
    const list = await restsOf(org.id, me);
    return { org, me: { id: me.id, name: me.name, title: me.title, login: me.login, owner: me.owner, manage: me.manage, can: me.can, support: !!me.support }, version: core.VERSION, share: SHARE, rest: pg.pace().plan !== 'paid',
      rests: list.map(r => ({ id: r.id, name: r.name, area: r.area, open: !me.support && openable(me, r), parts: PARTS.filter(k => may(me, r, k)) })) };
  },
  async overview({ org, me, query }) {
    const p = period(query.get('period')), all = await restsOf(org.id, me), only = query.get('one'), rows = await figures(me, only ? [pick(all, only)] : all, p);
    for (const r of all) if (r.pc && (!only || r.id === only)) await require('./sync-cloud').watch(r.id); // so the figures are new while somebody looks
    const out = { period: p, at: Date.now(), total: together(rows, org.kind), rows: rows.map(({ days, methods, sold, ...r }) => r) };
    if (only) out.days = daysOf(p).reverse().map(d => ({ day: d, ...(rows[0].days[d] || { sales: rows[0].sales === null ? null : 0, orders: rows[0].orders === null ? null : 0, exp: rows[0].exp === null ? null : 0 }) }));
    return out;
  },
  /* one restaurant: a list the overview only shows as a number */
  async part({ org, me, id, id2, query }) {
    const r = pick(await restsOf(org.id, me), id), p = period(query.get('period')), part = { expenses: 'exp', menu: 'menu', bills: 'bills', pay: 'pay' }[id2];
    if (!me.can.includes(part)) throw fail(403, 'You may not see this: ' + LABEL[part]); if (!may(me, r, part)) throw fail(403, `${r.name} does not share this: ${LABEL[part]}`);
    const st = pg.open(id), out = { period: p, pc: pcOf(r, p) };
    if (part === 'pay') { // the same list as Staff › Payroll; nothing is saved
      const db = await st.read(), emp = Object.fromEntries(db.slEmployees.map(e => [e.id, e])); core.slEnsurePayroll(db, p.month);
      out.rows = db.slPayroll.filter(x => x.period === p.month && emp[x.employeeId]).map(x => ({ name: emp[x.employeeId].fullName, role: emp[x.employeeId].roleTitle, base: x.basePay, net: x.netPay, paid: x.status === 'Paid', at: x.paidAt })).sort((a, b) => a.name.localeCompare(b.name)); return out;
    }
    const db = await st.peek();
    if (part === 'exp') { const rows = db.expenses.filter(e => e.date >= p.from && e.date <= p.to).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)); return { ...out, total: rows.reduce((s, e) => s + e.amount, 0), more: Math.max(0, rows.length - 400), rows: rows.slice(0, 400).map(e => ({ date: e.date, cat: e.cat, details: e.details, paidBy: e.paidBy, amount: e.amount })) }; }
    if (part === 'menu') return { ...out, rows: db.menu.map(m => ({ name: m.name, bn: m.bn, cat: m.cat, sub: m.sub || '', price: m.price, on: m.available !== false, options: (m.opts || []).length })) };
    const paid = core.figures(db, p.from, p.to), rows = db.orders.filter(o => o.status === 'paid' || o.paidEarly).map(o => ({ o, at: o.status === 'paid' ? o.paidAt : o.earlyPayAt })).filter(x => x.at && core.dayKey(x.at) >= p.from && core.dayKey(x.at) <= p.to).sort((a, b) => b.at - a.at);
    return { ...out, total: paid.sales, count: rows.length, more: Math.max(0, rows.length - 400), rows: rows.slice(0, 400).map(({ o, at }) => ({ no: o.no, at, place: o.takeaway ? 'Takeaway' : o.tableName || 'Table', items: o.items.map(i => `${i.qty} × ${i.name}`), disc: o.disc || 0, method: o.method, total: o.total })) }; // no names or phone numbers of customers
  },
  async download({ org, me, query }) {
    const p = period(query.get('period')), all = await restsOf(org.id, me), only = query.get('one'), rows = await figures(me, only ? [pick(all, only)] : all, p), S = me.can.includes('sales'), E = me.can.includes('exp'), T = together(rows, org.kind), no = 'Not shared';
    if (!S && !E) throw fail(403, 'There is nothing to download for you');
    const text = v => { const s = String(v ?? ''); return '"' + (/^[=+\-@\t\r]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'; }, num = v => v === null ? text(no) : v; // a name can never run as a formula
    const cols = (s, o, e, l) => [...(S ? [num(s), num(o)] : []), ...(E ? [num(e)] : []), ...(S && E ? [num(l)] : [])], out = [['Date', 'Restaurant', ...(S ? ['Sales', 'Orders'] : []), ...(E ? ['Expenses'] : []), ...(S && E ? ['Sales minus expenses'] : [])].map(text)];
    for (const r of rows) for (const d of r.trouble ? [] : daysOf(p)) { const x = r.days[d] || {}, v = k => r[k] === null ? null : x[k] || 0; out.push([d, text(r.name), ...cols(v('sales'), v('orders'), v('exp'), r.sales === null || r.exp === null ? null : v('sales') - v('exp'))]); }
    out.push([text('Total'), text(''), ...cols(T.sales, T.orders, T.exp, T.left)]); const notes = [];
    rows.filter(r => r.trouble).forEach(r => notes.push(`${r.name} could not be read, so it is missing here`)); rows.filter(r => !r.trouble && r.pc && r.pc.late).forEach(r => notes.push(`${r.name} last connected ${new Date(r.pc.at).toLocaleString('en-GB', { timeZone: core.TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}, so anything after that is missing here`));
    if (S && E && T.of.left < rows.length) notes.push('Sales minus expenses counts only restaurants that share both');
    if (notes.length) out.push([], ...notes.map(n => [text(n)]));
    return { file: `${org.id}-${p.key === 'month' || p.key === 'last' ? p.month : p.from === p.to ? p.from : p.from + '-to-' + p.to}.csv`, data: '\ufeff' + out.map(r => r.join(',')).join('\r\n') + '\r\n' };
  },

  /* ---------- what restaurants share ---------- */
  async access({ org, me }) {
    const people = await peopleOf(org.id);
    return { rests: (await restsOf(org.id, me)).map(r => ({ id: r.id, name: r.name, owner_name: r.owner_name, area: r.area, show: r.show })), people: people.map(p => personOut(me, meOf(p), { active: p.active, ready: !!p.pw, last_at: p.last_at })),
      log: await q('SELECT at, who, text FROM mp_org_log WHERE org_id = $1 ORDER BY id DESC LIMIT 30', [org.id]) };
  },
  async share({ org, me, id, body }) {
    const part = body.part, r = pick(await restsOf(org.id, me), id); if (!PARTS.includes(part) || typeof body.on !== 'boolean') throw fail(400, 'Choose what to share'); if (!me.can.includes(part)) throw fail(403, ABOVE);
    const now = await tx(async c => {
      const x = await one(c, 'SELECT show FROM mp_org_restaurants WHERE org_id = $1 AND restaurant_id = $2 FOR UPDATE', [org.id, id]); if (!x) throw fail(404, 'This restaurant is not in your list');
      const was = x.show[part], next = body.on ? (org.kind === 'branches' || was === 'on' ? 'on' : 'ask') : undefined; if (was === next) return null;
      await c.query('UPDATE mp_org_restaurants SET show = $3 WHERE org_id = $1 AND restaurant_id = $2', [org.id, id, JSON.stringify({ ...x.show, [part]: next })]);
      const text = next === 'ask' ? `asks to see: ${LABEL[part]}` : next ? `can now see: ${LABEL[part]}` : was === 'ask' ? `no longer asks for: ${LABEL[part]}` : `can no longer see: ${LABEL[part]}`;
      await log(c, org.id, me.name, `${r.name}: ${text}`); return text;
    });
    if (now) await tell(id, asOrg(me, org), `${org.name} ${now}`); return { ok: 1 };
  },

  async addPerson({ org, me, body }) {
    const rests = await restsOf(org.id, me), x = personInput(me, { name: '', login: '', ...body, only: body.only === undefined ? me.only : body.only }, { manage: false, can: [], only: me.only, owner: false }, rests);
    return tx(async c => { const r = await insertPerson(c, org.id, x); await log(c, org.id, me.name, `Added ${x.name}${x.title ? ', ' + x.title : ''}. May see: ${partNames(x.can) || 'nothing yet'}`); return r; });
  },
  async editPerson({ org, me, id, body }) {
    const rests = await restsOf(org.id);
    await tx(async c => {
      const p = await lockPerson(c, me, org.id, id), was = { ...meOf(p), manage: p.manage, title: p.title }, x = personInput(me, body, was, rests), active = 'active' in body ? !!body.active : p.active;
      if (x.login !== p.login && await one(c, 'SELECT 1 FROM mp_org_people WHERE org_id = $1 AND login = $2 AND deleted_at IS NULL AND id <> $3', [org.id, x.login, id])) throw fail(409, 'Someone in this organisation already uses this phone or email');
      await c.query('UPDATE mp_org_people SET name = $2, login = $3, title = $4, manage = $5, can = $6, only_rests = $7, active = $8 WHERE id = $1', [id, x.name, x.login, x.title, x.manage, JSON.stringify(x.can), x.only ? JSON.stringify(x.only) : null, active]);
      if (!active) await endSessions(c, id);
      const said = []; if (x.name !== p.name) said.push(`Renamed ${p.name} to ${x.name}`); if (active !== p.active) said.push(`Turned ${x.name} ${active ? 'on' : 'off'}`); if (x.login !== p.login) said.push(`Changed the sign-in of ${x.name}`);
      if (String(x.can) !== String(was.can) || x.manage !== p.manage) said.push(`${x.name} may see: ${partNames(x.can) || 'nothing'}${x.manage ? ', and manages people and access' : ''}`);
      if (JSON.stringify(x.only) !== JSON.stringify(was.only)) said.push(`${x.name} sees ${x.only ? rests.filter(r => x.only.includes(r.id)).map(r => r.name).join(', ') : 'all restaurants'}`);
      for (const t of said) await log(c, org.id, me.name, t);
    });
    return { ok: 1 };
  },
  async dropPerson({ org, me, id }) { await tx(async c => { const p = await lockPerson(c, me, org.id, id); await dropPerson(c, id); await log(c, org.id, me.name, `Removed ${p.name}`); }); return { ok: 1 }; },
  async personCode({ org, me, id }) { return tx(async c => { const p = await lockPerson(c, me, org.id, id); if (!p.active) throw fail(409, `Turn ${p.name} on first`); await log(c, org.id, me.name, `Made a sign-in link for ${p.name}`); return { id, name: p.name, login: p.login, code: await makeCode(c, id) }; }); },
  async password({ me, body }) {
    if (me.support) throw fail(403, 'You are here as MegaPOS. Change your own password in the console'); const p = (await q('SELECT * FROM mp_org_people WHERE id = $1', [me.id]))[0], bad = badPassword(body.password); if (bad) throw fail(400, bad);
    if (p.wait_until && p.wait_until > Date.now()) throw fail(429, 'Too many wrong tries. Try again later');
    if (!await verify(String(body.current || '').slice(0, 200), p.pw)) { const n = p.tries + 1; await q("UPDATE mp_org_people SET tries = $2, wait_until = now() + $3 * interval '1 second' WHERE id = $1", [me.id, n, n >= 5 ? WAIT[Math.min(n - 5, WAIT.length - 1)] : 0]); throw fail(400, 'Your current password is not right'); }
    const pw = await hash(body.password); await tx(async c => { await c.query('UPDATE mp_org_people SET pw = $2, tries = 0, wait_until = NULL WHERE id = $1', [me.id, pw]); await endSessions(c, me.id, me.session); }); return { ok: 1 };
  },

  /* ---------- opening one restaurant ---------- */
  async open({ req, org, me, id }) {
    if (me.support) throw fail(403, 'You are here as MegaPOS. Open the restaurant from the console'); const r = pick(await restsOf(org.id, me), id), t = token();
    if (!openable(me, r)) throw fail(403, r.show.edit === 'on' ? 'You may see the figures of this restaurant, but not open it' : org.kind === 'foodcourt' ? `${r.name} is run by its own owner, who has not allowed this` : `Turn on "Can edit" for ${r.name} first`);
    await tx(async c => {
      await c.query('UPDATE mp_org_visits SET ended_at = seen_at WHERE session = $1 AND restaurant_id = $2 AND ended_at IS NULL', [me.session, id]);
      await c.query('INSERT INTO mp_org_visits (id, h, session, org_id, person_id, restaurant_id) VALUES ($1, $2, $3, $4, $5, $6)', [core.uid('ov_'), sha(t), me.session, org.id, me.id, id]);
    });
    const at = { ...bare(req), rid: id }; return { set: [cookie(at, 'w', t, DAYS), cookie(at, 'v', '', 0)], url: '/r/' + id };
  },
};

/* ---------- a visit: checked again on every request in the restaurant, so whatever is taken back stops at once ---------- */
async function visitOf(req) {
  const t = cookies(req)[name(req, 'w')]; if (!t) return null;
  const v = (await q(`SELECT v.id, v.changes, v.seen_at, v.session, x.show, p.id AS pid, p.name, p.login, p.title, p.owner, p.manage, p.can, p.only_rests, o.id AS oid, o.name AS oname, o.kind,
      EXISTS (SELECT 1 FROM mp_org_visits w WHERE w.person_id = v.person_id AND w.restaurant_id = v.restaurant_id AND w.id <> v.id AND w.changes > 0 AND w.at > now() - interval '12 hours') AS recent
    FROM mp_org_visits v JOIN mp_org_sessions s ON s.h = v.session JOIN mp_org_people p ON p.id = v.person_id JOIN mp_organisations o ON o.id = v.org_id JOIN mp_org_restaurants x ON x.org_id = v.org_id AND x.restaurant_id = v.restaurant_id
    WHERE v.h = $1 AND v.restaurant_id = $2 AND v.ended_at IS NULL AND s.until > now() AND p.active AND p.deleted_at IS NULL AND o.deleted_at IS NULL`, [sha(t), req.rid]))[0]; if (!v) return null;
  const me = meOf({ ...v, id: v.pid }), r = { show: v.show }; if ((me.only && !me.only.includes(req.rid)) || !openable(me, r)) return null;
  if (Date.now() - v.seen_at > 60000) { await q('UPDATE mp_org_visits SET seen_at = now() WHERE id = $1', [v.id]); await q("UPDATE mp_org_sessions SET until = now() + $2 * interval '1 day' WHERE h = $1", [v.session, DAYS]); }
  return { id: v.id, changes: v.changes, backup: !v.changes && !v.recent, member: me.id, name: me.name, title: me.title, org: { id: v.oid, name: v.oname, kind: v.kind }, parts: PARTS.filter(k => may(me, r, k)), full: me.owner && v.kind === 'branches' && PARTS.every(k => v.show[k] === 'on') };
}
const changed = v => q('UPDATE mp_org_visits SET changes = changes + 1, seen_at = now() WHERE id = $1', [v.id]);
async function leave(req) { await q('UPDATE mp_org_visits SET ended_at = now() WHERE id = $1', [req.visit.id]); return cookie(req, 'w', '', 0); }

/* ---------- Settings › Organisation in the restaurant: the owner of a stall agrees, says no, or takes something back ---------- */
async function answer({ me, body }) {
  const rid = await pg.rid(), part = body.part, res = (code, b) => ({ code, body: b }); if (!PARTS.includes(part) || typeof body.on !== 'boolean') return res(400, { error: 'Choose what to share' });
  const org = await orgOf(String(body.org || '')); if (!org) return res(404, { error: 'This organisation no longer exists' });
  if (org.kind === 'branches') return res(409, { error: `This is decided in ${org.name}, for all branches together` });
  const text = await tx(async c => {
    const x = await one(c, 'SELECT show FROM mp_org_restaurants WHERE org_id = $1 AND restaurant_id = $2 FOR UPDATE', [org.id, rid]); if (!x) throw fail(404, 'Your restaurant is not in this organisation any more');
    const was = x.show[part], next = body.on ? 'on' : undefined; if (was === next) return null;
    await c.query('UPDATE mp_org_restaurants SET show = $3 WHERE org_id = $1 AND restaurant_id = $2', [org.id, rid, JSON.stringify({ ...x.show, [part]: next })]);
    const say = next ? `can now see: ${LABEL[part]}` : was === 'ask' ? `may not see: ${LABEL[part]}` : `can no longer see: ${LABEL[part]}`, r = await one(c, 'SELECT name FROM mp_restaurants WHERE id = $1', [rid]);
    await log(c, org.id, `${me.name}, ${r.name}`, `${r.name}: ${say}`); return say;
  });
  if (text) await tell(rid, me, `${org.name} ${text}`);
  return res(200, { ok: 1 });
}

/* ---------- requests: [method, route, what, only with "manage", asks twice] ---------- */
const ID = '([a-z0-9][a-z0-9-]{0,39})', KEY = '([\\w-]+)', at = p => new RegExp('^' + p + '$');
const ROUTES = [
  ['GET', at('/home'), 'home'], ['GET', at('/overview'), 'overview'], ['GET', at(`/restaurants/${ID}/(expenses|menu|bills|pay)`), 'part'], ['GET', at('/download'), 'download'], ['POST', at(`/restaurants/${ID}/open`), 'open'], ['POST', at('/password'), 'password'],
  ['GET', at('/access'), 'access', true], ['POST', at(`/restaurants/${ID}/share`), 'share', true], ['POST', at('/people'), 'addPerson', true], ['PATCH', at('/people/' + KEY), 'editPerson', true], ['DELETE', at('/people/' + KEY), 'dropPerson', true, true], ['POST', at(`/people/${KEY}/code`), 'personCode', true],
];
async function handle(req, res, url, readBody) {
  try { await reply(req, res, url, readBody); } catch (e) { if (!e.more) throw e; json(res, e.status, { error: e.message, ...e.more }); }
}
async function reply(req, res, url, readBody) {
  const [, id, p] = url.pathname.match(/^\/api\/o\/([^/]+)(\/.*)$/) || [], m = req.method, ip = ipOf(req), org = id && await orgOf(id); if (!org) throw fail(404, 'There is no organisation at this address');
  const me = await who(req, org), body = ['POST', 'PATCH', 'DELETE'].includes(m) ? await readBody(req) : {};
  if (p === '/auth' && m === 'GET') return json(res, 200, { signedIn: !!me, name: org.name, kind: org.kind, version: core.VERSION });
  if (p === '/auth/logout' && m === 'POST') { if (me) { await q('UPDATE mp_org_visits SET ended_at = now() WHERE session = $1 AND ended_at IS NULL', [me.session]); await q('DELETE FROM mp_org_sessions WHERE h = $1', [me.session]); } return json(res, 200, { ok: 1 }, orgCookie(req, org.id, '', 0)); }
  const way = m === 'POST' && (p.match(/^\/auth\/(login|code|finish)$/) || [])[1];
  if (way) { if (blocked(ip)) throw fail(429, 'Too many wrong tries from this device. Wait 10 minutes and try again'); const { set, ...out } = await AUTH[way]({ req, org, body, ip }); return json(res, 200, { ok: 1, ...out }, set); }
  if (!me) return json(res, 401, { error: 'Please sign in', signIn: 1 });
  for (const [method, re, what, manage, twice] of ROUTES) {
    const mt = method === m && p.match(re); if (!mt) continue;
    if (manage && !me.manage) throw fail(403, 'You may not manage people and access');
    if (twice && req.headers['x-confirm'] !== '1') return json(res, 428, { error: 'Please confirm it first', needsConfirm: 1 });
    const { set, file, data, ...out } = await DO[what]({ req, org, me, body, id: mt[1], id2: mt[2], query: url.searchParams });
    if (file) { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${file}"` }); return res.end(data); }
    return json(res, 200, out, set);
  }
  return json(res, 404, { error: 'Unknown API' });
}

module.exports = { handle, visitOf, changed, leave, answer, openAs, insertPerson, makeCode, dropPerson, endSessions, peopleOf, partsOf, partNames, tell, log, _test: { ROUTES, period, daysOf } };
