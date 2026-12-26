/* MegaPOS — Account / Expenses ranges / Sales drill tests (playwright) */
const { chromium } = require('playwright');
let pass = 0, fail = 0, fatal = null;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const B = 'http://localhost:3000';
  const errors = [];
  page.on('pageerror', e => { const st = (e.stack || '').split('\n').slice(1, 3).join(' | '); console.log('  ⚡PAGEERR:', e.message, st); errors.push(e.message); });
  const api = (p, o) => page.evaluate(async ([p, o]) => {
    const r = await fetch(p, { method: (o && o.method) || 'GET', headers: { 'Content-Type': 'application/json' }, body: o && o.body ? o.body : undefined });
    return r.json();
  }, [p, o]);

  try {
    /* ---- setup: opening balance + two synthetic June days (no other data there) ---- */
    await page.goto(B + '/#/admin/settings', { waitUntil: 'networkidle' });
    await page.waitForSelector('#s-ob');
    await page.fill('#s-ob', '4214');
    await page.locator('.card .btn', { hasText: 'Save' }).first().click();
    await page.waitForFunction(() => ST.settings.openingBalance === 4214, undefined, { timeout: 8000 });
    ok(true, 'opening balance saved (4214)');

    const D1 = '2026-06-01', D2 = '2026-06-02';
    const seed = await page.evaluate(async ([D1, D2]) => {
      /* residue from crashed runs: June expenses via /api/expenses?month, cash entries via /api/account */
      const je = await (await fetch('/api/expenses?year=' + new Date().getFullYear())).json();
      for (const e of (je.rows || []).filter(e => e.details === '__acc')) await fetch('/api/expenses/' + e.id, { method: 'DELETE' });
      const ja = await (await fetch('/api/account?range=month&month=2026-06')).json();
      for (const en of (ja.entries || []).filter(e => e.label === '__acc')) await fetch('/api/cash-entries/' + en.id, { method: 'DELETE' });
      const dk = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      const td = await (await fetch('/api/account?range=day&date=' + dk)).json();
      for (const en of (td.entries || []).filter(e => (e.label || '').startsWith('__acc'))) await fetch('/api/cash-entries/' + en.id, { method: 'DELETE' });
      await fetch('/api/expenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: D1, cat: 'Food stock', details: '__acc', paidBy: 'Cash', amount: 10975 }) });
      await fetch('/api/expenses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: D2, cat: 'Rent', details: '__acc', paidBy: 'Cash', amount: 21723 }) });
      await fetch('/api/cash-entries', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir: 'in', label: '__acc', paidBy: 'Cash', amount: 500, when: new Date(D2 + 'T12:00:00+06:00').getTime() }) });
      return true;
    }, [D1, D2]);
    ok(seed, 'seeded June expenses + cash-in entry');

    /* ---- 1. synthetic day chain ---- */
    const d1 = await api('/api/account?range=day&date=' + D1);
    const d2 = await api('/api/account?range=day&date=' + D2);
    ok(d1.rows.length === 1 && d1.totals.cost === 10975 && d1.totals.sell === 0, `June 1 row: cost 10,975, no sell`);
    ok(d1.totals.closing === d1.opening - 10975, `June 1 balance = B/F − 10,975 (${fmt(d1.totals.closing)})`);
    ok(d2.rows.length === 1 && d2.totals.cost === 21723, 'June 2 row: cost 21,723');
    ok(d2.opening === d1.totals.closing, `B/F chain: June 2 opening == June 1 balance (${fmt(d2.opening)})`);
    ok(d2.totals.closing === d2.opening - 21723 + 500, `June 2 balance = B/F − 21,723 + 500 cash in (${fmt(d2.totals.closing)})`);
    ok(d2.entries.length === 1 && d2.entries[0].dir === 'in', 'cash-in entry attached to the right day');

    /* ---- 2. month view aggregates those days ---- */
    const m6 = await api('/api/account?range=month&month=2026-06');
    ok(m6.rows.length === 2 && m6.rows[0].day === D1 && m6.rows[1].day === D2, 'month June has exactly the 2 seeded day rows');
    ok(m6.opening === d1.opening && m6.totals.closing === d2.totals.closing, 'month opening/closing match day chain');
    ok(m6.totals.cost === 32698 && m6.totals.inn === 500, `month totals roll up (cost 32,698, in 500)`);

    /* ---- 3. year view aggregates per month ---- */
    const y6 = await api('/api/account?range=year&year=2026');
    const jun = y6.rows.find(r => r.day === '2026-06-01');
    ok(!!jun && jun.cost === 32698 && jun.inn === 500, 'year view: June row aggregated');
    ok(y6.rows.every((r, i) => i === 0 ? true : y6.rows[i - 1].balance === r.bf), 'year rows carry the balance month to month');

    /* ---- 4. custom range = June 1 → 2 ---- */
    const cst = await api('/api/account?range=custom&from=' + D1 + '&to=' + D2);
    ok(cst.opening === d1.opening && cst.totals.closing === d2.totals.closing && cst.rows.length === 2, 'custom range opening → closing matches the chain');

    /* ---- 5. UI: account page renders + range seg + month table ---- */
    await page.goto(B + '/#/admin/account', { waitUntil: 'networkidle' });
    await page.waitForSelector('.daysheet');
    ok((await page.locator('.accseg button').count()) === 4, 'Account range seg (Day/Month/Year/Custom)');
    ok((await page.locator('.kpi .card').count()) === 4, 'Account KPI cards');
    const sheetTxt = await page.locator('.daysheet').innerText();
    ok(sheetTxt.includes('Brought forward') && sheetTxt.includes('Balance') && sheetTxt.includes('Total cash'), 'day sheet rows (B/F, Total cash, Balance)');
    await page.locator('.accseg button', { hasText: 'Month' }).click();
    await page.waitForSelector('.card table', { timeout: 8000 });
    ok((await page.locator('.card table').first().innerText()).includes('total'), 'month table with totals row');
    await page.locator('.accseg button', { hasText: 'Day' }).click();
    await page.waitForSelector('.daysheet', { timeout: 8000 });
    await page.locator('.pill', { hasText: 'Today' }).click();
    await page.waitForTimeout(800);

    /* ---- 6. cash in/out via UI modal (today = real day; relational assert) ---- */
    const before = await api('/api/account?range=day');
    await page.evaluate(() => A.cashModal('out'));
    await page.waitForSelector('#ce-label');
    await page.fill('#ce-label', '__acc supplier');
    await page.fill('#ce-amt', '300');
    await page.locator('#modal-root .macts .btn', { hasText: 'Save' }).click();
    await page.waitForTimeout(800);
    const after = await api('/api/account?range=day');
    ok(after.totals.out === before.totals.out + 300 && after.totals.closing === before.totals.closing - 300, 'cash out −300 reflected on today sheet');
    ok((await page.locator('.daysheet .cashio .r').count()) >= 1, 'cash entry renders on the sheet');
    await page.locator('.daysheet .cashio .del').first().click();
    await page.waitForTimeout(700);
    const afterDel = await api('/api/account?range=day');
    ok(afterDel.totals.out === after.totals.out - 300, 'cash entry deleted from the sheet');

    /* ---- 7. print day sheet ---- */
    await page.evaluate(() => A.printDaySheet());
    await page.waitForTimeout(300);
    const pr = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(pr.includes('DAY SHEET') && pr.includes('BROUGHT FORWARD') && pr.includes('BALANCE'), 'day sheet prints (thermal)');

    /* ---- 8. sales drill (relational across levels) ---- */
    await page.goto(B + '/#/admin/sales', { waitUntil: 'networkidle' });
    await page.waitForSelector('.card table');
    const sApi = await api('/api/sales?range=month&level=cuisine');
    ok(sApi.rows.length >= 1 && sApi.totals.amt > 0, `cuisines listed (${sApi.rows.map(r => r.cat).join(',')})`);
    ok(sApi.rows.every((r, i) => i === 0 || sApi.rows[i - 1].amt >= r.amt), 'cuisines sorted by most sold');
    const catTop = sApi.rows[0].cat;
    const catQty = sApi.rows[0].qty;
    await page.locator('.card table tbody tr.click', { hasText: catTop }).first().click();
    await page.waitForSelector('.crumb', { timeout: 8000 });
    const iApi = await api('/api/sales?range=month&level=item&cat=' + encodeURIComponent(catTop));
    ok(iApi.rows.length >= 1 && iApi.totals.itemCount === catQty, `items in ${catTop}: qty total == cuisine qty (${iApi.totals.itemCount})`);
    ok(iApi.rows.every((r, i) => i === 0 || iApi.rows[i - 1].amt >= r.amt), 'items sorted by amount');
    const topItem = iApi.rows[0];
    await page.locator('.card table tbody tr.click').first().click();
    await page.waitForTimeout(700);
    const bApi = await api('/api/sales?range=month&level=bills&menuId=' + encodeURIComponent(topItem.menuId || '') + '&name=' + encodeURIComponent(topItem.name));
    ok(bApi.rows.length >= 1 && bApi.totals.qty === topItem.qty, `bills for ${topItem.name}: qty sum == item qty (${bApi.totals.qty})`);
    ok(bApi.rows.every((r, i) => i === 0 || bApi.rows[i - 1].qty >= r.qty), 'bills sorted by most sold');
    const billsTxt = await page.locator('.card table').first().innerText();
    ok(billsTxt.includes('#'), 'bill numbers visible on level 3');
    await page.locator('.crumb a', { hasText: 'Sales' }).click();
    await page.waitForTimeout(700);
    ok(await page.locator('.card table tbody tr').count() >= sApi.rows.length, 'breadcrumb back to cuisines');

    /* ---- 9. expenses ranges ---- */
    await page.goto(B + '/#/admin/expenses', { waitUntil: 'networkidle' });
    await page.waitForSelector('.accseg');
    ok((await page.locator('.accseg button').count()) === 4, 'expenses range pills');
    await page.locator('.accseg button', { hasText: 'Year' }).click();
    await page.waitForTimeout(800);
    const yExp = await api('/api/expenses?year=2026');
    ok(yExp.total >= 32698, `year expenses include the June seeds (${fmt(yExp.total)})`);
    ok((await page.locator('.kpi').innerText()).includes(fmt(yExp.total)), 'year KPI matches API total');
    await page.locator('.accseg button', { hasText: 'Custom' }).click();
    await page.waitForTimeout(500);
    await page.locator('input[type=date]').first().fill(D1);
    await page.waitForTimeout(600);
    await page.locator('input[type=date]').nth(1).fill(D2);
    await page.waitForTimeout(800);
    const cExp = await api('/api/expenses?from=' + D1 + '&to=' + D2);
    ok(cExp.total === 32698, `custom range June 1→2 = 32,698 (got ${fmt(cExp.total)})`);
    ok((await page.locator('.kpi').innerText()).includes('32,698'), 'custom KPI shows the range total');

    /* ---- 10. dashboard link ---- */
    await page.goto(B + '/#/admin', { waitUntil: 'networkidle' });
    await page.waitForSelector('.card .ch');
    await page.locator('.card .ch .mini', { hasText: 'View details' }).first().click();
    await page.waitForTimeout(700);
    ok((await page.evaluate(() => location.hash)).includes('/admin/sales'), 'dashboard cuisine card links to Sales');

    /* ---- cleanup ---- */
    await page.evaluate(async () => {
      const je = await (await fetch('/api/expenses?year=' + new Date().getFullYear())).json();
      for (const e of (je.rows || []).filter(e => e.details === '__acc')) await fetch('/api/expenses/' + e.id, { method: 'DELETE' });
      const ja = await (await fetch('/api/account?range=month&month=2026-06')).json();
      for (const en of (ja.entries || []).filter(e => e.label === '__acc')) await fetch('/api/cash-entries/' + en.id, { method: 'DELETE' });
      const dk = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      const td = await (await fetch('/api/account?range=day&date=' + dk)).json();
      for (const en of (td.entries || []).filter(e => (e.label || '').startsWith('__acc'))) await fetch('/api/cash-entries/' + en.id, { method: 'DELETE' });
    });
    ok(true, 'cleanup done');
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 160) : ''}`);
  } catch (e) { fatal = e; }
  finally {
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.message || '').split('\n')[0] + '\n' + (fatal.stack || '').split('\n').slice(0, 4).join('\n') : ''));
    await browser.close();
    process.exit(fail || fatal ? 1 : 0);
  }
})();
function fmt(v) { return '৳' + Math.round(v).toLocaleString('en-IN'); }
