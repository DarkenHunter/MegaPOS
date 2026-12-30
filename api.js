/* MegaPOS — API request handler (shared by local server.js and Vercel api/index.js) */
const zlib = require('zlib'), crypto = require('crypto');
const core = require('./core');
const store = require('./store');
const access = require('./access');
const team = store.CLOUD ? require('./team') : null, org = store.CLOUD ? require('./org') : null; // the MegaPOS console, and organisations at /o/<id>
const roles = require('./roles'), BK = require('./bookings'), RL = require('./public/rules');
const MI = require('./menu-import');
const cloud = store.CLOUD ? require('./sync-cloud') : null, sync = store.CLOUD ? null : require('./sync'); // the two sides of a restaurant that also works without internet

/* online, long answers go out compressed: what the program sends is counted in the free plan of Vercel */
const json = (res, code, obj) => {
  let body = JSON.stringify(obj); const head = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (store.CLOUD && body.length > 2000 && res.req && /\bgzip\b/.test(res.req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body); head['Content-Encoding'] = 'gzip'; head.Vary = 'Accept-Encoding'; }
  res.writeHead(code, head); res.end(body);
};
const fail = (status, msg) => Object.assign(new Error(msg), { status });
/* a cut-off or broken request is refused — treating it as "empty" could save blanks over real data */
const readBody = req => new Promise((ok, no) => {
  const parts = []; let size = 0;
  req.on('data', c => { size += c.length; if (size <= 5e6) parts.push(c); });
  req.on('error', no); req.on('aborted', () => no(fail(400, 'The request was cut off. Please try again')));
  req.on('end', () => {
    if (size > 5e6) return no(fail(413, 'Too much data in one request'));
    const d = Buffer.concat(parts).toString('utf8'), bad = () => no(fail(400, 'The request was damaged on the way. Please try again'));
    let b; try { b = d.trim() ? JSON.parse(d) : {}; } catch { return bad(); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) return bad();
    ok(b);
  });
});
const markSent = (o, items, t) => {
  const batchNo = (+o.sendSeq || 0) + 1;
  o.sendSeq = batchNo;
  items.forEach(i => {
    i.sentAt = t;
    i.batch = t;
    i.batchNo = batchNo;
    if (!i.kstatus) i.kstatus = 'cooking';
    if (!i.cstatus) i.cstatus = 'cooking';
  });
  o.sentAt = t;
  return batchNo;
};

const ON_VERCEL = process.env.VERCEL === '1' || !!process.env.VERCEL_ENV;

const nameOk = (settings, typed) => String(typed || '').trim() === String(settings.name || '').trim();
const paidAlready = (o, more = '') => ({ code: 409, body: { error: 'Bill #' + o.no + ' is already paid' + more } });
const ASK_FIRST = { code: 428, body: { error: 'This deletes something. Please confirm it first', needsConfirm: 1 } };
/* remove an order; an empty one leaves nothing worth restoring */
function dropOrder(db, o) {
  const at = db.orders.indexOf(o);
  db.orders.splice(at, 1);
  if (o.items.length) core.toTrash(db, 'order', 'Order for ' + core.orderLabel(o), o.total, { row: o, at });
}

/* a calendar feed of the bookings: Google (or any calendar) subscribes to it; edits and cancellations follow on its next refresh */
function buildIcs(db) {
  const esc = t => String(t || '').replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const stamp = t => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const local = (d, min) => d.replace(/-/g, '') + 'T' + String(Math.floor(min / 60)).padStart(2, '0') + String(min % 60).padStart(2, '0') + '00';
  const live = (db.bookings || []).filter(b => ['ok', 'hold', 'here', 'done'].includes(b.status));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MegaPOS//Bookings//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:' + esc(db.settings.name + ' \u2014 Bookings'), 'X-WR-TIMEZONE:Asia/Dhaka'];
  live.forEach(b => {
    lines.push('BEGIN:VEVENT', 'UID:' + b.id + '@megapos', 'DTSTAMP:' + stamp(b.createdAt || Date.now()),
      'DTSTART;TZID=Asia/Dhaka:' + local(b.d, b.from), 'DTEND;TZID=Asia/Dhaka:' + local(b.d, Math.min(1440, b.to)),
      'SUMMARY:' + esc(b.name + (b.what ? ' \u00b7 ' + b.what : '')),
      'DESCRIPTION:' + esc(`${b.title} \u00b7 ${b.guests} guests \u00b7 ${b.phone}${b.pays && b.pays.length ? ' \u00b7 advance paid' : ''}`),
      'LOCATION:' + esc(b.title), 'STATUS:' + (b.status === 'done' ? 'CONFIRMED' : 'TENTATIVE'), 'END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
/* every failure ends here as an answer: an error that got away would stop the whole server for every tablet */
async function handle(req, res) {
  try { await answer(req, res); } catch (e) {
    if (!e.status) console.error('API error', req.url, e);
    if (!res.headersSent) json(res, e.status || 500, { error: String(e.message || e), ...(e.choose ? { choose: 1 } : {}) }); else res.end();
  }
}
async function answer(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, m = req.method;
  if (!p.startsWith('/api/')) return json(res, 404, { error: 'Not API' });
  if (ON_VERCEL && !process.env.DATABASE_URL) {
    return json(res, 503, { error: 'MegaPOS cloud storage is not connected yet. In the Vercel dashboard open Storage → Create Database → Postgres, then redeploy. (Data needs a database on serverless hosting.)' });
  }
  if (m !== 'GET' && access.crossSite(req)) return json(res, 403, { error: 'This request came from another website, so it was refused' });
  /* an address with MEGAPOS_RESTAURANT set serves only that one; without it also the console and every restaurant at /r/<id> */
  if (p.startsWith('/api/sync/')) return cloud ? cloud.handle(req, res, url, readBody, json) : json(res, 404, { error: 'This is a main computer, not MegaPOS online' });
  if (p === '/api/cron/copy') return store.CLOUD ? json(res, 200, await require('./outside').nightly(req)) : json(res, 404, { error: 'Unknown API' });
  const many = store.CLOUD && !(process.env.MEGAPOS_RESTAURANT || '').trim(), r = p.match(/^\/api\/r\/([^/]+)(\/.+)$/);
  if (/^\/api\/console(\/|$)/.test(p)) return many ? team.handle(req, res, url, readBody) : json(res, 404, { error: store.CLOUD ? 'The MegaPOS console is not at this address' : 'The MegaPOS console only works online' });
  if (p.startsWith('/api/o/')) return many ? org.handle(req, res, url, readBody) : json(res, 404, { error: store.CLOUD ? 'Organisations are not at this address' : 'Organisations only work online' });
  if (!r) return serve(req, res, url, p, m);
  if (!many) return json(res, 404, { error: 'This address serves one restaurant only' });
  req.rid = r[1];
  return store.within(r[1], () => serve(req, res, url, '/api' + r[2], m));
}
async function serve(req, res, url, p, m) {
  if (p === '/api/bookings/ics' && m === 'GET') {
    const db = await store.read(), token = url.searchParams.get('token') || '';
    if (!db.settings.icsToken || token !== db.settings.icsToken) return json(res, 403, { error: 'This calendar link is not right' });
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(buildIcs(db));
  }
  {
    if (req.rid) req.visit = await team.visitOf(req) || await org.visitOf(req); // someone of the MegaPOS team, or of its organisation, opened this restaurant
    const via = req.visit && req.visit.org ? org : team;
    if (req.visit && m === 'POST' && (p === '/api/auth/leave' || p === '/api/auth/logout')) { res.setHeader('Set-Cookie', await via.leave(req)); return json(res, 200, { ok: 1 }); }
    /* cookies and wrong tries come from the sign-in functions, never from the page */
    const send = r => { if (r.cookies) res.setHeader('Set-Cookie', r.cookies); return json(res, r.code, r.body); };
    const rule = access.ruleFor(m, p);
    if (sync && sync.need() && m === 'POST' && p.startsWith('/api/auth/')) return json(res, 409, { error: 'Connect this computer to your restaurant first' });
    if (!rule && /^\/api\/auth(\/|$)/.test(p)) { const r = await access.auth(req, p, m, readBody); if (sync && p === '/api/auth') r.body.link = { ...sync.view(), url: sync.defaults.url }; return send(r); }

    /* ---------- who is asking, and may they? (access.js) ---------- */
    const seen = await store.peek(), me = access.who(seen, req);
    /* a new computer has no owner to sign in yet: whoever sits at it may connect it, with a code from the owner */
    const setUp = !me && sync && p === '/api/link/connect' && access.atComputer(req) && !access.hasOwner(seen);
    if (!me && !setUp) return send(access.SIGN_IN);
    if (!rule) return json(res, 404, { error: 'Unknown API' });
    const body = m === 'POST' || m === 'PATCH' || m === 'PUT' ? await readBody(req) : {};
    /* every delete needs a confirmed second question on screen; the server checks for it too */
    const confirmed = req.headers['x-confirm'] === '1';
    const asked = { db: seen, me, body, q: url.searchParams, id: rule.id, id2: rule.id2, act: rule.act, path: p, req, confirmed };
    const refused = setUp ? null : access.refuse(rule, asked);
    if (refused) return send(refused);
    if (rule.org) return org ? send(await org.answer(asked)) : json(res, 409, { error: 'This is decided online. Open MegaPOS online and sign in there' });
    if (rule.direct) { // Internet and backup: not a change of the records themselves
      if (rule.sure && !confirmed && !body.look) return send(ASK_FIRST);
      const side = cloud || sync; return side[rule.direct] ? send(await side[rule.direct](asked)) : json(res, 404, { error: 'Unknown API' });
    }
    const inside = access.guard(req, rule, asked); // the same check again on the records about to change, and a line in Activity
    const answer = (code, b) => json(res, code, rule.out && code === 200 ? rule.out(b, me) : b);
    if (rule.get) return answer(200, rule.get(asked));

    /* ---------- read-only endpoints ---------- */
    if (p === '/api/state' && m === 'GET') {
      let db = seen;
      if (access.stale(me)) db = await store.mutate(d => access.touch(d, me), { action: 'last active' }).then(r => r.db, () => seen); // never worth an error on screen
      if (cloud) await cloud.watchHere(store.meta());
      /* the page says what it has (x-have). When that is still right only the state of the main computer goes back */
      const v = access.view(db, me), { link } = v.meta, have = crypto.createHash('sha1').update(JSON.stringify({ ...v, meta: { ...v.meta, link: null } })).digest('base64').slice(0, 16);
      return json(res, 200, req.headers['x-have'] === have ? { same: true, link } : { ...v, have });
    }
    if (p === '/api/summary' && m === 'GET') {
      const db = await store.read();
      return json(res, 200, core.summary(db, url.searchParams.get('day') || core.dayKey()));
    }
    if (p === '/api/account' && m === 'GET') {
      const db = await store.read();
      return json(res, 200, core.account(db, { range: url.searchParams.get('range'), date: url.searchParams.get('date'), month: url.searchParams.get('month'), year: url.searchParams.get('year'), from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
    }
    if (p === '/api/sales' && m === 'GET') {
      const db = await store.read();
      return json(res, 200, core.sales(db, { range: url.searchParams.get('range'), level: url.searchParams.get('level'), cat: url.searchParams.get('cat'), menuId: url.searchParams.get('menuId'), name: url.searchParams.get('name'), date: url.searchParams.get('date'), month: url.searchParams.get('month'), year: url.searchParams.get('year'), from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
    }
    if (p === '/api/categories' && m === 'GET') {
      const db = await store.read();
      const type = url.searchParams.get('type') === 'expense' ? 'expense' : 'menu', name = url.searchParams.get('name') || '';
      if (!core.catHas(db, type, name)) return json(res, 404, { error: 'No category named ' + name });
      return json(res, 200, core.catUsage(db, type, name));
    }
    if (p === '/api/expenses' && m === 'GET') {
      const db = await store.read();
      const dueAll = db.expenses.filter(e => e.due && !e.paidOn).sort((a, b) => (a.dueDate || a.date).localeCompare(b.dueDate || b.date));
      /* a due expense belongs to the day it was PAID, not the day it was entered; while unpaid it is
         only listed (as a reminder) under its entry period and never added to any total */
      const dayOf = e => (e.due ? e.paidOn : e.date) || null;
      const counted = e => !(e.due && !e.paidOn);
      const inRange = (e, a, b) => { const d = dayOf(e); if (d) return d >= a && d <= b; return e.date >= a && e.date <= b; };
      const sortRows = rows => rows.sort((a, b) => (dayOf(b) || b.date).localeCompare(dayOf(a) || a.date) || (b.createdAt || 0) - (a.createdAt || 0));
      const build = (rows, extra) => {
        const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
        rows.forEach(e => { if (counted(e)) byCat[e.cat] = (byCat[e.cat] || 0) + e.amount; });
        const due = rows.filter(e => !counted(e));
        return { rows, byCat, total: rows.reduce((s, e) => s + (counted(e) ? e.amount : 0), 0), dueTotal: due.reduce((s, e) => s + e.amount, 0), dueN: due.length, dueAll, ...extra };
      };
      const comingUpFor = mk => db.recurring.map(r => ({ ...r, due: core.recDue(r) })).sort((a, b) => a.due.localeCompare(b.due));
      let from = url.searchParams.get('from'), to = url.searchParams.get('to');
      if (from && to) {
        if (from > to) [from, to] = [to, from];
        return answer(200, build(sortRows(db.expenses.filter(e => inRange(e, from, to))), { month: from.slice(0, 7), custom: true, salesNet: 0, comingUp: comingUpFor(core.monthKey()) }));
      }
      const yk = url.searchParams.get('year');
      if (yk) return answer(200, build(sortRows(db.expenses.filter(e => inRange(e, yk + '-01-01', yk + '-12-31'))), { month: yk + '-01', year: yk, salesNet: 0, comingUp: comingUpFor(core.monthKey()) }));
      const mk = url.searchParams.get('month') || core.monthKey();
      const rows = sortRows(db.expenses.filter(e => inRange(e, mk + '-01', mk + '-31')));
      const paid = db.orders.filter(o => {
        const t = o.status === 'paid' ? o.paidAt : (o.paidEarly && o.status !== 'paid' ? o.earlyPayAt : null);
        return !!t && core.dayKey(t).startsWith(mk);
      });
      return answer(200, build(rows, { month: mk, salesNet: paid.reduce((s, o) => s + (o.sub || 0) - (o.disc || 0) + core.besides(o), 0) + core.keptIn(db, d => d.startsWith(mk)), comingUp: comingUpFor(mk) }));
    }

    /* ---------- mutating endpoints (atomic) ---------- */
    let mt;
    const withState = req.headers['x-with-state'] === '1' || url.searchParams.get('state') === '1';
    const askFirst = () => json(res, ASK_FIRST.code, ASK_FIRST.body);
    if (m === 'DELETE' && !confirmed) return askFirst();
    const by = { actor: me.visit ? me.name + ', ' + me.role : me.name, ...(me.how === 'support' ? { support: true } : {}) };
    /* a backup before the first change of each visit of MegaPOS or the organisation */
    const first = me.visit && (me.visit.org ? me.visit.backup : !me.visit.changes) ? { backup: me.how } : {};
    const run = (fn, opts) => reply(store.mutate(inside(fn), { action: m + ' ' + p, ...by, ...first, ...opts }));
    const reply = done => done.then(async ({ db, result }) => {
      if (result.fail) return send(result.fail); // a wrong PIN or password: it was counted, so it had to be saved
      if (result.code !== 200) return send(result);
      if (me.visit) await via.changed(me.visit);
      if (result.cookies) return send(result);
      const now = asked.me, b = rule.out ? rule.out(result.body, now) : result.body;
      return json(res, 200, withState && b && typeof b === 'object' && !Array.isArray(b) ? { ...b, _state: access.view(db, now) } : b);
    });
    if (rule.do) return run(db => rule.do({ ...asked, db, me: asked.me }));

    if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/)) && m === 'GET') {
      const db = await store.read();
      const o = db.orders.find(x => x.id === mt[1]);
      if (!o) return json(res, 404, { error: 'No order' });
      return answer(200, o);
    }

    if (p === '/api/expenses' && m === 'POST') {
      const e = { id: core.uid('e_'), date: body.date || core.dayKey(), cat: String(body.cat || ''), details: body.details || '',
        sub: body.sub || '', paidBy: body.paidBy || 'Cash', amount: Math.round(+body.amount || 0), receipt: !!body.receipt, recurring: null, createdAt: Date.now() };
      if (!e.amount) return json(res, 400, { error: 'Amount required' });
      if (body.due) {
        e.due = true; e.dueDate = /^\d{4}-\d{2}-\d{2}$/.test(body.dueDate || '') ? body.dueDate : e.date;
        if (e.dueDate < e.date) return json(res, 400, { error: 'The due date cannot be before the entry date' });
        e.paidOn = null; e.paidBy = null;
      } else e.paidOn = e.date;
      return run(db => {
        if (!e.cat) e.cat = core.catHas(db, 'expense', core.UNCATEGORIZED) ? core.UNCATEGORIZED : db.expCats[0][0];
        if (!core.catHas(db, 'expense', e.cat)) return { code: 400, body: { error: 'No expense category named ' + e.cat } };
        db.expenses.push(e); return { code: 200, body: e };
      });
    }
    if ((mt = p.match(/^\/api\/expenses\/([\w-]+)$/)) && m === 'DELETE') {
      return run(db => {
        const at = db.expenses.findIndex(e => e.id === mt[1]), row = db.expenses[at];
        if (!row) return { code: 404, body: { error: 'This expense was already deleted' } };
        db.expenses.splice(at, 1); core.toTrash(db, 'expense', row.details || row.cat, row.amount, { row, at });
        return { code: 200, body: { ok: 1 } };
      });
    }
    if (p === '/api/cash-entries' && m === 'POST') {
      const en = { id: core.uid('ce_'), when: +body.when || Date.now(), dir: body.dir === 'out' ? 'out' : 'in', label: String(body.label || '').trim().slice(0, 60), paidBy: String(body.paidBy || 'Cash').trim().slice(0, 20), amount: Math.round(+body.amount || 0) };
      if (!en.amount || en.amount <= 0) return json(res, 400, { error: 'Amount must be positive' });
      if (!en.label) return json(res, 400, { error: 'Label required' });
      return run(db => {
        if (en.dir === 'out') { const pot = core.pots(db)[en.paidBy], have = pot ? pot.available : 0; if (en.amount > have) return { code: 409, body: { error: `${en.paidBy} only holds \u09f3${have.toLocaleString('en-IN')} \u2014 you cannot take out \u09f3${en.amount.toLocaleString('en-IN')}` } }; }
        db.cashEntries.push(en); return { code: 200, body: en };
      });
    }
    if ((mt = p.match(/^\/api\/cash-entries\/([\w-]+)$/)) && m === 'DELETE') {
      return run(db => {
        const at = db.cashEntries.findIndex(e => e.id === mt[1]), row = db.cashEntries[at];
        if (!row) return { code: 404, body: { error: 'This entry was already deleted' } };
        db.cashEntries.splice(at, 1); core.toTrash(db, 'cash', row.label, row.amount, { row, at });
        return { code: 200, body: { ok: 1 } };
      });
    }
    const saneComps = arr => (Array.isArray(arr) ? arr : []).filter(c => c && String(c.name || '').trim())
      .map(c => ({ name: String(c.name).trim().slice(0, 40), station: c.station === 'barista' ? 'barista' : 'kitchen', qty: Math.max(1, Math.min(99, Math.round(+c.qty || 1))) })).slice(0, 8);
    const saneStation = s => ['kitchen', 'barista'].includes(s) ? s : 'kitchen';
    if (p === '/api/menu' && m === 'POST') {
      const mi = { id: core.uid('m_'), cat: String(body.cat || ''), sub: String(body.sub || '').trim().slice(0, 60), name: body.name || 'New item', bn: body.bn || '', price: Math.round(+body.price || 0), desc: String(body.desc || ''), opts: core.saneOpts(body.opts), available: true, parcelFee: Math.max(0, Math.round(+body.parcelFee || 0)), station: saneStation(body.station), components: saneComps(body.components) };
      return run(db => {
        if (!mi.cat) mi.cat = core.catHas(db, 'menu', core.UNCATEGORIZED) ? core.UNCATEGORIZED : db.cats[0][0];
        if (!core.catHas(db, 'menu', mi.cat)) return { code: 400, body: { error: 'No menu category named ' + mi.cat } };
        db.menu.push(mi); return { code: 200, body: mi };
      });
    }
    if ((mt = p.match(/^\/api\/menu\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const mi = db.menu.find(x => x.id === mt[1]);
        if (!mi) return { code: 404, body: { error: 'No item' } };
        if (m === 'DELETE') { const at = db.menu.indexOf(mi); db.menu.splice(at, 1); core.toTrash(db, 'item', mi.name, mi.price, { row: mi, at }); return { code: 200, body: { ok: 1 } }; }
        if ('cat' in body && body.cat !== mi.cat && !core.catHas(db, 'menu', body.cat)) return { code: 400, body: { error: 'No menu category named ' + body.cat } };
        ['name', 'bn', 'price', 'cat', 'available'].forEach(k => { if (k in body) mi[k] = k === 'price' ? Math.round(+body[k] || 0) : body[k]; });
        if ('desc' in body) mi.desc = String(body.desc || '');
        if ('sub' in body) mi.sub = String(body.sub || '').trim().slice(0, 60);
        if ('parcelFee' in body) mi.parcelFee = Math.max(0, Math.round(+body.parcelFee || 0));
        if ('station' in body) mi.station = saneStation(body.station);
        if ('components' in body) mi.components = saneComps(body.components);
        if ('opts' in body) mi.opts = core.saneOpts(body.opts);
        return { code: 200, body: mi };
      });
    }
    /* ---------- menu import: parse a spreadsheet, then commit the reviewed items ---------- */
    if (p === '/api/menu/import' && m === 'POST') {
      if (body.op === 'parse') {
        const data = String(body.data || '');
        if (!data) return json(res, 400, { error: 'No file received' });
        let buf; try { buf = Buffer.from(data, 'base64'); } catch { return json(res, 400, { error: 'The file could not be read' }); }
        if (buf.length > 3.5e6) return json(res, 413, { error: 'That file is too large (max about 3.5 MB)' });
        let parsed; try { parsed = MI.parse(buf, String(body.filename || '')); } catch (e) { return json(res, 400, { error: e.message || 'Could not read this file' }); }
        return json(res, 200, parsed);
      }
      if (body.op === 'commit') {
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) return json(res, 400, { error: 'Nothing to import' });
        if (items.length > 3000) return json(res, 400, { error: 'Too many items in one import (max 3000)' });
        const dupMode = body.dupMode === 'update' ? 'update' : 'skip';
        const PALETTE = ['#FF4B24', '#FF9F1C', '#FFC53D', '#7CB342', '#12B76A', '#0E9AA7', '#06AED4', '#2E90FA', '#3538CD', '#744CFF', '#9E77ED', '#EE46BC', '#E31B54', '#B0413E', '#D97706', '#667085'];
        return run(db => {
          const list = core.catList(db, 'menu'), newCats = [];
          const ensureCat = raw => {
            let name = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 30);
            if (!name || name.toLowerCase() === 'all') name = core.UNCATEGORIZED;
            if (!core.catHas(db, 'menu', name)) {
              const used = list.map(c => String(c[1]).toUpperCase());
              const color = PALETTE.find(c => !used.includes(c)) || PALETTE[0];
              list.push([name, color]); core.uncLast(list); newCats.push({ name, color });
            }
            return name;
          };
          let added = 0, skipped = 0, updated = 0, withChoices = 0;
          for (const it of items) {
            const name = String(it.name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
            if (!name) continue;
            const price = Math.max(0, Math.round(+it.price || 0));
            const cat = ensureCat(it.cat), sub = String(it.sub || '').trim().slice(0, 60);
            const opts = core.saneOpts(it.opts), desc = String(it.desc || '').slice(0, 600), bn = String(it.bn || '').slice(0, 120);
            const station = it.station === 'barista' ? 'barista' : 'kitchen';
            const parcelFee = Math.max(0, Math.round(+it.parcelFee || 0));
            if (opts.length) withChoices++;
            const dup = db.menu.find(m => m.name.toLowerCase() === name.toLowerCase() && m.cat === cat);
            if (dup) {
              if (dupMode === 'skip') { skipped++; continue; }
              dup.price = price; dup.opts = opts; dup.desc = desc; dup.sub = sub; dup.station = station; dup.parcelFee = parcelFee; updated++;
              continue;
            }
            db.menu.push({ id: core.uid('m_'), cat, sub, name, bn, price, desc, opts, available: true, parcelFee, station, components: saneComps(it.components) });
            added++;
          }
          return { code: 200, body: { added, skipped, updated, withChoices, categories: newCats } };
        }, body.backup === false ? {} : { backup: 'import' });
      }
      return json(res, 400, { error: 'Unknown op' });
    }
    if (p === '/api/settings' && m === 'POST') {
      return run(db => {
        if ('name' in body) db.settings.name = body.name;
        if ('vatRate' in body) db.settings.vatRate = Math.max(0, Math.min(99, +body.vatRate || 0));
        if ('svcRate' in body) db.settings.svcRate = Math.max(0, Math.min(99, +body.svcRate || 0));
        if ('vatRate' in body || 'svcRate' in body) db.orders.forEach(o => { if (o.status !== 'paid' && !o.paidEarly) Object.assign(o, core.totals(o, db.settings)); }); // open bills follow at once, paid bills never change
        if ('logo' in body) { const v = String(body.logo || '');
          if (v && !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(v)) return { code: 400, body: { error: 'logo must be a data:image URI' } };
          if (v.length > 200000) return { code: 400, body: { error: 'logo too large (max ~150KB)' } };
          if (!v && db.settings.logo && !confirmed) return ASK_FIRST;
          db.settings.logo = v; }
        if ('tkLabel' in body) db.settings.tkLabel = String(body.tkLabel || '').trim().slice(0, 20) || 'Takeaway';
        if ('tkParcelFee' in body) db.settings.tkParcelFee = Math.max(0, Math.round(+body.tkParcelFee || 0));
        if ('tkPayFirst' in body) db.settings.tkPayFirst = !!body.tkPayFirst;
        if ('kotMode' in body) db.settings.kotMode = ['off', 'all', 'split'].includes(body.kotMode) ? body.kotMode : 'split';
        if ('kotSend' in body) db.settings.kotSend = body.kotSend === 'full' ? 'full' : 'latest';
        if ('rollSize' in body) db.settings.rollSize = body.rollSize === '80' ? '80' : '57';
        if ('billStyle' in body) db.settings.billStyle = body.billStyle === '2' ? '2' : '1';
        if ('kotStyle' in body) db.settings.kotStyle = body.kotStyle === '2' ? '2' : '1';
        if ('kotMoney' in body) db.settings.kotMoney = !!body.kotMoney;
        if ('addr' in body) db.settings.addr = String(body.addr || '').trim().slice(0, 120);
        if ('phone' in body) db.settings.phone = String(body.phone || '').trim().slice(0, 30);
        if ('openingBalance' in body) { const v = Math.max(-1000000000, Math.min(1000000000, Math.round(+body.openingBalance || 0))); const o = db.settings.openingByMethod || { Cash: 0, bKash: 0, Nagad: 0, Card: 0, Bank: 0 }; o.Cash = v; db.settings.openingByMethod = o; db.settings.openingBalance = core.METHODS.reduce((t, k) => t + (+o[k] || 0), 0); }
        if (body.openingByMethod && typeof body.openingByMethod === 'object') { const o = {}; core.METHODS.forEach(k => { o[k] = Math.max(-1000000000, Math.min(1000000000, Math.round(+body.openingByMethod[k] || 0))); }); db.settings.openingByMethod = o; db.settings.openingBalance = core.METHODS.reduce((t, k) => t + o[k], 0); }
        return { code: 200, body: db.settings };
      });
    }
    /* sample data: both actions exist only until the restaurant goes live, and both take a backup first */
    if (p === '/api/demo' && m === 'POST') {
      if (!['seed', 'clear'].includes(body.op)) return json(res, 400, { error: 'Unknown op' });
      if (!confirmed) return askFirst();
      const live = { code: 403, body: { error: 'This restaurant uses real data. The sample data tools are switched off' } };
      const cur = (await store.read()).settings;
      if (cur.live) return json(res, live.code, live.body);
      if (!nameOk(cur, body.name)) return json(res, 400, { error: 'Type the restaurant name exactly: ' + cur.name });
      return run(db => {
        if (db.settings.live) return live;
        if (body.op === 'seed') {
          const keep = { recoveries: db.recoveries, lastBackupDay: db.lastBackupDay, ...roles.keep(db) }, fresh = core.seed();
          core.migrateMenu(fresh); Object.keys(db).forEach(k => delete db[k]); Object.assign(db, fresh, keep);
          return { code: 200, body: { ok: 1 } };
        }
        core.goLive(db, { staff: !!body.staff });
        return { code: 200, body: { ok: 1 } };
      }, { backup: body.op === 'seed' ? 'demo' : 'golive' });
    }
    /* ---------- recovery: deleted things + backups ---------- */
    if (p === '/api/recovery' && m === 'GET') {
      const db = await store.read(), backups = await store.listBackups();
      const trash = db.trash.map(({ data, ...t }) => ({ ...t, left: Math.max(1, Math.ceil(core.TRASH_DAYS - (Date.now() - t.at) / 86400000)) }));
      if (!me.perms.has('access.recovery')) return json(res, 200, { days: core.TRASH_DAYS, trash: [], backups, recoveries: [] });
      return json(res, 200, { days: core.TRASH_DAYS, trash, backups, recoveries: db.recoveries || [], ...store.status() });
    }
    if (p === '/api/recovery/restore' && m === 'POST') {
      return run(db => { const why = core.restoreTrash(db, String(body.id || '')); return why ? { code: 409, body: { error: why } } : { code: 200, body: { ok: 1 } }; });
    }
    if (p === '/api/backups' && m === 'POST') return reply(store.backupNow(inside, by));
    if ((mt = p.match(/^\/api\/backups\/([\w-]+)$/)) && m === 'GET') {
      const b = await store.readBackup(mt[1]);
      if (url.searchParams.get('download') === '1') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="megapos-${mt[1]}.json"` });
        return res.end(JSON.stringify(roles.strip(b))); // without passwords, sign-ins and devices
      }
      const paid = b.orders.filter(o => o.status === 'paid');
      return json(res, 200, { name: b.settings.name, bills: paid.length, lastBill: paid.reduce((t, o) => Math.max(t, o.paidAt || 0), 0) || null, items: b.menu.length, expenses: b.expenses.length });
    }
    if ((mt = p.match(/^\/api\/backups\/([\w-]+)\/restore$/)) && m === 'POST') {
      if (!confirmed) return askFirst();
      return reply(store.restore(mt[1], db => nameOk(db.settings, body.name) ? null : { code: 400, body: { error: 'Type the restaurant name exactly: ' + db.settings.name } }, inside, by));
    }
    /* ---------- categories (menu + expenses): create | color | move | delete ---------- */
    if (p === '/api/categories' && m === 'POST') {
      if (body.op === 'delete' && !confirmed) return askFirst();
      return run(db => {
        if (!['menu', 'expense'].includes(body.type)) return { code: 400, body: { error: 'type menu|expense' } };
        const type = body.type, list = core.catList(db, type), word = type === 'expense' ? 'expense' : 'item';
        const plural = n => n + ' ' + word + (n === 1 ? '' : 's');
        const color = String(body.color || '').toUpperCase(), okColor = /^#[0-9A-F]{6}$/.test(color);
        if (body.op === 'create') {
          const name = String(body.name || '').replace(/\s+/g, ' ').trim();
          if (!name) return { code: 400, body: { error: 'Category name required' } };
          if (name.length > 30) return { code: 400, body: { error: 'Category name is too long (max 30 characters)' } };
          if (name.toLowerCase() === 'all') return { code: 400, body: { error: '"All" is reserved — choose another name' } };
          if (!okColor) return { code: 400, body: { error: 'Pick a color' } };
          const dup = list.find(c => c[0].toLowerCase() === name.toLowerCase());
          if (dup) return { code: 409, body: { error: 'Category "' + dup[0] + '" already exists' } };
          list.push([name, color]); core.uncLast(list);
          return { code: 200, body: { ok: 1, name, color } };
        }
        const cat = list.find(c => c[0] === body.name);
        if (!cat) return { code: 404, body: { error: 'No category named ' + body.name } };
        if (body.op === 'color') {
          if (!okColor) return { code: 400, body: { error: 'Pick a color' } };
          cat[1] = color;
          return { code: 200, body: { ok: 1, name: cat[0], color } };
        }
        /* before = the category it goes in front of, nothing = the end. Not a whole list, so two people moving things do not undo each other */
        if (body.op === 'move') {
          if (cat[0] === core.UNCATEGORIZED) return { code: 409, body: { error: 'Uncategorized always stays last' } };
          if (!core.catMove(list, cat[0], body.before ? String(body.before) : null)) return { code: 409, body: { error: 'The categories were changed by someone else. Please try again' } };
          return { code: 200, body: { ok: 1, name: cat[0] } };
        }
        if (body.op === 'delete') {
          if (cat[0] === core.UNCATEGORIZED) return { code: 409, body: { error: 'Uncategorized is the fallback category — it cannot be deleted' } };
          if (list.length < 2) return { code: 409, body: { error: 'Keep at least one category' } };
          const name = cat[0], n = core.catUsage(db, type, name).count;
          /* the user confirmed a specific list — if it changed since, make them look again */
          if (+body.count !== n) return { code: 409, body: { error: '"' + name + '" now has ' + plural(n) + ' — please review again' } };
          let moved = 0, deleted = 0;
          const all = type === 'expense' ? db.expenses : db.menu, kept = { type, cat, at: list.indexOf(cat), rows: [], moved: [], to: null };
          if (n && body.mode === 'move') {
            if (body.to === name || !core.catHas(db, type, body.to)) return { code: 400, body: { error: 'Choose a category to move to' } };
            kept.to = body.to; all.forEach(x => { if (x.cat === name) { x.cat = body.to; kept.moved.push(x.id); } });
            moved = n;
          } else if (n && body.mode === 'delete') {
            all.forEach((row, at) => { if (row.cat === name) kept.rows.push({ row, at }); });
            if (type === 'expense') db.expenses = db.expenses.filter(x => x.cat !== name);
            else db.menu = db.menu.filter(x => x.cat !== name);
            deleted = n;
          } else if (n) return { code: 400, body: { error: 'Choose what happens to its ' + plural(n) } };
          list.splice(kept.at, 1);
          core.toTrash(db, 'category', name + (deleted ? ' with ' + plural(deleted) : ''), type === 'expense' ? kept.rows.reduce((t, x) => t + x.row.amount, 0) : 0, kept);
          return { code: 200, body: { ok: 1, moved, deleted } };
        }
        return { code: 400, body: { error: 'Unknown op' } };
      });
    }
    /* ---------- floors & tables management ---------- */
    if (p === '/api/tables' && m === 'POST') {
      return run(db => {
        const floor = String(body.floor || '').trim().slice(0, 30);
        if (!floor) return { code: 400, body: { error: 'Floor name required' } };
        let n = 1; db.tables.forEach(t => { const mm = String(t.name).match(/^(?:T|t)(\d+)$/); if (mm) n = Math.max(n, +mm[1] + 1); });
        const t = { id: core.uid('t_') + n, name: String(body.name || '').trim().slice(0, 20) || ('T' + n), seats: Math.max(1, Math.min(30, Math.round(+body.seats || 4))), floor };
        if (db.tables.find(x => x.name === t.name)) return { code: 409, body: { error: 'A table named ' + t.name + ' already exists' } };
        db.tables.push(t);
        return { code: 200, body: { ok: 1, table: t } };
      });
    }
    if ((mt = p.match(/^\/api\/tables\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const t = db.tables.find(x => x.id === mt[1]);
        if (!t) return { code: 404, body: { error: 'No table' } };
        if (m === 'DELETE') {
          if (BK.busyOrder(db, t.id)) return { code: 409, body: { error: t.name + ' has an open order — close it first' } };
          const bk = BK.usedBy(db, 'T', t.id)[0]; if (bk) return { code: 409, body: { error: `${t.name} is booked by ${bk.name} on ${BK.day(bk.d)}. Move or cancel that booking first` } };
          core.toTrash(db, 'table', t.name + ' · ' + t.floor, 0, { rows: [{ row: t, at: db.tables.indexOf(t) }] });
          db.tables = db.tables.filter(x => x.id !== t.id);
          return { code: 200, body: { ok: 1 } };
        }
        if ('name' in body) { const nm = String(body.name).trim().slice(0, 20); if (!nm) return { code: 400, body: { error: 'Name required' } }; if (db.tables.find(x => x.name === nm && x.id !== t.id)) return { code: 409, body: { error: 'A table named ' + nm + ' already exists' } }; t.name = nm; }
        if ('seats' in body) t.seats = Math.max(1, Math.min(30, Math.round(+body.seats || t.seats)));
        db.orders.forEach(o => { if (o.tableId === t.id && !o.bookingId) o.tableName = t.name; }); BK.renamed(db);
        return { code: 200, body: { ok: 1, table: t } };
      });
    }
    if (p === '/api/floors' && m === 'POST') {
      if (body.op === 'delete' && !confirmed) return askFirst();
      return run(db => {
        const from = String(body.from || '').trim().slice(0, 30);
        const to = String(body.to || '').trim().slice(0, 30);
        const list = [...new Set(db.tables.map(t => t.floor))];
        if (!list.includes(from)) return { code: 404, body: { error: 'No floor named ' + from } };
        if (body.op === 'delete') {
          if (db.tables.some(t => t.floor === from && BK.busyOrder(db, t.id))) return { code: 409, body: { error: 'Floor has tables with open orders' } };
          const bk = [...BK.usedBy(db, 'F', from), ...db.tables.filter(t => t.floor === from).flatMap(t => BK.usedBy(db, 'T', t.id))][0]; if (bk) return { code: 409, body: { error: `${bk.title} is booked by ${bk.name} on ${BK.day(bk.d)}. Move or cancel that booking first` } };
          const rows = db.tables.map((row, at) => ({ row, at })).filter(x => x.row.floor === from);
          core.toTrash(db, 'floor', from + ' with ' + rows.length + ' table' + (rows.length === 1 ? '' : 's'), 0, { rows });
          db.tables = db.tables.filter(t => t.floor !== from);
          return { code: 200, body: { ok: 1 } };
        }
        if (!to || list.includes(to)) return { code: 400, body: { error: to ? 'Floor "' + to + '" already exists' : 'New floor name required' } };
        db.tables.forEach(t => { if (t.floor === from) t.floor = to; }); BK.floorRenamed(db, from, to);
        return { code: 200, body: { ok: 1 } };
      });
    }

    /* ---------- ShiftLoop staff module ---------- */
    const slDb = async () => { const db = await store.read(); core.slEnsurePayroll(db, core.monthKey()); return db; };
    const todayStr = () => core.dayKey();

    if (p === '/api/staff/dashboard' && m === 'GET') {
      const db = await slDb();
      const period = /^\d{4}-\d{2}$/.test(url.searchParams.get('period') || '') ? url.searchParams.get('period') : core.monthKey();
      const day = todayStr();
      const emps = db.slEmployees.filter(e => e.status === 'active');
      const rows = db.slPayroll.filter(r => r.period === period);
      const tot = f => rows.reduce((t, r) => t + (r[f] || 0), 0);
      const attToday = db.slAttendance.filter(a => a.workDate === day);
      const leave = db.slLeave.filter(l => l.status === 'Pending').length;
      const onTime = attToday.filter(a => a.status === 'Present').length;
      const lateE = attToday.filter(a => a.status === 'Late').length;
      const earlyE = attToday.filter(a => a.status === 'Early Leave').length;
      const offCount = emps.length - onTime - lateE - earlyE;
      const punches = emps.map(e => { const a = attToday.find(x => x.employeeId === e.id);
        return { id: e.id, name: e.fullName, role: e.roleTitle, dept: e.department,
          in: a ? a.clockIn : null, out: a ? a.clockOut : null, status: a ? a.status : null }; });
      const trend = []; const trendBonus = [];
      for (let b = 5; b >= 0; b--) { const [y, mm] = period.split('-').map(Number);
        const dt = new Date(y, mm - 1 - b, 1); const per = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        const rr = db.slPayroll.filter(r => r.period === per);
        trend.push(Math.round(rr.reduce((t, r) => t + r.basePay, 0)));
        trendBonus.push(Math.round(rr.reduce((t, r) => t + (r.bonusTotal || 0) + (r.tipsTotal || 0) + (r.otPay || 0), 0))); }
      return answer(200, { period, totalStaff: emps.length, activeCount: emps.length,
        clockedIn: attToday.filter(a => a.clockIn && !a.clockOut).length,
        netPayroll: rows.reduce((t, r) => t + r.netPay, 0),
        base: tot('basePay'), bonusOT: tot('bonusTotal') + tot('tipsTotal') + tot('otPay'),
        deductions: tot('penaltyTotal') + tot('advanceTotal') + tot('unpaidDed'),
        att: { onTime, late: lateE, early: earlyE, off: Math.max(0, offCount) }, pendingLeave: leave,
        trend, trendBonus, punches, depts: ['Kitchen', 'Service', 'Delivery'].map(d => ({ dept: d, n: emps.filter(e => e.department === d).length,
          base: rows.filter(r => { const e = db.slEmployees.find(x => x.id === r.employeeId); return e && e.department === d; }).reduce((t, r) => t + r.netPay, 0) })) });
    }

    if (p === '/api/staff/schedule' && m === 'GET') {
      const db = await slDb();
      const week = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('week') || '') ? url.searchParams.get('week') : core.dayKey();
      const d0 = new Date(week + 'T12:00:00Z'); const dow = (d0.getUTCDay() + 6) % 7;
      const mon = new Date(d0.getTime() - dow * 86400000);
      const days = Array.from({ length: 7 }, (_, i) => new Date(mon.getTime() + i * 86400000).toISOString().slice(0, 10));
      const shifts = db.slShifts.filter(x => days.includes(x.date));
      return json(res, 200, { weekStart: days[0], days, shifts });
    }

    if (p === '/api/staff/schedule/cell' && m === 'POST') {
      return run(db => {
        const { employeeId, date, preset, start, end, breakMin, label } = body;
        if (!db.slEmployees.find(e => e.id === employeeId)) return { code: 404, body: { error: 'No employee' } };
        let sh = db.slShifts.find(x => x.employeeId === employeeId && x.date === date);
        if (preset) { const pr = db.slPresets.find(x => x.id === preset); if (!pr) return { code: 400, body: { error: 'No preset' } };
          if (!sh) { sh = { id: core.uid('sh_'), employeeId, date }; db.slShifts.push(sh); }
          Object.assign(sh, { preset: pr.id, start: pr.start, end: pr.end, breakMin: pr.breakMin, label: null, hours: core.calcShiftHours(pr.start, pr.end, pr.breakMin) });
        } else {
          if (!start || !end) return { code: 400, body: { error: 'Start & end required' } };
          if (!sh) { sh = { id: core.uid('sh_'), employeeId, date }; db.slShifts.push(sh); }
          Object.assign(sh, { preset: null, start, end, breakMin: Math.max(0, Math.round(+breakMin || 0)), label: label || null,
            hours: core.calcShiftHours(start, end, Math.max(0, Math.round(+breakMin || 0))) });
        }
        core.slAudit(db, 'schedule', `Shift updated: ${date}`);
        return { code: 200, body: sh };
      });
    }

    if (p === '/api/staff/schedule/copy-week' && m === 'POST') {
      return run(db => {
        const week = body.weekStart;
        const d0 = new Date(week + 'T12:00:00Z'); const dow = (d0.getUTCDay() + 6) % 7;
        const mon = new Date(d0.getTime() - dow * 86400000);
        const prev = Array.from({ length: 7 }, (_, i) => new Date(mon.getTime() - (7 - i) * 86400000).toISOString().slice(0, 10));
        const days = Array.from({ length: 7 }, (_, i) => new Date(mon.getTime() + i * 86400000).toISOString().slice(0, 10));
        const src = db.slShifts.filter(x => prev.includes(x.date));
        if (!src.length) return { code: 400, body: { error: 'Last week has no shifts to copy, so nothing was changed' } };
        db.slShifts = db.slShifts.filter(x => !days.includes(x.date));
        src.forEach(x => db.slShifts.push({ ...x, id: core.uid('sh_'), date: days[prev.indexOf(x.date)] }));
        core.slAudit(db, 'schedule', `Roster copied from ${prev[0]} to ${days[0]}`);
        return { code: 200, body: { ok: 1, copied: src.length } };
      });
    }

    if (p === '/api/staff/presets' && (m === 'GET' || m === 'PUT')) {
      if (m === 'GET') { const db = await slDb(); return json(res, 200, db.slPresets); }
      return run(db => {
        if (!Array.isArray(body.presets)) return { code: 400, body: { error: 'presets[] required' } };
        body.presets.forEach(np => { const pr = db.slPresets.find(x => x.id === np.id); if (!pr) return;
          pr.start = np.start || null; pr.end = np.end || null; pr.breakMin = Math.max(0, Math.round(+np.breakMin || 0)); });
        db.slShifts.filter(x => x.preset).forEach(x => { const pr = db.slPresets.find(p => p.id === x.preset);
          x.start = pr.start; x.end = pr.end; x.breakMin = pr.breakMin; x.hours = core.calcShiftHours(pr.start, pr.end, pr.breakMin); });
        core.slAudit(db, 'presets', 'Shift presets updated');
        return { code: 200, body: db.slPresets };
      });
    }

    if (p === '/api/staff/attendance' && m === 'GET') {
      const db = await slDb();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : todayStr();
      const day = todayStr();
      const rows = db.slEmployees.filter(e => e.status === 'active').map(e => {
        const sh = db.slShifts.find(x => x.employeeId === e.id && x.date === date) || null;
        const lv = db.slLeave.find(l => l.employeeId === e.id && l.status === 'Approved' && date >= l.fromDate && date <= l.toDate);
        let log = db.slAttendance.find(a => a.employeeId === e.id && a.workDate === date) || null;
        let display = log ? log.status : lv ? 'On Leave' : (date < day ? 'Absent' : (sh && sh.preset === 'off' ? 'Off' : '—'));
        if (log) log = { ...log };
        return { employee: { id: e.id, name: e.fullName, role: e.roleTitle, dept: e.department },
          shift: sh, log, status: display };
      });
      const c = {}; rows.forEach(r => c[r.status] = (c[r.status] || 0) + 1);
      return json(res, 200, { date, rows, counts: c });
    }

    if (p === '/api/staff/attendance/punch' && m === 'POST') {
      return run(db => {
        const { employeeId, date, type } = body;
        const d = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : todayStr();
        const e = db.slEmployees.find(x => x.id === employeeId);
        if (!e) return { code: 404, body: { error: 'No employee' } };
        const sh = db.slShifts.find(x => x.employeeId === employeeId && x.date === d);
        let log = db.slAttendance.find(a => a.employeeId === employeeId && a.workDate === d);
        const nowDhaka = new Intl.DateTimeFormat('en-GB', { timeZone: core.TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
        const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
        if (type === 'in') {
          if (log && log.clockIn) return { code: 400, body: { error: 'Already clocked in' } };
          if (!log) { log = { id: core.uid('al_'), employeeId, workDate: d, schedStart: sh ? sh.start : null, schedEnd: sh ? sh.end : null, breakMin: sh ? sh.breakMin : 0, minutesLate: 0, minutesEarly: 0, note: null, isManualEdit: false }; db.slAttendance.push(log); }
          log.clockIn = nowDhaka;
          const sched = sh && sh.start ? toMin(sh.start) : null;
          if (sched != null) {
            const [h, m] = nowDhaka.split(':').map(Number); const cur = h * 60 + m;
            log.minutesLate = Math.max(0, cur - sched);
            if (log.minutesLate > db.slRules.graceMinutes) { log.status = 'Late';
              const per = d.slice(0, 7); core.slEnsurePayroll(db, per);
              const rec = db.slPayroll.find(r => r.employeeId === employeeId && r.period === per);
              if (rec) { db.slAdjustments.push({ id: core.uid('pa_'), payrollId: rec.id, category: 'penalty', amount: db.slRules.latePenaltyAmount, note: `Late arrival ${d} (+${log.minutesLate}m)`, at: Date.now() }); core.slRecalcPayroll(db, rec); }
              core.slAudit(db, 'attendance', `${e.fullName} clocked in LATE ${log.minutesLate}m on ${d} — penalty ${db.slRules.latePenaltyAmount}৳`);
            } else { log.status = 'Present'; core.slAudit(db, 'attendance', `${e.fullName} clocked in on time (${d})`); }
          } else { log.status = 'Present'; }
          return { code: 200, body: log };
        }
        if (type === 'out') {
          if (!log || !log.clockIn) return { code: 400, body: { error: 'Not clocked in yet' } };
          if (log.clockOut) return { code: 400, body: { error: 'Already clocked out' } };
          log.clockOut = nowDhaka;
          const sched = sh && sh.end ? toMin(sh.end) : null;
          if (sched != null) {
            const [h, m] = nowDhaka.split(':').map(Number); const cur = h * 60 + m;
            log.minutesEarly = Math.max(0, sched - cur);
            if (log.minutesEarly > 15) { log.status = 'Early Leave';
              const per = d.slice(0, 7); core.slEnsurePayroll(db, per);
              const rec = db.slPayroll.find(r => r.employeeId === employeeId && r.period === per);
              if (rec) { db.slAdjustments.push({ id: core.uid('pa_'), payrollId: rec.id, category: 'penalty', amount: db.slRules.earlyPenaltyAmount, note: `Early leave ${d} (${log.minutesEarly}m early)`, at: Date.now() }); core.slRecalcPayroll(db, rec); }
              core.slAudit(db, 'attendance', `${e.fullName} left EARLY ${log.minutesEarly}m on ${d} — penalty ${db.slRules.earlyPenaltyAmount}৳`);
            } else { if (log.status !== 'Late') log.status = 'Present'; log.note = log.note || 'Shift completed'; }
          }
          return { code: 200, body: log };
        }
        return { code: 400, body: { error: 'type in|out' } };
      });
    }

    if ((mt = p.match(/^\/api\/staff\/attendance\/([\w-]+)$/)) && m === 'PATCH') {
      return run(db => {
        const log = db.slAttendance.find(a => a.id === mt[1]);
        if (!log) return { code: 404, body: { error: 'No log' } };
        if (!body.note || !String(body.note).trim()) return { code: 400, body: { error: 'Audit note required' } };
        ['clockIn', 'clockOut'].forEach(k => { if (k in body) log[k] = /^\d{2}:\d{2}$/.test(body[k] || '') ? body[k] : (body[k] === '' ? null : log[k]); });
        if ('breakMin' in body) log.breakMin = Math.max(0, Math.round(+body.breakMin || 0));
        if (body.status && ['Present', 'Late', 'Early Leave', 'Absent', 'On Leave'].includes(body.status)) log.status = body.status;
        log.isManualEdit = true;
        const e = db.slEmployees.find(x => x.id === log.employeeId);
        core.slAudit(db, 'attendance', `Punch fix for ${e ? e.fullName : log.employeeId} on ${log.workDate}: ${body.note}`);
        return { code: 200, body: log };
      });
    }

    if (p === '/api/staff/leave' && m === 'GET') {
      const db = await slDb();
      return json(res, 200, { rows: db.slLeave });
    }
    if (p === '/api/staff/leave' && m === 'POST') {
      return run(db => {
        const e = db.slEmployees.find(x => x.id === body.employeeId);
        if (!e) return { code: 404, body: { error: 'No employee' } };
        if (!['Paid Leave', 'Sick Leave', 'Early Leave', 'Unpaid Leave'].includes(body.leaveType)) return { code: 400, body: { error: 'Bad type' } };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body.fromDate || '')) return { code: 400, body: { error: 'From date required' } };
        const days = Math.max(0.25, Math.min(60, +body.days || 1));
        const lv = { id: core.uid('lv_'), employeeId: e.id, leaveType: body.leaveType, fromDate: body.fromDate,
          toDate: body.toDate || body.fromDate, days, isPaid: body.leaveType === 'Paid Leave' || body.leaveType === 'Sick Leave' ? body.isPaid !== false : false,
          reason: String(body.reason || '').slice(0, 200), status: 'Pending', decidedAt: null };
        db.slLeave.unshift(lv);
        core.slAudit(db, 'leave', `${e.fullName} requested ${lv.leaveType} (${lv.days}d) from ${lv.fromDate}`);
        return { code: 200, body: lv };
      });
    }
    if ((mt = p.match(/^\/api\/staff\/leave\/([\w-]+)\/decide$/)) && m === 'PATCH') {
      return run(db => {
        const lv = db.slLeave.find(x => x.id === mt[1]);
        if (!lv) return { code: 404, body: { error: 'No request' } };
        if (lv.status !== 'Pending') return { code: 400, body: { error: 'Already decided' } };
        lv.status = body.decision === 'Approved' ? 'Approved' : 'Rejected';
        lv.decidedAt = Date.now();
        const e = db.slEmployees.find(x => x.id === lv.employeeId);
        if (lv.status === 'Approved') { const per = lv.fromDate.slice(0, 7); core.slEnsurePayroll(db, per);
          const rec = db.slPayroll.find(r => r.employeeId === lv.employeeId && r.period === per);
          if (rec) core.slRecalcPayroll(db, rec); }
        core.slAudit(db, 'leave', `${lv.status}: ${e ? e.fullName : ''} ${lv.leaveType} (${lv.days}d)`);
        return { code: 200, body: lv };
      });
    }

    if (p === '/api/staff/payroll' && m === 'GET') {
      const period = /^\d{4}-\d{2}$/.test(url.searchParams.get('period') || '') ? url.searchParams.get('period') : core.monthKey();
      /* materialize the payslips so the ids we hand out are real records the pay/adjustment routes can find */
      const db = await store.mutate(d => { core.slEnsurePayroll(d, period); return null; }, { action: 'payroll view' }).then(r => r.db);
      const rows = db.slPayroll.filter(r => r.period === period).map(r => {
        const e = db.slEmployees.find(x => x.id === r.employeeId);
        return { ...r, employee: e ? { id: e.id, name: e.fullName, callName: e.callName || String(e.fullName || '').split(' ')[0], role: e.roleTitle, dept: e.department, hourlyRate: e.hourlyRate } : null,
          adjustments: db.slAdjustments.filter(a => a.payrollId === r.id) };
      }).filter(r => r.employee).sort((a, b) => a.employee.name.localeCompare(b.employee.name));
      return json(res, 200, { period, rows });
    }

    if ((mt = p.match(/^\/api\/staff\/payroll\/([\w-]+)\/adjustment$/)) && m === 'POST') {
      return run(db => {
        const rec = db.slPayroll.find(x => x.id === mt[1]);
        if (!rec) return { code: 404, body: { error: 'No payroll record' } };
        if (rec.status === 'Paid') return { code: 400, body: { error: 'Already paid — undo payment first' } };
        if (!['bonus', 'tip', 'penalty', 'advance'].includes(body.category)) return { code: 400, body: { error: 'Bad category' } };
        const amount = Math.round(+body.amount || 0);
        if (body.category !== 'penalty' && body.category !== 'advance' && amount < 0) return { code: 400, body: { error: 'Bad amount' } };
        if (!body.note || !String(body.note).trim()) return { code: 400, body: { error: 'Reason note required' } };
        db.slAdjustments.push({ id: core.uid('pa_'), payrollId: rec.id, category: body.category, amount, note: String(body.note).slice(0, 160), at: Date.now() });
        if ('otHours' in body) rec.otHours = Math.max(0, Math.round(+body.otHours * 100) / 100);
        core.slRecalcPayroll(db, rec);
        const e = db.slEmployees.find(x => x.id === rec.employeeId);
        core.slAudit(db, 'payroll', `${body.category} ${amount}৳ for ${e ? e.fullName : ''} (${rec.period}): ${body.note}`);
        return { code: 200, body: rec };
      });
    }

    if ((mt = p.match(/^\/api\/staff\/payroll\/([\w-]+)\/pay$/)) && m === 'POST') {
      return run(db => {
        const rec = db.slPayroll.find(x => x.id === mt[1]);
        if (!rec) return { code: 404, body: { error: 'No payroll record' } };
        rec.status = 'Paid'; rec.paymentMethod = ['cash', 'bank', 'mobile_wallet'].includes(body.method) ? body.method : 'cash';
        rec.paidAt = Date.now();
        const e = db.slEmployees.find(x => x.id === rec.employeeId);
        core.slAudit(db, 'payroll', `PAID ${rec.netPay}৳ to ${e ? e.fullName : ''} for ${rec.period} (${rec.paymentMethod})`);
        return { code: 200, body: rec };
      });
    }

    if (p === '/api/staff/payroll/batch-pay' && m === 'POST') {
      return run(db => {
        const period = /^\d{4}-\d{2}$/.test(body.period || '') ? body.period : core.monthKey();
        core.slEnsurePayroll(db, period);
        const rows = db.slPayroll.filter(r => r.period === period && r.status !== 'Paid');
        rows.forEach(r => { r.status = 'Paid'; r.paymentMethod = ['cash', 'bank', 'mobile_wallet'].includes(body.method) ? body.method : 'cash'; r.paidAt = Date.now(); });
        core.slAudit(db, 'payroll', `Batch paid ${rows.length} payslips for ${period}`);
        return { code: 200, body: { ok: 1, paid: rows.length } };
      });
    }

    if (p === '/api/staff/rules' && (m === 'GET' || m === 'PUT')) {
      if (m === 'GET') { const db = await slDb(); return answer(200, db.slRules); }
      return run(db => {
        ['graceMinutes', 'weeklyHoursCap', 'latePenaltyAmount', 'earlyPenaltyAmount'].forEach(k => { if (k in body) db.slRules[k] = Math.max(0, Math.round(+body[k] || 0)); });
        ['overtimeMultiplier', 'absenceDeductionMultiplier'].forEach(k => { if (k in body) db.slRules[k] = Math.max(0, +body[k] || 1); });
        core.slAudit(db, 'rules', 'Attendance & payroll rules updated');
        return { code: 200, body: db.slRules };
      });
    }

    if (p === '/api/staff/employees' && m === 'POST') {
      return run(db => {
        const e = { id: core.uid('e_'), fullName: String(body.fullName || '').trim().slice(0, 80), callName: String(body.callName || '').trim().slice(0, 30) || String(body.fullName || '').trim().split(' ')[0] || '', roleTitle: String(body.roleTitle || '').trim().slice(0, 60),
          department: ['Kitchen', 'Service', 'Delivery'].includes(body.department) ? body.department : 'Service',
          payType: 'monthly', baseRate: Math.max(0, Math.round(+body.baseRate || 0)),
          hourlyRate: Math.max(0, Math.round(+body.hourlyRate || 0)) || Math.max(30, Math.round(Math.max(0, Math.round(+body.baseRate || 0)) / 208)),
          phone: String(body.phone || '').trim().slice(0, 30), joinDate: body.joinDate || core.dayKey(),
          paidLeaveAnnual: Math.max(0, Math.round(+body.paidLeaveAnnual ?? 12)), sickLeaveAnnual: Math.max(0, Math.round(+body.sickLeaveAnnual ?? 6)), status: 'active' };
        if (!e.fullName) return { code: 400, body: { error: 'Name required' } };
        db.slEmployees.push(e);
        core.slAudit(db, 'staff', `Employee added: ${e.fullName} (${e.roleTitle}, ${e.department})`);
        return { code: 200, body: e };
      });
    }
    if ((mt = p.match(/^\/api\/staff\/employees\/([\w-]+)$/)) && m === 'PATCH') {
      return run(db => {
        const e = db.slEmployees.find(x => x.id === mt[1]);
        if (!e) return { code: 404, body: { error: 'No employee' } };
        ['fullName', 'roleTitle', 'phone'].forEach(k => { if (k in body) e[k] = String(body[k]).trim().slice(0, 80); });
        if ('callName' in body) e.callName = String(body.callName || '').trim().slice(0, 30);
        if ('department' in body && ['Kitchen', 'Service', 'Delivery'].includes(body.department)) e.department = body.department;
        if ('baseRate' in body) e.baseRate = Math.max(0, Math.round(+body.baseRate || 0));
        if ('hourlyRate' in body) e.hourlyRate = Math.max(0, Math.round(+body.hourlyRate || 0));
        if ('joinDate' in body && body.joinDate) e.joinDate = body.joinDate;
        if ('status' in body) e.status = body.status === 'inactive' ? 'inactive' : 'active';
        core.slAudit(db, 'staff', `Employee updated: ${e.fullName} (${e.status})`);
        return { code: 200, body: e };
      });
    }

    if (p === '/api/orders' && m === 'POST') {
      const guests = Math.max(1, Math.min(20, +body.guests || 2));
      let tableId = body.tableId || null;
      return run(db => {
        if (tableId && BK.busyOrder(db, tableId)) return { code: 409, body: { error: 'Table busy' } };
        const kept = tableId && RL.lockedBy(db, tableId); if (kept) return { code: 409, body: { error: `This table is kept for the booking of ${kept.name}. Locks can be switched off in Settings, Bookings`, booking: kept.id } };
        const tk = !tableId;
        const wname = String(body.waiter || '').trim().slice(0, 40);
        const t0 = tableId ? db.tables.find(t => t.id === tableId) : null;
        const o = { id: core.uid('o_'), no: db.settings.seq++, tableId, tableName: t0 ? t0.name : null, takeaway: tk, orderType: tk ? 'takeaway' : 'dine',
          guests: tk ? 1 : guests, token: tk ? 'T-' + (++db.settings.tkSeq) : null,
          waiter: wname, // optional — blank = no waiter yet (Handled-by box stays for later assignment)
          waiters: Array.isArray(body.waiters) ? [...new Set(body.waiters.map(w => String(w).trim().slice(0, 40)).filter(Boolean))].slice(0, 6) : [],
          customerName: tk ? String(body.customerName || '').trim().slice(0, 60) || null : null,
          customerPhone: tk ? String(body.customerPhone || '').trim().slice(0, 24) || null : null,
          pickupAt: tk && +body.pickupAt > 0 ? +body.pickupAt : null,
          parcelFlat: tk ? Math.max(0, Math.round(+db.settings.tkParcelFee || 0)) : 0,
          items: [], status: 'open',
          createdAt: Date.now(), sentAt: null, readyAt: null, paidAt: null, method: null, served: false,
          paidEarly: false, earlyPayAt: null, collectedAt: null, collectedBy: null, sub: 0, vat: 0, total: 0 };
        Object.assign(o, core.totals(o, db.settings));
        if (!o.waiter && o.waiters.length) o.waiter = o.waiters.shift(); // chips invariant on create too
        db.orders.push(o);
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        if (m === 'PATCH') {
          if (o.status === 'paid' && ['discType', 'discVal', 'guests'].some(k => k in body)) return paidAlready(o);
          if (o.paidEarly && ['discType', 'discVal'].some(k => k in body)) return paidAlready(o);
          const was = [o.discType || null, +o.discVal || 0], cap = asked.me.cap;
          if ('guests' in body) { o.guests = Math.max(1, Math.min(o.bookingId ? 2000 : 20, +body.guests || 1)); const b = o.bookingId && db.bookings.find(x => x.id === o.bookingId); if (b) b.guests = o.guests; }
          if ('discType' in body) o.discType = ['pct', 'amt'].includes(body.discType) ? body.discType : null;
          if ('discVal' in body) o.discVal = Math.max(0, Math.round(+body.discVal || 0));
          if (o.discType == null) o.discVal = 0;
          if (was[0] !== (o.discType || null) || was[1] !== (+o.discVal || 0)) {
            if (access.overCap(o, o.discType, o.discVal, cap)) o.discVal = 0; // ৳50 became 50%: more than this person may give
            if (cap < 100 && o.discVal) o.discCap = cap; else delete o.discCap;
          }
          if ('discCoupon' in body) {
            const code = String(body.discCoupon || '').toUpperCase();
            if (code) { const ch = o.bookingId ? 'Booking food' : o.takeaway ? 'Takeaway' : 'Table'; const r = core.couponCheck(db, code, { sub: o.sub, channel: ch, phone: o.customerPhone }); if (r.error) return { code: 400, body: { error: r.error } }; o.discCoupon = code; o.discType = r.cp.type; o.discVal = r.cp.val; o.discMax = r.cp.max || null; if (cap < 100 && access.overCap(o, o.discType, o.discVal, cap)) return { code: 403, body: { error: `The largest discount for your role is ${cap}%` } }; }
            else { delete o.discCoupon; delete o.discMax; }
          }
          if ('discMax' in body && !('discCoupon' in body)) { if (body.discMax == null) delete o.discMax; else o.discMax = Math.max(0, Math.round(+body.discMax || 0)); }
          if ('discRef' in body) o.discRef = String(body.discRef || '').trim().slice(0, 60);
          if (o.discType) o.discBy = asked.me.name;
          if ('waiter' in body) o.waiter = String(body.waiter || '').trim().slice(0, 40); // '' clears — all-chips model
          if ('waiters' in body && Array.isArray(body.waiters)) o.waiters = [...new Set(body.waiters.map(w => String(w).trim().slice(0, 40)).filter(Boolean))].slice(0, 6);
          /* chips invariant: a waiter-less order promotes its first additional waiter */
          if (!o.waiter && o.waiters.length) o.waiter = o.waiters.shift();
          if (o.takeaway && o.status !== 'paid' && !o.paidEarly) {
            if ('customerName' in body) o.customerName = String(body.customerName || '').trim().slice(0, 60) || null;
            if ('customerPhone' in body) o.customerPhone = String(body.customerPhone || '').trim().slice(0, 24) || null;
            if ('pickupAt' in body) o.pickupAt = +body.pickupAt > 0 ? +body.pickupAt : null;
            if ('parcelFlat' in body) o.parcelFlat = Math.max(0, Math.round(+body.parcelFlat || 0));
          }
          if (o.status !== 'paid' && !o.paidEarly) {
            Object.assign(o, core.totals(o, db.settings)); // a paid bill keeps its amounts, also after a VAT change
            /* the role limit counts the food and space discounts together */
            if (cap < 100 && (o.disc + (o.sdisc || 0)) > Math.round(((o.sub || 0) + (o.rentDue || 0) + (o.extra || 0)) * cap / 100)) { o.discType = null; o.discVal = 0; delete o.discCoupon; delete o.discMax; delete o.discCap; Object.assign(o, core.totals(o, db.settings)); }
          }
          return { code: 200, body: o };
        }
        if (o.bookingId && o.status !== 'paid') return { code: 409, body: { error: 'This order belongs to a booking. Open the booking to cancel it', booking: o.bookingId } };
        if (o.items.some(i => i.sentAt) && url.searchParams.get('force') !== '1')
          return { code: 400, body: { error: 'Items already sent to kitchen' } };
        dropOrder(db, o);
        return { code: 200, body: { ok: 1 } };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items$/)) && m === 'POST') {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        if (o.status === 'paid' || o.paidEarly) return paidAlready(o, '. Start a new order for extra items');
        const mi = db.menu.find(x => x.id === body.menuId);
        if (!mi) return { code: 404, body: { error: 'No menu item' } };
        const sel = core.validateSel(mi, body.sel);
        if (sel === null) return { code: 400, body: { error: 'Choose an option for ' + mi.name } };
        const same = a => JSON.stringify(a || []);
        const ex = o.items.find(i => i.menuId === mi.id && !i.sentAt && (i.note || null) === (body.note || null) && same(i.sel) === same(sel));
        if (ex) ex.qty += Math.max(1, +body.qty || 1);
        else o.items.push(core.mkItem(mi, Math.max(1, +body.qty || 1), body.note || null, null, sel));
        Object.assign(o, core.totals(o, db.settings));
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        const it = o && o.items.find(i => i.id === mt[2]);
        if (!it) return { code: 404, body: { error: 'No item' } };
        if (o.status === 'paid' || o.paidEarly) return paidAlready(o);
        const gone = m === 'DELETE' || ('qty' in body && !(+body.qty > 0));
        if (gone && !confirmed) return ASK_FIRST;
        if (it.sentAt && o.status !== 'bill') return { code: 400, body: { error: 'Item already sent — void it from the bill review' } };
        if (gone) {
          if (o.items.length === 1 && o.status === 'open' && !o.bookingId) { dropOrder(db, o); return { code: 200, body: { removed: 1 } }; } // nothing left: the order closes
          core.toTrash(db, 'line', it.name + ' × ' + it.qty + ' · ' + core.orderLabel(o), core.lineAmount(it), { orderId: o.id, row: it, at: o.items.indexOf(it) });
          o.items = o.items.filter(i => i.id !== it.id);
        } else {
          if ('qty' in body) it.qty = Math.min(999, Math.max(1, Math.round(+body.qty)));
          if ('note' in body) it.note = body.note || null;
          if ('sel' in body) { const mi = db.menu.find(x => x.id === it.menuId); const sel = core.validateSel(mi || {}, body.sel); if (sel) it.sel = sel; }
        }
        Object.assign(o, core.totals(o, db.settings));
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/(send|ready|bill|served|pay|payfirst|collect|barista)$/)) && m === 'POST') {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        const act = mt[2], settled = o.status === 'paid' || o.paidEarly, bk = o.bookingId && db.bookings.find(x => x.id === o.bookingId);
        /* a closed bill stays closed: another tablet may still show it as open */
        if (o.status === 'paid' && act !== 'barista') return paidAlready(o);
        if (act === 'pay' && o.paidEarly) return paidAlready(o, '. Use Collect & close');
        if (bk && body.auto && !RL.due(bk)) return { code: 409, body: { error: 'This was already sent', auto: 1 } }; // every tablet looks when a booking is due; the first one sends it
        if (bk && o.waiting && act === 'pay') return { code: 409, body: { error: 'The guests are not here yet. Take an advance instead' } };
        if (bk && act !== 'served' && act !== 'barista' && act !== 'ready') BK.number(db, o);
        if (act === 'send') {
          const pend = o.items.filter(i => !i.sentAt); if (bk) bk.auto = false;
          if (!pend.length) return { code: 400, body: { error: 'Nothing new to send' } };
          const t = Date.now();
          markSent(o, pend, t);
          if (o.status !== 'paid') o.status = 'cooking';
        } else if (act === 'ready') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.status = 'ready'; o.readyAt = Date.now();
          o.items.forEach(i => { if (i.sentAt && i.kstatus === 'cooking') i.kstatus = 'cooked'; });
        } else if (act === 'bill') {
          if (!o.items.some(i => i.sentAt) && !bk) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.status = 'bill';
        } else if (act === 'served') {
          o.status = 'served'; o.served = true; o.servedAt = Date.now();
          o.items.forEach(i => { if (i.sentAt && i.kstatus === 'cooked') i.kstatus = 'served'; });
          if (o.takeaway && !o.collectedAt) { o.collectedAt = Date.now(); o.collectedBy = o.waiter; }
        } else if (act === 'barista') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          /* cafe board is a separate entity from kitchen: done = drinks ready, served = drinks handed over (order status untouched) */
          if (body && body.serve) { if (!o.baristaDoneAt) o.baristaDoneAt = Date.now(); o.baristaServedAt = Date.now(); o.items.forEach(i => { if (i.sentAt && i.cstatus === 'cooked') i.cstatus = 'served'; }); }
          else { if (!o.baristaDoneAt) o.baristaDoneAt = Date.now(); o.items.forEach(i => { if (i.sentAt && i.cstatus === 'cooking') i.cstatus = 'cooked'; }); }
        } else if (act === 'collect') {
          if (!o.takeaway) return { code: 400, body: { error: 'Collect is for takeaway orders' } };
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.items.forEach(i => { if (i.sentAt) { if (i.kstatus === 'cooking' || i.kstatus === 'cooked') i.kstatus = 'served'; if (i.cstatus === 'cooking' || i.cstatus === 'cooked') i.cstatus = 'served'; } });
          if (o.paidEarly) { o.status = 'paid'; o.paidAt = o.earlyPayAt || Date.now(); }
          else { o.status = 'served'; o.served = true; o.servedAt = Date.now(); }
          o.collectedAt = Date.now(); o.collectedBy = o.waiter;
        } else if (act === 'payfirst') {
          if (!o.takeaway) return { code: 400, body: { error: 'Pay-first is for takeaway orders' } };
          if (!o.items.length) return { code: 400, body: { error: 'No items' } };
          if (o.paidEarly) return paidAlready(o);
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          const t = Date.now();
          const pending = o.items.filter(i => !i.sentAt);
          if (pending.length) markSent(o, pending, t);
          if (o.status === 'open' || o.status === 'bill') o.status = 'cooking';
          o.paidEarly = true; o.earlyPayAt = t; o.takenBy = asked.me.name;
          Object.assign(o, core.totals(o, db.settings));
          o.paidAmt = Math.max(0, Math.round(+body.paid || 0)) || o.total;
          o.change = Math.max(0, o.paidAmt - o.total);
        }
        else if (act === 'pay') {
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          o.status = 'paid'; o.paidAt = Date.now(); o.served = true; o.takenBy = asked.me.name;
          const pending = o.items.filter(i => !i.sentAt);
          if (pending.length) markSent(o, pending, o.paidAt);
          Object.assign(o, core.totals(o, db.settings));
          const left = o.total - (o.adv || 0); // the advance was already paid; below zero = given back to the guest
          o.paidAmt = Math.max(0, Math.round(+body.paid || 0)) || Math.max(0, left);
          o.change = Math.max(0, o.paidAmt - left);
          if (bk) BK.paid(db, o);
          if (o.takeaway && !o.collectedAt) { o.collectedAt = o.paidAt; o.collectedBy = o.waiter; }
        }
        if (!settled) Object.assign(o, core.totals(o, db.settings));
        return { code: 200, body: o };
      });
    }
    return json(res, 404, { error: 'Unknown API' });
  }
}

module.exports = { handle };
