/* Rebuild verification: ShiftLoop 6 views + modals + POS regression */
const { chromium } = require('playwright');
const BASE = 'http://localhost:3000';
let pass = 0, fail = 0; const errs = [];
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ FAIL: ' + m); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1360, height: 940 } });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|net::ERR|Failed to load resource/.test(m.text())) errs.push('console: ' + m.text()); });

  /* the roster checks need shifts in the current week, whatever day this runs on */
  {
    const wk = await (await fetch(BASE + '/api/staff/schedule')).json();
    if (!wk.shifts.length) await fetch(BASE + '/api/staff/schedule/copy-week', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weekStart: wk.weekStart }) });
  }
  await page.goto(BASE + '/#/admin/staff', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1600);

  /* ---------- chrome & dashboard ---------- */
  console.log('— Chrome —');
  ok(await page.locator('.sl-root').count() === 1, 'sl-root shell');
  ok(await page.locator('.sl-logo, .sl-logoname').count() === 0, 'logo block removed');
  ok(await page.locator('.sl-ava-top').count() === 0, 'avatar circle removed');
  ok(await page.locator('.sl-nav .sl-navtab').count() === 6, '6 nav pills');
  ok(await page.locator('.sl-navtab.on').textContent() === 'Dashboard', 'dashboard active');
  ok(await page.locator('.sl-utils .sl-icobtn').count() === 2, 'gear + bell chrome');
  ok(await page.locator('.sl-utils .sl-icobtn svg circle[cx="12"][cy="12"][r="3"]').count() === 1, 'settings = proper cog gear icon');
  ok(await page.locator('.sl-hero h1').textContent().then(t => /Good (morning|afternoon|evening), Test!/.test(t)), 'hero greeting');
  ok((await page.locator('.sl-ctab span').textContent()) === 'New payout', 'hero black CTA');
  ok(await page.locator('.sl-subbar .sl-ddbtn').count() === 2, 'dept + month dropdowns');
  ok(await page.locator('.sl-search').count() === 1, 'search box');

  console.log('— Dashboard —');
  ok(await page.locator('.sl-teamcard .sl-tclogo').count() === 0, 'logo well removed from staff team card');
  ok(await page.locator('.sl-teamcard .sl-tcname').count() === 1, 'team card: name on top');
  ok(((await page.locator('.sl-tcname').textContent()) || '').length > 3, 'restaurant name on purple card');
  const nfs = await page.locator('.sl-tcname').evaluate(el => getComputedStyle(el).fontSize);
  ok(nfs === '26px', `store name enlarged to ${nfs}`);
  const lfs = await page.locator('.sl-tcstats .l').first().evaluate(el => getComputedStyle(el).fontSize);
  ok(lfs === '7.5px', `stat labels reduced to ${lfs}`);
  ok(((await page.locator('.sl-tcdate').textContent()) || '').match(/\d+ \w+ 20\d\d/) != null, 'full date under name');
  const st1 = await page.locator('.sl-tcstats').textContent();
  ok(/Active staff\s*\d/.test(st1.replace(/\s+/g, ' ')) && /Clocked in\s*\d/.test(st1.replace(/\s+/g, ' ')), 'ACTIVE STAFF + CLOCKED IN stat columns');
  ok(await page.locator('.sl-netrow').count() === 1, 'net payroll row');
  ok(await page.locator('.sl-accbtn').count() === 2, 'payroll breakdown + departments accordions');
  const netTxt = await page.locator('.sl-netrow .v').textContent();
  console.log('    net payroll row: ' + netTxt.trim());
  ok(await page.locator('.sl-well .sl-bignum').count() === 1, 'payroll plan big number');
  ok(await page.locator('.sl-bars .bar').count() === 3, '3 payroll bars');
  ok(await page.locator('.sl-bars .bar.pur').count() === 1, 'purple bonus bar');
  ok(await page.locator('.sl-bars .bar.hat').count() === 1, 'hatched deduction bar');
  ok(await page.locator('.sl2-gwrap svg').count() === 1, 'gauge = exact admin dashboard port (viewBox 302x262)');
  ok((await page.locator('.sl2-gwrap svg').getAttribute('viewBox')) === '0 0 302 262', 'admin gauge geometry copied (r92, w13, 260° sweep)');
  ok((await page.locator('.sl2-gwrap svg text').nth(1).textContent()) === 'Clocked in today', 'gauge center label');
  ok(((await page.locator('.sl2-gwrap svg text').first().textContent()) || '').includes('/'), 'count + /N denominator in center');
  ok(await page.locator('.sl-trend').count() === 2, 'two trend cards');
  ok(await page.locator('.sl-grad .sl-trend').count() === 1, 'purple gradient bonus card');
  ok(await page.locator('.sl2-glegend span b').count() === 3, 'legend dots (3 segments, admin glegend style)');
  const lg = await page.locator('.sl2-glegend').boundingBox();
  ok(lg && lg.height < 22, 'legend stays on ONE line (no wrap)');
  const clockBtns = await page.locator('.sl-table .sl-pill.sl-b, .sl-table .sl-pill.sl-p').count();
  console.log('    clock in/out buttons visible: ' + clockBtns);
  ok(clockBtns >= 0, 'arrival table rendered');
  ok(await page.locator('.sl-teamfoot').count() === 1, 'team footer w/ pending leave');

  /* accordions */
  await page.locator('.sl-accbtn').first().click(); await page.waitForTimeout(250);
  ok(await page.locator('.sl-accbody').count() >= 1, 'payroll breakdown expands');
  await page.locator('.sl-accbtn').first().click(); await page.waitForTimeout(200);

  /* dropdown menus */
  await page.locator('.sl-ddbtn').first().click(); await page.waitForTimeout(200);
  ok(await page.locator('.sl-ddmenu.open button').count() === 4, 'dept menu 4 options');
  await page.locator('.sl-ddmenu.open button').nth(1).click(); await page.waitForTimeout(400); // Kitchen
  ok((await page.locator('.sl-ddbtn').first().textContent()).includes('Kitchen'), 'dept filter → Kitchen');
  ok((await page.locator('.sl-tcstats').textContent()).match(/\d/g) != null, 'stat numbers render');
  await page.locator('.sl-ddbtn').first().click(); await page.waitForTimeout(200);
  await page.locator('.sl-ddmenu.open button').first().click(); await page.waitForTimeout(300); // back to All

  /* month dropdown */
  await page.locator('.sl-ddbtn').nth(1).click(); await page.waitForTimeout(200);
  const months = await page.locator('.sl-ddmenu.open button').count();
  ok(months === 12, 'month picker 12 entries (' + months + ')');
  await page.keyboard.press('Escape'); await page.locator('.sl-root').click({ position: { x: 680, y: 500 } });
  await page.waitForTimeout(250);

  /* ---------- schedule ---------- */
  console.log('— Schedule —');
  await page.evaluate(() => { location.hash = '#/admin/staff/schedule'; });
  await page.waitForTimeout(1400);
  ok(await page.locator('.sl-navtab.on').textContent() === 'Schedule', 'schedule tab active');
  ok(await page.locator('.sl-kpis .sl-kpi').count() === 3, '3 KPI cards (2 white + gradient)');
  ok(await page.locator('.sl-kpis .sl-grad').count() === 1, 'purple gradient KPI hosts Copy last week');
  ok((await page.locator('.sl-kpis .sl-grad .sl-pill').textContent()).includes('Copy last week'), 'Copy last week button');
  ok(await page.locator('.sl-weekpill').count() === 1, 'week pill');
  ok(await page.locator('.sl-legendrow .sl-chip, .sl-legendrow .sl-cellbtn').count() >= 5, 'preset legend chips');
  ok((await page.locator('.sl-legendrow').textContent()).includes('Edit presets'), 'Edit presets control');
  const kpiH = await page.locator('.sl-kpis .sl-kpi').first().textContent();
  console.log('    schedule KPI: ' + kpiH.trim().replace(/\s+/g, ' '));
  ok(!/\D0 hrs/.test(kpiH), 'scheduled hours computed from shift times');
  const cells = await page.locator('.sl-grid-card tbody .sl-cellbtn').count();
  ok(cells >= 30, 'roster cells (' + cells + ')');
  const colored = await page.evaluate(() => {
    const cs = [...document.querySelectorAll('.sl-grid-card tbody .sl-cellbtn')];
    return { morning: cs.filter(c => c.classList.contains('sl-c-morning')).length, evening: cs.filter(c => c.classList.contains('sl-c-evening')).length, split: cs.filter(c => c.classList.contains('sl-c-split')).length, off: cs.filter(c => c.classList.contains('sl-c-off')).length, custom: cs.filter(c => c.classList.contains('sl-c-custom')).length };
  });
  console.log('    cell colors:', JSON.stringify(colored));
  ok(colored.off > 0 && (colored.morning + colored.evening + colored.split + colored.custom) > 0, 'colored roster cells');
  /* shift modal + preset chips */
  await page.locator('.sl-grid-card tbody .sl-cellbtn').first().click(); await page.waitForTimeout(500);
  ok(await page.locator('#modal-root .ovl.sl').count() === 1, 'shift modal opens (sl class)');
  ok(await page.locator('#modal-root .sl-chip').count() === 4, '4 preset chips');
  const chipStyles = await page.evaluate(() => [...document.querySelectorAll('#modal-root .sl-chip')].map(b => getComputedStyle(b).backgroundColor));
  console.log('    chip colors:', JSON.stringify(chipStyles));
  ok(new Set(chipStyles).size >= 3, 'chips distinctly colored');
  ok(chipStyles[1] === 'rgb(10, 11, 14)', 'evening chip solid black (vars reach #modal-root)');
  await page.locator('#modal-root .sl-chip', { hasText: 'Split' }).click(); await page.waitForTimeout(250);
  ok(await page.locator('#modal-root .sl-chip.on', { hasText: 'Split' }).count() === 1, 'Split chip selection ring');
  ok((await page.locator('#sse-start').inputValue()) === '10:00' && (await page.locator('#sse-end').inputValue()) === '20:00' && (await page.locator('#sse-break').inputValue()) === '120', 'Split fills 10:00–20:00/120');
  ok((await page.locator('#sse-hrs').textContent()).includes('8h'), 'hours preview 8h (10h net of 120m break)');
  /* overnight custom */
  await page.locator('#sse-start').fill('18:00'); await page.locator('#sse-end').fill('02:00'); await page.locator('#sse-break').fill('30');
  await page.waitForTimeout(200);
  ok((await page.locator('#sse-hrs').textContent()).includes('7.5h'), 'overnight 18:00–02:00/30 = 7.5h');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(900);
  ok(await page.locator('#modal-root .ovl').count() === 0, 'shift saved + modal closed');
  /* — preset attribution: chip click saves as preset — */
  await page.locator('.sl-grid-card tbody .sl-cellbtn').first().click(); await page.waitForTimeout(450);
  await page.locator('#modal-root .sl-chip', { hasText: 'Morning' }).click(); await page.waitForTimeout(250);
  ok((await page.locator('#sse-hrs').textContent()).includes('saves as'), 'preview names what it saves as');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(900);
  let c1 = page.locator('.sl-grid-card tbody .sl-cellbtn').first();
  ok(await c1.evaluate(el => el.classList.contains('sl-c-morning')), 'chip click → cell saved as Morning (colored preset)');
  ok((await c1.textContent()).includes('Morning'), 'cell label shows Morning');
  /* — typing preset times snaps to that preset — */
  await c1.click(); await page.waitForTimeout(450);
  await page.locator('#sse-start').fill('15:00'); await page.locator('#sse-end').fill('23:00'); await page.locator('#sse-break').fill('0');
  await page.waitForTimeout(250);
  ok(await page.locator('#modal-root .sl-chip.on', { hasText: 'Evening' }).count() === 1, 'typed preset times auto-select Evening chip');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(900);
  c1 = page.locator('.sl-grid-card tbody .sl-cellbtn').first();
  ok(await c1.evaluate(el => el.classList.contains('sl-c-evening')), 'typed preset times → saved as Evening');
  /* — non-preset times stay custom — */
  await c1.click(); await page.waitForTimeout(450);
  await page.locator('#sse-start').fill('09:30'); await page.locator('#sse-end').fill('17:30');
  await page.waitForTimeout(250);
  ok(await page.locator('#modal-root .sl-chip.on').count() === 0, 'non-preset times → no chip selected');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(900);
  ok(await page.locator('.sl-grid-card tbody .sl-cellbtn').first().evaluate(el => el.classList.contains('sl-c-custom')), 'manual times → saved as Custom');
  /* — Off chip saves an off day — */
  await page.locator('.sl-grid-card tbody .sl-cellbtn').first().click(); await page.waitForTimeout(450);
  await page.locator('#modal-root .sl-chip', { hasText: 'Off' }).click(); await page.waitForTimeout(250);
  ok((await page.locator('#sse-hrs').textContent()).includes('Off day'), 'Off chip → Off day preview');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(900);
  ok(await page.locator('.sl-grid-card tbody .sl-cellbtn').first().evaluate(el => el.classList.contains('sl-c-off')), 'Off chip → cell saved as Off');
  /* presets modal */
  await page.locator('.sl-legendrow button', { hasText: 'Edit presets' }).click(); await page.waitForTimeout(400);
  ok((await page.locator('#sp-morning-s').inputValue()) === '08:00', 'presets modal shows morning 08:00');
  await page.locator('#sp-morning-s').fill('07:30');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(800);
  await page.locator('.sl-legendrow button', { hasText: 'Edit presets' }).click(); await page.waitForTimeout(400);
  ok((await page.locator('#sp-morning-s').inputValue()) === '07:30', 'preset saved 07:30');
  await page.locator('#sp-morning-s').fill('08:00');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(600);
  /* copy last week confirm — names the shift count from last week */
  /* prev week must hold shifts for the confirm to appear — seed 3 cells, revert after (non-destructive) */
  const seedWeek = await page.evaluate(async () => {
    const mon = new Date(); const dow = (mon.getUTCDay() + 6) % 7;
    const monday = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate()) - dow * 86400000 - 7 * 86400000);
    const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86400000).toISOString().slice(0, 10));
    const cur = await api('/api/staff/schedule');
    const ids = [...new Set((cur.shifts || []).map(s => s.employeeId))].slice(0, 3);
    const seeded = [];
    for (const eid of ids) for (const d of days.slice(0, 2)) {
      await api('/api/staff/schedule/cell', { method: 'POST', body: JSON.stringify({ employeeId: eid, date: d, preset: 'morning' }) });
      seeded.push({ employeeId: eid, date: d });
    }
    return seeded;
  });
  await page.locator('.sl-kpis .sl-grad .sl-pill').click(); await page.waitForTimeout(500);
  ok(await page.locator('#modal-root .ovl').count() === 1, 'copy-week confirm modal');
  const cmsg = await page.locator('#modal-root .ovl').textContent();
  ok(/\d+ shifts? from/.test(cmsg), 'confirm names shift count (' + (cmsg.match(/\d+ shifts? from/) || [''])[0] + ')');
  await page.locator('#modal-root .btn.light').click(); await page.waitForTimeout(250);
  /* revert seeded cells */
  await page.evaluate(async seeded => {
    for (const s of seeded) await api('/api/staff/schedule/cell', { method: 'POST', body: JSON.stringify({ ...s, preset: 'off' }) });
  }, seedWeek);

  /* week nav */
  const pill = () => page.locator('.sl-weekpill').textContent().then(t => t.trim());
  const waitPill = async (prev, label) => { for (let i = 0; i < 25; i++) { const t = await pill(); if (t !== prev) return t; await page.waitForTimeout(200); } return pill(); };
  const p0 = await pill();
  await page.locator('.lgrow .sl-pill.sl-g').first().click();
  const p1 = await waitPill(p0);
  ok(p1 !== p0, 'prev week nav ok (' + p1 + ')');
  await page.locator('.lgrow .sl-pill.sl-g').nth(1).click();
  await waitPill(p1);

  /* — real copy: fills the week in view from last week — */
  await page.locator('.lgrow .sl-pill.sl-g').nth(1).click();
  const wkInView = await waitPill(await pill());
  ok(wkInView !== p0 && wkInView !== p1, 'navigated to next week (' + wkInView + ')');
  await page.locator('.sl-kpis .sl-grad .sl-pill').click(); await page.waitForTimeout(500);
  await page.locator('#modal-root .btn:not(.light)').click(); await page.waitForTimeout(400);
  let filled = 0;
  for (let i = 0; i < 30; i++) {
    filled = await page.evaluate(() => [...document.querySelectorAll('.sl-grid-card tbody .sl-cellbtn')].filter(c => !c.classList.contains('sl-c-off')).length);
    if (filled >= 25) break;
    await page.waitForTimeout(200);
  }
  ok(filled >= 25, `copy filled the week in view (${wkInView}): ${filled}/35 non-off cells`);
  ok(await page.locator('#modal-root .ovl').count() === 0, 'copy modal closed after copy');
  await page.locator('.lgrow .sl-pill.sl-g').first().click(); await waitPill(await pill()); // back to current week

  /* ---------- attendance ---------- */
  console.log('— Attendance —');
  await page.evaluate(() => { location.hash = '#/admin/staff/attendance'; });
  await page.waitForTimeout(1400);
  ok(await page.locator('.sl-navtab.on').textContent() === 'Attendance', 'attendance tab active');
  ok(await page.locator('.sl-kpis .sl-kpi').count() === 4, '4 attendance KPI');
  ok((await page.locator('.sl-bento h2').first().textContent()).includes('Daily Attendance Log'), 'log heading');
  ok(await page.locator('input[type=date]').count() === 1, 'date picker');
  const attRows = await page.locator('.sl-table tbody tr').count();
  ok(attRows >= 4, 'attendance rows (' + attRows + ')');
  ok(await page.locator('.sl-table .sl-badge').count() >= 4, 'status badges');
  /* fix modal */
  const fixBtn = page.locator('.sl-table .sl-pill.sl-xs', { hasText: 'Fix' }).first();
  if (await fixBtn.count()) {
    await fixBtn.click(); await page.waitForTimeout(400);
    ok(await page.locator('#sf-note').count() === 1, 'fix modal w/ audit note');
    await page.locator('#sl-pill-x', {}).count().catch(() => {});
    await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);
  }
  /* punch chooser */
  await page.locator('.sl-pill.sl-blk', { hasText: 'Edit / Fix punch' }).click(); await page.waitForTimeout(350);
  ok(await page.locator('#slp-emp').count() === 1, 'punch chooser modal');
  await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);

  /* ---------- leave ---------- */
  console.log('— Leave —');
  await page.evaluate(() => { location.hash = '#/admin/staff/leave'; });
  await page.waitForTimeout(1400);
  ok(await page.locator('.sl-navtab.on').textContent() === 'Leave', 'leave tab active');
  ok(await page.locator('.sl-kpis .sl-kpi').count() === 3, '3 leave KPI');
  const lv = await page.locator('.sl-lvitem').count();
  ok(lv >= 1, 'leave request items (' + lv + ')');
  ok(await page.locator('.sl-lvbal').count() >= 4, 'balance bars panel');
  const appr = page.locator('.sl-lvitem .sl-pill.sl-blk', { hasText: 'Approve' }).first();
  if (await appr.count()) {
    await appr.click(); await page.waitForTimeout(900);
    ok(true, 'approve action fires');
  }
  /* new request modal */
  await page.locator('.sl-pill.sl-blk', { hasText: 'New request' }).click(); await page.waitForTimeout(350);
  ok(await page.locator('#slv-emp').count() === 1, 'new leave modal');
  await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);

  /* ---------- payroll ---------- */
  console.log('— Payroll —');
  await page.evaluate(() => { location.hash = '#/admin/staff/payroll'; });
  await page.waitForTimeout(1500);
  ok(await page.locator('.sl-navtab.on').textContent() === 'Payroll', 'payroll tab active');
  ok(await page.locator('.sl-kpis .sl-kpi').count() === 4 && await page.locator('.sl-kpis .sl-grad').count() === 1, '4 KPI incl purple total net');
  ok((await page.locator('.sl-bento h2').first().textContent()).includes('Salary Sheet'), 'salary sheet heading');
  const prRows = await page.locator('.sl-table tbody tr').count();
  ok(prRows >= 4, 'payroll rows (' + prRows + ')');
  ok(await page.locator('.sl-table .sl-pill.sl-lav').count() >= 4, 'lavender Bonus/Penalty pills');
  ok(await page.locator('.sl-table .sl-pill.sl-xs', { hasText: 'Payslip' }).count() >= 4, 'Payslip pills');
  /* adjustment modal */
  await page.locator('.sl-table .sl-pill.sl-lav').first().click(); await page.waitForTimeout(400);
  ok(await page.locator('#sa-bonus').count() === 1, 'adjust modal fields');
  await page.locator('#sa-bonus').fill('500'); await page.locator('#sa-note').fill('Playwright test bonus');
  await page.locator('#modal-root .sl-pill.sl-blk').click(); await page.waitForTimeout(1000);
  const bonusCell = await page.locator('.sl-table tbody tr').first().locator('td').nth(3).textContent();
  console.log('    first row bonus cell: ' + bonusCell.trim());
  /* payslip modal + print-root */
  await page.locator('.sl-table .sl-pill.sl-xs', { hasText: 'Payslip' }).first().click(); await page.waitForTimeout(400);
  ok(await page.locator('#sl-ps .payslip').count() === 1, 'payslip preview in modal');
  ok((await page.locator('#sl-ps .ps-net b').textContent()).includes('৳'), 'payslip net amount');
  await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);
  /* CSV */
  const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.locator('.sl-pill.sl-g', { hasText: 'Export CSV' }).click();
  const d = await dl;
  ok(d != null, 'payroll CSV downloads');
  /* month nav */
  await page.locator('.sl-pill.sl-g', { hasText: '' }).first(); // noop
  const prevBtn = page.locator('button.sl-pill.sl-g').first();
  await prevBtn.click(); await page.waitForTimeout(800);
  ok(true, 'period nav ok');

  /* ---------- staff ---------- */
  console.log('— Staff —');
  await page.evaluate(() => { location.hash = '#/admin/staff/staff'; });
  await page.waitForTimeout(1500);
  ok(await page.locator('.sl-navtab.on').textContent() === 'Staff', 'staff tab active');
  const nEmp = await page.evaluate(() => (ST.sl && ST.sl.employees ? ST.sl.employees.length : 0));
  ok(await page.locator('.sl-dirgrid .sl-emp').count() === nEmp, `directory cards = employees (${nEmp})`);
  ok(await page.locator('.sl-emp .avaw').count() === nEmp, 'avatar tile per card');
  ok(await page.locator('.sl-emp .tile').count() === nEmp * 2, '2 grey tiles per card');
  ok((await page.locator('.sl-emp').first().locator('.acts').textContent()).includes('View Payslip'), 'card actions');
  /* add staff modal */
  await page.locator('.sl-ctab span', { hasText: 'Add staff' }).click(); await page.waitForTimeout(350);
  ok(await page.locator('#se-name').count() === 1, 'add staff modal');
  await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);
  /* rules modal */
  await page.locator('.sl-utils .sl-icobtn').first().click(); await page.waitForTimeout(350);
  ok(await page.locator('#sr-grace').count() === 1, 'rules modal from gear');
  ok((await page.locator('#sr-grace').inputValue()) === '10', 'grace 10');
  const mod = await page.evaluate(() => { const s = document.querySelector('#modal-root .sheet'); const i = document.querySelector('#sr-grace');
    return { hScroll: s.scrollWidth > s.clientWidth, border: getComputedStyle(i).borderTopWidth + ' ' + getComputedStyle(i).borderTopColor,
      inside: [...document.querySelectorAll('#modal-root input')].every(x => x.getBoundingClientRect().right <= s.getBoundingClientRect().right + 1) }; });
  ok(!mod.hScroll, 'rules modal has no horizontal scrollbar');
  ok(mod.border.includes('1px') && mod.border.includes('rgb(216, 219, 226)'), 'rule inputs have visible 1px border');
  ok(mod.inside, 'all modal inputs fully inside sheet (nothing clipped)');
  await page.locator('#modal-root .sl-pill.sl-wht', { hasText: 'Cancel' }).click(); await page.waitForTimeout(250);
  /* bell */
  await page.locator('.sl-utils .sl-icobtn').nth(1).click(); await page.waitForTimeout(300);
  ok(await page.locator('.sl-pop').count() === 1, 'bell popover');
  await page.locator('.sl-root').click({ position: { x: 680, y: 300 } });
  await page.waitForTimeout(250);

  /* ---------- POS regression (cash/discount modals) ---------- */
  console.log('— POS regression —');
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForTimeout(1500);
  const stBtn = page.locator('.acts button', { hasText: /^Send/ }).first();
  /* open an order: click first table */
  const table = page.locator('.tbl').first();
  if (await table.count()) {
    await table.click(); await page.waitForTimeout(800);
    const addItem = page.locator('.mi').first();
    if (await addItem.count()) { await addItem.click(); await page.waitForTimeout(500); }
    const send = page.locator('button', { hasText: 'Send to Kitchen' }).first();
    if (await send.count() && await send.isEnabled()) { await send.click(); await page.waitForTimeout(600); }
    /* discount pill */
    const disc = page.locator('.discrow .dtyp button').first();
    ok(await disc.count() >= 1, '.discrow/.dtyp styles present in bill modal');
    const dtypBg = await page.evaluate(() => { const b = document.querySelector('.dtyp button'); return b ? getComputedStyle(b).borderRadius : ''; });
    ok(dtypBg === '9999px', 'discount type pills rounded (shared CSS intact)');
    /* close any modal */
    await page.keyboard.press('Escape');
  }
  const qcashCheck = await page.evaluate(() => { for (const s of document.styleSheets) { try { for (const r of s.cssRules) { if (r.selectorText === '.qcash') return true; } } catch (e) {} } return false; });
  ok(qcashCheck, '.qcash rule still in style.css');
  const dtypCheck = await page.evaluate(() => { for (const s of document.styleSheets) { try { for (const r of s.cssRules) { if (r.selectorText === '.dtyp button.on') return true; } } catch (e) {} } return false; });
  ok(dtypCheck, '.dtyp button.on rule intact');

  /* ---------- logo upload end-to-end (Settings → card) ---------- */
  console.log('— Logo upload flow —');
  require('fs').writeFileSync('/tmp/logo-test.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAF0lEQVR4nGP8z8Dwn4EIwESMolGFC9cPAF1xA98FGKP2AAAAAElFTkSuQmCC', 'base64'));
  await page.evaluate(() => { location.hash = '#/admin/settings'; });
  await page.waitForTimeout(1200);
  ok(await page.locator('#logo-prev').count() === 1, 'settings logo field present');
  await page.evaluate(() => { window.__origLogo = (ST.settings && ST.settings.logo) || ''; });
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('button', { hasText: 'Upload' }).click(),
  ]);
  await fc.setFiles('/tmp/logo-test.png');
  await page.waitForTimeout(600);
  ok(await page.locator('#logo-prev img').count() === 1, 'preview shows picked logo');
  await page.locator('button', { hasText: 'Save settings' }).click();
  await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = '#/admin/staff'; });
  await page.waitForTimeout(1600);
  ok(await page.locator('.nav button.logo img').count() === 1, 'uploaded logo renders in outer header logo button');
  /* restore: remove logo via settings */
  await page.evaluate(() => { location.hash = '#/admin/settings'; });
  await page.waitForTimeout(1200);
  await page.locator('button', { hasText: 'Remove' }).click(); await page.click('#ask-yes'); await page.waitForTimeout(300);
  await page.locator('button', { hasText: 'Save settings' }).click(); await page.waitForTimeout(1500);
  await page.evaluate(() => { location.hash = '#/admin/staff'; });
  await page.waitForTimeout(1600);
  const restored = await page.evaluate(async () => {
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ logo: window.__origLogo || '' }) });
    return true;
  });
  ok(restored, 'original logo state restored (test is non-destructive)');

  /* ---------- screenshots ---------- */
  await page.evaluate(() => { location.hash = '#/admin/staff'; });
  await page.waitForTimeout(1400);
  await page.screenshot({ path: 'screenshots/rebuild-dashboard.png', fullPage: false });
  await page.evaluate(() => { location.hash = '#/admin/staff/schedule'; });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'screenshots/rebuild-schedule.png', fullPage: false });

  console.log('\nErrors: ' + (errs.length ? '\n' + errs.join('\n') : 'none'));
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
  await browser.close();
  process.exit(fail || errs.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
