/* MegaPOS — menu/expense categories + "All" tables view (Playwright).
   Creates and deletes data: run it against a throwaway copy of data/db.json. */
const { chromium } = require('playwright');
const path = require('path');
const B = 'http://localhost:3000';
const SHOT = process.env.MEGAPOS_SHOT_DIR;
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const hdr = { 'Content-Type': 'application/json', 'X-Confirm': '1' };
const call = async (p, method, body) => { const r = await fetch(B + p, { method: method || 'GET', headers: hdr, body: body ? JSON.stringify(body) : undefined }); return { code: r.status, body: await r.json() }; };
const cat = body => call('/api/categories', 'POST', body);
const state = async () => (await call('/api/state')).body;
const rgb = h => 'rgb(' + [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ') + ')';

(async () => {
  const TS = Date.now().toString(36).slice(-4).toUpperCase();
  const SOUP = 'Soup ' + TS, CHEF = "Chef's " + TS, MKT = 'Marketing ' + TS, TEA = 'Tea & <b>Co</b> ' + TS;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const shot = n => SHOT ? page.screenshot({ path: path.join(SHOT, 'cat-' + n + '.png') }) : null;
  const row = name => page.locator(`.catrow[data-name="${name.replace(/"/g, '\\"')}"]`);
  const go = async h => { await page.goto(B + '/#' + h); await page.waitForTimeout(350); };
  const sheet = () => page.locator('#modal-root .sheet');

  try {
    console.log('API rules');
    const s0 = await state();
    ok((await cat({ op: 'create', type: 'menu', name: ' bangla ', color: '#112233' })).code === 409, 'duplicate name (any case) is refused');
    ok((await cat({ op: 'create', type: 'menu', name: 'all', color: '#112233' })).code === 400, '"All" is reserved');
    ok((await cat({ op: 'create', type: 'menu', name: '   ', color: '#112233' })).code === 400, 'blank name is refused');
    ok((await cat({ op: 'create', type: 'menu', name: 'x'.repeat(31), color: '#112233' })).code === 400, 'over-long name is refused');
    ok((await cat({ op: 'create', type: 'menu', name: 'Bad ' + TS, color: 'red;}' })).code === 400, 'bad color is refused');
    ok((await cat({ op: 'create', type: 'nope', name: 'Bad ' + TS, color: '#112233' })).code === 400, 'unknown type is refused');
    ok((await call('/api/menu', 'POST', { name: 'Ghost', price: 1, cat: 'Nope ' + TS })).code === 400, 'item with an unknown category is refused');
    ok((await call('/api/expenses', 'POST', { details: 'Ghost', amount: 1, cat: 'Nope ' + TS })).code === 400, 'expense with an unknown category is refused');
    ok((await cat({ op: 'delete', type: 'menu', name: 'Bangla', count: 0, mode: 'delete' })).code === 409, 'delete is refused when the count shown is out of date');
    const nBangla = s0.menu.filter(m => m.cat === 'Bangla').length;
    ok((await cat({ op: 'delete', type: 'menu', name: 'Bangla', count: nBangla })).code === 400, 'a used category needs an explicit choice');
    ok((await cat({ op: 'delete', type: 'menu', name: 'Bangla', count: nBangla, mode: 'move', to: 'Bangla' })).code === 400, 'cannot move items into the category being deleted');
    const s1 = await state();
    ok(JSON.stringify([s0.cats, s0.expCats, s0.menu.length]) === JSON.stringify([s1.cats, s1.expCats, s1.menu.length]), 'refused requests changed nothing');
    ok(s1.cats.some(c => c[0] === 'Uncategorized') && s1.expCats.some(c => c[0] === 'Uncategorized'), 'Uncategorized fallback exists in both lists');
    ok((await cat({ op: 'create', type: 'menu', name: 'uncategorized', color: '#112233' })).code === 409, 'Uncategorized cannot be created again');
    ok((await cat({ op: 'delete', type: 'menu', name: 'Uncategorized', count: 0, mode: 'delete' })).code === 409, 'Uncategorized itself cannot be deleted');
    ok((await cat({ op: 'delete', type: 'expense', name: 'Uncategorized', count: 0, mode: 'delete' })).code === 409, 'expense Uncategorized cannot be deleted either');
    const noCat = (await call('/api/menu', 'POST', { name: 'NoCat ' + TS, price: 1 })).body;
    ok(noCat.cat === 'Uncategorized', 'menu item without a category falls back to Uncategorized');
    await call('/api/menu/' + noCat.id, 'DELETE');

    const sp = 'Spicy   classes ' + TS;
    ok((await cat({ op: 'create', type: 'menu', name: sp, color: '#112233' })).body.name === 'Spicy classes ' + TS, 'extra spaces are tidied, letters untouched');
    await cat({ op: 'delete', type: 'menu', name: 'Spicy classes ' + TS, count: 0 });

    console.log('Add menu item popup');
    await go('/admin/menu');
    await page.click('text=Add item');
    ok(await page.locator('#modal-root .fdel, #modal-root :text("Delete")').count() === 0, 'popup has no delete');
    ok(await page.inputValue('#m-cat') === 'Uncategorized', 'Add menu item popup defaults to Uncategorized');
    await page.fill('#m-name', 'Tom Yum ' + TS); await page.fill('#m-price', '320'); await page.fill('#m-sub', 'Hot');
    await page.click('#cat-new-btn');
    const pre = await page.getAttribute('#cat-colors', 'data-color');
    ok(!s1.cats.some(c => c[1].toUpperCase() === pre), 'an unused color is preselected');
    await page.fill('#cat-name', 'BANGLA'); await page.click('#cat-save');
    await page.waitForFunction(() => /already exists/.test(document.querySelector('#toast').textContent));
    ok(await page.locator('#cat-name').inputValue() === 'BANGLA', 'duplicate keeps the form open with the typed name');
    await page.fill('#cat-name', SOUP); await page.click('.swatch[data-c="#3538CD"]');
    await shot('item-popup');
    await page.press('#cat-name', 'Enter');
    await page.waitForFunction(n => document.querySelector('#m-cat').value === n, SOUP);
    ok(true, 'new category is created and selected straight away');
    ok(await page.locator('#cat-dot').evaluate(e => getComputedStyle(e).backgroundColor) === rgb('#3538CD'), 'its color shows next to the picker');
    ok(await page.inputValue('#m-name') === 'Tom Yum ' + TS && await page.inputValue('#m-price') === '320', 'typed item details are kept');
    await page.click('#modal-root .btn:text-is("Save")'); await page.waitForSelector('#modal-root .sheet', { state: 'detached' });
    let s = await state();
    ok((s.menu.find(m => m.name === 'Tom Yum ' + TS) || {}).cat === SOUP, 'item saved in the new category');
    await page.click('text=Add item'); await page.fill('#m-name', 'Miso ' + TS); await page.fill('#m-price', '200');
    await page.click('#cat-new-btn'); await page.fill('#cat-name', CHEF);
    await page.click('#modal-root .btn:text-is("Save")'); await page.waitForSelector('#modal-root .sheet', { state: 'detached' });
    s = await state();
    ok((s.menu.find(m => m.name === 'Miso ' + TS) || {}).cat === CHEF, 'pressing Save with a typed-but-uncreated category creates it too');
    await page.fill('#adm-q', TS); await shot('menu-page');

    console.log('Order screen');
    const free = s.tables.find(t => t.status === 'free');
    const o = (await call('/api/orders', 'POST', { tableId: free.id, guests: 2 })).body;
    await go('/t/' + o.id); await page.reload(); await page.waitForSelector('.cats .pill');
    await page.locator('.cats .pill', { hasText: CHEF }).click();
    ok(await page.locator('.menu .mi').count() === 1, 'category with an apostrophe filters correctly');
    await page.locator('.cats .pill', { hasText: SOUP }).click();
    ok(await page.locator('.cats .pill.on').evaluate(e => getComputedStyle(e).backgroundColor) === rgb('#3538CD'), 'selected filter uses the category color');
    ok(await page.locator('.menu .mi').first().evaluate(e => getComputedStyle(e).borderTopColor) === rgb('#3538CD'), 'menu tile carries the category color along the top');
    await page.locator('.menu .mi').first().click(); await page.waitForSelector('.new .row');
    await page.locator('.cats .pill').first().click(); await shot('order');
    await page.locator('.cats .pill', { hasText: SOUP }).click();

    console.log('Add expense popup');
    await go('/admin/expenses'); await page.waitForSelector('.fin-table');
    await page.click('.fin-actions >> text=Add expense');
    ok(await page.locator('#modal-root :text("Delete")').count() === 0, 'popup has no delete');
    ok(await page.inputValue('#e-cat') === 'Uncategorized', 'Add expense popup defaults to Uncategorized');
    await page.fill('#e-det', 'Flyers ' + TS); await page.fill('#e-amt', '1500');
    await page.click('#cat-new-btn'); await page.fill('#cat-name', MKT);
    await page.evaluate(() => { const c = document.querySelector('#cat-custom'); c.value = '#123456'; c.dispatchEvent(new Event('input', { bubbles: true })); });
    await shot('expense-popup');
    await page.click('#cat-save'); await page.waitForFunction(n => document.querySelector('#e-cat').value === n, MKT);
    ok(await page.inputValue('#e-det') === 'Flyers ' + TS, 'typed expense details are kept');
    await page.click('text=Save expense'); await page.waitForSelector('#modal-root .sheet', { state: 'detached' });
    s = await state();
    ok(s.expCats.some(c => c[0] === MKT && c[1] === '#123456'), 'custom color is saved');
    ok(!s.cats.some(c => c[0] === MKT), 'expense and menu categories stay separate');
    await page.waitForSelector(`.fin-table >> text=${MKT}`);
    ok(await page.locator('.fin-badge', { hasText: MKT }).first().locator('.dot').evaluate(e => getComputedStyle(e).backgroundColor) === rgb('#123456'), 'expense row shows the category color');
    ok(await page.locator('.fin-badge, .fin-category-name').evaluateAll(els => els.every(el => { const d = el.querySelector('.dot'); if (!d) return true; const a = el.getBoundingClientRect(), b = d.getBoundingClientRect(); return b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom; })), 'color dots sit next to their category names');
    await shot('expenses');
    const sum = (await call('/api/summary')).body.month;
    ok(sum.buckets.food + sum.buckets.salary + sum.buckets.rest === sum.expTotal, 'dashboard totals include the custom category');
    await go('/admin'); await page.waitForSelector('.glegend'); await page.waitForTimeout(400); await shot('dashboard');

    console.log('Settings');
    await go('/admin/menu'); await page.click('.headacts >> text=Categories'); await page.waitForSelector('#s-cats-menu');
    ok(await page.locator('#s-cats-menu').evaluate(e => { const r = e.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), 'Categories button opens the Settings section');
    ok(await page.locator('#s-cats-menu .catrow[data-name="Uncategorized"] .fdel').isDisabled(), 'Uncategorized row cannot be deleted from Settings');
    await shot('settings');
    await page.click('#s-cats-menu >> text=Add category'); await page.fill('#cat-name', TEA); await page.click('#cat-save');
    await page.waitForSelector('#modal-root .sheet', { state: 'detached' });
    ok(await row(TEA).locator('.catname').textContent() === TEA, 'created from Settings; special characters are shown as text');
    await row(TEA).locator('.catcol').click(); await page.click('.swatch[data-c="#E31B54"]'); await page.click('text=Save color');
    await page.waitForSelector('#modal-root .sheet', { state: 'detached' });
    ok(await row(TEA).locator('.catcol').evaluate(e => getComputedStyle(e).backgroundColor) === rgb('#E31B54'), 'color changed from Settings');

    await row(TEA).locator('.fdel').click();
    await page.waitForSelector('#cd-yes');
    ok(/Are you sure you want to delete/.test(await sheet().textContent()), 'empty category goes straight to the confirmation');
    await page.click('#modal-root >> text=No, keep it');
    ok(await row(TEA).count() === 1, 'No keeps it');
    await row(TEA).locator('.fdel').click(); await page.click('#cd-yes'); await row(TEA).waitFor({ state: 'detached' });
    ok(true, 'empty category deleted');

    console.log('Delete: move items');
    await row(SOUP).locator('.fdel').click(); await page.waitForSelector('.catwarn');
    ok(/1 item uses this category/.test(await sheet().textContent()) && (await page.locator('.catuse').textContent()).includes('Tom Yum ' + TS), 'warning lists the items inside');
    ok(await page.isChecked('input[value="move"]'), 'the safe choice is preselected');
    ok(await page.inputValue('#cd-to') === 'Uncategorized', 'move target defaults to Uncategorized');
    await page.selectOption('#cd-to', 'Thai'); await page.click('#cd-next');
    ok((await sheet().textContent()).includes(`Are you sure you want to delete “${SOUP}”`), 'second step asks for confirmation');
    await page.click('#modal-root >> text=No, go back');
    ok(await page.inputValue('#cd-to') === 'Thai', 'Back keeps the choice');
    await page.click('#cd-next'); await page.click('#cd-yes'); await row(SOUP).waitFor({ state: 'detached' });
    s = await state();
    ok(s.menu.find(m => m.name === 'Tom Yum ' + TS).cat === 'Thai' && !s.cats.some(c => c[0] === SOUP), 'items moved, category gone');
    await go('/t/' + o.id); await page.waitForSelector('.cats .pill.on');
    ok(await page.locator('.cats .pill.on').textContent() === 'All' && await page.locator('.menu .mi').count() > 5, 'order screen falls back to All when its filter was deleted');

    console.log('Delete: default move to Uncategorized, and delete items too');
    await go('/admin/settings');
    const menuBefore = (await state()).menu.length;
    await row(CHEF).locator('.fdel').click(); await page.waitForSelector('.catwarn');
    ok(await page.inputValue('#cd-to') === 'Uncategorized', 'menu items default to Uncategorized');
    await page.click('#cd-next');
    ok((await sheet().textContent()).includes('will move to Uncategorized'), 'confirmation says the item moves to Uncategorized');
    await shot('delete-uncategorized');
    await page.click('#cd-yes'); await row(CHEF).waitFor({ state: 'detached' });
    s = await state();
    ok(s.menu.length === menuBefore && s.menu.find(m => m.name === 'Miso ' + TS).cat === 'Uncategorized', 'item kept and filed under Uncategorized');
    ok(s.orders.find(x => x.id === o.id).items.length === 1, 'open orders keep their lines');
    const TEMP = 'TempDel ' + TS;
    await cat({ op: 'create', type: 'menu', name: TEMP, color: '#445566' });
    const tmi = (await call('/api/menu', 'POST', { name: 'Temp item ' + TS, price: 10, cat: TEMP })).body;
    const before = (await state()).menu.length;
    await row(TEMP).locator('.fdel').click(); await page.waitForSelector('.catwarn');
    await page.check('input[value="delete"]'); await page.click('#cd-next');
    ok(/will be deleted with it/.test(await sheet().textContent()), 'confirmation says the items are deleted too');
    await page.click('#cd-yes'); await row(TEMP).waitFor({ state: 'detached' });
    s = await state();
    ok(s.menu.length === before - 1 && !s.menu.some(m => m.id === tmi.id), 'only the items in that category were deleted');

    console.log('Delete: list changed meanwhile');
    await row(MKT).locator('.fdel').click(); await page.waitForSelector('.catwarn');
    ok(/Total ৳1,500/.test(await sheet().textContent()), 'expense warning shows the total');
    ok(await page.inputValue('#cd-to') === 'Uncategorized', 'expense move target defaults to Uncategorized');
    await page.check('input[value="delete"]');
    await shot('delete-warning');
    await page.click('#cd-next'); await shot('delete-confirm');
    await call('/api/expenses', 'POST', { details: 'Late one ' + TS, amount: 700, cat: MKT });
    await page.click('#cd-yes'); await page.waitForSelector('.catwarn');
    ok((await page.locator('.catuse').textContent()).includes('Late one ' + TS), 'a newly added expense sends you back to review');
    ok((await state()).expCats.some(c => c[0] === MKT), 'nothing was deleted in that case');
    await page.click('#cd-next'); await page.click('#cd-yes'); await row(MKT).waitFor({ state: 'detached' });
    s = await state();
    const exp = (await call('/api/expenses')).body;
    ok(!s.expCats.some(c => c[0] === MKT) && !exp.rows.some(e => e.cat === MKT), 'expense category and its expenses deleted');

    console.log('Move expenses to Uncategorized (API)');
    await cat({ op: 'create', type: 'expense', name: 'TempExp ' + TS, color: '#112233' });
    await call('/api/expenses', 'POST', { details: 'Temp exp ' + TS, amount: 42, cat: 'TempExp ' + TS });
    const tdel = await cat({ op: 'delete', type: 'expense', name: 'TempExp ' + TS, count: 1, mode: 'move', to: 'Uncategorized' });
    const erows = (await call('/api/expenses')).body.rows || [];
    ok(tdel.code === 200 && tdel.body.moved === 1 && erows.some(e => e.details === 'Temp exp ' + TS && e.cat === 'Uncategorized'), 'expense kept and filed under Uncategorized');

    console.log('Last category');
    for (const [c] of s.expCats.filter(([c]) => c !== s.expCats[0][0] && c !== 'Uncategorized')) await cat({ op: 'delete', type: 'expense', name: c, count: s.expUse[c] || 0, mode: 'move', to: s.expCats[0][0] });
    let last = await state();
    ok(last.expCats.map(c => c[0]).join() === [s.expCats[0][0], 'Uncategorized'].join(), 'only the first category and Uncategorized remain');
    ok((await cat({ op: 'delete', type: 'expense', name: last.expCats[0][0], count: last.expUse[last.expCats[0][0]], mode: 'move', to: 'Uncategorized' })).code === 200, 'the last real category can be emptied into Uncategorized');
    last = await state();
    ok(last.expCats.length === 1 && last.expCats[0][0] === 'Uncategorized' && (await cat({ op: 'delete', type: 'expense', name: 'Uncategorized', count: last.expUse.Uncategorized || 0, mode: 'delete' })).code === 409, 'Uncategorized alone cannot be deleted');
    await page.reload(); await page.waitForSelector('#s-cats-expense');
    ok(await page.locator('#s-cats-expense .fdel').isDisabled(), 'its Delete button is disabled');
    ok((await call('/api/expenses', 'POST', { details: 'No cat ' + TS, amount: 5 })).body.cat === 'Uncategorized', 'expense without a category falls back to Uncategorized');
    for (const [c, col] of s.expCats) { if (c !== 'Uncategorized') await cat({ op: 'create', type: 'expense', name: c, color: col }); } // restore every deleted category (409s for any still present are fine)

    console.log('Tables: All');
    await go('/tables'); await page.waitForSelector('.tc');
    s = await state(); const floors = [...new Set(s.tables.map(t => t.floor))];
    const pills = await page.locator('.floors .fl .pill').allTextContents();
    ok(pills[0] === 'All' && pills.length === floors.length + 1, 'All is the first button');
    ok(await page.locator('.tc').count() === s.tables.filter(t => t.floor === floors[0]).length, 'page still opens on the first floor');
    await page.locator('.floors .pill').first().click();
    ok(await page.locator('.tc').count() === s.tables.length, `All shows every table (${s.tables.length})`);
    ok(JSON.stringify(await page.locator('.floorsec h2').allTextContents()) === JSON.stringify(floors), 'tables are grouped by floor');
    const lg = (await page.locator('.floors .legend').textContent()).match(/\d+/g).reduce((t, n) => t + +n, 0);
    ok(lg === s.tables.filter(t => t.status !== 'open').length, 'status counts cover all floors'); // the legend has no "new order" entry
    await shot('tables-all');
    await page.waitForTimeout(2600);
    ok(await page.locator('.tc').count() === s.tables.length, 'All stays selected after live refresh');
    await page.locator('.floors .pill').nth(1).click();
    ok(await page.locator('.floorsec').count() === 0, 'a floor button returns to that floor');
    await page.locator('.floors .pill').first().click();
    await page.locator('.tc.free').last().click(); await page.waitForSelector('#w-name');
    ok(true, 'orders can be started from All'); await page.click('#modal-root >> text=Cancel');

    console.log('The order of categories');
    const names = async (type = 'menu') => (await state())[type === 'menu' ? 'cats' : 'expCats'].map(c => c[0]), shown = (type = 'menu') => page.locator(`.catlist[data-type="${type}"] .catrow`).evaluateAll(l => l.map(x => x.dataset.name));
    const start = await names(), move = (name, before, type = 'menu') => cat({ op: 'move', type, name, before });
    ok(start.at(-1) === 'Uncategorized', 'Uncategorized is last, also after categories were added');
    ok((await move('Uncategorized', start[0])).code === 409 && (await move(start[0], 'Gone ' + TS)).code === 409 && (await move('Gone ' + TS, null)).code === 404 && (await names()).join() === start.join(), 'Uncategorized cannot be moved, and nothing moves to a place that is gone');
    await move(start[3], start[0]); ok((await names()).slice(0, 2).join() === [start[3], start[0]].join(), 'a category goes in front of another one'); await move(start[3], start[4]);
    await move(start[0], null); ok((await names()).at(-2) === start[0] && (await names()).at(-1) === 'Uncategorized', 'moved to the end it is still above Uncategorized'); await move(start[0], start[1]); ok((await names()).join() === start.join(), 'and back');
    await cat({ op: 'create', type: 'menu', name: 'New ' + TS, color: '#112233' }); ok((await names()).at(-2) === 'New ' + TS, 'a new category is added above Uncategorized'); await cat({ op: 'delete', type: 'menu', name: 'New ' + TS, count: 0 });
    const undo = async () => { await page.click('#toast button'); await page.waitForTimeout(400); };
    const drag = async (name, y, type = 'menu', pic) => {
      await page.locator(`.catlist[data-type="${type}"]`).evaluate(e => e.scrollIntoView({ block: 'center' })); const b = await page.locator(`.catlist[data-type="${type}"] .catrow[data-name="${name}"]`).boundingBox(), to = typeof y === 'number' ? b.y + y : (await page.locator(`.catlist[data-type="${type}"] .catrow[data-name="${y}"]`).boundingBox()).y + 6;
      await page.mouse.move(b.x + 200, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + 200, (b.y + to) / 2, { steps: 4 }); await page.mouse.move(b.x + 200, to, { steps: 6 }); await page.waitForTimeout(220); if (pic) await shot(pic); await page.mouse.up(); await page.waitForTimeout(600);
    };
    await go('/admin/settings'); await drag(start[4], start[1], 'menu', 'drag');
    ok((await names()).indexOf(start[4]) === 1 && (await shown()).join() === (await names()).join(), 'dragged with the mouse, it is saved and shown'); await undo(); ok((await names()).join() === start.join(), 'Undo puts it back');
    const box = await page.locator(`.catlist[data-type="menu"] .catrow[data-name="${start[2]}"]`).boundingBox();
    await page.mouse.move(box.x + 200, box.y + 20); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 100, { steps: 5 }); await page.evaluate(() => refresh(true)); ok(await page.locator('.catrow.lift').count() === 1, 'news from the server does not interrupt the drag');
    await page.keyboard.press('Escape'); await page.mouse.up(); await page.waitForTimeout(400); ok((await names()).join() === start.join() && await page.evaluate(() => MODAL_OPEN) === false, 'Escape lets go without a change');
    await drag('Uncategorized', start[1]); ok((await names()).join() === start.join() && await page.locator('.catrow.fixed .catgrip svg').count() === 0, 'Uncategorized cannot be dragged and has no dots');
    const exp0 = await names('expense'); await drag(exp0[1], 700, 'expense'); ok((await names('expense')).at(-2) === exp0[1] && (await names('expense')).at(-1) === 'Uncategorized', 'an expense category dragged past the end stops above Uncategorized'); await undo(); ok((await names('expense')).join() === exp0.join(), 'and Undo again');
    const grip = n => page.locator(`.catlist[data-type="menu"] .catrow[data-name="${n}"] .catgrip`); await grip(start[0]).focus(); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(500);
    ok((await names())[1] === start[0] && await grip(start[0]).evaluate(e => e === document.activeElement), 'the arrow keys move it too, and stay on it'); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(500); ok((await names()).join() === start.join(), 'and up again');
    await grip(start[0]).focus(); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(200); ok((await names()).join() === start.join(), 'the first one cannot go higher');
    await page.locator(`.catlist[data-type="menu"] .catrow[data-name="${start[1]}"] .catcol`).click(); ok(await sheet().count() === 1, 'the color button still works'); await page.click('#modal-root >> text=Cancel');
    await move('Drinks', start[0]); await go('/t/' + o.id); ok((await page.locator('.cats .pill').allTextContents())[1] === 'Drinks', 'the order screen shows the new order');
    const order = await names(), ranks = l => l.map(t => order.findIndex(c => t.trim().startsWith(c))), up = l => l.every((x, i) => !i || l[i - 1] <= x);
    await page.locator('.cats .pill').first().click(); ok(up(ranks(await page.locator('.menu .mi .tag').allTextContents())), 'and its dishes too');
    await go('/admin/menu'); ok(up(ranks(await page.locator('.mrow .cp').allTextContents())), 'the Menu page too'); await page.click('text=Add item'); const list = await page.locator('#m-cat option').allTextContents(); ok(list.join() === order.join() && await page.inputValue('#m-cat') === 'Uncategorized', 'and the list in Add item, with Uncategorized last but chosen');

    console.log('Popups close on the second press outside');
    const again = page.locator('.ovl .again'), open = async () => await sheet().count() === 1; await page.fill('#m-name', 'Half typed');
    await page.mouse.click(20, 400); ok(await open() && await again.textContent() === 'Click outside again to close' && await page.inputValue('#m-name') === 'Half typed', 'once: it stays, with what was typed'); await page.waitForTimeout(250); await shot('outside');
    await page.click('#m-price'); ok(await again.count() === 0, 'a press inside starts the count again'); await page.mouse.click(20, 400); await page.waitForTimeout(3200); ok(await again.count() === 0, 'so do 3 seconds'); await page.mouse.click(20, 400); ok(await open(), 'then once is not enough');
    await page.click('#m-price'); const f = await page.locator('#m-name').boundingBox(); await page.mouse.move(f.x + 60, f.y + 10); await page.mouse.down(); await page.mouse.move(20, f.y + 10, { steps: 4 }); await page.mouse.up(); ok(await open() && await again.count() === 0, 'selecting text and letting go outside is not a press outside');
    await page.mouse.click(20, 400); await page.mouse.click(20, 400); ok(!await open(), 'twice: it closes'); await page.click('text=Add item'); await page.click('#modal-root >> text=Cancel'); ok(!await open(), 'Cancel closes at once');
    await move('Drinks', start[start.indexOf('Drinks') + 1]); ok((await names()).join() === start.join(), 'everything is in its old place');

    console.log('With a finger');
    { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await page.context().storageState() }), p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(B + '/#/admin/settings'); await p.waitForSelector('#s-cats-menu');
      const cdp = await ctx.newCDPSession(p), t = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), at = async n => (await p.locator(`.catlist[data-type="menu"] .catrow[data-name="${n}"]`).boundingBox()).y + 20;
      const swipe = async (n, dy, hold, x = 200) => { await p.locator(`.catlist[data-type="menu"] .catrow[data-name="${n}"]`).evaluate(e => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(100); const y = await at(n); await t('touchStart', x, y); await p.waitForTimeout(hold); for (let i = 1; i <= 10; i++) { await t('touchMove', x, y + dy * i / 10); await p.waitForTimeout(16); } if (hold > 200 && SHOT) { await p.waitForTimeout(200); await p.screenshot({ path: path.join(SHOT, 'cat-m-drag.png') }); } await t('touchEnd'); await p.waitForTimeout(700); };
      const had = await p.evaluate(() => scrollY); await swipe(start[5], -150, 0); ok((await names()).join() === start.join() && await p.evaluate(() => scrollY) !== had, 'a quick swipe scrolls the page');
      await swipe(start[2], 130, 350); ok((await names()).indexOf(start[2]) === 5, 'hold and drag moves it'); await p.locator('#toast button').tap(); await p.waitForTimeout(500); ok((await names()).join() === start.join(), 'Undo');
      await swipe(start[2], 90, 0, 40); ok((await names()).indexOf(start[2]) === 4, 'on the dots it works at once'); await move(start[2], start[3]);
      await p.evaluate(() => A.catAdd('menu')); await p.touchscreen.tap(20, 60); ok(await p.locator('.again').textContent() === 'Tap outside again to close', 'one tap outside keeps a popup'); await p.waitForTimeout(250); if (SHOT) await p.screenshot({ path: path.join(SHOT, 'cat-m-outside.png') }); await p.touchscreen.tap(20, 60); ok(await p.locator('#modal-root .sheet').count() === 0, 'the second tap closes it'); await ctx.close(); }

    console.log('Phone width');
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [h, n] of [['/tables', 'tables'], ['/admin/settings', 'settings'], ['/admin/menu', 'menu'], ['/admin/expenses', 'expenses']]) {
      await go(h);
      if (n === 'settings') await page.evaluate(() => document.querySelector('#s-cats-menu').scrollIntoView());
      await shot('m-' + n);
    }
    await go('/admin/settings');
    ok(await page.locator('.catrow .fdel').evaluateAll(els => els.every(e => e.getBoundingClientRect().right <= innerWidth)), 'every Delete button is on screen on a phone');
    await go('/admin/menu'); await page.click('text=Add item'); await page.click('#cat-new-btn');
    ok(await sheet().evaluate(e => e.scrollWidth <= e.clientWidth), 'create form fits a phone'); await shot('m-popup');
    await page.click('#modal-root .macts >> nth=-1 >> text=Cancel');

    await call('/api/orders/' + o.id + '?force=1', 'DELETE');
    ok(!errors.length, 'no page errors ' + errors.join(' | '));
  } catch (e) { fail++; console.log('FATAL', e.message); if (SHOT) await shot('fatal'); }
  await browser.close();
  console.log(`RESULT: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})();
