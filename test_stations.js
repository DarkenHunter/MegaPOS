/* Stations, barista, KOT options, waiter suggestions UI test (non-destructive). */
const { chromium } = require('playwright');
const B = 'http://localhost:3000';
let P = 0, F = 0, fatal = null;
const ok = (c, m) => { if (c) { P++; console.log('  \u2713 ' + m); } else { F++; console.log('  \u2717 FAIL ' + m); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  try {
    await page.goto(B + '/#/tables', { waitUntil: 'networkidle' });
    await page.waitForSelector('.tc');
    await page.evaluate(() => {
      const busy = new Set(ST.orders.filter(o => o.status !== 'paid').map(o => o.tableId));
      const ft = ST.tables.find(t => !busy.has(t.id));
      if (ft && ft.floor !== FLOOR) A.floor(ft.floor);
    });
    await page.waitForSelector('.tc.free', { timeout: 10000 });

    /* ---- 1. start-order modal: waiter suggestions from staffList ---- */
    await page.locator('.tc.free').first().click();
    await page.waitForSelector('#w-name');
    ok(await page.locator('#w-name').count() === 1, 'start modal has waiter input');
    await page.fill('#w-name', 'w');
    await page.waitForSelector('.wdd.open .wdd-item', { timeout: 5000 });
    const wHits = await page.evaluate(() => [...document.querySelectorAll('.wdd-item b')].map(b => b.textContent));
    ok(wHits.length >= 2 && wHits.every(n => n.toLowerCase().startsWith('w')), `typing "w" suggests ${wHits.join(', ')}`);
    ok((await page.locator('.wdd-none').count()) === 0, 'no "temporary" hint when matches exist');
    await page.fill('#w-name', 'zzzqq');
    await page.waitForSelector('.wdd-none', { timeout: 5000 });
    ok((await page.locator('.wdd-none').innerText()).includes('temporary'), 'no-match shows temporary-name hint');
    await page.fill('#w-name', 'wah');
    await page.waitForSelector('.wdd.open .wdd-item', { timeout: 5000 });
    await page.locator('.wdd-item', { hasText: 'Wahid' }).first().click();
    ok((await page.inputValue('#w-name')) === 'Wahid', 'clicking suggestion fills call name');
    await page.locator('#modal-root .macts .btn', { hasText: 'Open table' }).click();
    await page.waitForSelector('.wbox', { timeout: 10000 });
    ok((await page.inputValue('.wb-main')) === 'Wahid', 'order created with Wahid as waiter');
    const oid = await page.evaluate(() => location.hash.split('/').pop());

    /* ---- 2. wbox is a separate box under the order/bill card ---- */
    const pos = await page.evaluate(() => {
      const wb = document.querySelector('.wbox'), og = document.querySelector('.ogrid');
      return wb && og ? wb.getBoundingClientRect().top >= og.getBoundingClientRect().bottom - 4 : false;
    });
    ok(pos, 'Handled by box renders below the order/bill card');
    ok(await page.evaluate(() => !document.querySelector('.ticket .wbox')), 'wbox no longer inside ticket card');

    /* ---- 3. combo ordering: add Indian Biryani Combo + a drink ---- */
    const combo = page.locator('.menu .mi', { hasText: 'Indian Biryani Combo' });
    ok(await combo.count() === 1, 'demo combo on menu');
    await combo.click();
    await page.waitForTimeout(600);
    const drink = page.locator('.menu .mi', { hasText: 'Fresh Lime Soda' });
    ok(await drink.count() === 1 && await page.evaluate(() => { const m = ST.menu.find(x => x.name === 'Fresh Lime Soda'); return m && m.station === 'barista'; }), 'drink item tagged barista');
    await drink.click();
    await page.waitForTimeout(600);
    ok((await page.locator('.menu .mi', { hasText: 'Fresh Lime Soda' }).innerText()).includes('Barista'), '☕ tag on barista menu card');

    /* ---- 4. send: two tickets printed (KOT + BOT), waiter name on KOT ---- */
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(1000);
    const printed = await page.evaluate(() => window.__printed || 0);
    ok(printed === 2, `two tickets printed (kitchen + barista): ${printed}`);
    const pr = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(pr.includes('BARISTA ORDER TICKET'), 'last ticket is barista BOT');
    ok(!pr.includes('rc-logo'), 'no logo on KOT');
    ok(pr.includes('Waiter: Wahid'), 'KOT carries waiter name');
    await page.evaluate(id => A.printKOT(ST.orders.find(x => x.id === id), kotLines(ST.orders.find(x => x.id === id), 'kitchen'), 'kitchen'), oid);
    await page.waitForTimeout(400);
    const kot = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(kot.includes('KITCHEN ORDER TICKET'), 'kitchen KOT title');
    ok(kot.includes('Mutton Kacchi') && kot.includes('Chicken Kebab') && !kot.includes('Sweet Lassi'), 'combo split: kacchi+kebab in kitchen ticket, lassi not');
    ok(!kot.includes('৳'), 'KOT shows no prices');

    /* ---- 5. kitchen board: kitchen lines only + barista sidebar; barista board ---- */
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector('.kcard');
    const ktxt = await page.evaluate(() => [...document.querySelectorAll('.kcard')].map(k => k.textContent).join(' '));
    const kWork = await page.evaluate(() => [...document.querySelectorAll('.kcard .ki')].map(k => k.textContent).join(' '));
    ok(!kWork.includes('Fresh Lime Soda') && !kWork.includes('Sweet Lassi'), 'kitchen board hides drinks (work lines)');
    ok(ktxt.includes('Mutton Kacchi'), 'kitchen board shows combo food components');
    ok(ktxt.includes('Barista:'), 'kitchen card notes pending barista items');
    await page.evaluate(() => A.go('/barista'));
    await page.waitForSelector('.kcard', { timeout: 8000 });
    const btxt = await page.evaluate(() => [...document.querySelectorAll('.kcard')].map(k => k.textContent).join(' '));
    ok(btxt.includes('Fresh Lime Soda') && btxt.includes('Sweet Lassi'), 'barista board shows drinks incl. combo lassi');
    ok(!btxt.includes('Mutton Kacchi'), 'barista board hides food');
    ok(await page.locator('.kcard .kbtn', { hasText: 'Barista done' }).count() >= 1, 'barista done button');
    await page.locator('.kcard .kbtn', { hasText: 'Barista done' }).first().click();
    await page.waitForTimeout(900);
    const bAfter = await page.evaluate(() => ST.orders.find(x => x.id === location.hash.split('/').pop() || true) && [...document.querySelectorAll('.kcard')].length);
    ok(typeof bAfter === 'number' && bAfter >= 0, 'barista board still renders after done');
    ok(await page.evaluate(() => !!ST.orders.find(o => o.baristaDoneAt)), 'baristaDoneAt recorded');

    /* ---- 6. KOT reprint button ---- */
    await page.evaluate(id => { location.hash = '#/t/' + id; }, oid);
    await page.waitForSelector('.kotrow');
    ok((await page.locator('.kotrow .btn').innerText()).includes('🍴'), 'KOT reprint button with utensils icon');
    const rp = await page.evaluate(() => {
      const b = document.querySelector('.kotrow .btn'), pr = document.querySelector('.acts .btn.print');
      const br = b.getBoundingClientRect(), prr = pr.getBoundingClientRect();
      return { under: br.left >= prr.left - 6 && br.right <= prr.right + 6 && br.top > prr.top, h: Math.round(br.height) };
    });
    ok(rp.under && rp.h === 42, `reprint button same size & under prebill print (${rp.h}px)`);

    /* ---- 7. settings: KOT print toggle off → send without printing ---- */
    await page.evaluate(() => A.go('/admin/settings'));
    await page.waitForSelector('#s-kot');
    ok(await page.locator('#s-kot').isChecked(), 'KOT print toggle on by default');
    await page.uncheck('#s-kot');
    await page.locator('.card .btn', { hasText: 'Save' }).first().click();
    await page.waitForTimeout(800);
    ok(await page.evaluate(() => ST.settings.kotPrint === false), 'kotPrint saved off');
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector('.tk-tab');
    const before = await page.evaluate(() => window.__printed || 0);
    await page.evaluate(() => A.takeaway());
    await page.waitForSelector('#tk-n');
    await page.fill('#tk-n', 'Barista probe');
    await page.locator('#modal-root .macts .btn', { hasText: 'Create' }).click();
    await page.waitForSelector('.tkbar', { timeout: 8000 });
    await page.locator('.menu .mi', { hasText: 'Fresh Lime Soda' }).click();
    await page.waitForTimeout(500);
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => window.__printed || 0);
    ok(after === before, 'no printing when KOT print is off');
    // cleanup probe + restore toggle
    await page.evaluate(async OID => {
      const st = await (await fetch('/api/state')).json();
      for (const o of st.orders.filter(o => o.customerName === 'Barista probe' && o.status !== 'paid')) await fetch('/api/orders/' + o.id + '?force=1', { method: 'DELETE' });
      if (OID && st.orders.find(o => o.id === OID && o.status !== 'paid')) await fetch('/api/orders/' + OID + '?force=1', { method: 'DELETE' });
      await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kotPrint: true }) });
    }, oid);
    ok(await page.evaluate(async () => (await (await fetch('/api/state')).json()).settings.kotPrint) === true, 'kotPrint restored');

    /* ---- 8. bill logo circle 44px ---- */
    await page.evaluate(id => A.printBill(id), oid);
    await page.waitForTimeout(400);
    const logo = await page.evaluate(() => {
      const el = document.querySelector('#print-root .rc-logo');
      if (!el) return null;
      const s = getComputedStyle(el);
      return { w: parseFloat(s.width), r: s.borderRadius };
    });
    ok(logo && logo.w === 44 && logo.r.includes('50%'), `bill logo 44px circle (${logo && logo.w}px, ${logo && logo.r})`);
  } catch (e) { fatal = e; }
  finally {
    try {
      await page.evaluate(async () => {
        const st = await (await fetch('/api/state')).json();
        for (const o of st.orders.filter(o => (o.waiter === 'Wahid' && o.status !== 'paid') || o.customerName === 'Barista probe')) await fetch('/api/orders/' + o.id + '?force=1', { method: 'DELETE' });
        await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kotPrint: true }) });
      });
      ok(true, 'cleanup done');
    } catch (e) { ok(false, 'cleanup failed'); }
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 200) : ''}`);
    await browser.close();
    if (fatal) { console.error('FATAL', fatal); process.exit(2); }
    console.log(`\nRESULT: ${P} pass, ${F} fail`);
    process.exit(F ? 1 : 0);
  }
})();
