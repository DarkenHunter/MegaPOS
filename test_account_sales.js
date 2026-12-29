/* MegaPOS — Account / Expenses ranges / Sales drill and finance loader tests (Playwright).
   Self-contained: starts its own server on a free port with its own temporary data folder,
   so it never touches data/db.json or a running MegaPOS. Run: node test_account_sales.js */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net');
const { spawn } = require('child_process');
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_OWNER_CODE']) delete process.env[k];
let pass = 0, fail = 0, fatal = null;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const fmt = v => '৳' + Math.round(v || 0).toLocaleString('en-IN');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-acc-')), DATA = path.join(ROOT, 'data'); fs.mkdirSync(DATA);
  const PORT = await freePort(), B = 'http://localhost:' + PORT;
  const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: { ...process.env, MEGAPOS_DATA_DIR: DATA, PORT, HOST: '127.0.0.1' }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/auth')).ok) break; } catch {} await sleep(100); }
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const setup = await ctx.request.post(B + '/api/auth/setup', { data: { name: 'Rahim Uddin', login: '01711000000', password: 'owner-pass-1' } });
  if (!setup.ok()) throw new Error('owner setup failed: ' + setup.status());
  const page = await ctx.newPage();
  const D1 = '2099-06-01', D2 = '2099-06-02', YEAR = '2099';
  const errors = [];
  let originalOpening = null;
  page.on('pageerror', e => { errors.push(e.message); console.log('  ⚡PAGEERR:', e.message); });
  await page.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
  const api = (p, o = {}) => page.evaluate(async ([p, o]) => {
    const r = await fetch(p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Confirm': '1' }, body: o.body ? JSON.stringify(o.body) : undefined });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }, [p, o]);
  const cleanup = async () => {
    const ye = await api('/api/expenses?year=' + YEAR);
    for (const e of (ye.rows || []).filter(e => e.details === '__acc')) await api('/api/expenses/' + e.id, { method: 'DELETE' });
    const ja = await api('/api/account?range=month&month=' + YEAR + '-06');
    for (const en of (ja.entries || []).filter(e => (e.label || '').startsWith('__acc'))) await api('/api/cash-entries/' + en.id, { method: 'DELETE' });
    const today = await page.evaluate(() => dayNow());
    const td = await api('/api/account?range=day&date=' + today);
    for (const en of (td.entries || []).filter(e => (e.label || '').startsWith('__acc'))) await api('/api/cash-entries/' + en.id, { method: 'DELETE' });
    if (originalOpening != null) await api('/api/settings', { method: 'POST', body: { openingBalance: originalOpening } });
  };

  try {
    await page.goto(B + '/#/admin/settings', { waitUntil: 'networkidle' });
    await page.waitForSelector('#s-ob');
    originalOpening = await page.evaluate(() => ST.settings.openingBalance || 0);
    await cleanup();
    await page.fill('#s-ob', '4214');
    await page.locator('.card .btn', { hasText: 'Save' }).first().click();
    await page.waitForFunction(() => ST.settings.openingBalance === 4214);
    ok(true, 'opening balance saved through Settings');

    await api('/api/expenses', { method: 'POST', body: { date: D1, cat: 'Food stock', details: '__acc', paidBy: 'Cash', amount: 10975 } });
    await api('/api/expenses', { method: 'POST', body: { date: D2, cat: 'Rent', details: '__acc', paidBy: 'Cash', amount: 21723 } });
    await api('/api/cash-entries', { method: 'POST', body: { dir: 'in', label: '__acc', paidBy: 'Cash', amount: 500, when: new Date(D2 + 'T12:00:00+06:00').getTime() } });
    ok(true, 'seeded two isolated future-day expenses and one cash-in entry');

    const d1 = await api('/api/account?range=day&date=' + D1);
    const d2 = await api('/api/account?range=day&date=' + D2);
    ok(d1.rows.length === 1 && d1.totals.cost === 10975 && d1.totals.sell === 0, 'June 1 account row has cost 10,975 and no sales');
    ok(d1.totals.closing === d1.opening - 10975, 'June 1 closing = opening − expenses');
    ok(d2.rows.length === 1 && d2.totals.cost === 21723, 'June 2 account row has cost 21,723');
    ok(d2.opening === d1.totals.closing, 'June 2 opening equals June 1 closing');
    ok(d2.totals.closing === d2.opening - 21723 + 500 && d2.entries.length === 1, 'cash-in is attached to the correct day and balance');

    const m6 = await api('/api/account?range=month&month=' + YEAR + '-06');
    ok(m6.rows.length === 2 && m6.rows[0].day === D1 && m6.rows[1].day === D2, 'month view contains exactly the two seeded days');
    ok(m6.opening === d1.opening && m6.totals.closing === d2.totals.closing && m6.totals.cost === 32698 && m6.totals.inn === 500, 'month opening, closing and totals roll up correctly');
    const y6 = await api('/api/account?range=year&year=' + YEAR);
    const jun = y6.rows.find(r => r.day === YEAR + '-06-01');
    ok(!!jun && jun.cost === 32698 && jun.inn === 500, 'year view aggregates the seeded month');
    const cst = await api('/api/account?range=custom&from=' + D1 + '&to=' + D2);
    ok(cst.opening === d1.opening && cst.totals.closing === d2.totals.closing && cst.rows.length === 2, 'custom account range preserves the balance chain');

    /* Rebuilt Account UI. */
    await page.goto(B + '/#/admin/account', { waitUntil: 'networkidle' });
    await page.waitForSelector('.fin-page .fin-ledger');
    ok(await page.locator('.fin-ranges .fin-range').count() === 4, 'Account has Day / Month / Year / Custom controls');
    ok(await page.locator('.fin-metrics .fin-metric').count() === 4, 'Account has four rebuilt metric cards');
    const ledger = await page.locator('.fin-ledger').innerText();
    ok(ledger.includes('Brought forward') && ledger.includes('Cash before costs') && ledger.includes('Closing balance'), 'Account ledger shows B/F, cash before costs and closing balance');
    await page.locator('.fin-range[data-range="month"]').click();
    await page.waitForSelector('.fin-table tfoot');
    ok((await page.locator('.fin-table tfoot', { hasText: 'Total / closing' }).innerText()).includes('Total / closing'), 'Account Month view renders balance history and totals');
    await page.locator('.fin-range[data-range="day"]').click();
    await page.waitForSelector('.fin-ledger');
    const todayBtn = page.locator('.fin-btn', { hasText: 'Today' });
    if (await todayBtn.count()) { await todayBtn.click(); await page.waitForTimeout(300); }

    /* the per-method cap is real: give Cash enough to hold before taking out */
    await api('/api/cash-entries', { method: 'POST', body: { dir: 'in', label: '__acc float', paidBy: 'Cash', amount: 100000, when: Date.now() } });
    const before = await api('/api/account?range=day');
    await page.evaluate(() => A.cashModal('out'));
    await page.waitForSelector('#ce-label');
    await page.fill('#ce-label', '__acc supplier');
    await page.fill('#ce-amt', '300');
    await page.locator('#modal-root .macts .btn', { hasText: 'Save' }).click();
    await page.waitForSelector('.fin-cash-row', { hasText: '__acc supplier' });
    const after = await api('/api/account?range=day');
    ok(after.totals.out === before.totals.out + 300 && after.totals.closing === before.totals.closing - 300, 'Cash out −300 updates today’s account');
    ok(await page.locator('.fin-cash-row', { hasText: '__acc supplier' }).count() === 1, 'cash movement renders in the new Account panel');
    await page.locator('.fin-cash-row', { hasText: '__acc supplier' }).locator('.fin-icon-btn').click(); await page.click('#ask-yes');
    await page.waitForFunction(() => ![...document.querySelectorAll('.fin-cash-row')].some(el => el.textContent.includes('__acc supplier')));
    const afterDel = await api('/api/account?range=day');
    ok(afterDel.totals.out === after.totals.out - 300, 'cash entry deletes from the new panel');

    const printsBefore = await page.evaluate(() => window.__prints);
    await page.evaluate(() => A.printDaySheet());
    const pr = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(await page.evaluate(() => window.__prints) === printsBefore + 1 && pr.includes('ACCOUNT DAY SHEET') && pr.includes('BROUGHT FORWARD') && pr.includes('CLOSING BALANCE'), 'day sheet prints with the rebuilt ledger labels');

    /* Sales cuisine → item → historical bills, including direct receipt printing. */
    await page.goto(B + '/#/admin/sales', { waitUntil: 'networkidle' });
    await page.waitForSelector('.fin-sales-row');
    const sApi = await api('/api/sales?range=month&level=cuisine');
    ok(sApi.rows.length >= 1 && sApi.totals.amt > 0, `cuisines listed (${sApi.rows.map(r => r.cat).join(', ')})`);
    ok(sApi.rows.every((r, i) => i === 0 || sApi.rows[i - 1].amt >= r.amt), 'cuisines sorted by value');
    const catTop = sApi.rows[0].cat, catQty = sApi.rows[0].qty;
    await page.locator('.fin-sales-row', { hasText: catTop }).first().click();
    await page.waitForFunction(() => SALR.level === 'item' && SAL && SAL.level === 'item');
    const iApi = await api('/api/sales?range=month&level=item&cat=' + encodeURIComponent(catTop));
    ok(iApi.rows.length >= 1 && iApi.totals.itemCount === catQty, `items in ${catTop} reconcile to cuisine quantity`);
    ok(await page.locator('.fin-sales-name').first().evaluate(el => getComputedStyle(el).display) === 'block', 'Sales item names and metadata use block layout');
    const topItem = iApi.rows[0];
    await page.locator('.fin-sales-row').first().click();
    await page.waitForFunction(() => SALR.level === 'bills' && SAL && SAL.level === 'bills');
    const bApi = await api('/api/sales?range=month&level=bills&menuId=' + encodeURIComponent(topItem.menuId || '') + '&name=' + encodeURIComponent(topItem.name));
    ok(bApi.rows.length >= 1 && bApi.totals.qty === topItem.qty && bApi.rows.every(r => r.id), 'historical bill rows reconcile and include order IDs');
    ok(await page.locator('.fin-table tbody .fin-icon-btn[data-id]').count() === bApi.rows.length, 'every historical bill row has a receipt action');
    const receiptPrints = await page.evaluate(() => window.__prints);
    await page.locator('.fin-table tbody .fin-icon-btn[data-id]').first().click();
    await page.waitForFunction(n => window.__prints === n + 1, receiptPrints);
    ok((await page.evaluate(() => document.getElementById('print-root').innerText)).includes('FINAL BILL'), 'historical receipt action prints the paid order');
    await page.locator('.fin-breadcrumb button').first().click();
    await page.waitForFunction(() => SALR.level === 'cuisine' && SAL && SAL.level === 'cuisine');
    ok(await page.locator('.fin-sales-row').count() === sApi.rows.length, 'breadcrumb returns to all cuisines');

    /* Rebuilt Expenses UI and range initialization. */
    await page.goto(B + '/#/admin/expenses', { waitUntil: 'networkidle' });
    await page.waitForSelector('.fin-page .fin-table');
    ok(await page.locator('.fin-ranges .fin-range').count() === 4, 'Expenses has four reporting ranges');
    ok(await page.locator('.fin-profit').count() === 1, 'Expenses defaults to Month view with its profit comparison');
    await page.locator('.fin-range[data-range="year"]').click();
    await page.waitForFunction(() => EXPR.range === 'year' && EXP && EXP.year);
    ok(await page.locator('.fin-profit').count() === 0, 'profit comparison is hidden outside Month view');
    const currentYear = await page.evaluate(() => EXPR.year);
    const yExp = await api('/api/expenses?year=' + currentYear);
    ok((await page.locator('.fin-metrics').innerText()).includes(fmt(yExp.total)), 'Expenses Year metric matches the API total');

    await page.locator('.fin-range[data-range="custom"]').click();
    await page.waitForSelector('#exp-from');
    await page.fill('#exp-from', D1);
    await page.waitForTimeout(250);
    await page.fill('#exp-to', D2);
    await page.waitForFunction(() => EXPR.range === 'custom' && EXP && EXP.custom && EXP.total === 32698);
    ok((await page.locator('.fin-metrics').innerText()).includes('32,698'), 'custom Expenses range shows the isolated June total');
    ok(await page.locator('#exp-from').inputValue() === D1 && await page.locator('#exp-to').inputValue() === D2, 'custom date inputs never contain invalid null-01 values');

    await page.locator('.fin-range[data-range="month"]').click();
    await page.waitForFunction(y => EXPR.range === 'month' && EXP && !EXP.custom && EXP.month === y + '-06', YEAR);
    ok(await page.locator('.fin-profit').count() === 1 && (await page.locator('.fin-profit').innerText()).includes('32,698'), 'Month view initializes from the custom range and shows its matching profit comparison');
    await page.locator('.fin-range[data-range="day"]').click();
    await page.waitForFunction(() => EXPR.range === 'day' && EXP && EXP.total === 10975);
    ok(await page.locator('#exp-date').inputValue() === D1, 'Day view initializes from the selected month without null-01');

    /* Deterministic stale-response check: the older Month request resolves last. */
    const sequence = await page.evaluate(async () => {
      const realApi = window.api, savedAcc = ACC, savedRange = { ...ACCR }, pending = [];
      let result;
      try {
        window.api = p => new Promise(resolve => pending.push({ p, resolve }));
        ACCR.range = 'month'; ACCR.month = '2001-01';
        const older = loadAccount();
        ACCR.range = 'day'; ACCR.date = '2002-02-02';
        const newer = loadAccount();
        pending[1].resolve({ range: 'day', label: 'new response' });
        await newer;
        pending[0].resolve({ range: 'month', label: 'stale response' });
        await older;
        result = { range: ACC.range, label: ACC.label, requests: pending.map(x => x.p) };
      } finally { window.api = realApi; ACC = savedAcc; Object.assign(ACCR, savedRange); }
      return result;
    });
    ok(sequence.range === 'day' && sequence.label === 'new response' && sequence.requests.length === 2, 'late stale finance responses cannot overwrite the newest range');

    ok(errors.length === 0, `no browser errors${errors.length ? ': ' + errors.join(' | ').slice(0, 200) : ''}`);
  } catch (e) { fatal = e; }
  finally {
    try { await cleanup(); ok(true, 'test data and opening balance restored'); } catch (e) { ok(false, 'cleanup failed: ' + e.message); }
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.stack || fatal.message) : ''));
    await browser.close();
    server.kill();
    try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
    process.exit(fail || fatal ? 1 : 0);
  }
})();
