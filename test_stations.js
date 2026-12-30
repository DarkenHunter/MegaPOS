/* Stations, barista, KOT options, waiter suggestions UI test (non-destructive). */
const { chromium } = require('playwright');
const B = 'http://localhost:3000';
let P = 0, F = 0, fatal = null;
const ok = (c, m) => { if (c) { P++; console.log('  \u2713 ' + m); } else { F++; console.log('  \u2717 FAIL ' + m); } };

(async () => {
  const TS = Date.now().toString().slice(-5);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('dialog', d => d.dismiss().catch(() => {}));
  await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  try {
    await page.goto(B + '/#/tables', { waitUntil: 'networkidle' });
    await page.waitForSelector('.tc');
    /* normalize print settings — a previously aborted run must never cascade */
    await page.evaluate(async () => {
      await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kotMode: 'split', rollSize: '57', billStyle: '1', kotStyle: '1', addr: '', phone: '' }) });
      await refresh(true);
    });
    await page.waitForTimeout(400);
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
    ok(await page.evaluate(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiter === 'Wahid'; }), 'order created with Wahid as waiter');
    ok((await page.locator('.wb-chips').innerText()).includes('Wahid'), 'waiter chip shown in Handled by');
    const oid = await page.evaluate(() => location.hash.split('/').pop());

    /* ---- 2. wbox is a separate box under the order/bill card ---- */
    const pos = await page.evaluate(() => {
      const wb = document.querySelector('.wbox'), tk = document.querySelector('.card.ticket');
      if (!wb || !tk) return false;
      const a = wb.getBoundingClientRect(), b = tk.getBoundingClientRect();
      return a.top >= b.bottom - 6 && Math.abs(a.left - b.left) < 8 && Math.abs(a.width - b.width) < 10;
    });
    ok(pos, 'Handled by box sits directly under the order card in the sidebar (same column, same width)');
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
    ok((await page.locator('.menu .mi', { hasText: 'Fresh Lime Soda' }).innerText()).includes('Cafe'), '☕ Cafe tag on drinks menu card');

    /* ---- 4. send: ONE print job containing cumulative Kitchen + Cafe pages, waiter name on KOT ---- */
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(1000);
    const printed = await page.evaluate(() => window.__printed || 0);
    ok(printed === 1, `split send uses one print job for both stations: ${printed}`);
    const pr = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok((pr.match(/kot-page/g) || []).length === 2 && pr.includes('CAFE ORDER TICKET') && pr.includes('KITCHEN ORDER TICKET'), 'split job renders Kitchen and Cafe together as two pages');
    ok(!pr.includes('rc-logo'), 'no old-style logo markup on KOT (style 1 uses r-logo)');
    ok(pr.includes('Waiter: Wahid'), 'KOT carries waiter name');
    await page.evaluate(id => A.printKOT(ST.orders.find(x => x.id === id), kotGroups(ST.orders.find(x => x.id === id), 'kitchen'), 'kitchen'), oid);
    await page.waitForTimeout(300);
    const kstruct = await page.evaluate(() => ({
      kids: [...document.querySelectorAll('#print-root .kot-kid')].map(k => k.innerText.trim()),
      meta: ((document.querySelector('#print-root .kot-meta') || document.querySelector('#print-root .r-meta')) || {}).innerText || '',
      title: (document.querySelector('#print-root .r-title') || {}).innerText || '',
      hasDash: !!(document.querySelector('#print-root .kot-dash') || document.querySelector('#print-root .r-dash'))
    }));
    ok(kstruct.kids.length === 2 && kstruct.kids.some(k => k.includes('Mutton Kacchi')) && kstruct.kids.some(k => k.includes('Chicken Kebab')), 'kitchen ticket: combo children indented under plate name');
    const tlabel = await page.evaluate(oid => { const el = document.querySelector('#print-root .r-tk, #print-root .rc-tk'); const o = ST.orders.find(x => x.id === oid); const tn = (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '').replace(/^Table /, ''); return el ? { txt: el.innerText.trim().replace(/\u00a0/g, ' ').toUpperCase(), want: ('TABLE : ' + tn + '  ' + (o.guests || 0) + ' GUESTS').toUpperCase(), st: (s => ({ a: s.textAlign, w: +s.fontWeight, caps: s.textTransform }))(getComputedStyle(el)) } : null; }, oid);
    ok(tlabel && tlabel.txt === tlabel.want && tlabel.st.a === 'center' && tlabel.st.w >= 700 && tlabel.st.caps === 'uppercase', `table KOT: TABLE : n + guests centered bold caps (${tlabel && JSON.stringify(tlabel.txt)})`);
    ok((kstruct.meta + ' ' + kstruct.title).includes('#') && kstruct.meta.toLowerCase().includes('waiter: wahid'), 'ticket meta line: table · #orderNo · time · waiter');
    ok(kstruct.hasDash, 'dashed divider under meta line');
    await page.waitForTimeout(400);
    const kot = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(kot.includes('KITCHEN ORDER TICKET'), 'kitchen KOT title');
    ok(kot.includes('Mutton Kacchi') && kot.includes('Chicken Kebab') && !kot.includes('Sweet Lassi'), 'combo split: kacchi+kebab in kitchen ticket, lassi not');
    ok(kot.includes('৳') && /class="r-bl2"/.test(kot) && /\d+ x [\d,]+/.test(kot), 'KOT shows prices like the bill: amount + "qty x unit" line');

    /* ---- 5. kitchen board: kitchen lines only + barista sidebar; barista board ---- */
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector('.kcard');
    const ktxt = await page.evaluate(() => [...document.querySelectorAll('.kcard')].map(k => k.textContent).join(' '));
    const kWork = await page.evaluate(() => [...document.querySelectorAll('.kcard .ki')].map(k => k.textContent).join(' '));
    ok(!kWork.includes('Fresh Lime Soda') && !kWork.includes('Sweet Lassi'), 'kitchen board hides drinks (work lines)');
    ok(ktxt.includes('Mutton Kacchi'), 'kitchen board shows combo food components');
    ok(ktxt.includes('Cafe:'), 'kitchen card notes pending cafe items');
    await page.evaluate(() => A.go('/barista'));
    await page.waitForSelector('.kcard', { timeout: 8000 });
    const btxt = await page.evaluate(() => [...document.querySelectorAll('.kcard')].map(k => k.textContent).join(' '));
    ok(btxt.includes('Fresh Lime Soda') && btxt.includes('Sweet Lassi'), 'barista board shows drinks incl. combo lassi');
    const kiSize = await page.locator('.kcard .ki').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const khSize = await page.locator('.kcard .kh').first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    ok(kiSize >= 14 && kiSize <= 16 && khSize >= 11 && khSize <= 13, `board text at reduced size (items ${kiSize}px, header ${khSize}px)`);
    ok(!btxt.includes('Mutton Kacchi'), 'barista board hides food');
    const ordNo = await page.evaluate(oid => ST.orders.find(x => x.id === oid).no, oid);
    const myCard = page.locator('.kcard', { hasText: '#' + ordNo });
    ok(await myCard.count() === 1 && (await myCard.locator('.kbtn', { hasText: 'Mark ready' }).count()) === 1, 'cafe card (this order) has Mark ready');
    /* separate entities: mark the DRINKS ready — kitchen card must STAY in Cooking */
    await myCard.locator('.kbtn', { hasText: 'Mark ready' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && !!o.baristaDoneAt && o.status === 'cooking'; }, ordNo, { timeout: 8000 });
    ok(true, 'cafe Mark ready sets baristaDoneAt WITHOUT touching order status');
    ok((await myCard.locator('.kbtn', { hasText: 'Served' }).count()) === 1, 'cafe ready column shows Served button');
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector('.kcard');
    ok(await page.locator('.kcard', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Mark ready' }).count() === 1, 'kitchen board STILL cooking — separate entity ✓');
    await page.evaluate(() => A.go('/barista'));
    await page.waitForSelector('.kcard');
    await page.locator('.kcard', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Served' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && !!o.baristaServedAt && o.status === 'cooking'; }, ordNo, { timeout: 8000 });
    ok(true, 'cafe Served marks baristaServedAt, order status untouched');
    ok(await page.evaluate(no => ![...document.querySelectorAll('.kcard')].some(c => c.innerText.includes('#' + no)), ordNo), 'cafe card leaves the board after drinks served');

    /* ---- 5b. kitchen batches: add-on while cooking -> 'new' divider; after ready -> both columns + 'cooked earlier' ---- */
    await page.evaluate(oid => { location.hash = '#/t/' + oid; }, oid);
    await page.waitForSelector('.menu .mi');
    await page.locator('.menu .mi', { hasText: 'Butter Naan' }).first().click();
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.length > 0 && o.items.every(i => i.sentAt); }, ordNo, { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector('.kcard');
    const cookCard = page.locator('.kcard', { hasText: '#' + ordNo });
    ok(await cookCard.count() === 1, 'cooking add-on: one kitchen card (cooking col)');
    ok((await cookCard.locator('.kdiv span.new').count()) === 1 && (await cookCard.locator('.kdiv span.new').innerText()).toLowerCase() === 'new', 'divider with corner label NEW between batches');
    const lastB = await cookCard.locator('.ki').last().innerText();
    ok(lastB.includes('Butter Naan'), 'new batch sits UNDER the original items');
    await cookCard.locator('.kbtn', { hasText: 'Mark ready' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.kstatus === 'cooked'); }, ordNo, { timeout: 8000 });
    const rdCard = page.locator('.kcard', { hasText: '#' + ordNo });
    ok(await rdCard.count() === 1 && (await rdCard.getAttribute('class')).includes('ready'), 'card moved to Ready col');
    ok((await rdCard.locator('.ktag.kc').count()) >= 2, 'lines tagged purple COOKED');
    /* add-on sent AFTER ready: new cooking card + ready card both present */
    await page.evaluate(oid => { location.hash = '#/t/' + oid; }, oid);
    await page.waitForSelector('.menu .mi');
    await page.locator('.menu .mi', { hasText: 'Plain Rice' }).first().click();
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.length > 0 && o.items.every(i => i.sentAt); }, ordNo, { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector('.kcard');
    ok(await page.locator('.kcard', { hasText: '#' + ordNo }).count() === 2, 'order shows in BOTH columns (cooked meal waiting + add-on cooking)');
    const firstLine = await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('.ki').first().innerText();
    ok(firstLine.includes('Plain Rice'), 'new batch ON TOP of the cooking card');
    ok((await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('.kdiv span.old').last().innerText()).toLowerCase() === 'cooked earlier', 'divider says COOKED EARLIER above the old batch');
    /* serve the cooked meal: ready card leaves, cooking card keeps served lines in green */
    await page.locator('.kcard.ready', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Served' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.status === 'served'; }, ordNo, { timeout: 8000 });
    ok(await page.locator('.kcard.ready', { hasText: '#' + ordNo }).count() === 0, 'ready card leaves after Served');
    ok(await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).count() === 1, 'cooking card STAYS (add-on still cooking)');
    const servDiv = (await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('.kdiv span.old').first().innerText()).toLowerCase();
    ok(servDiv === 'served earlier' && (await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('.ktag.ks').count()) >= 2, 'old batch tagged green SERVED under SERVED EARLIER divider');
    const ksEl = await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('span.kstrike').first();
    ok(await ksEl.count() === 1 && (await ksEl.evaluate(el => getComputedStyle(el).textDecorationLine)).includes('line-through'), 'served items STRUCK THROUGH (line-through + muted)');
    /* finish the add-on: mark ready -> cooking card leaves, ready card returns; serve -> board clear */
    await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Mark ready' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.kstatus !== 'cooking'); }, ordNo, { timeout: 8000 });
    ok(await page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo }).count() === 0, 'cooking card leaves when nothing is cooking');
    await page.locator('.kcard.ready', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Served' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.kstatus === 'served'); }, ordNo, { timeout: 8000 });
    ok(await page.locator('.kcard', { hasText: '#' + ordNo }).count() === 0, 'kitchen board clear once everything is served');

    /* ---- 5c. cafe batches: same divider/tag display driven by drinks ---- */
    await page.evaluate(oid => { location.hash = '#/t/' + oid; }, oid);
    await page.waitForSelector('.menu .mi');
    await page.locator('.menu .mi', { hasText: 'Fresh Lime Soda' }).first().click();
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.length > 0 && o.items.every(i => i.sentAt); }, ordNo, { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => A.go('/barista'));
    await page.waitForSelector('.kcard');
    const cCard = page.locator('.kcard', { hasText: '#' + ordNo });
    ok(await cCard.count() === 1, 'cafe preparing card for the new drink');
    await cCard.locator('.kbtn', { hasText: 'Mark ready' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.cstatus === 'cooked' || i.cstatus === 'served'); }, ordNo, { timeout: 8000 });
    ok((await page.locator('.kcard', { hasText: '#' + ordNo }).locator('.ktag.kc').count()) >= 1, 'cafe ready card shows COOKED tag on the drink');
    await page.evaluate(oid => { location.hash = '#/t/' + oid; }, oid);
    await page.waitForSelector('.menu .mi');
    await page.locator('.menu .mi', { hasText: 'Sweet Lassi' }).first().click();
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.length > 0 && o.items.every(i => i.sentAt); }, ordNo, { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => A.go('/barista'));
    await page.waitForSelector('.kcard');
    ok(await page.locator('.kcard', { hasText: '#' + ordNo }).count() === 2, 'cafe: drinks in both columns (ready drink waiting + new one preparing)');
    const prepCard = page.locator('.kcard:not(.ready)', { hasText: '#' + ordNo });
    ok((await prepCard.locator('.ki').first().innerText()).includes('lassi') || (await prepCard.locator('.ki').first().innerText()).includes('Lassi'), 'new drink on top of preparing card');
    await page.locator('.kcard.ready', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Served' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.cstatus !== 'cooked'); }, ordNo, { timeout: 8000 });
    ok((await prepCard.locator('.kdiv span.old').first().innerText()).toLowerCase() === 'served earlier', 'cafe divider SERVED EARLIER above the served drink');
    await prepCard.locator('.kbtn', { hasText: 'Mark ready' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.cstatus !== 'cooking'); }, ordNo, { timeout: 8000 });
    await page.locator('.kcard.ready', { hasText: '#' + ordNo }).locator('.kbtn', { hasText: 'Served' }).click();
    await page.waitForFunction(no => { const o = ST.orders.find(x => x.no === no); return o && o.items.every(i => !i.sentAt || i.cstatus === 'served'); }, ordNo, { timeout: 8000 });
    ok(await page.locator('.kcard', { hasText: '#' + ordNo }).count() === 0, 'cafe board clear after final serve');

    /* ---- 6. KOT reprint buttons: kitchen (black utensils) + cafe (cup, drinks only) ---- */
    await page.evaluate(id => { location.hash = '#/t/' + id; }, oid);
    await page.waitForSelector('.kotrow');
    ok((await page.locator('.kotrow .btn.kk svg').count()) === 1, 'kitchen reprint button with black utensils icon');
    ok((await page.locator('.kotrow .btn.cc svg').count()) === 1, 'cafe reprint button with cup icon (drinks only)');
    ok((await page.locator('.kotrow .btn.aa').count()) === 1 && (await page.locator('.kotrow .btn.aa').innerText()).trim() === 'ALL', 'ALL button present in the kotrow');
    const rr = await page.evaluate(() => {
      const aa = document.querySelector('.kotrow .btn.aa').getBoundingClientRect(), cc = document.querySelector('.kotrow .btn.cc').getBoundingClientRect();
      return { left: aa.right <= cc.left + 4, h: Math.round(aa.height) };
    });
    ok(rr.left && rr.h === 42, 'ALL button sits LEFT of the cafe button, same size');
    const rp = await page.evaluate(() => {
      const b = document.querySelector('.kotrow .btn.kk'), pr = document.querySelector('.acts .btn.print');
      const br = b.getBoundingClientRect(), prr = pr.getBoundingClientRect();
      const cc = document.querySelector('.kotrow .btn.cc').getBoundingClientRect();
      const bill = [...document.querySelectorAll('.acts > .btn')].find(x => x.textContent.trim() === 'Bill').getBoundingClientRect();
      return { under: br.left >= prr.left - 6 && br.right <= prr.right + 6 && br.top > prr.top, h: Math.round(br.height),
               ccUnderBill: cc.left >= bill.left - 6 && cc.right <= bill.right + 6 && cc.top > bill.top, ccH: Math.round(cc.height),
               black: getComputedStyle(document.querySelector('.kotrow .btn.kk svg')).fill };
    });
    ok(rp.under && rp.h === 42, `kitchen button same size & under prebill print (${rp.h}px)`);
    ok(rp.ccUnderBill && rp.ccH === 42, 'cafe button under the Bill button, same size');
    ok(rp.black === 'rgb(0, 0, 0)', 'utensils icon is black');
    const p1 = await page.evaluate(() => window.__printed);
    await page.locator('.kotrow .btn.kk').click();
    await page.waitForTimeout(500);
    const klOnly = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(await page.evaluate(() => window.__printed) === p1 + 1 && klOnly.includes('KITCHEN ORDER TICKET') && !klOnly.includes('CAFE ORDER TICKET'), 'kitchen button prints ONLY the kitchen ticket');
    await page.locator('.kotrow .btn.cc').click();
    await page.waitForTimeout(500);
    const clOnly = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(await page.evaluate(() => window.__printed) === p1 + 2 && clOnly.includes('CAFE ORDER TICKET') && !clOnly.includes('KITCHEN ORDER TICKET'), 'cafe button prints ONLY the drinks ticket');
    ok(clOnly.includes('Sweet Lassi') || clOnly.includes('Fresh Lime Soda'), 'cafe ticket carries the drinks');
    const p3 = await page.evaluate(() => window.__printed);
    await page.locator('.kotrow .btn.aa').click();
    await page.waitForTimeout(500);
    const allAgain = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(await page.evaluate(() => window.__printed) === p3 + 1 && allAgain.includes('KOT - ALL'), 'ALL button reprints the combined ticket titled KOT - ALL');
    ok(allAgain.includes('Mutton Kacchi') && allAgain.includes('Sweet Lassi'), 'KOT - ALL carries food and drinks');

    /* ---- 7. settings: KOT Print Settings OFF / ALL / SPLIT ---- */
    await page.evaluate(() => A.go('/admin/settings'));
    await page.waitForSelector('#s-kot-seg');
    const segCard = await page.evaluate(() => {
      const c = [...document.querySelectorAll('.card')].find(x => x.querySelector('#s-kot-seg'));
      return c ? c.querySelector('.ch').textContent.trim() : null;
    });
    ok(segCard === 'KOT Print Settings', 'KOT Print Settings is its own card — got: ' + segCard);
    ok(await page.evaluate(() => !!document.querySelector('#s-roll-seg')), 'print roll size card present');
    ok(await page.evaluate(() => ST.settings.kotMode === 'split'), 'SPLIT is the default mode (migrated from kotPrint on)');
    await page.locator('#s-kot-seg button', { hasText: 'ALL' }).click();
    await page.waitForFunction(() => ST.settings.kotMode === 'all', undefined, { timeout: 8000 });
    ok(true, 'ALL mode saved instantly');
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector('.tk-tabs');
    const before = await page.evaluate(() => window.__printed || 0);
    await page.evaluate(() => A.takeaway());
    await page.waitForSelector('#tk-n');
    await page.fill('#tk-n', 'Barista probe');
    await page.locator('#modal-root .macts .btn', { hasText: 'Create' }).click();
    await page.waitForSelector('.tkbar', { timeout: 8000 });
    const pid = await page.evaluate(() => location.hash.split('/').pop());
    await page.locator('.menu .mi', { hasText: 'Indian Biryani Combo' }).click();
    await page.waitForTimeout(400);
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => window.__printed || 0);
    ok(after === before + 1, 'ALL mode: send prints exactly ONE ticket');
    const allTk = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(allTk.includes('KOT - ALL') && allTk.includes('Mutton Kacchi') && allTk.includes('Sweet Lassi'), 'ALL ticket (KOT - ALL) carries food AND drinks together');
    const cups = await page.evaluate(() => [...document.querySelectorAll('#print-root .cupmark')].length);
    const afterName = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#print-root .kot-row, #print-root .kot-kid')].find(r => r.innerText.includes('Sweet Lassi'));
      return row ? /<\/b><svg class="cupmark"/.test(row.innerHTML) || (row.querySelector('b + svg.cupmark') !== null) : false;
    });
    ok(cups >= 2, 'cup marker on both cafe lines (parent + child) — got ' + cups);
    ok(afterName, 'cup marker sits AFTER the name');
    ok(!await page.evaluate(() => document.querySelector('#print-root').innerHTML.includes('☕')), 'no emoji cup on the ticket');
    await page.evaluate(() => A.go('/admin/settings'));
    await page.waitForSelector('#s-kot-seg');
    await page.locator('#s-kot-seg button', { hasText: 'OFF' }).click();
    await page.waitForFunction(() => ST.settings.kotMode === 'off', undefined, { timeout: 8000 });
    ok(true, 'OFF mode saved instantly');
    await page.evaluate(id => { location.hash = '#/t/' + id; }, pid);
    await page.waitForSelector('.menu .mi');
    const b2 = await page.evaluate(() => window.__printed || 0);
    await page.locator('.menu .mi', { hasText: 'Mineral Water' }).click();
    await page.waitForTimeout(400);
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForTimeout(900);
    ok(await page.evaluate(() => window.__printed || 0) === b2, 'OFF mode: send prints nothing');
    await page.evaluate(() => A.go('/admin/settings'));
    await page.waitForSelector('#s-kot-seg');
    await page.locator('#s-kot-seg button', { hasText: 'SPLIT' }).click();
    await page.waitForFunction(() => ST.settings.kotMode === 'split', undefined, { timeout: 8000 });
    ok(true, 'SPLIT mode restored');
    /* ---- 7b. Show money toggle: off = old price-less KOT, on = bill prices ---- */
    await page.waitForSelector('#s-kot-money');
    ok(await page.evaluate(() => ST.settings.kotMoney === true && document.querySelector('#s-kot-money').classList.contains('on')), 'Show money defaults ON');
    await page.locator('#s-kot-money').click();
    await page.waitForFunction(() => ST.settings.kotMoney === false, undefined, { timeout: 8000 });
    ok(true, 'Show money OFF saved instantly');
    await page.evaluate(id => A.reprintKOT(id), oid);
    await page.waitForTimeout(400);
    const noMoney = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(!noMoney.includes('৳') && !noMoney.includes('r-bl2') && /class="r-it kot-row"/.test(noMoney) && noMoney.includes('kot-qty'), 'money OFF: KOT prints the old price-less rows (qty× column, no amounts)');
    await page.waitForSelector('#s-kot-money');
    await page.locator('#s-kot-money').click();
    await page.waitForFunction(() => ST.settings.kotMoney === true, undefined, { timeout: 8000 });
    await page.evaluate(id => A.reprintKOT(id), oid);
    await page.waitForTimeout(400);
    ok(await page.evaluate(() => { const h = document.getElementById('print-root').innerHTML; return h.includes('৳') && h.includes('r-bl2'); }), 'money ON: KOT prices return');
    /* ---- 7c. print roll size 57/80 ---- */
    await page.waitForSelector('#s-roll-seg');
    ok(await page.evaluate(() => (ST.settings.rollSize || '57') === '57'), 'default roll size 57');
    await page.locator('#s-roll-seg button', { hasText: '80 mm' }).click();
    await page.waitForFunction(() => ST.settings.rollSize === '80', undefined, { timeout: 8000 });
    ok(true, 'roll size 80 saved instantly');
    await page.evaluate(() => A.rollCss());
    const pg = await page.evaluate(() => (document.getElementById('roll-style') || {}).textContent || '');
    ok(pg.includes('80mm'), '@page switched to 80mm — got ' + pg);
    await page.evaluate(id => A.reprintKOT(id), oid);
    await page.waitForTimeout(400);
    const w80 = await page.evaluate(() => document.getElementById('print-root').classList.contains('roll80'));
    ok(w80, 'print-root flagged roll80 (width 76mm)');
    await page.locator('#s-roll-seg button', { hasText: '57 mm' }).click();
    await page.waitForFunction(() => (ST.settings.rollSize || '57') === '57', undefined, { timeout: 8000 });
    ok(true, 'roll size back to 57');
    /* ---- 7d. print style card + restaurant location/mobile ---- */
    await page.waitForSelector('#s-bstyle-seg');
    ok(await page.locator('#s-kstyle-seg').count() === 1, 'Print style card with bill + KOT toggles');
    ok(await page.evaluate(() => (ST.settings.billStyle || '1') === '1' && (ST.settings.kotStyle || '1') === '1'), 'default print styles = Style 1 (bill + KOT)');
    ok(await page.locator('#s-addr').count() === 1 && await page.locator('#s-phone').count() === 1, 'restaurant location + mobile fields in Restaurant card');
    await page.fill('#s-addr', 'Gulshan 2, Dhaka 1212');
    await page.fill('#s-phone', '01712-345678');
    await page.locator('.card .btn', { hasText: 'Save' }).first().click();
    await page.waitForFunction(() => ST.settings.addr === 'Gulshan 2, Dhaka 1212' && ST.settings.phone === '01712-345678', undefined, { timeout: 8000 });
    ok(true, 'location + mobile saved');
    await page.evaluate(id => A.printBill(id), oid);
    await page.waitForTimeout(400);
    const b1h = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(await page.evaluate(() => !!document.querySelector('#print-root .rcpt1')), 'bill prints in Style 1');
    ok(b1h.includes('Gulshan 2, Dhaka 1212') && b1h.includes('01712-345678'), 'location + mobile print under the restaurant name');
    ok(b1h.includes('PRE-BILL') && b1h.includes('DATE:') && b1h.toUpperCase().includes('WAITERS:'), 'style 1 header/meta lines');
    ok(b1h.toUpperCase().includes('INDIAN BIRYANI COMBO'), 'items uppercased');
    const gapPx = await page.evaluate(() => { const el = document.querySelector('#print-root .rcpt1 .r-bl'); return el ? getComputedStyle(el).paddingTop : ''; });
    ok(gapPx === '4.34px', `bill item gap tuned -30% (padding-top ${gapPx})`);
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1 .r-bl .nm')).textTransform) === 'uppercase', 'bill item names uppercase');
    ok(parseFloat(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1 .r-bl')).fontSize)) === 12, 'bill items 12px (kept)');
    ok(parseFloat(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1 .r-meta')).fontSize)) === 10, 'bill meta shrunk to 10px (-2px)');
    ok(parseFloat(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1 .r-tot')).fontSize)) === 12.5, 'calculations kept at 12.5px');
    ok(await page.evaluate(() => { const e = document.querySelector('#print-root .rcpt1 .r-bl2'); return !!e && /^\d+ x [\d,]+$/.test(e.textContent.trim()); }), 'bill rows carry the "qty x unit" second line');
    await page.evaluate(id => A.reprintAll(id), oid);
    await page.waitForTimeout(400);
    const k1h = await page.evaluate(() => document.getElementById('print-root').innerHTML);
    ok(await page.evaluate(() => !!document.querySelector('#print-root .rcpt1.kot')), 'KOT prints in Style 1');
    ok(k1h.includes('৳') && k1h.includes('r-bl2'), 'KOT style 1 carries the bill price lines');
    ok(k1h.includes('Ticket 1') && k1h.includes('Ticket 2') && !k1h.includes('ADD-ON'), 'cumulative KOT keeps original TICKET labels instead of NEW/ADD-ON badges');
    const kgap = await page.evaluate(() => { const el = document.querySelector('#print-root .rcpt1.kot .r-bl'); return el ? getComputedStyle(el).paddingTop : ''; });
    ok(kgap === '3.1px', `kot item gap -50% (padding-top ${kgap})`);
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1.kot .r-bl b')).textTransform) === 'uppercase', 'kot item names uppercase');
    ok(parseFloat(await page.evaluate(() => getComputedStyle(document.querySelector('#print-root .rcpt1.kot .r-bl')).fontSize)) === 12, 'kot items 12px (kept)');
    const kunit = await page.evaluate(() => ((document.querySelector('#print-root .rcpt1.kot .r-bl2') || {}).textContent || '').trim());
    ok(/^\d+ x [\d,]+$/.test(kunit), `kot second line is "qty x unit" (${kunit})`);
    ok(k1h.includes('Mutton Kacchi'), 'combo children present on style 1 KOT');
    /* toggle both to style 2 -> previous templates */
    await page.locator('#s-bstyle-seg button', { hasText: 'Style 2' }).click();
    await page.waitForFunction(() => ST.settings.billStyle === '2', undefined, { timeout: 8000 });
    await page.evaluate(id => A.printBill(id), oid);
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => !!document.querySelector('#print-root .rcpt') && !document.querySelector('#print-root .rcpt1')), 'bill style 2 renders previous design');
    await page.locator('#s-kstyle-seg button', { hasText: 'Style 2' }).click();
    await page.waitForFunction(() => ST.settings.kotStyle === '2', undefined, { timeout: 8000 });
    await page.evaluate(id => A.reprintAll(id), oid);
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => !!document.querySelector('#print-root .rcpt.kot') && !document.querySelector('#print-root .rcpt1')), 'KOT style 2 renders previous design');
    ok(await page.evaluate(() => { const e = document.querySelector('#print-root .rcpt.kot .rc-bl2'); return !!e && /^\d+ x [\d,]+$/.test(e.textContent.trim()); }), 'KOT style 2 carries "qty x unit" prices like the bill');
    /* Show money off in style 2 -> old price-less rows, then back on */
    await page.locator('#s-kot-money').click();
    await page.waitForFunction(() => ST.settings.kotMoney === false, undefined, { timeout: 8000 });
    await page.evaluate(id => A.reprintAll(id), oid);
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => { const r = document.getElementById('print-root'); return !r.innerHTML.includes('৳') && !r.querySelector('.rc-bl2') && !!r.querySelector('.rcpt.kot .kot-row .kot-qty'); }), 'KOT style 2 money OFF: old price-less rows');
    await page.locator('#s-kot-money').click();
    await page.waitForFunction(() => ST.settings.kotMoney === true, undefined, { timeout: 8000 });
    /* back to style 1 (default) */
    await page.locator('#s-bstyle-seg button', { hasText: 'Style 1' }).click();
    await page.waitForFunction(() => ST.settings.billStyle === '1', undefined, { timeout: 8000 });
    await page.locator('#s-kstyle-seg button', { hasText: 'Style 1' }).click();
    await page.waitForFunction(() => ST.settings.kotStyle === '1', undefined, { timeout: 8000 });
    ok(true, 'print styles restored to Style 1');
    /* ---- 7b. admin menu search ---- */
    await page.evaluate(() => A.go('/admin/menu'));
    await page.waitForSelector('#adm-q');
    const total = await page.evaluate(() => ST.menu.length);
    await page.fill('#adm-q', 'kacchi');
    await page.waitForTimeout(500);
    const hits = await page.locator('.card .mrow').count();
    ok(hits > 0 && hits < total, `admin menu search filters (${hits}/${total})`);
    await page.fill('#adm-q', '');
    await page.waitForTimeout(400);
    ok(await page.locator('.card .mrow').count() === total, 'clearing search restores all rows');
    /* ---- 9. HANDLED BY chips model: optional waiter, promote, guests stepper ---- */
    const nw = await page.evaluate(async () => {
      const st = await (await fetch('/api/state')).json();
      const busy = new Set(st.orders.filter(o => o.status !== 'paid').map(o => o.tableId));
      const ft = st.tables.find(t => !busy.has(t.id));
      const r = await (await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId: ft.id, guests: 2, waiter: '' }) })).json();
      return r.id;
    });
    ok(!!nw, 'order opened without waiter (optional)');
    await page.evaluate(id => { location.hash = '#/t/' + id; }, nw);
    await page.waitForSelector('.wbox');
    ok((await page.locator('.wb-none').innerText()).includes('No waiter yet'), 'wbox shows No-waiter-yet empty state');
    await page.locator('.wb-plus').click();
    await page.waitForSelector('#wb-new');
    await page.fill('#wb-new', 'Roman');
    await page.locator('.wb-add .mini', { hasText: 'Add' }).click();
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiter === 'Roman'; }, undefined, { timeout: 8000 });
    ok(true, 'added waiter becomes primary chip');
    const g0 = await page.evaluate(() => ST.orders.find(x => x.id === location.hash.split('/').pop()).guests);
    await page.evaluate(id => A.guests(id, 1), nw);
    await page.waitForFunction(g0 => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.guests === g0 + 1; }, g0, { timeout: 8000 });
    ok(true, 'guests stepper updates the order');
    await page.locator('.wb-chip button').first().click(); await page.click('#ask-yes');
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiter === '' && (o.waiters || []).length === 0; }, undefined, { timeout: 8000 });
    ok(true, 'removing last chip -> waiter-less again, box stays');
    ok((await page.locator('.wb-none').count()) === 1, 'No-waiter-yet state returns');
    // add-input UX: suggestion click fills, cancel ✕ restores empty state, no-match shows temporary hint
    await page.locator('.wb-plus').click();
    await page.waitForSelector('#wb-new');
    ok((await page.locator('.wb-none').count()) === 0, 'typing mode replaces the No-waiter-yet text');
    await page.fill('#wb-new', 'zzq');
    await page.waitForSelector('.wb-add .wdd-none', { timeout: 5000 });
    ok((await page.locator('.wb-add .wdd-none').innerText()).includes('temporary'), 'no-match hint in add-input');
    await page.fill('#wb-new', 'Jub');
    await page.waitForSelector('.wb-add .wdd-item', { timeout: 5000 });
    await page.locator('.wb-add .wdd-item').first().click();
    ok((await page.inputValue('#wb-new')) !== '', 'clicking suggestion fills the add-input');
    await page.locator('.wb-x').click();
    await page.waitForSelector('.wb-none', { timeout: 5000 });
    ok(await page.evaluate(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && !o.waiter && !(o.waiters || []).length; }), 'cancel ✕ leaves the order waiter-less');
    // KOT with no waiter prints Waiter: —
    await page.evaluate(id => {
      const o = ST.orders.find(x => x.id === id);
      A.printKOT(o, [{ qty: 1, name: 'Probe item', sel: [], note: null }], 'kitchen');
    }, nw);
    await page.waitForTimeout(300);
    ok((await page.evaluate(() => document.getElementById('print-root').innerText)).includes('Waiter: —'), 'waiter-less KOT prints Waiter: —');
    await page.evaluate(id => api(`/api/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ waiter: 'Ripa', waiters: ['Karim'] }) }), nw);
    await page.waitForTimeout(500);
    await page.locator('.wb-chip button').first().click(); await page.click('#ask-yes');
    await page.waitForFunction(() => { const o = ST.orders.find(x => x.id === location.hash.split('/').pop()); return o && o.waiter === 'Karim' && (o.waiters || []).length === 0; }, undefined, { timeout: 8000 });
    ok(true, 'removing first chip promotes the next waiter');
    await page.evaluate(async id => { await fetch('/api/orders/' + id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } }); }, nw);
    ok(true, 'section-9 order cleaned up');

    /* ---- 10. menu editor: component rows per station + station-tagged options ---- */
    await page.evaluate(() => A_modals.item(null));
    await page.waitForSelector('#compedit', { state: 'attached' });
    ok((await page.locator('#compedit .optedit').count()) === 0, 'new item starts with zero component rows');
    await page.evaluate(() => A.compAdd());
    await page.fill('#mc-0', 'Test Comp A | 3');
    await page.evaluate(() => A.compAdd());
    await page.fill('#mc-1', 'Test Comp B');
    await page.selectOption('#mcs-1', 'barista');
    await page.evaluate(() => A.optAdd());
    await page.fill('#og-0', 'Drinks');
    await page.fill('#oc-0', 'Cola');
    await page.selectOption('#os-0', 'barista');
    await page.fill('#m-name', '#TE Combo Rows ' + TS);
    await page.fill('#m-price', '120');
    await page.evaluate(() => A.saveItem(null));
    await page.waitForTimeout(700);
    const mi = await page.evaluate(ts => { const m = ST.menu.find(x => x.name === '#TE Combo Rows ' + ts); return m ? { id: m.id, comps: m.components, opts: m.opts } : null; }, TS);
    ok(mi && (mi.comps || []).length === 2 && mi.comps[0].station === 'kitchen' && mi.comps[1].station === 'barista', 'component rows saved with per-row stations');
    ok(mi && (mi.opts || []).length === 1 && mi.opts[0].station === 'barista' && mi.opts[0].c[0].l === 'Cola', 'option group saved with station');
    const oid2 = await page.evaluate(async mid => {
      const st = await (await fetch('/api/state')).json();
      const busy = new Set(st.orders.filter(o => o.status !== 'paid').map(o => o.tableId));
      const ft = st.tables.find(t => !busy.has(t.id));
      const r = await (await fetch('/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId: ft.id, guests: 2, waiter: 'Roman' }) })).json();
      await fetch(`/api/orders/${r.id}/items`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ menuId: mid, qty: 1, sel: [{ g: 'Drinks', l: 'Cola' }] }) });
      await fetch(`/api/orders/${r.id}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return r.id;
    }, mi.id);
    const routed = await page.evaluate(async oid2 => {
      const st = await (await fetch('/api/state')).json();
      const o = st.orders.find(x => x.id === oid2);
      return { k: kotLines(o, 'kitchen').map(l => l.name + '|' + l.sel.map(s => s.l).join(',')), b: kotLines(o, 'barista').map(l => l.name) };
    }, oid2);
    ok(routed.k.length === 1 && routed.k[0] === 'Test Comp A|', 'kitchen line = kitchen component; barista option excluded from kitchen sel — got ' + JSON.stringify(routed));
    const standalone = await page.evaluate(() => kotGroups({ items: [{ sentAt: 1, name: 'Platter', station: 'kitchen', components: [], sel: [{ g: 'Drink', l: 'Lassi', d: 0, station: 'barista' }] }] }, 'barista').map(l => l.name));
    ok(standalone.includes('Drink: Lassi'), 'barista option with NO barista component = standalone line');
    const gqty = await page.evaluate(async oid2 => {
      const st = await (await fetch('/api/state')).json();
      const o = st.orders.find(x => x.id === oid2);
      return kotGroups(o, 'kitchen').map(l => l.name + ':' + (l.children || []).map(k => k.qty + '×' + k.name).join(','));
    }, oid2);
    ok(gqty.join(';').includes('3×Test Comp A'), 'component qty "| 3" parsed → recipe child 3× — got ' + JSON.stringify(gqty));
    await page.evaluate(async ([oid2, mid]) => {
      await fetch('/api/orders/' + oid2 + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
      await fetch('/api/menu/' + mid, { method: 'DELETE', headers: { 'X-Confirm': '1' } });
    }, [oid2, mi.id]);
    ok(true, 'section-10 order + test item cleaned up');

    // cleanup probe + restore toggle
    await page.evaluate(async OID => {
      const st = await (await fetch('/api/state')).json();
      for (const o of st.orders.filter(o => o.customerName === 'Barista probe' && o.status !== 'paid')) await fetch('/api/orders/' + o.id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
      if (OID && st.orders.find(o => o.id === OID && o.status !== 'paid')) await fetch('/api/orders/' + OID + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
      await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kotMode: 'split', billStyle: '1', kotStyle: '1', kotMoney: true, addr: '', phone: '' }) });
    }, oid);
    ok(await page.evaluate(async () => (await (await fetch('/api/state')).json()).settings.kotMode) === 'split', 'kotMode restored to split');

    /* ---- 8. bill logo circle 44px ---- */
    await page.evaluate(id => A.printBill(id), oid);
    await page.waitForTimeout(400);
    const logo = await page.evaluate(() => {
      const el = document.querySelector('#print-root .rc-logo, #print-root .r-logo');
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
        for (const o of st.orders.filter(o => (o.waiter === 'Wahid' && o.status !== 'paid') || o.customerName === 'Barista probe')) await fetch('/api/orders/' + o.id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
        await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kotMode: 'split', billStyle: '1', kotStyle: '1', rollSize: '57' }) });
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
