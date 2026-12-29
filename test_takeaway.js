/* Takeaway / parcel Phase-1 UI test — non-destructive: restores settings; leaves demo rows only. */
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

  /* pre-clean: known settings state + drop leftover empty test takeaways */
  await fetch(B + '/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tkParcelFee: 0, tkPayFirst: false, tkLabel: 'Takeaway' }) });
  try {
    /* purge residue takeaways from any previously crashed run */
    await page.evaluate(async () => {
      const st = await (await fetch(B + '/api/state')).json();
      const s = st._state || st;
      for (const o of (s.orders || []).filter(x => x.takeaway && /Karim UI test/.test(x.customerName || ''))) await fetch(B + '/api/orders/' + o.id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
    });
    const st0 = await (await fetch(B + '/api/state')).json();
    for (const o of st0.orders.filter(x => x.takeaway && ((x.status === 'open' && !x.items.length) || (x.paidEarly && x.status !== 'paid'))))
      await fetch(B + '/api/orders/' + o.id, { method: 'DELETE', headers: { 'X-Confirm': '1' } });
  } catch (e) { console.log('pre-clean skipped:', e.message); }

  try {
    await page.goto(B + '/#/tables', { waitUntil: 'networkidle' });
    await page.waitForSelector('.tc', { timeout: 15000 });

    /* 1. tables tile */
    ok(await page.locator('.tc.tk').count() === 0, 'takeaway tile removed from tables grid');

    /* 2. takeaway modal + create with customer */
    await page.locator('.head .btn', { hasText: 'Takeaway order' }).click();
    await page.waitForSelector('#tk-n');
    ok((await page.locator('#modal-root h3').innerText()).includes('New'), 'takeaway modal opens (delegate fixed)');
    await page.fill('#tk-n', 'Karim UI test');
    await page.fill('#tk-p', '01812345678');
    await page.fill('#tk-t', '18:30');
    await page.locator('#modal-root .macts .btn', { hasText: 'Create' }).click();
    await page.waitForSelector('.tkbar', { timeout: 10000 });
    const h1 = (await page.locator('.head h1').innerText()).trim();
    ok(/^Takeaway · T-\d+ #\d+$/.test(h1), `order view title "${h1}"`);
    ok(await page.inputValue('#tk-name') === 'Karim UI test', 'customer name saved + echoed');
    ok(await page.inputValue('#tk-phone') === '01812345678', 'phone saved + echoed');
    ok(await page.inputValue('#tk-time') === '18:30', 'pickup time echoed');
    ok(await page.locator('.tkpaid').count() === 0, 'no paid-early chip in pay-later mode');
    ok((await page.locator('.sum').innerText()).includes('Parcel packing'), 'parcel row in summary');
    const tokPayLater = (h1.match(/T-\d+/) || [])[0];

    /* 3. add item, send to kitchen */
    await page.locator('.menu .mi').first().click();
    await page.waitForFunction(() => document.querySelectorAll('.ticket .row').length > 0, { timeout: 8000 }).catch(() => {});
    ok(await page.locator('.ticket .row').count() > 0, 'item added to order');
    ok((await page.locator('.ticket .ch').innerText()).includes('parcel'), 'ticket header shows parcel');
    await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).click();
    await page.waitForFunction(() => document.querySelector('.sum .g') && /\d/.test(document.querySelector('.sum .g').textContent), { timeout: 8000 });
    ok(/VAT 5%/.test(await page.locator('.sum').innerText()), 'VAT line present');
    ok(await page.locator('.acts .btn', { hasText: 'Bill' }).count() === 1, 'bill button present');
    await page.waitForFunction(() => (window.__printed || 0) >= 1, undefined, { timeout: 8000 }).catch(() => {}); /* send's auto-KOT has landed */
    await page.evaluate(t => A.printBill(ST.orders.find(x => x.token === t).id), tokPayLater);
    await page.waitForTimeout(500);
    const puTxt = await page.evaluate(() => document.getElementById('print-root').innerText);
    ok(puTxt.includes('PICKUP:') && puTxt.indexOf('CUSTOMER:') < puTxt.indexOf('PICKUP:'), 'pickup time prints right after CUSTOMER on the takeaway bill');

    /* 3b. image-27 button restyle: grey send pill, white bill pill, circular print */
    const sendBg = await page.evaluate(() => getComputedStyle(document.querySelector('.acts .btn:not(.light):not(.purple)')).backgroundColor);
    ok(!sendBg.includes('156, 163, 175'), `send button black when active (${sendBg})`);
    ok((await page.evaluate(() => getComputedStyle(document.querySelector('.acts .btn.print')).borderRadius)).includes('21px'), 'print button same shape as tables billing');
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('.acts')).display) === 'grid', 'acts row uses tables billing grid');
    ok(!(await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).innerText()).includes('('), 'send label matches image (no count)');

    /* 4. kitchen board shows parcel + token */
    await page.evaluate(() => A.go('/kitchen'));
    await page.waitForSelector(`.kcard:has-text("${tokPayLater}")`, { timeout: 10000 });
    const kt = await page.locator('.kcard', { hasText: tokPayLater }).first().innerText();
    ok(kt.includes(tokPayLater) && kt.includes('#'), `kitchen card: ${kt.split('\n')[0]}`);

    /* 5. orders list row */
    await page.evaluate(() => A.go('/orders'));
    await page.waitForSelector('.lrow');
    ok(await page.locator('.lrow', { hasText: 'Karim UI test' }).count() >= 1, 'orders list shows customer + token');

    /* 5b. takeaway tabs page: nav beside Tables, tab states, click-through */
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector('.tk-tab');
    const posOk = await page.evaluate(() => {
      const bs = [...document.querySelectorAll('.nav button')].filter(b => ['Tables', 'Takeaway', 'Orders', 'Kitchen', 'Bills'].includes(b.textContent.trim()));
      const t = bs.find(b => b.textContent.trim() === 'Tables'), k = bs.find(b => b.textContent.trim() === 'Takeaway');
      return !!(t && k && (t.compareDocumentPosition(k) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    ok(posOk, 'nav: Takeaway tab sits beside Tables');
    const cookTab = page.locator('.tk-tab', { hasText: tokPayLater });
    ok(await cookTab.count() === 1, 'tab for takeaway order on counter board');
    ok((await cookTab.getAttribute('class')).includes('s-cooking'), 'cooking tab purple state');
    const bare = await (await fetch(B + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tableId: null }) })).json();
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector(`.tk-tab:has-text("${bare.token}")`);
    ok((await page.locator('.tk-tab', { hasText: bare.token }).getAttribute('class')).includes('s-open'), 'new takeaway tab neutral state');
    await fetch(B + '/api/orders/' + bare.id, { method: 'DELETE', headers: { 'X-Confirm': '1' } });
    await cookTab.click();
    await page.waitForSelector('.tkbar', { timeout: 8000 });
    ok(true, 'tab click opens order to modify');
    await page.locator('.head .btn.light', { hasText: 'Takeaway' }).click();
    await page.waitForSelector('.tk-tab');
    ok(await page.locator('.tk-tab', { hasText: tokPayLater }).count() === 1, 'back button returns to tabs page');

    /* 5c. bill review: parcel row editable inline + quick-amount chips */
    await page.locator('.tk-tab', { hasText: tokPayLater }).click();
    await page.waitForSelector('.tkbar');
    await page.locator('.acts .btn', { hasText: 'Bill' }).click();
    await page.waitForSelector('#pf-val', { timeout: 8000 });
    const bh = await page.locator('#modal-root h3').innerText();
    ok(bh.includes(tokPayLater), `bill review title shows token (${bh})`);
    ok((await page.locator('#modal-root').innerText()).includes('Parcel packing'), 'parcel row in bill review');
    await page.fill('#pf-val', '25');
    await page.dispatchEvent('#pf-val', 'change');
    await page.waitForTimeout(900);
    const chk = await page.evaluate(() => { const o = ST.orders.find(x => x.customerName === 'Karim UI test' && x.status !== 'paid'); return { flat: o.parcelFlat, parcel: o.parcel, sub: o.sub, vat: o.vat, total: o.total }; });
    ok(chk.flat === 25 && chk.parcel === 25, 'inline parcel edit applies');
    ok(chk.total === chk.sub + chk.parcel + chk.vat, 'total recomputed with packing');
    await page.evaluate(() => A.parcelModal(ST.orders.find(x => x.customerName === 'Karim UI test' && x.status !== 'paid').id));
    await page.waitForSelector('#pf-flat');
    ok(await page.locator('#modal-root .pill', { hasText: '\u09F3' }).count() === 4, 'packing popup quick amounts 10/20/50/100');
    await page.locator('#modal-root .pill', { hasText: '\u09F350' }).click();
    ok(await page.inputValue('#pf-flat') === '50', 'chip fills amount');
    await page.evaluate(() => A.close());
    await page.waitForTimeout(300);

    /* 6. bills view loads (pay-later order not settled yet → not listed) */
    await page.evaluate(() => A.go('/bills'));
    await page.waitForSelector('#bill-q').catch(() => {});
    const billRowsBefore = await page.locator('.lrow').count();

    /* 7. settings card: fee + pay-first ON */
    await page.evaluate(() => A.go('/admin/settings'));
    await page.waitForSelector('#s-tk-fee');
    ok(await page.locator('#s-tk-label').count() === 1, 'Settings takeaway card present');
    await page.fill('#s-tk-fee', '15');
    await page.check('#s-tk-payfirst');
    await page.locator('.card .btn', { hasText: 'Save' }).first().click();
    await page.waitForTimeout(800);

    /* 8. new takeaway inherits fee + pay-first button */
    await page.evaluate(() => A.go('/takeaway'));
    await page.waitForSelector('.tk-tab');
    await page.locator('.head .btn', { hasText: 'New takeaway order' }).click();
    await page.waitForSelector('#tk-n');
    await page.fill('#tk-n', 'Karim UI test');
    await page.fill('#tk-p', '01812345678');
    await page.locator('#modal-root .macts .btn', { hasText: 'Create' }).click();
    await page.waitForSelector('.tkbar', { timeout: 10000 });
    const sumTxt2 = (await page.locator('.sum').innerText()).replace(/\s+/g, ' ');
    ok(/Parcel packing ৳15/.test(sumTxt2), `flat fee 15 inherited (${sumTxt2.slice(0, 120)})`);
    const payBtn = page.locator('.acts .btn', { hasText: 'Pay & print token' });
    ok(await payBtn.count() === 1, 'pay-first combined button shown');
    ok(await page.locator('.acts .btn', { hasText: 'Send to kitchen' }).count() === 0, 'send hidden in pay-first open state');

    /* 9. add item → pay & print token (cash) */
    await page.locator('.menu .mi').first().click().catch(() => {});
    await page.waitForTimeout(600);
    if (await payBtn.count() === 1 && await payBtn.isEnabled()) {
      await payBtn.click();
      await page.waitForSelector('#modal-root h3', { timeout: 8000 });
      const mh = await page.locator('#modal-root h3').innerText();
      ok(mh.includes('Pay & print token') && /T-\d+ #\d+/.test(mh), `pay modal header "${mh}"`);
      await page.locator('#modal-root button', { hasText: 'Cash' }).first().click();
      await page.waitForSelector('#cash-amt', { timeout: 8000 });
      await page.fill('#cash-amt', '2000');
      await page.locator('#cash-ok').click();
      await page.waitForSelector('.tkpaid', { timeout: 10000 });
      ok((await page.locator('.tkpaid').innerText()).includes('Paid early'), 'paid-early chip after pay-first');
      ok(await page.locator('.acts .btn', { hasText: 'Sent to kitchen' }).count() === 1, 'auto-sent after pay-first');
      ok(await page.locator('.acts .btn', { hasText: 'Collect' }).count() === 0, 'no collect button while cooking (appears when ready)');
      ok(await page.evaluate(() => window.__printed >= 1), 'receipt printed via pay-first');
      const pr = await page.evaluate(() => document.getElementById('print-root').innerHTML);
      ok(/T-\d+ #\d+/.test(pr), 'receipt header has token + order no');
      ok(!pr.includes('🥡'), 'no parcel icon on the takeaway bill');
      const tk = await page.locator('#print-root .r-tk, #print-root .rc-tk').first();
      ok(await tk.count() === 1 && (await tk.innerText()).trim().toUpperCase() === 'TAKEAWAY', 'centered bold TAKEAWAY label');
      const tkSt = await tk.evaluate(el => { const s = getComputedStyle(el); return { a: s.textAlign, w: +s.fontWeight, caps: s.textTransform }; });
      ok(tkSt.a === 'center' && tkSt.w >= 700, `TAKEAWAY is centered + bold (${tkSt.a}, ${tkSt.w})`);
      ok(pr.toUpperCase().includes('CUSTOMER:') && pr.toUpperCase().includes('KARIM UI TEST'), 'CUSTOMER: name line on the takeaway bill');
      ok(pr.toLowerCase().includes('parcel packing'), 'receipt parcel line');
      ok(pr.toUpperCase().includes('KARIM UI TEST'), 'receipt shows the customer name (CUSTOMER: line)');
      ok(!pr.toLowerCase().includes('waiter'), 'takeaway bill has NO waiter line');

      /* 9b. kitchen: Mark ready → order view Collect & close → paid + token in bills */
      const tkTok = await page.evaluate(() => { const o = ST.orders.find(x => x.paidEarly && x.status !== 'paid'); return o ? o.token : null; });
      ok(!!tkTok, `pay-first order identified (${tkTok})`);
      await page.evaluate(t => { const o = ST.orders.find(x => x.token === t); A.printKOT(o, kotGroups(o, 'kitchen'), 'kitchen'); }, tkTok);
      await page.waitForTimeout(300);
      const ktNw = await page.evaluate(() => document.getElementById('print-root').innerText);
      ok(!ktNw.toLowerCase().includes('waiter') && ktNw.length > 20, 'takeaway KOT has NO waiter line');
      const tkNo = await page.evaluate(t => ST.orders.find(x => x.token === t).no, tkTok);
      const tkLabel = page.locator('#print-root .r-tk, #print-root .rc-tk').first();
      ok(ktNw.includes('#' + tkNo) && await tkLabel.count() === 1 && (await tkLabel.evaluate(el => { const s = getComputedStyle(el); return s.textAlign === 'center' && +s.fontWeight >= 700 && s.textTransform === 'uppercase'; })), 'takeaway KOT: #orderNo under title + TAKEAWAY centered bold caps');
      ok(!ktNw.includes('🥡'), 'no parcel icon on takeaway KOT');
      await page.evaluate(() => A.go('/kitchen'));
      const tkCard = page.locator('.kcard', { hasText: tkTok }).first();
      await tkCard.waitFor({ timeout: 10000 });
      await tkCard.locator('.kbtn', { hasText: 'Mark ready' }).click();
      await page.waitForSelector('.kcard:has-text("Collect")', { timeout: 10000 });
      await page.evaluate(() => A.go('/takeaway'));
      await page.waitForSelector('.tk-tab');
      const readyTab = page.locator('.tk-tab.s-ready', { hasText: tkTok });
      ok(await readyTab.count() === 1, 'ready tab turns yellow');
      await page.evaluate(t => { const o = ST.orders.find(x => x.token === t); location.hash = '#/t/' + o.id; }, tkTok);
      await page.waitForSelector('.tkpaid', { timeout: 10000 });
      const collBtn = page.locator('.acts .btn', { hasText: 'Collect & close' });
      ok(await collBtn.count() === 1, 'collect & close button on ready pay-first order');
      await collBtn.click();
      await page.waitForTimeout(1200);
      const gone = await page.evaluate(async t => {
        const st = await (await fetch('/api/state')).json();
        return { closed: !st.orders.find(x => x.token === t), bill: st.todayPaid.find(b => b.token === t) };
      }, tkTok);
      ok(gone.closed, 'pay-first order closed after collect');
      const fin = await page.evaluate(async t => { const st = await (await fetch('/api/state')).json(); const b = (st._state || st).todayPaid.find(x => x.token === t); return b; }, tkTok);
      if (fin && fin.id) { await page.evaluate(id => A.printBill(id), fin.id); await page.waitForTimeout(300);
        ok((await page.evaluate(() => document.getElementById('print-root').innerText)).includes('FINAL BILL'), 'paid bill prints titled FINAL BILL'); }
      ok(!!gone.bill, 'collected token appears in bills today');
      await page.evaluate(() => A.go('/takeaway'));
      await page.waitForSelector('.tk-tab');
      ok(await page.locator('.tk-tab.s-done', { hasText: tkTok }).count() === 1, 'collected tab turns green');
    } else ok(false, 'pay-first flow could not start');

    /* 10. dashboard chip */
    await page.goto(B + '/#/admin', { waitUntil: 'networkidle' });
    const dashOk = await page.waitForFunction(() => {
      const card = document.querySelector('.paycard') && document.querySelector('.paycard').closest('.card');
      return card && card.textContent.includes('Takeaway today') && card.textContent.includes('Dine-in today');
    }, { timeout: 15000 }).then(() => true).catch(() => false);
    ok(dashOk, 'dashboard takeaway/dine-in chips');

    /* 11. bills search matches customer name/phone */
    await page.goto(B + '/#/bills', { waitUntil: 'networkidle' });
    await page.waitForSelector('#bill-q').catch(() => {});
    await page.fill('#bill-q', 'Karim UI test');
    await page.waitForTimeout(700);
    const hitsName = await page.locator('.lrow').count();
    ok(hitsName >= 1, `bills search by name → ${hitsName} row(s)`);
    await page.fill('#bill-q', '01812345678');
    await page.waitForTimeout(700);
    ok(await page.locator('.lrow').count() >= 1, 'bills search by phone');
    await page.fill('#bill-q', tokPayLater);
    await page.waitForTimeout(700);
    ok(await page.locator('.lrow').count() === 0, `unsettled token ${tokPayLater} not in bills yet`);
  } catch (e) { fatal = e; }
  finally {
    /* leave no residue: remove takeaways created by this run (all named Karim UI test) */
    await fetch(B + '/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tkParcelFee: 0, tkPayFirst: false, tkLabel: 'Takeaway' }) }).catch(() => {});
    try {
      const stC = await (await fetch(B + '/api/state')).json();
      for (const o of stC.orders.filter(x => x.takeaway && x.customerName === 'Karim UI test'))
        await fetch(B + '/api/orders/' + o.id + '?force=1', { method: 'DELETE', headers: { 'X-Confirm': '1' } });
    } catch (e) {}
    const stR = await fetch(B + '/api/state').then(r => r.json()).catch(() => null);
    ok(stR && stR.settings.tkParcelFee === 0 && stR.settings.tkPayFirst === false, 'settings restored (fee 0, pay-first off)');
    ok(stR && !stR.orders.some(x => x.takeaway && x.customerName === 'Karim UI test'), 'no residue orders left');
    ok(errors.length === 0, `no page errors ${errors.length ? '· ' + errors.join(' | ').slice(0, 200) : ''}`);
    await browser.close();
    if (fatal) { console.error('FATAL', fatal); process.exit(2); }
    console.log(`\nRESULT: ${P} pass, ${F} fail`);
    process.exit(F ? 1 : 0);
  }
})();
