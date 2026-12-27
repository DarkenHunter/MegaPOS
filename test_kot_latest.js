/* MegaPOS — KOT send mode (FULL KOT vs LATEST ONLY) tests (playwright) */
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
    const r = await fetch(p, { method: (o && o.method) || 'GET', headers: { 'Content-Type': 'application/json' }, body: o && o.body ? o.body : undefined });
    return r.json();
  }, [p, o]);
  const ticket = () => page.evaluate(() => document.getElementById('print-root').innerText.toLowerCase());

  try {
    /* ---- setup: split mode + latest only (new default) + stub window.print ---- */
    await page.goto(B + '/#/admin/settings', { waitUntil: 'networkidle' });
    await page.waitForSelector('#s-ksend-seg');
    const segBtns = await page.locator('#s-ksend-seg button').count();
    ok(segBtns === 2, 'settings toggle renders (FULL KOT / LATEST ONLY)');
    const defOn = await page.locator('#s-ksend-seg button.on').innerText();
    ok(defOn.trim().toUpperCase() === 'LATEST ONLY', `LATEST ONLY is the default (got ${defOn.trim()})`);
    await page.evaluate(() => A.kotModeSet('split'));
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.print = () => {}; });

    /* ---- order: 1 kitchen item, send → first ticket = full order, no ADD-ON badge ---- */
    const env = await page.evaluate(async () => {
      const st = await (await fetch('/api/state')).json();
      const s = st._state || st;
      const menu = (s.menu || []).filter(m => (m.station || 'kitchen') === 'kitchen');
      const a = menu[0], b = menu.find(m => m.id !== menu[0].id && m.name !== menu[0].name), c = menu.find(m => m.id !== menu[0].id && m.id !== b.id && m.name !== b.name && m.name !== menu[0].name);
      const free = s.tables.find(t => !s.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
      return { a, b, c, free };
    });
    ok(!!(env.a && env.b && env.c && env.free), `picked 3 kitchen menu items + free table ${env.free ? env.free.name : ''}`);
    const od = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: env.free.id, guests: 2 }) });
    ok(!!od.id, 'order created #' + od.no);
    await api(`/api/orders/${od.id}/items`, { method: 'POST', body: JSON.stringify({ menuId: env.a.id, qty: 1 }) });
    await page.evaluate(async oid => { await refresh(); await A.send(oid); }, od.id);
    let tk = await ticket();
    ok(tk.includes(env.a.name.toLowerCase()), `1st ticket has ${env.a.name}`);
    ok(!tk.includes('add-on'), '1st ticket has no ADD-ON badge');

    /* ---- add a different item, send again → LATEST ONLY ticket = just the new item ---- */
    await api(`/api/orders/${od.id}/items`, { method: 'POST', body: JSON.stringify({ menuId: env.b.id, qty: 2 }) });
    await page.evaluate(async oid => { await refresh(); await A.send(oid); }, od.id);
    tk = await ticket();
    ok(tk.includes(env.b.name.toLowerCase()) && tk.includes('2×'), `2nd ticket has only the new ${env.b.name} 2×`);
    ok(!tk.includes(env.a.name.toLowerCase()), `2nd ticket does NOT repeat ${env.a.name}`);
    ok(tk.includes('add-on · ticket 2'), '2nd ticket carries ADD-ON · TICKET 2 badge');

    /* ---- toggle FULL KOT via the UI, send a third batch → whole order with NEW divider ---- */
    await page.goto(B + '/#/admin/settings', { waitUntil: 'networkidle' });
    await page.waitForSelector('#s-ksend-seg');
    await page.locator('#s-ksend-seg button', { hasText: 'FULL KOT' }).click();
    await page.waitForTimeout(600);
    ok((await page.evaluate(() => ST.settings.kotSend)) === 'full', 'FULL KOT saved to settings');
    await page.evaluate(() => { window.print = () => {}; });
    await api(`/api/orders/${od.id}/items`, { method: 'POST', body: JSON.stringify({ menuId: env.c.id, qty: 1 }) });
    await page.evaluate(async oid => { await refresh(); await A.send(oid); }, od.id);
    tk = await ticket();
    ok(tk.includes(env.a.name.toLowerCase()) && tk.includes(env.b.name.toLowerCase()) && tk.includes(env.c.name.toLowerCase()), 'FULL KOT ticket repeats the whole order (A+B+C)');
    ok(tk.includes('new') && !tk.includes('add-on'), 'FULL KOT has NEW dividers, no ADD-ON badge');

    /* ---- ALL mode + latest only: one combined add-on ticket ---- */
    await page.evaluate(() => A.kotSendSet('latest'));
    await page.evaluate(() => A.kotModeSet('all'));
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.print = () => {}; });
    await api(`/api/orders/${od.id}/items`, { method: 'POST', body: JSON.stringify({ menuId: env.a.id, qty: 1 }) });
    await page.evaluate(async oid => { await refresh(); await A.send(oid); }, od.id);
    tk = await ticket();
    ok(tk.includes('kot - all') && tk.includes('add-on'), 'ALL mode add-on ticket prints once (KOT - ALL + ADD-ON badge)');

    /* ---- reprint always shows the full order ---- */
    await page.evaluate(() => { document.getElementById('print-root').innerHTML = ''; });
    await page.evaluate(async oid => { A.reprintAll(oid); }, od.id);
    await page.waitForTimeout(300);
    tk = await ticket();
    ok(tk.includes(env.a.name.toLowerCase()) && tk.includes(env.b.name.toLowerCase()) && tk.includes(env.c.name.toLowerCase()) && !tk.includes('add-on'), 'reprint ALL = full order, no ADD-ON badge');

    /* ---- nothing new to send → no duplicate ticket ---- */
    await page.evaluate(() => { document.getElementById('print-root').innerHTML = ''; });
    await page.evaluate(async oid => { await A.send(oid); }, od.id);
    tk = await ticket();
    ok(!tk.includes(env.a.name.toLowerCase()), 'send with nothing pending prints no ticket');

    /* ---- cleanup: cancel the order, restore defaults ---- */
    await api(`/api/orders/${od.id}`, { method: 'DELETE' });
    await page.evaluate(() => A.kotModeSet('split'));
    ok(true, 'test order deleted, split mode restored');
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 160) : ''}`);
  } catch (e) { fatal = e; }
  finally {
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.message || '').split('\n')[0] + '\n' + (fatal.stack || '').split('\n').slice(0, 4).join('\n') : ''));
    await browser.close();
    process.exit(fail || fatal ? 1 : 0);
  }
})();
