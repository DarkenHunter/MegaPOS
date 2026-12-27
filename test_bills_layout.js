/* MegaPOS — POS Bills long-name geometry regression test (read-only; Playwright). */
const { chromium } = require('playwright');
const path = require('path');
let pass = 0, fail = 0, fatal = null;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto('http://localhost:3000/#/bills', { waitUntil: 'networkidle' });
    await page.waitForSelector('.list');
    await page.evaluate(() => {
      /* Freeze polling and inject fixtures in memory only; the database is untouched. */
      IN_FLIGHT = 999;
      const at = new Date().getTime();
      ST.todayPaid = [
        { id: 'short', no: 9001, table: 'T1', customerName: '', method: 'Cash', total: 120, paidAt: at },
        { id: 'long', no: 9002, table: 'Family cabin with an exceptionally long table name', customerName: 'A customer with a very long name that must not move the receipt columns', method: 'bKash', total: 123456, paidAt: at },
        { id: 'unbroken', no: 9003, table: 'X'.repeat(180), customerName: 'Y'.repeat(180), method: 'Nagad', total: 987654, paidAt: at }
      ];
      ST.todayTotal = ST.todayPaid.reduce((s, b) => s + b.total, 0);
      BILLQ = '';
      render();
    });
    await page.waitForSelector('.bill-row');

    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(80);
      const geometry = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('.bill-row')];
        const list = document.querySelector('.list');
        return {
          viewport: innerWidth,
          listOverflow: list.scrollWidth - list.clientWidth,
          rows: rows.map(row => {
            const rect = o => { const r = o.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
            const name = row.querySelector('.bill-identity .t1');
            return {
              id: row.querySelector('.bill-print').getAttribute('aria-label'),
              row: rect(row), identity: rect(row.querySelector('.bill-identity')), time: rect(row.querySelector('.bill-time')),
              method: rect(row.querySelector('.bill-method')), total: rect(row.querySelector('.bill-total')), print: rect(row.querySelector('.bill-print')),
              columns: getComputedStyle(row).gridTemplateColumns, display: getComputedStyle(row).display,
              rowOverflow: row.scrollWidth - row.clientWidth,
              nameClient: name.clientWidth, nameScroll: name.scrollWidth,
              ellipsis: getComputedStyle(name).textOverflow,
              nameWhiteSpace: getComputedStyle(name).whiteSpace
            };
          })
        };
      });
      const mobile = width <= 760;
      ok(geometry.listOverflow <= 1 && geometry.rows.every(r => r.rowOverflow <= 1), `${width}px: Bills list and rows have no horizontal overflow`);
      ok(geometry.rows.every(r => r.display === 'grid' && r.columns.length > 0), `${width}px: every bill row exposes independent grid tracks`);
      ok(Math.max(...geometry.rows.map(r => r.row.height)) - Math.min(...geometry.rows.map(r => r.row.height)) <= 1, `${width}px: short, long and unbroken names keep equal row heights`);
      ok(geometry.rows.every(r => r.ellipsis === 'ellipsis' && r.nameWhiteSpace === 'nowrap') && geometry.rows[2].nameScroll > geometry.rows[2].nameClient, `${width}px: long and unbroken names ellipsize inside their own track`);
      ok(geometry.rows.every(r => Math.abs(r.time.left - geometry.rows[0].time.left) <= 1 && Math.abs(r.total.right - geometry.rows[0].total.right) <= 1 && Math.abs(r.print.right - geometry.rows[0].print.right) <= 1), `${width}px: date, total and print tracks do not move`);
      ok(geometry.rows.every(r => mobile ? Math.abs(r.method.right - geometry.rows[0].method.right) <= 1 : Math.abs(r.method.left - geometry.rows[0].method.left) <= 1), `${width}px: payment method stays in its own ${mobile ? 'right-aligned' : 'fixed'} track`);
      ok(geometry.rows.every(r => r.print.left >= r.row.left && r.print.right <= r.row.right + 1 && r.total.left >= r.row.left && r.total.right <= r.row.right + 1), `${width}px: total and print action remain inside every row`);
      if (width === 1440 || width === 390) {
        const dir = process.env.MEGAPOS_SHOT_DIR;
        if (dir) await page.screenshot({ path: path.join(dir, `megapos-bills-${width}.png`), fullPage: true });
      }
    }
    ok(errors.length === 0, `no browser errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  } catch (e) { fatal = e; }
  finally {
    console.log(`\nRESULT: ${pass} pass, ${fail} fail` + (fatal ? '\nFATAL ' + (fatal.stack || fatal.message) : ''));
    await browser.close();
    process.exit(fail || fatal ? 1 : 0);
  }
})();
