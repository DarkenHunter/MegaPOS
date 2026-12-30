/* MegaPOS — KOT content modes (LATEST KOT ONLY + FULL KOT), global batch numbers and print-job tests (Playwright). */
const { chromium } = require('playwright');
let pass = 0, fail = 0, fatal = null;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const labels = job => job.labels || [...new Set((job.text.match(/ticket \d+(?!\d)/gi) || []).map(x => x.toLowerCase()))];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const B = 'http://localhost:3000';
  const errors = [], orderIds = [];
  let originalMode = 'split', originalSend = 'latest';
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__printJobs = [];
    window.print = () => {
      const root = document.getElementById('print-root');
      window.__printJobs.push({
        html: root ? root.innerHTML : '',
        text: root ? root.textContent.replace(/\s+/g, ' ').trim() : '',
        labels: root ? [...root.querySelectorAll('.kot-batch-label')].map(el => el.textContent.trim().toLowerCase()) : []
      });
    };
  });
  const api = (p, o = {}) => page.evaluate(async ([p, o]) => {
    const r = await fetch(p, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', 'X-Confirm': '1' }, body: o.body ? JSON.stringify(o.body) : undefined });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }, [p, o]);
  const jobs = () => page.evaluate(() => window.__printJobs || []);
  const lastJob = async () => { const all = await jobs(); return all[all.length - 1] || { html: '', text: '', labels: [] }; };
  const clearJobs = () => page.evaluate(() => { window.__printJobs = []; document.getElementById('print-root').innerHTML = ''; });
  const addItem = (oid, menuId, qty = 1) => api(`/api/orders/${oid}/items`, { method: 'POST', body: { menuId, qty } });
  const send = oid => page.evaluate(async oid => { await refresh(true); await A.send(oid); }, oid);
  const setMode = mode => page.evaluate(mode => A.kotModeSet(mode), mode);
  const setSend = mode => page.evaluate(mode => A.kotSendSet(mode), mode);

  try {
    await page.goto(B + '/#/admin/settings', { waitUntil: 'networkidle' });
    await page.waitForSelector('#s-kot-seg');
    originalMode = await page.evaluate(() => ST.settings.kotMode || 'split');
    originalSend = await page.evaluate(() => ST.settings.kotSend || 'latest');
    ok(await page.locator('#s-ksend-seg').count() === 1, 'Ticket content on send segmented control is present');
    ok(await page.locator('#s-ksend-seg button', { hasText: 'FULL KOT' }).count() === 1 && await page.locator('#s-ksend-seg button', { hasText: 'LATEST KOT ONLY' }).count() === 1, 'FULL KOT and LATEST KOT ONLY buttons render in Settings');
    ok(await page.evaluate(() => typeof A.kotSendSet === 'function'), 'A.kotSendSet action is available');
    ok(await page.locator('#s-ksend-seg button.on').innerText() === 'LATEST KOT ONLY', 'LATEST KOT ONLY is selected by default');
    await setMode('split');

    const env = await page.evaluate(async () => {
      const st = await (await fetch('/api/state')).json();
      const kitchen = st.menu.filter(m => (m.station || 'kitchen') === 'kitchen' && !(m.components || []).length);
      const cafe = st.menu.filter(m => m.station === 'barista' && !(m.components || []).length);
      const free = st.tables.find(t => !st.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
      const unique = rows => rows.filter((m, i) => rows.findIndex(x => x.name === m.name) === i);
      return { kitchen: unique(kitchen).slice(0, 4), cafe: unique(cafe).slice(0, 3), free };
    });
    ok(env.kitchen.length >= 4 && env.cafe.length >= 3 && !!env.free, 'found simple kitchen/cafe items and a free table');
    if (env.kitchen.length < 4 || env.cafe.length < 3 || !env.free) throw new Error('Insufficient demo menu/table fixtures');
    const newOrder = async () => {
      const st = await api('/api/state');
      const free = st.tables.find(t => !st.orders.some(o => o.tableId === t.id && o.status !== 'paid'));
      if (!free) throw new Error('No free table for KOT fixture');
      const o = await api('/api/orders', { method: 'POST', body: { tableId: free.id, guests: 2 } });
      orderIds.push(o.id);
      return o;
    };

    /* ---- Part 1: LATEST KOT ONLY mode (default) with global centered Ticket numbering ---- */
    await setSend('latest');
    await clearJobs();
    const lo = await newOrder();
    await addItem(lo.id, env.kitchen[0].id);
    await send(lo.id);
    let allJobs = await jobs(), job = allJobs[allJobs.length - 1];
    ok(allJobs.length === 1 && job.text.includes(env.kitchen[0].name) && !job.text.includes('ADD-ON') && labels(job).join(',') === 'ticket 1', 'LATEST KOT ONLY first send is labelled TICKET 1 with no ADD-ON header');

    await addItem(lo.id, env.kitchen[1].id, 2);
    await send(lo.id);
    job = await lastJob();
    ok((await jobs()).length === 2 && labels(job).join(',') === 'ticket 2' && job.text.includes(env.kitchen[1].name) && !job.text.includes(env.kitchen[0].name), 'LATEST KOT ONLY kitchen follow-up prints only new item labelled TICKET 2');

    await addItem(lo.id, env.cafe[0].id);
    await send(lo.id);
    job = await lastJob();
    ok((await jobs()).length === 3 && job.text.includes('CAFE ORDER TICKET') && !job.text.includes('KITCHEN ORDER TICKET') && labels(job).join(',') === 'ticket 3' && job.text.includes(env.cafe[0].name), 'LATEST KOT ONLY first cafe send prints Cafe only labelled with global TICKET 3');

    await addItem(lo.id, env.kitchen[2].id);
    await addItem(lo.id, env.cafe[1].id);
    await send(lo.id);
    job = await lastJob();
    ok((await jobs()).length === 4 && (job.html.match(/kot-page/g) || []).length === 2, 'LATEST KOT ONLY mixed add-on prints Kitchen and Cafe in one print job');
    const loPages = await page.evaluate(() => [...document.querySelectorAll('#print-root .kot-page')].map(el => el.textContent.replace(/\s+/g, ' ').trim()));
    ok(loPages[0].includes('Ticket 4') && loPages[0].includes(env.kitchen[2].name) && !loPages[0].includes(env.kitchen[0].name), 'LATEST KOT ONLY mixed Kitchen page shows global TICKET 4 with only new food');
    ok(loPages[1].includes('Ticket 4') && loPages[1].includes(env.cafe[1].name) && !loPages[1].includes(env.cafe[0].name), 'LATEST KOT ONLY mixed Cafe page shows global TICKET 4 with only new drink');

    /* Manual reprints while LATEST KOT ONLY is active still print the full cumulative order. */
    await page.evaluate(id => A.reprintKOT(id), lo.id);
    job = await lastJob();
    ok(!job.text.includes('ADD-ON') && labels(job).join(',') === 'ticket 1,ticket 2,ticket 4' && [0, 1, 2].every(i => job.text.includes(env.kitchen[i].name)), 'manual Kitchen reprint stays full cumulative even in LATEST KOT ONLY mode');

    /* Pay-first while LATEST KOT ONLY is active also prints full cumulative KOT before FINAL BILL. */
    await clearJobs();
    const pf = await api('/api/orders', { method: 'POST', body: { takeaway: true } });
    orderIds.push(pf.id);
    await addItem(pf.id, env.kitchen[0].id);
    await send(pf.id);
    await addItem(pf.id, env.kitchen[1].id);
    await clearJobs();
    await page.evaluate(async id => { await refresh(true); await A.pay(id, 'Cash', 5000, 'payfirst'); }, pf.id);
    allJobs = await jobs();
    ok(allJobs.length === 2 && !allJobs[0].text.includes('ADD-ON') && labels(allJobs[0]).join(',') === 'ticket 1,ticket 2' && allJobs[1].text.includes('FINAL BILL'), 'pay-first always prints full cumulative KOT before FINAL BILL even in LATEST KOT ONLY mode');

    /* ---- Part 2: FULL KOT mode with cumulative global batch numbering ---- */
    await page.locator('#s-ksend-seg button', { hasText: 'FULL KOT' }).click();
    await page.waitForFunction(() => ST.settings.kotSend === 'full', undefined, { timeout: 8000 });
    ok(await page.locator('#s-ksend-seg button.on').innerText() === 'FULL KOT', 'clicking FULL KOT saves and activates FULL KOT mode');
    await clearJobs();

    /* Kitchen-only sends always reprint all prior kitchen batches in FULL KOT mode. */
    const first = await newOrder();
    await addItem(first.id, env.kitchen[0].id);
    await send(first.id);
    allJobs = await jobs(); job = allJobs[allJobs.length - 1];
    ok(allJobs.length === 1 && (job.html.match(/kot-page/g) || []).length === 1, 'FULL KOT first send creates one print job with one kitchen ticket');
    ok(job.text.includes(env.kitchen[0].name) && labels(job).join(',') === 'ticket 1', 'FULL KOT first ticket is TICKET 1 with the first item');

    await addItem(first.id, env.kitchen[1].id, 2);
    await send(first.id);
    job = await lastJob();
    ok((await jobs()).length === 2 && labels(job).join(',') === 'ticket 1,ticket 2', 'FULL KOT second send is one new job labelled TICKET 1 and TICKET 2');
    ok(job.text.includes(env.kitchen[0].name) && job.text.includes(env.kitchen[1].name) && job.text.includes('2 x '), 'FULL KOT second ticket repeats the original item and adds the new quantity');

    await addItem(first.id, env.kitchen[2].id);
    await send(first.id);
    job = await lastJob();
    ok(labels(job).join(',') === 'ticket 1,ticket 2,ticket 3', 'FULL KOT third send preserves all three original batch numbers');
    ok([0, 1, 2].every(i => job.text.includes(env.kitchen[i].name)), 'FULL KOT third ticket contains the complete cumulative kitchen history');
    const stored = await api('/api/orders/' + first.id);
    ok(stored.sendSeq === 3 && stored.items.map(i => i.batchNo).join(',') === '1,2,3', 'backend stores persistent per-order batch numbers');

    await setMode('all');
    await addItem(first.id, env.kitchen[3].id);
    await send(first.id);
    allJobs = await jobs();
    job = allJobs[allJobs.length - 1];
    ok(allJobs.length === 4 && (job.html.match(/kot-page/g) || []).length === 1, 'ALL mode prints one combined document in one print job');
    ok(job.text.includes('KOT - ALL') && labels(job).join(',') === 'ticket 1,ticket 2,ticket 3,ticket 4', 'ALL ticket retains the global sequence through TICKET 4');
    ok([0, 1, 2, 3].every(i => job.text.includes(env.kitchen[i].name)), 'ALL ticket contains every sent item');

    await clearJobs();
    await send(first.id);
    ok((await jobs()).length === 0, 'send with nothing pending creates no duplicate print job');

    /* A cafe-only send prints only Cafe, but numbering remains global to the order. */
    await setMode('split');
    await clearJobs();
    const second = await newOrder();
    await addItem(second.id, env.kitchen[0].id);
    await send(second.id);
    ok(labels(await lastJob()).join(',') === 'ticket 1', 'mixed-station fixture starts with food-only TICKET 1');

    await addItem(second.id, env.cafe[0].id);
    await send(second.id);
    allJobs = await jobs();
    job = allJobs[allJobs.length - 1];
    ok(allJobs.length === 2 && (job.html.match(/kot-page/g) || []).length === 1, 'cafe-only second send creates one Cafe document and no Kitchen reprint');
    ok(job.text.includes('CAFE ORDER TICKET') && !job.text.includes('KITCHEN ORDER TICKET'), 'second send prints Cafe only');
    ok(labels(job).join(',') === 'ticket 2' && job.text.includes(env.cafe[0].name), 'Cafe-only output keeps global TICKET 2 rather than renumbering to 1');

    await addItem(second.id, env.cafe[1].id);
    await send(second.id);
    job = await lastJob();
    ok((await jobs()).length === 3 && labels(job).join(',') === 'ticket 2,ticket 3', 'next Cafe send reprints its complete history as TICKET 2 and TICKET 3');
    ok(job.text.includes(env.cafe[0].name) && job.text.includes(env.cafe[1].name) && !job.text.includes(env.kitchen[0].name), 'Cafe cumulative ticket includes both drinks and no food');

    await addItem(second.id, env.kitchen[1].id);
    await addItem(second.id, env.cafe[2].id);
    await send(second.id);
    allJobs = await jobs();
    job = allJobs[allJobs.length - 1];
    ok(allJobs.length === 4 && (job.html.match(/kot-page/g) || []).length === 2, 'mixed fourth send renders Kitchen and Cafe together in ONE print job');
    ok(job.text.includes('KITCHEN ORDER TICKET') && job.text.includes('CAFE ORDER TICKET'), 'combined split job contains both station titles');
    const pages = await page.evaluate(() => [...document.querySelectorAll('#print-root .kot-page')].map(el => ({
      text: el.textContent.replace(/\s+/g, ' ').trim(),
      labels: [...el.querySelectorAll('.kot-batch-label')].map(x => x.textContent.trim().toLowerCase())
    })));
    ok(labels(pages[0]).join(',') === 'ticket 1,ticket 4' && pages[0].text.includes(env.kitchen[0].name) && pages[0].text.includes(env.kitchen[1].name), 'Kitchen page contains its full history with global Tickets 1 and 4');
    ok(labels(pages[1]).join(',') === 'ticket 2,ticket 3,ticket 4' && pages[1].text.includes(env.cafe[0].name) && pages[1].text.includes(env.cafe[1].name) && pages[1].text.includes(env.cafe[2].name), 'Cafe page contains its full history with global Tickets 2, 3 and 4');

    /* Removing an earlier batch must not renumber later tickets. */
    await api(`/api/orders/${second.id}/bill`, { method: 'POST', body: {} });
    const beforeDelete = await api('/api/orders/' + second.id);
    const firstBatchItem = beforeDelete.items.find(i => i.batchNo === 1);
    await api(`/api/orders/${second.id}/items/${firstBatchItem.id}`, { method: 'DELETE' });
    await page.evaluate(async id => { await refresh(true); A.reprintCafe(id); }, second.id);
    job = await lastJob();
    ok(labels(job).join(',') === 'ticket 2,ticket 3,ticket 4', 'deleting TICKET 1 does not renumber later Cafe tickets');

    await page.evaluate(id => A.reprintAll(id), second.id);
    job = await lastJob();
    ok((await jobs()).length === 6 && labels(job).join(',') === 'ticket 2,ticket 3,ticket 4', 'manual ALL reprint also preserves original numbers after an earlier batch is removed');
    ok([0, 1, 2].every(i => job.text.includes(env.cafe[i].name)) && job.text.includes(env.kitchen[1].name), 'manual ALL reprint contains all surviving food and drink history');

    ok(errors.length === 0, `no browser errors${errors.length ? ': ' + errors.join(' | ').slice(0, 200) : ''}`);
  } catch (e) { fatal = e; }
  finally {
    for (const id of orderIds) { try { await api(`/api/orders/${id}?force=1`, { method: 'DELETE' }); } catch {} }
    try { await api('/api/settings', { method: 'POST', body: { kotMode: originalMode, kotSend: originalSend } }); } catch {}
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.stack || fatal.message) : ''));
    await browser.close();
    process.exit(fail || fatal ? 1 : 0);
  }
})();
