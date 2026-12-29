/* MegaPOS v0.2 cloud — many restaurants in one Postgres database, kept apart by the database itself.
   Self-contained: starts a private, temporary Postgres. It never uses DATABASE_URL.
   Run it with the test sign-in:  node -r ./test_login.js test_v02_cloud.js
   Needs once:  npm install --no-save embedded-postgres     (without it these checks are skipped) */
const fs = require('fs'), path = require('path'), os = require('os'), net = require('net'), zlib = require('zlib');
const { spawn, execFile } = require('child_process');
let Embedded; try { Embedded = require('embedded-postgres'); Embedded = Embedded.default || Embedded; } catch { console.log('embedded-postgres is not installed: cloud checks skipped\n\nRESULT: 0 pass, 0 fail'); process.exit(0); }
const { Client } = require('pg');
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ✓ ' + msg); } else { fail++; console.log('  ✗ FAIL ' + msg); } };
const sleep = ms => new Promise(r => setTimeout(r, ms)), threw = async p => { try { await p; return null; } catch (e) { return e; } };
const DAY = 86400000;
for (const k of ['DATABASE_URL', 'MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT', 'MEGAPOS_DATA_DIR']) delete process.env[k];
const complain = console.error; console.error = () => {}; // failures below are caused on purpose
const core = require('./core');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'megapos-cloud-'));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

let pg, PORT;
const url = (db, user = 'neon') => `postgres://${user}:x@127.0.0.1:${PORT}/${db}`;
async function sql(db, text, params) { const c = new Client({ connectionString: url(db, 'postgres') }); await c.connect(); try { return (await c.query(text, params)).rows; } finally { await c.end(); } }
/* a fresh copy of the storage layer, like another server */
const opened = [];
function server1(db, env = {}, user) {
  process.env.DATABASE_URL = url(db, user);
  for (const k of ['MEGAPOS_SETUP', 'MEGAPOS_RESTAURANT']) { if (env[k]) process.env[k] = env[k]; else delete process.env[k]; }
  delete require.cache[require.resolve('./store-pg')];
  const s = require('./store-pg'); opened.push(s); return s;
}
const plain = x => JSON.parse(JSON.stringify(x));
/* key order aside, are two databases the same? */
const same = (a, b, skip = []) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !skip.includes(k)).filter(k => k === 'settings'
  ? JSON.stringify(Object.entries(a[k]).sort()) !== JSON.stringify(Object.entries(b[k]).sort()) : JSON.stringify(a[k] === undefined ? [] : a[k]) !== JSON.stringify(b[k] === undefined ? [] : b[k]));

const web = [];
async function serve(db, restaurant, env = {}) {
  const port = await freePort(), c = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'ignore', env: { ...process.env, DATABASE_URL: url(db), MEGAPOS_RESTAURANT: restaurant || '', MEGAPOS_SETUP: '', PORT: port, HOST: '127.0.0.1', ...env } });
  const at = 'http://127.0.0.1:' + port; web.push(c);
  for (let i = 0; i < 80; i++) { try { await fetch(at + '/api/state'); break; } catch { await sleep(100); } }
  const call = (p, method = 'GET', body, headers = {}) => fetch(at + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) }).then(async r => ({ code: r.status, body: await r.json().catch(() => null) }));
  return { call, post: (p, b) => call(p, 'POST', b || {}), del: p => call(p, 'DELETE', undefined, { 'X-Confirm': '1' }), child: c };
}

async function firstUse() {
  console.log('Starting');
  let s = server1('plain', {}, 'plain'), e = await threw(s.current().read());
  ok(e && e.status === 503 && /no MegaPOS data/.test(e.message) && !(await sql('plain', "SELECT to_regclass('mp_records') t"))[0].t, 'an empty database is refused, and nothing is created in it');
  s = server1('plain', { MEGAPOS_SETUP: '1' }, 'plain');
  const two = server1('plain', { MEGAPOS_SETUP: '1' }, 'plain');
  const [x] = await Promise.all([s.current().read(), two.current().read()]);
  ok(x.menu.length > 10 && (await s.list()).restaurants.length === 1, 'MEGAPOS_SETUP=1 creates one restaurant, even when two servers start together');
  await s.current().mutate(d => { d.settings.addr = 'ordinary login'; });
  ok((await two.current().read()).settings.addr === 'ordinary login', 'works with an ordinary database login too');
  await s.close(); await two.close();
  await sql('postgres', 'DROP DATABASE plain WITH (FORCE)'); await sql('postgres', 'DROP ROLE megapos_app');

  console.log('Moving the old single-restaurant data');
  const old = core.seed(); old.menuVer = 14; delete old.trash; old.settings.name = 'Choros'; old.settings.logo = 'data:image/png;base64,' + 'A'.repeat(5000);
  old.expenses[3].details = 'Quote " back\\slash \u0000 ৳ বাংলা 🍛 <b>'; old.orders[7] = { ...old.orders[7], id: old.orders[6].id }; // two old bills sharing an id
  old.someFutureField = { keep: [1, { me: true }] };
  const blob = zlib.gzipSync(JSON.stringify(old)), want = plain(old);
  await sql('old', 'CREATE TABLE megapos_state (id int PRIMARY KEY, data bytea NOT NULL)'); await sql('old', 'ALTER TABLE megapos_state OWNER TO neon');
  await sql('old', 'INSERT INTO megapos_state VALUES (1, $1)', [zlib.gzipSync('{"half')]);
  e = await threw(server1('old').current().read());
  ok(e && e.status === 503 && !(await sql('old', "SELECT to_regclass('mp_records') t"))[0].t, 'unreadable old data: stops and creates nothing');
  await sql('old', 'UPDATE megapos_state SET data = $1', [blob]);
  Object.assign(want.settings, { svcRate: 0, rentVat: true, bkSeq: 100 }); want.bk = plain(require('./public/rules').BK); // new in v0.2-b
  s = server1('old'); const got = await s.current().read(), bad = same(want, got, ['menuVer', 'trash', 'lastBackupDay', 'roles']);
  ok(!bad.length && got.orders.length === want.orders.length, `every record arrives unchanged: ${want.orders.length} bills, ${want.menu.length} menu items, odd characters, even two bills with the same id` + (bad.length ? ' [differs: ' + bad + ']' : ''));
  ok(got.menuVer === core.DB_VERSION && (await s.current().listBackups()).some(b => b.reason === 'upgrade'), 'then it is upgraded, with a backup first');
  ok((await sql('old', 'SELECT data FROM megapos_state'))[0].data.equals(blob), 'the old data is left as it was');
  ok((await s.list()).restaurants[0].id === 'choros', 'the restaurant gets the id “choros”');
}

let A, B, S;
async function makeTwo() {
  S = server1('main'); await S.setup(true);
  A = await S.createRestaurant({ name: 'Choros' }); B = await S.createRestaurant({ name: 'Nodi Kitchen' });
  await S.open(A).mutate(d => { d.settings.addr = 'secret of A'; }); await S.open(B).mutate(d => { d.settings.addr = 'secret of B'; d.settings.phone = '01700'; });
}
async function apart() {
  console.log('Two restaurants, tested inside the database with the app’s own filter switched off');
  const { tx, inTx, getPool } = S._test, asA = (q, p) => tx(A, true, c => c.query(q, p));
  const only = async t => { const r = (await asA(`SELECT DISTINCT ${t === 'mp_restaurants' ? 'id' : 'restaurant_id'} r FROM ${t}`)).rows.map(x => x.r); return r.length === 1 && r[0] === A; };
  await S.open(A).backupNow(); await S.open(B).backupNow();
  const totals = await sql('main', 'SELECT count(DISTINCT restaurant_id)::int n FROM mp_records');
  ok(totals[0].n === 2 && await only('mp_records') && await only('mp_changes') && await only('mp_backups') && await only('mp_restaurants'), '“show everything” shows only its own records, history, backups and name');
  const all = async () => JSON.stringify(await sql('main', "SELECT md5(string_agg(kind||key||pos||rev||data::text, '|' ORDER BY kind, key)) a, (SELECT count(*)::int FROM mp_changes WHERE restaurant_id = $1) c, (SELECT count(*)::int FROM mp_backups WHERE restaurant_id = $1) b, (SELECT name||rev FROM mp_restaurants WHERE id = $1) r FROM mp_records WHERE restaurant_id = $1", [B]));
  const before = await all(), blocked = async (q, p) => { const e = await threw(tx(A, true, async c => { const r = await c.query(q, p); if (r.rowCount) throw Object.assign(new Error('changed ' + r.rowCount), { reached: true }); })); return !e || !e.reached; };
  const tries = [
    ["UPDATE mp_records SET data = '{}' WHERE restaurant_id = $1", [B]], ['DELETE FROM mp_records WHERE restaurant_id = $1', [B]], ['SELECT * FROM mp_records WHERE restaurant_id = $1', [B]],
    ["INSERT INTO mp_records VALUES ($1, 'menu', 'x', 1, 1, '{}')", [B]], ["INSERT INTO mp_records SELECT $1, kind, key, pos, rev, data FROM mp_records LIMIT 1 ON CONFLICT (restaurant_id, kind, key) DO UPDATE SET data = EXCLUDED.data", [B]],
    ["INSERT INTO mp_changes VALUES ($1, 999, 0, now(), null, null, 'menu', 'x', 'delete', null)", [B]], ["INSERT INTO mp_backups VALUES ($1, 'x', 1, 'x')", [B]], ['DELETE FROM mp_backups WHERE restaurant_id = $1', [B]], ['SELECT * FROM mp_backups WHERE restaurant_id = $1', [B]],
    ["UPDATE mp_restaurants SET name = 'taken' WHERE id = $1", [B]], ['SELECT * FROM mp_restaurants WHERE id = $1 FOR UPDATE', [B]], ['DELETE FROM mp_restaurants', []], ['TRUNCATE mp_records', []], ['UPDATE mp_records SET restaurant_id = $1', [B]], ['DELETE FROM mp_changes', []], ["UPDATE mp_changes SET action = 'x'", []],
    ['SELECT * FROM mp_organisations', []], ['SELECT * FROM mp_org_restaurants', []], ['SELECT * FROM mp_schema', []], ['ALTER TABLE mp_records DISABLE ROW LEVEL SECURITY', []], ['DROP TABLE mp_records', []]];
  const leaks = []; for (const [q, p] of tries) if (!await blocked(q, p)) leaks.push(q);
  ok(!leaks.length && await all() === before, `${tries.length} direct attempts to read, change, move or delete the other restaurant’s data all fail` + (leaks.length ? ' [' + leaks.join(' | ') + ']' : ''));
  const none = await inTx('BEGIN; SET LOCAL ROLE megapos_app', async c => (await c.query('SELECT (SELECT count(*) FROM mp_records)::int + (SELECT count(*) FROM mp_restaurants)::int + (SELECT count(*) FROM mp_backups)::int n')).rows[0].n);
  ok(none === 0, 'with no restaurant chosen, nothing is visible');
  const c = await getPool().connect(), left = (await c.query("SELECT current_user u, current_setting('megapos.restaurant', true) r")).rows[0]; c.release();
  ok(left.u === 'neon' && !left.r, 'the choice does not stay behind on a reused connection');
  ok(['', "a'; DROP TABLE mp_records; --", '../x', 'A', 'x'.repeat(41)].every(id => { try { S.open(id); return false; } catch { return true; } }), 'strange restaurant ids are refused');
  ok((await threw(S.open('nobody').read())).status === 503, 'an unknown restaurant gives an error, never sample data');
}

async function overWeb() {
  console.log('Two restaurants through the app');
  const a = await serve('main', A), b = await serve('main', B);
  const sa = (await a.call('/api/state')).body, sb = (await b.call('/api/state')).body;
  ok(sa.settings.name === 'Choros' && sb.settings.name === 'Nodi Kitchen' && sa.settings.addr === 'secret of A' && !JSON.stringify(sa).includes('secret of B'), 'each address serves its own restaurant');
  const item = sb.menu.find(m => !(m.opts || []).length), free = s => s.tables.find(t => t.status === 'free').id;
  let o = (await b.post('/api/orders', { tableId: free(sb) })).body; o = (await b.post(`/api/orders/${o.id}/items`, { menuId: item.id, qty: 2 })).body;
  const exp = (await b.post('/api/expenses', { details: 'B only', amount: 5, cat: 'Uncategorized' })).body, mate = (await b.post('/api/menu', { name: 'B dish', price: 9, cat: 'Uncategorized' })).body;
  await b.del('/api/menu/' + mate.id);
  const rb = (await b.call('/api/recovery')).body, bak = rb.backups[0].id, snap = async () => { const s = (await b.call('/api/state')).body; return JSON.stringify([s.orders, s.menu, s.settings, (await b.call('/api/recovery')).body.trash.length]).replace(/"mins":\d+/g, ''); };
  const before = await snap(), yes = { 'X-Confirm': '1', 'X-Restaurant': B, Cookie: 'restaurant=' + B };
  await S.open(A).mutate(() => null);
  const hits = [a.call('/api/orders/' + o.id), a.call('/api/orders/' + o.id, 'PATCH', { guests: 9 }), a.del(`/api/orders/${o.id}?force=1`), a.post(`/api/orders/${o.id}/pay`, { method: 'Cash' }), a.post(`/api/orders/${o.id}/items`, { menuId: item.id }), a.del(`/api/orders/${o.id}/items/${o.items[0].id}`),
    a.del('/api/expenses/' + exp.id), a.call('/api/menu/' + item.id, 'PATCH', { price: 1 }), a.del('/api/menu/' + item.id), a.post('/api/recovery/restore', { id: rb.trash[0].id }), a.call('/api/backups/' + bak), a.call(`/api/backups/${bak}?download=1`), a.call(`/api/backups/${bak}/restore`, 'POST', { name: 'Choros' }, yes)];
  const codes = (await Promise.all(hits)).map(r => r.code);
  ok(codes.every(c => [404, 409].includes(c)), `restaurant A knows ${codes.length} exact ids from B and still gets nothing (${[...new Set(codes)].join(', ')})`);
  const sneaky = await a.call(`/api/state?restaurant=${B}&MEGAPOS_RESTAURANT=${B}`, 'GET', undefined, yes);
  ok(sneaky.body.settings.name === 'Choros', 'asking for another restaurant in the address, a header or a cookie does nothing');
  ok(await snap() === before, 'B is unchanged after all of that');
  const na = (await a.post('/api/orders', { tableId: free(sa) })).body.no, nb = (await b.post('/api/orders', {})).body.no;
  ok(na === sa.settings.seq && nb === sb.settings.seq + 1, 'each stall has its own bill numbers and takes its own payments');
  const first = await (await serve('main', '')).call('/api/state'); await sql('main', 'UPDATE mp_restaurants SET main = false');
  const nosel = await serve('main', ''), r = await nosel.call('/api/state');
  ok(first.body.settings.name === 'Choros', 'with no restaurant set, the first one is served');
  ok(r.code === 503 && /several restaurants/.test(r.body.error), 'and without a main restaurant it refuses to guess');
  return { a, b };
}

async function records({ a }) {
  console.log('One row per record, and a history of every change');
  const st = S.open(A), rev = async () => +(await sql('main', 'SELECT rev FROM mp_restaurants WHERE id = $1', [A]))[0].rev, touched = async r => (await sql('main', "SELECT kind, key FROM mp_records WHERE restaurant_id = $1 AND rev = $2 AND kind <> 'activity'", [A, r])).map(x => x.kind + '/' + x.key);
  const s = (await a.call('/api/state')).body, item = s.menu.find(m => !(m.opts || []).length);
  await a.call('/api/menu/' + item.id, 'PATCH', { price: 777 });
  ok((await touched(await rev())).join() === 'menu/' + item.id, 'changing a price writes exactly one row');
  let h = (await st.history(1))[0];
  ok(h.op === 'edit' && h.delta.price[0] === item.price && h.delta.price[1] === 777 && h.action === 'PATCH /api/menu/' + item.id && Object.keys(h.delta).length === 1, `history: price ${h.delta.price.join(' → ')}`);
  const del = await a.del('/api/menu/' + item.id); h = await st.history(5);
  const gone = h.find(x => x.op === 'delete');
  ok(del.code === 200 && gone.key === item.id && gone.delta.name === item.name && !gone.delta.price, 'history: a delete keeps the name; the content stays in Recovery for 120 days only');
  ok((await touched(await rev())).length === 1, 'deleting an item from the middle of the menu rewrites nothing else');
  const order0 = (await st.read()).menu.map(m => m.id), t = (await a.call('/api/recovery')).body.trash[0];
  await a.post('/api/recovery/restore', { id: t.id });
  const menu = (await st.read()).menu;
  ok(menu.findIndex(m => m.id === item.id) === s.menu.findIndex(m => m.id === item.id) && menu.length === order0.length + 1 && (await touched(await rev())).length === 1, 'restoring puts it back in the same place, again with one row');
  const e = await threw(st.mutate(d => { d.settings.addr = 'half done'; throw new Error('boom'); })), r0 = await rev();
  const no = await st.mutate(d => { d.settings.addr = 'refused'; return { code: 409, body: {} }; });
  ok(e.message === 'boom' && no.result.code === 409 && await rev() === r0 && (await st.read()).settings.addr === 'secret of A', 'a failed or refused change saves nothing');
  /* random changes: what is read back must always equal what was saved */
  let seed = 7; const rnd = n => (seed = seed * 16807 % 2147483647) % n; let odd = 0; const other = server1('main'), far = other.open(A);
  for (let i = 0; i < 60; i++) {
    const { db } = await (i % 2 ? st : far).mutate(d => {
      for (let k = 0; k < 4; k++) { const l = d[['menu', 'expenses', 'orders', 'trash', 'tables'][rnd(5)]], n = rnd(5), p = rnd(l.length + 1);
        if (n === 0) l.splice(p, 0, { id: 'n' + i + k, name: 'new', amount: i }); else if (n === 1) l.splice(p, 1); else if (n === 2 && l[p]) l[p].note = 'e' + i; else if (n === 3 && l.length) l.push(l.shift()); else l.unshift({ id: 'u' + i + k, x: [{ id: 'q', v: i }] }); }
    });
    const x = plain(db); if (same(x, await st.read()).length || same(x, await far.read()).length) odd++;
  }
  ok(!odd && !same(plain(await st.read()), await server1('main').open(A).read()).length, '60 rounds of random adding, moving, editing and deleting on two servers: always read back exactly');
  await sql('main', 'UPDATE mp_restaurants SET rev = rev WHERE id = $1', [A]);
}

async function trouble() {
  console.log('When things go wrong');
  const s1 = server1('main'), s2 = server1('main'), a1 = s1.open(A), a2 = s2.open(A), b1 = s1.open(B);
  await a1.mutate(d => { d.settings.n = 0; });
  await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a1 : a2).mutate(d => { d.settings.n++; })));
  ok((await a1.read()).settings.n === 40 && (await a2.read()).settings.n === 40, '40 changes at once from two servers are all kept');
  /* A is busy: B must not wait */
  let free; const hold = s1.open(A).mutate(() => new Promise(r => { free = r; })); await sleep(150);
  const t = Date.now(); await s2.open(B).mutate(d => { d.settings.addr = 'B sells on'; }); const ms = Date.now() - t; free(null); await hold;
  ok(ms < 1500, `while one restaurant is saving, another is not held up (${ms} ms)`);
  await b1.mutate(d => { d.lastBackupDay = '2020-01-01'; });
  await sql('main', 'REVOKE INSERT ON mp_backups FROM megapos_app'); await b1.mutate(d => { d.settings.addr = 'sold anyway'; }); const said = b1.status().backupError; await sql('main', 'GRANT INSERT ON mp_backups TO megapos_app');
  ok((await b1.read()).settings.addr === 'sold anyway' && !!said, 'a failed daily backup does not stop a sale, and is reported');
  await b1.mutate(() => null); ok((await b1.listBackups())[0].reason === 'daily' && !b1.status().backupError, 'the next change makes the missing backup');
  const bak = (await b1.listBackups())[0].id; await b1.mutate(d => { d.settings.addr = 'after'; d.orders = []; });
  await b1.restore(bak); const back = await b1.read(), undo = (await b1.listBackups()).find(x => x.reason === 'restore'); await b1.restore(undo.id);
  ok(back.settings.addr === 'sold anyway' && back.orders.length > 0 && (await b1.read()).settings.addr === 'after', 'a backup can be restored, and that can be undone');
  ok((await a1.read()).settings.n === 40, 'and the other restaurant does not notice');
  /* sudden stops while saving */
  const code = `const s=require(${JSON.stringify(path.join(__dirname, 'store-pg.js'))}).open(${JSON.stringify(A)});(async()=>{for(;;){const {db}=await s.mutate(x=>{x.settings.n++;x.expenses.push({id:'k'+x.settings.n,amount:1,date:'2026-01-01',cat:'Other'})});process.stdout.write(db.settings.n+'\\n')}})()`;
  let saves = 0, wrong = 0;
  for (let i = 0; i < 8; i++) {
    const c = spawn(process.execPath, ['-e', code], { env: { ...process.env, DATABASE_URL: url('main') } }); let out = ''; c.stdout.on('data', x => { out += x; });
    await sleep(900 + i * 61); c.kill('SIGKILL'); await new Promise(r => c.on('close', r));
    const l = out.split('\n').slice(0, -1).map(Number), x = await a1.read(); saves += l.length;
    if ((l.length && x.settings.n < l[l.length - 1]) || x.expenses.filter(e => /^k\d/.test(e.id)).length !== x.settings.n - 40) wrong++;
  }
  ok(saves > 20 && !wrong, `8 sudden stops during ${saves} saves: nothing saved was lost, nothing was saved by half`);
  await sql('main', "UPDATE mp_records SET data = '[]' WHERE restaurant_id = $1 AND kind = 'settings'", [B]); const lost = server1('main').open(B);
  await sql('main', "DELETE FROM mp_records WHERE restaurant_id = $1", [B]);
  const e = [await threw(lost.read()), await threw(lost.mutate(() => null))];
  ok(e.every(x => x && x.status === 503) && (await sql('main', 'SELECT count(*)::int n FROM mp_records WHERE restaurant_id = $1', [B]))[0].n === 0, 'missing records: stops, and never fills in sample data');
  await sql('main', 'ALTER ROLE megapos_app BYPASSRLS'); const open = await threw(server1('main').open(A).read()); await sql('main', 'ALTER ROLE megapos_app NOBYPASSRLS');
  ok(open && open.status === 503, 'if someone weakens the database protection, MegaPOS refuses to run');
  await pg.stop(); const down = await threw(a1.read()); await pg.start(); await sleep(300);
  ok(!!down && (await a1.read()).settings.n >= 40, 'database down: an error, and it carries on by itself when the database is back');
}

async function year() {
  console.log('A year of bills in the cloud');
  const s = server1('main'), id = await s.createRestaurant({ name: 'Busy place' }), st = s.open(id); let sum = 0;
  await st.mutate(d => { const p = d.orders.find(o => o.status === 'paid'); d.orders = []; d.expenses = []; d.cashEntries = [];
    for (let i = 1; i <= 400; i++) for (let b = 0; b < 55; b++) { const t = Date.now() - i * DAY; d.orders.push({ ...p, id: `y${i}_${b}`, no: i * 100 + b, createdAt: t, paidAt: t }); sum += p.total; } });
  const cold = server1('main').open(id); let t = Date.now(); const x = await cold.read(); const first = Date.now() - t;
  t = Date.now(); await cold.read(); const again = Date.now() - t; let slow = 0;
  for (let i = 0; i < 5; i++) { t = Date.now(); await cold.mutate(d => { d.orders[5].note = 'x' + i; }); slow = Math.max(slow, Date.now() - t); }
  ok(x.orders.length === 22000 && core.account(x, { range: 'day' }).totals.closing === sum + (x.settings.openingBalance || 0), 'all 22,000 bills are there and the balance is right');
  ok(first < 5000 && again < 800 && slow < 1500, `speed on this computer: first open ${first} ms, refresh ${again} ms, slowest save ${slow} ms`);
}

async function command() {
  console.log('The manage command');
  const run = (...a) => new Promise(r => execFile(process.execPath, [path.join(__dirname, 'manage.js'), ...a], { env: { ...process.env, DATABASE_URL: url('cli') } }, (e, out, err) => r({ code: e ? e.code : 0, out: out + err })));
  const r1 = await run('add-restaurant', 'চা বাড়ি'), r2 = await run('add-restaurant', 'Lal Morich'), r3 = await run('add-restaurant', 'Lal Morich'), o = await run('add-organisation', 'Uttara Food Court', 'foodcourt');
  await run('add-organisation', 'Lal Group', 'branches'); const l1 = await run('link', 'lal-morich', 'uttara-food-court'); await run('link', 'lal-morich', 'lal-group');
  const list = await run('list'), bad = await run('link', 'nope', 'uttara-food-court'), h = await run('history', 'lal-morich'), blank = await run('add-restaurant', '  ');
  ok(!r1.code && /id is restaurant\b/.test(r1.out) && /id is lal-morich\b/.test(r2.out) && /id is lal-morich-2/.test(r3.out) && !o.code && !l1.code, 'adds restaurants (also with Bangla names) and organisations');
  ok(/চা বাড়ি/.test(list.out) && /in lal-group, uttara-food-court/.test(list.out) && /food court/.test(list.out), 'a stall can belong to a food court and to its owner’s own group');
  ok(bad.code === 1 && /no restaurant with the id nope/.test(bad.out) && blank.code === 1 && /import/.test(h.out), 'mistakes are explained; history works');
}

(async () => {
  let fatal;
  try {
    PORT = await freePort(); pg = new Embedded({ databaseDir: path.join(ROOT, 'pg'), user: 'postgres', password: 'x', port: PORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog() {}, onError() {} });
    await pg.initialise(); await pg.start();
    /* neon: like Neon and Supabase, this login skips row-level security. plain: an ordinary owner */
    await sql('postgres', "CREATE ROLE neon LOGIN PASSWORD 'x' CREATEROLE BYPASSRLS"); await sql('postgres', "CREATE ROLE plain LOGIN PASSWORD 'x' CREATEROLE");
    for (const [d, o] of [['plain', 'plain'], ['old', 'neon'], ['main', 'neon'], ['cli', 'neon']]) await sql('postgres', `CREATE DATABASE ${d} OWNER ${o}`);
    await firstUse(); await makeTwo(); await apart(); const w = await overWeb(); await records(w); w.a.child.kill(); w.b.child.kill(); await trouble(); await year(); await command();
  } catch (e) { fatal = e; }
  web.forEach(c => c.kill()); for (const s of opened) await s.close().catch(() => {});
  if (pg) await pg.stop().catch(() => {});
  await sleep(300); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch {}
  console.log(`\nRESULT: ${pass} pass, ${fail} fail`); if (fatal) complain('FATAL ' + (fatal.stack || fatal));
  process.exit(fatal ? 2 : fail ? 1 : 0);
})();
