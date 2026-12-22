/* MegaPOS — API request handler (shared by local server.js and Vercel api/index.js) */
const core = require('./core');
const store = require('./store');

const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(d ? JSON.parse(d) : {}); } catch { r({}); } }); });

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
    if (p === '/api/expenses' && m === 'GET') {
      const db = await store.read();
      const mk = url.searchParams.get('month') || core.monthKey();
      const rows = db.expenses.filter(e => e.date.startsWith(mk)).sort((a, b) => b.date.localeCompare(a.date));
      const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
      rows.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
      const paid = db.orders.filter(o => o.status === 'paid' && core.dayKey(o.paidAt).startsWith(mk));
      const todayDom = +core.dayKey().slice(8);
      const comingUp = db.recurring.map(r => ({ ...r, due: `${r.dom > todayDom ? mk : core.nextMonth(mk)}-${String(r.dom).padStart(2, '0')}` }));
      return json(res, 200, { month: mk, rows, byCat, total: rows.reduce((s, e) => s + e.amount, 0), salesNet: paid.reduce((s, o) => s + o.sub, 0), comingUp });
    }

    /* ---------- mutating endpoints (atomic) ---------- */
    let mt;
    const run = fn => store.mutate(fn).then(({ result }) => json(res, result.code, result.body));

    if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/)) && m === 'GET') {
      const db = await store.read();
      const o = db.orders.find(x => x.id === mt[1]);
      if (!o) return json(res, 404, { error: 'No order' });
      return json(res, 200, o);
    }

    if (p === '/api/expenses' && m === 'POST') {
      const e = { id: core.uid('e_'), date: body.date || core.dayKey(), cat: body.cat || 'Other', details: body.details || '',
        sub: body.sub || '', paidBy: body.paidBy || 'Cash', amount: Math.round(+body.amount || 0), receipt: !!body.receipt, recurring: null };
      if (!e.amount) return json(res, 400, { error: 'Amount required' });
      return run(db => { db.expenses.push(e); return { code: 200, body: e }; });
    }
    if ((mt = p.match(/^\/api\/expenses\/([\w-]+)$/)) && m === 'DELETE') {
      return run(db => { db.expenses = db.expenses.filter(e => e.id !== mt[1]); return { code: 200, body: { ok: 1 } }; });
    }
    if (p === '/api/menu' && m === 'POST') {
      const mi = { id: core.uid('m_'), cat: body.cat || 'Bangla', sub: String(body.sub || '').trim().slice(0, 60), name: body.name || 'New item', bn: body.bn || '', price: Math.round(+body.price || 0), desc: String(body.desc || ''), opts: core.saneOpts(body.opts), available: true };
      return run(db => { db.menu.push(mi); return { code: 200, body: mi }; });
    }
    if ((mt = p.match(/^\/api\/menu\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const mi = db.menu.find(x => x.id === mt[1]);
        if (!mi) return { code: 404, body: { error: 'No item' } };
        if (m === 'DELETE') { db.menu = db.menu.filter(x => x.id !== mt[1]); return { code: 200, body: { ok: 1 } }; }
        ['name', 'bn', 'price', 'cat', 'available'].forEach(k => { if (k in body) mi[k] = k === 'price' ? Math.round(+body[k] || 0) : body[k]; });
        if ('desc' in body) mi.desc = String(body.desc || '');
        if ('sub' in body) mi.sub = String(body.sub || '').trim().slice(0, 60);
        if ('opts' in body) mi.opts = core.saneOpts(body.opts);
        return { code: 200, body: mi };
      });
    }
    if (p === '/api/settings' && m === 'POST') {
      return run(db => {
        if ('name' in body) db.settings.name = body.name;
        if ('vatRate' in body) db.settings.vatRate = Math.max(0, Math.min(99, +body.vatRate || 0));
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
    if (p === '/api/orders' && m === 'POST') {
      const guests = Math.max(1, Math.min(20, +body.guests || 2));
      let tableId = body.tableId || null;
      return run(db => {
        if (tableId && db.orders.find(o => o.tableId === tableId && o.status !== 'paid')) return { code: 409, body: { error: 'Table busy' } };
        const o = { id: core.uid('o_'), no: db.settings.seq++, tableId, takeaway: !tableId, guests,
          waiter: db.settings.staff[db.orders.length % db.settings.staff.length], items: [], status: 'open',
          createdAt: Date.now(), sentAt: null, readyAt: null, paidAt: null, method: null, served: false, sub: 0, vat: 0, total: 0 };
        db.orders.push(o);
        return { code: 200, body: o };
      });
    }
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/)) && (m === 'PATCH' || m === 'DELETE')) {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        if (m === 'PATCH') { if ('guests' in body) o.guests = Math.max(1, Math.min(20, +body.guests || 1)); return { code: 200, body: o }; }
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
    if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/(send|ready|bill|served|pay)$/)) && m === 'POST') {
      return run(db => {
        const o = db.orders.find(x => x.id === mt[1]);
        if (!o) return { code: 404, body: { error: 'No order' } };
        const act = mt[2];
        if (act === 'send') {
          const pend = o.items.filter(i => !i.sentAt);
          if (!pend.length) return { code: 400, body: { error: 'Nothing new to send' } };
          const t = Date.now(); pend.forEach(i => i.sentAt = t); o.sentAt = t;
          if (o.status !== 'paid') o.status = 'cooking';
        } else if (act === 'ready') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.status = 'ready'; o.readyAt = Date.now();
        } else if (act === 'bill') {
          if (!o.items.some(i => i.sentAt)) return { code: 400, body: { error: 'Nothing sent yet' } };
          o.status = 'bill';
        } else if (act === 'served') { o.status = 'served'; o.served = true; o.servedAt = Date.now(); }
        else if (act === 'pay') {
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          o.status = 'paid'; o.paidAt = Date.now(); o.served = true;
          o.items.forEach(i => { if (!i.sentAt) i.sentAt = o.sentAt || o.paidAt; });
          Object.assign(o, core.totals(o, db.settings.vatRate));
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
