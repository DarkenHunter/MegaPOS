/* MegaPOS — API request handler (shared by local server.js and Vercel api/index.js) */
const core = require('./core');
const store = require('./store');

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(d ? JSON.parse(d) : {}); } catch { r({}); } }); });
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

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, m = req.method;
  if (!p.startsWith('/api/')) return json(res, 404, { error: 'Not API' });
  if (ON_VERCEL && !process.env.DATABASE_URL) {
    return json(res, 503, { error: 'MegaPOS cloud storage is not connected yet. In the Vercel dashboard open Storage → Create Database → Postgres, then redeploy. (Data needs a database on serverless hosting.)' });
  }
  try {
    const body = m === 'POST' || m === 'PATCH' || m === 'PUT' ? await readBody(req) : {};

    /* ---------- read-only endpoints ---------- */
    if (p === '/api/state' && m === 'GET') {
      const db = await store.read();
      return json(res, 200, { ...core.state(db), meta: { cloud: store.CLOUD } });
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
      let from = url.searchParams.get('from'), to = url.searchParams.get('to');
      if (from && to) {
        if (from > to) [from, to] = [to, from];
        const rows = db.expenses.filter(e => e.date >= from && e.date <= to).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
        const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
        rows.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
        return json(res, 200, { month: from.slice(0, 7), custom: true, rows, byCat, total: rows.reduce((s, e) => s + e.amount, 0), salesNet: 0, comingUp: db.recurring.map(r => ({ ...r, due: `${r.dom > +core.dayKey().slice(8) ? core.monthKey() : core.nextMonth(core.monthKey())}-${String(r.dom).padStart(2, '0')}` })) });
      }
      const yk = url.searchParams.get('year');
      if (yk) {
        const rows = db.expenses.filter(e => e.date.startsWith(yk)).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
        const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
        rows.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
        return json(res, 200, { month: yk + '-01', year: yk, rows, byCat, total: rows.reduce((s, e) => s + e.amount, 0), salesNet: 0, comingUp: db.recurring.map(r => ({ ...r, due: `${r.dom > +core.dayKey().slice(8) ? core.monthKey() : core.nextMonth(core.monthKey())}-${String(r.dom).padStart(2, '0')}` })) });
      }
      const mk = url.searchParams.get('month') || core.monthKey();
      const rows = db.expenses.filter(e => e.date.startsWith(mk)).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
      const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
      rows.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
      const paid = db.orders.filter(o => {
        const t = o.status === 'paid' ? o.paidAt : (o.paidEarly && o.status !== 'paid' ? o.earlyPayAt : null);
        return !!t && core.dayKey(t).startsWith(mk);
      });
      const todayDom = +core.dayKey().slice(8);
      const comingUp = db.recurring.map(r => ({ ...r, due: `${r.dom > todayDom ? mk : core.nextMonth(mk)}-${String(r.dom).padStart(2, '0')}` }));
      return json(res, 200, { month: mk, rows, byCat, total: rows.reduce((s, e) => s + e.amount, 0), salesNet: paid.reduce((s, o) => s + (o.sub || 0) - (o.disc || 0), 0), comingUp });
    }

    /* ---------- mutating endpoints (atomic) ---------- */
    let mt;
    const withState = req.headers['x-with-state'] === '1' || url.searchParams.get('state') === '1';
    const run = fn => store.mutate(fn).then(({ db, result }) => {
      if (withState && result.code === 200 && result.body && typeof result.body === 'object' && !Array.isArray(result.body)) {
        return json(res, result.code, { ...result.body, _state: { ...core.state(db), meta: { cloud: store.CLOUD } } });
      }
      return json(res, result.code, result.body);
    });

    if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/)) && m === 'GET') {
      const db = await store.read();
      const o = db.orders.find(x => x.id === mt[1]);
      if (!o) return json(res, 404, { error: 'No order' });
      return json(res, 200, o);
    }

    if (p === '/api/expenses' && m === 'POST') {
      const e = { id: core.uid('e_'), date: body.date || core.dayKey(), cat: String(body.cat || ''), details: body.details || '',
        sub: body.sub || '', paidBy: body.paidBy || 'Cash', amount: Math.round(+body.amount || 0), receipt: !!body.receipt, recurring: null, createdAt: Date.now() };
      if (!e.amount) return json(res, 400, { error: 'Amount required' });
      return run(db => {
        if (!e.cat) e.cat = core.catHas(db, 'expense', core.UNCATEGORIZED) ? core.UNCATEGORIZED : db.expCats[0][0];
        if (!core.catHas(db, 'expense', e.cat)) return { code: 400, body: { error: 'No expense category named ' + e.cat } };
        db.expenses.push(e); return { code: 200, body: e };
      });
    }
    if ((mt = p.match(/^\/api\/expenses\/([\w-]+)$/)) && m === 'DELETE') {
      return run(db => { db.expenses = db.expenses.filter(e => e.id !== mt[1]); return { code: 200, body: { ok: 1 } }; });
    }
    if (p === '/api/cash-entries' && m === 'POST') {
      const en = { id: core.uid('ce_'), when: +body.when || Date.now(), dir: body.dir === 'out' ? 'out' : 'in', label: String(body.label || '').trim().slice(0, 60), paidBy: String(body.paidBy || 'Cash').trim().slice(0, 20), amount: Math.round(+body.amount || 0) };
      if (!en.amount || en.amount <= 0) return json(res, 400, { error: 'Amount must be positive' });
      if (!en.label) return json(res, 400, { error: 'Label required' });
      return run(db => { db.cashEntries.push(en); return { code: 200, body: en }; });
    }
    if ((mt = p.match(/^\/api\/cash-entries\/([\w-]+)$/)) && m === 'DELETE') {
      return run(db => { db.cashEntries = (db.cashEntries || []).filter(e => e.id !== mt[1]); return { code: 200, body: { ok: 1 } }; });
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
        if (m === 'DELETE') { db.menu = db.menu.filter(x => x.id !== mt[1]); return { code: 200, body: { ok: 1 } }; }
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
    if (p === '/api/settings' && m === 'POST') {
      return run(db => {
        if ('name' in body) db.settings.name = body.name;
        if ('vatRate' in body) db.settings.vatRate = Math.max(0, Math.min(99, +body.vatRate || 0));
        if ('logo' in body) { const v = String(body.logo || '');
          if (v && !/^data:image\/(png|jpe?g|webp|gif);base64,/.test(v)) return { code: 400, body: { error: 'logo must be a data:image URI' } };
          if (v.length > 200000) return { code: 400, body: { error: 'logo too large (max ~150KB)' } };
          db.settings.logo = v; }
        if ('tkLabel' in body) db.settings.tkLabel = String(body.tkLabel || '').trim().slice(0, 20) || 'Takeaway';
        if ('tkParcelFee' in body) db.settings.tkParcelFee = Math.max(0, Math.round(+body.tkParcelFee || 0));
        if ('tkPayFirst' in body) db.settings.tkPayFirst = !!body.tkPayFirst;
        if ('kotMode' in body) db.settings.kotMode = ['off', 'all', 'split'].includes(body.kotMode) ? body.kotMode : 'split';
        if ('kotSend' in body) db.settings.kotSend = body.kotSend === 'full' ? 'full' : 'latest';
        if ('rollSize' in body) db.settings.rollSize = body.rollSize === '80' ? '80' : '57';
        if ('billStyle' in body) db.settings.billStyle = body.billStyle === '2' ? '2' : '1';
        if ('kotStyle' in body) db.settings.kotStyle = body.kotStyle === '2' ? '2' : '1';
        if ('addr' in body) db.settings.addr = String(body.addr || '').trim().slice(0, 120);
        if ('phone' in body) db.settings.phone = String(body.phone || '').trim().slice(0, 30);
        if ('openingBalance' in body) db.settings.openingBalance = Math.max(-1000000000, Math.min(1000000000, Math.round(+body.openingBalance || 0)));
        return { code: 200, body: db.settings };
      });
    }
    if (p === '/api/demo' && m === 'POST') {
      return run(db => {
        if (body.op === 'seed') { const fresh = core.seed(); Object.keys(db).forEach(k => delete db[k]); Object.assign(db, fresh); return { code: 200, body: { ok: 1 } }; }
        if (body.op === 'clear') { db.orders = []; db.expenses = []; db.settings.seq = 1000; return { code: 200, body: { ok: 1 } }; }
        return { code: 400, body: { error: 'Unknown op' } };
      });
    }
    /* ---------- categories (menu + expenses): create | color | delete ---------- */
    if (p === '/api/categories' && m === 'POST') {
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
          list.push([name, color]);
          return { code: 200, body: { ok: 1, name, color } };
        }
        const cat = list.find(c => c[0] === body.name);
        if (!cat) return { code: 404, body: { error: 'No category named ' + body.name } };
        if (body.op === 'color') {
          if (!okColor) return { code: 400, body: { error: 'Pick a color' } };
          cat[1] = color;
          return { code: 200, body: { ok: 1, name: cat[0], color } };
        }
        if (body.op === 'delete') {
          if (cat[0] === core.UNCATEGORIZED) return { code: 409, body: { error: 'Uncategorized is the fallback category — it cannot be deleted' } };
          if (list.length < 2) return { code: 409, body: { error: 'Keep at least one category' } };
          const name = cat[0], n = core.catUsage(db, type, name).count;
          /* the user confirmed a specific list — if it changed since, make them look again */
          if (+body.count !== n) return { code: 409, body: { error: '"' + name + '" now has ' + plural(n) + ' — please review again' } };
          let moved = 0, deleted = 0;
          if (n && body.mode === 'move') {
            if (body.to === name || !core.catHas(db, type, body.to)) return { code: 400, body: { error: 'Choose a category to move to' } };
            (type === 'expense' ? db.expenses : db.menu).forEach(x => { if (x.cat === name) x.cat = body.to; });
            moved = n;
          } else if (n && body.mode === 'delete') {
            if (type === 'expense') db.expenses = db.expenses.filter(x => x.cat !== name);
            else db.menu = db.menu.filter(x => x.cat !== name);
            deleted = n;
          } else if (n) return { code: 400, body: { error: 'Choose what happens to its ' + plural(n) } };
          list.splice(list.indexOf(cat), 1);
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
          if (db.orders.find(o => o.tableId === t.id && o.status !== 'paid')) return { code: 409, body: { error: t.name + ' has an open order — close it first' } };
          db.tables = db.tables.filter(x => x.id !== t.id);
          return { code: 200, body: { ok: 1 } };
        }
        if ('name' in body) { const nm = String(body.name).trim().slice(0, 20); if (!nm) return { code: 400, body: { error: 'Name required' } }; if (db.tables.find(x => x.name === nm && x.id !== t.id)) return { code: 409, body: { error: 'A table named ' + nm + ' already exists' } }; t.name = nm; }
        if ('seats' in body) t.seats = Math.max(1, Math.min(30, Math.round(+body.seats || t.seats)));
        db.orders.forEach(o => { if (o.tableId === t.id) o.tableName = t.name; });
        return { code: 200, body: { ok: 1, table: t } };
      });
    }
    if (p === '/api/floors' && m === 'POST') {
      return run(db => {
        const from = String(body.from || '').trim().slice(0, 30);
        const to = String(body.to || '').trim().slice(0, 30);
        const list = [...new Set(db.tables.map(t => t.floor))];
        if (!list.includes(from)) return { code: 404, body: { error: 'No floor named ' + from } };
        if (body.op === 'delete') {
          if (db.orders.find(o => { const t = db.tables.find(x => x.id === o.tableId); return t && t.floor === from && o.status !== 'paid'; })) return { code: 409, body: { error: 'Floor has tables with open orders' } };
          db.tables = db.tables.filter(t => t.floor !== from);
          return { code: 200, body: { ok: 1 } };
        }
        if (!to || list.includes(to)) return { code: 400, body: { error: to ? 'Floor "' + to + '" already exists' : 'New floor name required' } };
        db.tables.forEach(t => { if (t.floor === from) t.floor = to; });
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
      return json(res, 200, { period, totalStaff: emps.length, activeCount: emps.length,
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
      const db = await slDb();
      const period = /^\d{4}-\d{2}$/.test(url.searchParams.get('period') || '') ? url.searchParams.get('period') : core.monthKey();
      core.slEnsurePayroll(db, period);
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
      if (m === 'GET') { const db = await slDb(); return json(res, 200, db.slRules); }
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
        if (tableId && db.orders.find(o => o.tableId === tableId && o.status !== 'paid')) return { code: 409, body: { error: 'Table busy' } };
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
        Object.assign(o, core.totals(o, db.settings.vatRate));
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
          if ('guests' in body) o.guests = Math.max(1, Math.min(20, +body.guests || 1));
          if ('discType' in body) o.discType = ['pct', 'amt'].includes(body.discType) ? body.discType : null;
          if ('discVal' in body) o.discVal = Math.max(0, Math.round(+body.discVal || 0));
          if (o.discType == null) o.discVal = 0;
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
          Object.assign(o, core.totals(o, db.settings.vatRate));
          return { code: 200, body: o };
        }
        if (o.items.some(i => i.sentAt) && url.searchParams.get('force') !== '1')
          return { code: 400, body: { error: 'Items already sent to kitchen' } };
        db.orders = db.orders.filter(x => x.id !== o.id);
        return { code: 200, body: { ok: 1 } };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items$/)) && m === 'POST') {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        const mi = db.menu.find(x => x.id === body.menuId);
        if (!mi) return { code: 404, body: { error: 'No menu item' } };
        const sel = core.validateSel(mi, body.sel);
        if (sel === null) return { code: 400, body: { error: 'Choose an option for ' + mi.name } };
        const same = a => JSON.stringify(a || []);
        const ex = o.items.find(i => i.menuId === mi.id && !i.sentAt && (i.note || null) === (body.note || null) && same(i.sel) === same(sel));
        if (ex) ex.qty += Math.max(1, +body.qty || 1);
        else o.items.push(core.mkItem(mi, Math.max(1, +body.qty || 1), body.note || null, null, sel));
        Object.assign(o, core.totals(o, db.settings.vatRate));
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        const it = o && o.items.find(i => i.id === mt[2]);
        if (!it) return { code: 404, body: { error: 'No item' } };
        if (it.sentAt && o.status !== 'bill') return { code: 400, body: { error: 'Item already sent — void it from the bill review' } };
        if (m === 'PATCH') {
          if ('qty' in body) { const q = +body.qty; if (q <= 0) o.items = o.items.filter(i => i.id !== it.id); else it.qty = q; }
          if ('note' in body) it.note = body.note || null;
          if ('sel' in body) { const mi = db.menu.find(x => x.id === it.menuId); const sel = core.validateSel(mi || {}, body.sel); if (sel) it.sel = sel; }
        } else if (m === 'DELETE') o.items = o.items.filter(i => i.id !== it.id);
        if (!o.items.length && o.status === 'open') { db.orders = db.orders.filter(x => x.id !== o.id); return { code: 200, body: { removed: 1 } }; }
        Object.assign(o, core.totals(o, db.settings.vatRate));
        Object.assign(o, core.totals(o, db.settings.vatRate));
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/(send|ready|bill|served|pay|payfirst|collect|barista)$/)) && m === 'POST') {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        const act = mt[2];
        if (act === 'send') {
          const pend = o.items.filter(i => !i.sentAt);
          if (!pend.length) return { code: 400, body: { error: 'Nothing new to send' } };
          const t = Date.now();
          markSent(o, pend, t);
          if (o.status !== 'paid') o.status = 'cooking';
        } else if (act === 'ready') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.status = 'ready'; o.readyAt = Date.now();
          o.items.forEach(i => { if (i.sentAt && i.kstatus === 'cooking') i.kstatus = 'cooked'; });
        } else if (act === 'bill') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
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
          if (o.paidEarly || o.status === 'paid') return { code: 400, body: { error: 'Already paid' } };
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          const t = Date.now();
          const pending = o.items.filter(i => !i.sentAt);
          if (pending.length) markSent(o, pending, t);
          if (o.status === 'open' || o.status === 'bill') o.status = 'cooking';
          o.paidEarly = true; o.earlyPayAt = t;
          Object.assign(o, core.totals(o, db.settings.vatRate));
          o.paidAmt = Math.max(0, Math.round(+body.paid || 0)) || o.total;
          o.change = Math.max(0, o.paidAmt - o.total);
        }
        else if (act === 'pay') {
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          o.status = 'paid'; o.paidAt = Date.now(); o.served = true;
          const pending = o.items.filter(i => !i.sentAt);
          if (pending.length) markSent(o, pending, o.paidAt);
          Object.assign(o, core.totals(o, db.settings.vatRate));
          o.paidAmt = Math.max(0, Math.round(+body.paid || 0)) || o.total;
          o.change = Math.max(0, o.paidAmt - o.total);
          if (o.takeaway && !o.collectedAt) { o.collectedAt = o.paidAt; o.collectedBy = o.waiter; }
        }
        Object.assign(o, core.totals(o, db.settings.vatRate));
        return { code: 200, body: o };
      });
    }
    return json(res, 404, { error: 'Unknown API' });
  } catch (e) {
    console.error('API error', p, e);
    json(res, 500, { error: String(e.message || e) });
  }
}

module.exports = { handle };
