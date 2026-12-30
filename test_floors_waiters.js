/* Floors + waiters + searches + KOT + bill logo UI test (non-destructive: cleans up after itself). */
const { chromium } = require('playwright');

/* fetch tap: node side */
const __nodeTap = [];
const __of = globalThis.fetch;
globalThis.fetch = function (u, o = {}) {
  const url = String(u);
  if (url.includes('/api/tables') || url.includes('/api/floors')) __nodeTap.push({ m: (o.method || 'GET'), url, body: o.body || null });
  return __of.apply(this, arguments);
};

const B = 'http://localhost:3000';
let P = 0, F = 0, fatal = null;
const ok = (c, m) => { if (c) { P++; console.log('  \u2713 ' + m); } else { F++; console.log('  \u2717 FAIL ' + m); } };
const TS = Date.now().toString().slice(-5);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  /* fetch tap: record every tables/floors API call (browser side) */
  await page.addInitScript(() => {
    window.__tap = [];
    const push = r => window.__tap.push({ m: r.m, url: r.url, body: r.body });
    const of = window.fetch;
    window.fetch = function (u, o = {}) {
      const url = String(u);
      if (url.includes('/api/tables') || url.includes('/api/floors')) push({ m: (o.method || 'GET'), url, body: o.body || null });
      return of.apply(this, arguments);
    };
    const X = XMLHttpRequest.prototype;
    const oOpen = X.open, oSend = X.send;
    X.open = function (m, u) { this.__rec = { m, url: String(u), body: null }; return oOpen.apply(this, arguments); };
    X.send = function (b) { if (this.__rec && (this.__rec.url.includes('/api/tables') || this.__rec.url.includes('/api/floors'))) { this.__rec.body = b == null ? null : String(b); push(this.__rec); } return oSend.apply(this, arguments); };
  });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  let oid = null; // hoisted for the finally-cleanup

  try {
    await page.goto(B + '/#/tables', { waitUntil: 'networkidle' });
    await page.waitForSelector('.tc');
    /* land on a floor that actually has a free table */
    await page.evaluate(() => {
      const busy = new Set(ST.orders.filter(o => o.status !== 'paid').map(o => o.tableId));
      const ft = ST.tables.find(t => !busy.has(t.id));
      if (ft && ft.floor !== FLOOR) A.floor(ft.floor);
    });
    await page.waitForSelector('.tc.free', { timeout: 10000 });

    /* ---- 1. start-order modal: waiter suggestions + manual name ---- */
    const freeTile = page.locator('.tc.free').first();
    await freeTile.click();
    await page.waitForSelector('#w-name');
    await page.fill('#w-name', 'w');
    await page.waitForSelector('.wdd.open .wdd-item', { timeout: 5000 });
    const wHits = await page.evaluate(() => [...document.querySelectorAll('.wdd-item b')].map(b => b.textContent));
    ok(wHits.includes('Wahid') && wHits.includes('Wasim'), 'waiter suggestions = staff call names (prefix w)');
    await page.fill('#w-name', 'Jashim dayhire ' + TS);
    await page.locator('#gval').evaluate ? null : null;
    await page.locator('#modal-root .macts .btn', { hasText: 'Open table' }).click();
    await page.waitForSelector('.wbox', { timeout: 10000 });
    oid = await page.evaluate(() => location.hash.split('/').pop());
    ok((await page.locator('.wb-chips').innerText()).includes('Jashim dayhire ' + TS), 'manual waiter saved + shown as chip in sidebar box');
    ok((await page.locator('.head .sub').innerText()).includes('Waiters: Jashim dayhire'), 'header shows waiter');

    /* ---- 2. add additional waiter via chip flow ---- */
    await page.locator('.wb-plus').click();
    await page.waitForSelector('#wb-new');
    await page.fill('#wb-new', 'Karim');
    await page.locator('.wb-add .mini', { hasText: 'Add' }).click();
    await page.waitForSelector('.wb-chip', { timeout: 8000 });
    ok((await page.locator('.wb-chips').innerText()).includes('Karim'), 'additional waiter chip added');
    await page.waitForFunction(ts => { const el = document.querySelector('.head .sub'); return el && el.innerText.includes('Waiters: Jashim dayhire ' + ts + ', Karim'); }, TS, { timeout: 8000 });
    ok(true, 'header shows both waiters');

    /* ---- 3. chips model: add Ripa, drop the day-hire primary -> Karim promotes ---- */
    await page.locator('.wb-plus').click();
    await page.waitForSelector('#wb-new');
    await page.fill('#wb-new', 'Ripa');
    await page.locator('.wb-add .mini', { hasText: 'Add' }).click();
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && (o.waiters || []).length === 2; }, undefined, { timeout: 8000 });
    ok(true, 'waiter chip Ripa added');
    await page.locator('.wb-chip button').first().click(); await page.click('#ask-yes');
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiter === 'Karim' && (o.waiters || []).join() === 'Ripa'; }, undefined, { timeout: 8000 });
    ok(true, 'removing first chip promotes the next waiter');

    /* ---- 4. KOT printed on send + receipt has logo + both waiters ---- */
    await page.locator('.menu .mi').first().click();
    await page.locator('.menu .mi').nth(1).click();
    await page.waitForTimeout(700);
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(1000);
    ok(await page.evaluate(() => window.__printed >= 1), 'KOT printed on send');
    const kot = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(kot.includes('KITCHEN ORDER TICKET'), 'print-root is a KOT');
    ok(await page.evaluate(() => { const e = document.querySelector('#print-root .kot-items') || document.querySelector('#print-root .kot .r-items'); return !!e && /\u09F3\s?\d/.test(e.textContent) && /\d+ x \d/.test(e.textContent); }), 'KOT shows prices like the bill: amount and "qty x unit"');
    ok(kot.includes('Handled') || kot.includes('KITCHEN'), 'kot header ok');
    // receipt preview via printBill
    await page.evaluate(id => A.printBill(id), oid);
    await page.waitForTimeout(400);
    const rc = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok((rc.includes('rc-logo') || rc.includes('r-logo')) && (await page.evaluate(() => !!ST.settings.logo)), 'bill header has logo');
    ok(rc.toLowerCase().includes('waiters: karim, ripa'), 'receipt lists both waiters (post-promotion order)');
    // KOT only name+qty: check current print-root (receipt now) then re-KOT shape already asserted

    /* ---- 5. menu search on POS order screen ---- */
    await page.fill('#m-q', 'kacchi');
    await page.waitForTimeout(500);
    const vis = await page.evaluate(() => [...document.querySelectorAll('.menu .mi .n')].map(e => e.textContent.toLowerCase()));
    ok(vis.length > 0 && vis.every(n => n.includes('kacchi')), `menu search filters (${vis.length} hits)`);
    await page.fill('#m-q', '');
    await page.waitForTimeout(400);

    /* ---- 6. remove extra waiter chip ---- */
    await page.locator('.wb-chip button').first().click(); await page.click('#ask-yes');
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiters.length === 0 && o.waiter === 'Ripa'; }, undefined, { timeout: 8000 });
    ok(true, 'additional waiter removed; Ripa promoted to primary');

    /* ---- 7. orders page search ---- */
    await page.evaluate(() => A.go('/orders'));
    await page.waitForSelector('#ord-q');
    await page.fill('#ord-q', 'Jashim');
    await page.waitForTimeout(500);
    const rowsJ = await page.locator('.lrow').count();
    ok(rowsJ === 0, 'orders search: no rows match removed waiter now (0)');
    await page.fill('#ord-q', 'Ripa');
    await page.waitForTimeout(500);
    ok(await page.locator('.lrow').count() >= 1, 'orders search by waiter finds the row');
    await page.fill('#ord-q', '');
    await page.waitForTimeout(300);

    /* ---- 8. takeaway search (via a takeaway tab) ---- */
    await page.evaluate(() => A.takeaway());
    await page.waitForSelector('#tk-n');
    await page.fill('#tk-n', 'TK search probe');
    await page.locator('#modal-root .macts .btn', { hasText: 'Create' }).click();
    await page.waitForSelector('.tkbar', { timeout: 8000 });
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector('.tk-tab');
    const t0 = await page.locator('.tk-tab .tt-tok').first().innerText();
    await page.fill('#tk-q', t0.trim());
    await page.waitForTimeout(500);
    ok(await page.locator('.tk-tab').count() >= 1, `takeaway search by token (${t0.trim()})`);
    await page.fill('#tk-q', 'zzz-nomatch');
    await page.waitForTimeout(500);
    ok(await page.locator('.tk-tab').count() === 0, 'takeaway search no-match empties board');
    await page.fill('#tk-q', '');
    await page.waitForTimeout(300);

    /* ---- 9. settings floors & tables card — only ever touches a throwaway floor ----
       NOTE: never target floors by DOM position (.last()) — the client renders from inline
       ST which can be stale and omit the just-created floor. Target by the throwaway chip. */
    await fetch(B + '/api/tables', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ floor: 'Test Floor ' + TS, name: 'TF' + TS, seats: 4 }) });
    await page.evaluate(() => A.go('/admin/settings'));
    await page.evaluate(() => refresh(true));
    await page.waitForSelector('.floorblk');
    const tsBlock = page.locator('.floorblk', { hasText: 'TF' + TS });
    ok(await tsBlock.count() === 1, 'throwaway floor block rendered (ST synced)');
    const floorsNow = await page.evaluate(() => [...new Set(ST.tables.map(t => t.floor))].length);
    ok(await page.locator('.floorblk').count() === floorsNow, `floors card lists ${floorsNow} floors`);
    // rename the throwaway floor via ITS OWN block
    await tsBlock.locator('.fname').fill('Renamed ' + TS);
    await tsBlock.locator('.fname').dispatchEvent('change');
    await page.waitForFunction(f => [...new Set(ST.tables.map(t => t.floor))].includes('Renamed ' + f), TS, { timeout: 8000 });
    ok(true, `floor renamed to "Renamed ${TS}"`);
    // add table via modal
    await tsBlock.locator('.tchip.add').click();
    await page.waitForSelector('#t-name');
    await page.fill('#t-name', 'TX' + TS);
    await page.fill('#t-seats', '7');
    await page.locator('#modal-root .macts .btn', { hasText: 'Add table' }).click();
    await page.waitForSelector(`.tchip:has-text("TX${TS}")`, { timeout: 8000 });
    ok(true, 'table added through modal');
    // edit table seats
    await page.locator(`.tchip:has-text("TX${TS}")`).click();
    await page.waitForSelector('#t-seats');
    await page.fill('#t-seats', '9');
    await page.locator('#modal-root .macts .btn', { hasText: 'Save' }).click();
    await page.waitForFunction(ts => { const t = ST.tables.find(x => x.name === 'TX' + ts); return t && t.seats === 9; }, TS, { timeout: 8000 });
    ok(true, 'table seats edited');
    // add another floor (creates first table)
    await page.fill('#nf-name', 'Rooftop ' + TS);
    await page.locator('.flooradd .btn', { hasText: 'Add floor' }).click();
    await page.waitForSelector('#t-name');
    await page.fill('#t-name', 'RT' + TS);
    await page.locator('#modal-root .macts .btn', { hasText: 'Add table' }).click();
    await page.waitForFunction(ts => [...new Set(ST.tables.map(t => t.floor))].some(f => f.includes('Rooftop ' + ts)), TS, { timeout: 8000 });
    ok(true, 'new floor created with its first table');
    // delete table (confirm modal)
    await page.locator('.floorblk').last().locator('.tchip', { hasText: 'RT' + TS }).click();
    await page.waitForSelector('#modal-root');
    await page.locator('#modal-root .btn', { hasText: 'Delete' }).click();
    await page.click('#ask-yes');
    await page.waitForFunction(ts => !ST.tables.find(x => x.name === 'RT' + ts), TS, { timeout: 8000 });
    ok(true, 'table deleted via confirm');
    // delete the throwaway floor via ITS OWN block's delete button (never .last())
    await tsBlock.locator('.fdel').click();
    await page.click('#ask-yes');
    await page.waitForFunction(ts => ![...new Set(ST.tables.map(t => t.floor))].some(f => f.includes(ts)), TS, { timeout: 8000 });
    ok(true, 'throwaway floor deleted');
    const baseFloors = await page.evaluate(() => [...new Set(ST.tables.map(t => t.floor))]);
    ok(baseFloors.includes('Ground floor') && baseFloors.includes('First floor') && baseFloors.includes('Family cabin'), 'base floors intact after floor ops');

    /* ---- 10. dashboard: no emoji before takeaway row + 26px gap + top10 ---- */
    await page.evaluate(() => A.go('/admin'));
    await page.waitForSelector('.paycard');
    await page.waitForTimeout(600);
    const dash = await page.evaluate(() => ({
      emoji: document.body.innerHTML.includes('\u{1F961}'),
      gap: getComputedStyle(document.querySelector('.paycard')).marginBottom,
      tops: SUM.top.length
    }));
    ok(!dash.emoji, 'no parcel emoji before Takeaway today');
    ok(parseFloat(dash.gap) >= 26, `26px+ gap under purple card (${dash.gap})`);
    ok(dash.tops <= 10, `top sellers list ${dash.tops} items`);
  } catch (e) { fatal = e; }
  finally {
    /* cleanup: close the test order + any leftover tables/floors */
    try {
      const cabRes = await page.evaluate(async ([ts, OID]) => {
        const st = await (await fetch('/api/state')).json();
        for (const o of st.orders.filter(o => o.waiter && o.waiter.includes('dayhire ' + ts) && o.status !== 'paid')) await fetch('/api/orders/' + o.id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
        /* the test renames the waiter to Ripa mid-flow, so also drop THIS run's own open order by id */
        if (OID && st.orders.find(o => o.id === OID && o.status !== 'paid')) await fetch('/api/orders/' + OID + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
        for (const t of st.tables.filter(t => t.name.includes(ts))) await fetch('/api/tables/' + t.id, { method: 'DELETE', headers: { 'X-Confirm': '1' } });
        for (const f of [...new Set(st.tables.map(t => t.floor))].filter(f => f.includes(ts))) await fetch('/api/floors', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Confirm': '1' }, body: JSON.stringify({ from: f, op: 'delete' }) });
        const st2 = await (await fetch('/api/state')).json();
        const cab = [...new Set(st2.tables.map(t => t.floor))];
        return { cab, n: st2.tables.length, names: st2.tables.map(t => t.name) };
      }, [TS, oid]);
      const cab2 = cabRes.cab || [];
      /* guard the SEED, not an exact count — live user data (extra floors/tables) must never fail this */
      const want = ['T1','T2','T3','T4','T5','T6','T7','T8','T9','T10','T11','T12','F1','F2','F3','F4','F5','F6','C1','C2'];
      const have = (cabRes.names || []);
      ok(want.every(n => have.includes(n)) && cab2.includes('Ground floor') && cab2.includes('First floor') && cab2.includes('Family cabin'),
        `seed tables + floors intact (${cabRes.n} tables incl. live data)`);
      ok(true, 'cleanup done');
    } catch (e) { ok(false, 'cleanup failed: ' + String(e).slice(0, 60)); }
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 200) : ''}`);
    const tap = await page.evaluate(() => window.__tap || []).catch(e => [{ m: 'TAPFAIL', url: String(e).slice(0, 80), body: null }]);
    console.log('--- tables/floors API calls (browser) ---');
    for (const t of tap) console.log(String(t.m).padEnd(7), String(t.url).replace(/^https?:\/\/[^/]+/, ''), t.body || '');
    console.log('--- tables/floors API calls (node) ---');
    for (const t of __nodeTap) console.log(String(t.m).padEnd(7), String(t.url).replace(/^https?:\/\/[^/]+/, ''), t.body || '');
    await browser.close();
    if (fatal) { console.error('FATAL', fatal); process.exit(2); }
    console.log(`\nRESULT: ${P} pass, ${F} fail`);
    process.exit(F ? 1 : 0);
  }
})();
