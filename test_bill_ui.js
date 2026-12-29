/* MegaPOS — Bill review: qty steppers + print bill (playwright) */
const { chromium } = require('playwright');
let pass = 0, fail = 0, fatal = null;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const B = 'http://localhost:3000';
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const api = (p, o) => page.evaluate(async ([p, o]) => {
    const r = await fetch(p, { method: (o && o.method) || 'GET', headers: { 'Content-Type': 'application/json', 'X-Confirm': '1' }, body: o && o.body ? o.body : undefined });
    return r.json();
  }, [p, o]);

  try {
    await page.goto(B + '/#/tables', { waitUntil: 'networkidle' });
    await page.evaluate(() => { window.print = () => {}; });

    /* order with one kitchen item 3×, sent to kitchen, then Bill */
    const env = await page.evaluate(async () => {
      const st = await (await fetch('/api/state')).json();
      const s = st._state || st;
      const m = (s.menu || []).find(x => (x.station || 'kitchen') === 'kitchen');
      const t = s.tables.find(t => !s.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
      return { m, t };
    });
    const od = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: env.t.id, guests: 2 }) });
    await api(`/api/orders/${od.id}/items`, { method: 'POST', body: JSON.stringify({ menuId: env.m.id, qty: 3 }) });
    await api(`/api/orders/${od.id}/send`, { method: 'POST' });
    ok(!!od.id, `order #${od.no} created with 3× ${env.m.name}, sent to kitchen`);

    await page.evaluate(async oid => { await refresh(); await A.billModal(oid); }, od.id);
    await page.waitForSelector('.stepper', { timeout: 8000 });
    ok((await page.locator('.sheet .stepper').count()) === 1, 'bill review shows a − / + stepper on the sent item');
    ok((await page.locator('.sheet .stepper b').innerText()).trim() === '3×', 'stepper starts at 3×');

    /* 3× → 2× → 1× (modal re-renders after each PATCH) */
    await page.locator('.sheet .stepper button').first().click();
    await page.waitForFunction(() => document.querySelector('.sheet .stepper b') && document.querySelector('.sheet .stepper b').innerText.trim() === '2×', undefined, { timeout: 8000 });
    ok(true, '− lowers the quantity to 2× (bill updates live)');
    await page.locator('.sheet .stepper button').first().click();
    await page.waitForFunction(() => document.querySelector('.sheet .stepper b') && document.querySelector('.sheet .stepper b').innerText.trim() === '1×', undefined, { timeout: 8000 });
    ok(true, '− again → 1× water, exactly like the example');
    ok(await page.locator('.sheet .stepper button').first().isDisabled(), '− disables at 1× (use ✕ to remove)');
    const cur = await api(`/api/orders/${od.id}`);
    ok(cur.items.length === 1 && cur.items[0].qty === 1, `server order updated: 1× ${env.m.name}`);
    const expSub = cur.items[0].price;
    ok(cur.sub === expSub, `subtotal recalculated ৳${cur.sub} (1 × ৳${expSub})`);

    /* print bill → PRE-BILL goes to the print root */
    await page.evaluate(() => { document.getElementById('print-root').innerHTML = ''; });
    await page.locator('.sheet .macts .btn', { hasText: 'Print bill' }).click();
    await page.waitForFunction(() => (document.getElementById('print-root').innerText || '').length > 40, undefined, { timeout: 8000 });
    const pre = (await page.evaluate(() => document.getElementById('print-root').innerText)).toLowerCase();
    ok(pre.includes('pre-bill'), 'Print bill prints the PRE-BILL (unpaid)');
    ok(pre.includes(env.m.name.toLowerCase()) && pre.includes('1×'), `PRE-BILL shows ${env.m.name} at the corrected 1×`);

    /* take payment → FINAL BILL auto-prints */
    await page.evaluate(async oid => { await A.pay(oid, 'Cash'); }, od.id);
    await page.waitForFunction(() => (document.getElementById('print-root').innerText || '').toLowerCase().includes('final bill'), undefined, { timeout: 8000 });
    ok(true, 'Take payment prints the FINAL BILL');
    const fin = (await page.evaluate(() => document.getElementById('print-root').innerText)).toLowerCase();
    ok(fin.includes(env.m.name.toLowerCase()) && fin.includes('1×'), 'FINAL BILL carries the corrected quantity too');

    /* cleanup */
    await api(`/api/orders/${od.id}?force=1`, { method: 'DELETE' });
    ok(true, 'test order deleted');
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 160) : ''}`);
  } catch (e) { fatal = e; }
  finally {
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.message || '').split('\n')[0] + '\n' + (fatal.stack || '').split('\n').slice(0, 4).join('\n') : ''));
    await browser.close();
    process.exit(fail || fatal ? 1 : 0);
  }
})();
