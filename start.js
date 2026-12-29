/* MegaPOS — keeps the main computer running (the installer puts this file on it; it stands alone, next to node.exe).
   Folder: versions/<id>/ the program · data/ the records · current.json the version in use · next.json a new one to try.
   A new version is only kept when it answers within a minute. If not, the records are put back as they were just before
   and the old version runs again; that version is not tried a second time (bad.json).
   The address is http://<this computer>:3000. Used by another program? Then the next free number, remembered in port.json. */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto'), http = require('http'), net = require('net'), { spawn } = require('child_process');

const print = files => { const h = crypto.createHash('sha256'); Object.keys(files).sort().forEach(f => h.update(f + '\0' + files[f] + '\0')); return h.digest('hex').slice(0, 20); };
/* writes a downloaded version to its folder and returns its id. A file that was damaged on the way is refused */
function keep(root, buf) {
  const b = JSON.parse(zlib.gunzipSync(buf)); if (!b || !b.files || print(b.files) !== b.id || !b.files['server.js']) throw new Error('the download was damaged');
  const dir = path.join(root, 'versions', b.id), tmp = dir + '.new'; if (fs.existsSync(path.join(dir, 'server.js'))) return b.id;
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [f, data] of Object.entries(b.files)) {
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(f) || f.split('/').includes('..')) throw new Error('the download has a wrong file name');
    const at = path.join(tmp, f); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, Buffer.from(data, 'base64'));
  }
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir); return b.id;
}

/* only one MegaPOS runs from a folder: the first one holds this door, also when it is started twice at the same moment */
const alone = root => new Promise(ok => {
  if (process.platform !== 'win32') return ok(true);
  const s = net.createServer(c => c.end()); s.on('error', () => ok(false)); s.listen('\\\\.\\pipe\\megapos-' + crypto.createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 16), () => { s.unref(); ok(true); });
});
const taken = port => new Promise(ok => { const c = net.connect({ host: '127.0.0.1', port, timeout: 1000 }); c.on('connect', () => { c.destroy(); ok(true); }); c.on('timeout', () => { c.destroy(); ok(true); }); c.on('error', () => { const s = net.createServer(); s.on('error', () => ok(true)); s.listen(port, '0.0.0.0', () => s.close(() => ok(false))); }); });

async function main() {
  if (process.argv.includes('--hidden')) return void spawn(process.execPath, [__filename], { cwd: __dirname, detached: true, windowsHide: true, stdio: 'ignore' }).unref(); // started by Windows: go on without a window
  const ROOT = path.resolve(process.env.MEGAPOS_ROOT || __dirname), DATA = path.join(ROOT, 'data'), at = f => path.join(ROOT, f);
  const read = f => { try { return JSON.parse(fs.readFileSync(at(f), 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } }, write = (f, v) => { fs.writeFileSync(at(f + '.tmp'), JSON.stringify(v)); fs.renameSync(at(f + '.tmp'), at(f)); }, drop = f => fs.rmSync(at(f), { force: true });
  const wait = ms => new Promise(ok => setTimeout(ok, ms)), LOG = at('megapos.log');
  /* the number of last time, so the tablets keep their address. It gets 15 seconds when MegaPOS was stopped just now */
  async function port() {
    const was = (read('port.json') || {}).port, first = +process.env.MEGAPOS_FIRST_PORT || 3000; let p = 0;
    for (let i = 0; was && !p && i < 15; i++) if (await taken(was)) await wait(1000); else p = was;
    for (let n = first; !p && n < first + 50; n++) if (n !== was && !await taken(n)) p = n;
    if (!p) throw new Error('No free port was found'); if (p !== was) { log('The address is http://localhost:' + p); write('port.json', { port: p }); }
    for (const f of read('icons.json') || []) try { fs.writeFileSync(f, `[InternetShortcut]\r\nURL=http://localhost:${p}\r\n`); } catch {} // the icon on the desktop
    return p;
  }
  const log = t => { try { if (fs.existsSync(LOG) && fs.statSync(LOG).size > 3e6) fs.renameSync(LOG, LOG + '.old'); fs.appendFileSync(LOG, new Date().toISOString() + ' ' + t + '\n'); } catch {} console.log(t); };
  if (!await alone(ROOT)) return log('MegaPOS is already running'); // started twice
  const PORT = process.env.PORT || String(await port());
  const answers = () => new Promise(ok => { const r = http.get({ host: '127.0.0.1', port: PORT, path: '/api/auth', timeout: 3000 }, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => { try { ok(x.statusCode === 200 && JSON.parse(d).version || null); } catch { ok(null); } }); }); r.on('error', () => ok(null)); r.on('timeout', () => { r.destroy(); ok(null); }); });
  const has = id => id && fs.existsSync(at('versions/' + id + '/server.js'));
  while (!has((read('current.json') || {}).id)) { // first start: the program itself still has to come
    const s = read('setup.json'); if (!s) throw new Error('MegaPOS is not complete. Run the installer again');
    try {
      const r = await fetch(s.url + '/api/sync/app?code=' + encodeURIComponent(s.code)); if (!r.ok) throw new Error((await r.json()).error);
      write('current.json', { id: keep(ROOT, Buffer.from(await r.arrayBuffer())) }); break;
    } catch (e) { log('Downloading MegaPOS did not work: ' + e.message); }
    await wait(15000);
  }
  let child = null, quick = 0; const stop = () => { if (child) child.kill(); process.exit(0); }; process.on('SIGINT', stop); process.on('SIGTERM', stop);
  for (;;) {
    const now = read('current.json').id, want = (read('next.json') || {}).id, trial = !!want && want !== now && has(want), id = trial ? want : now, db = path.join(DATA, 'db.json'), copy = path.join(DATA, 'db.before-update.json');
    if (trial && fs.existsSync(db)) fs.copyFileSync(db, copy);
    log((trial ? 'Trying version ' : 'Starting version ') + id);
    const out = fs.openSync(LOG, 'a'), began = Date.now();
    child = spawn(process.execPath, [at('versions/' + id + '/server.js')], { cwd: ROOT, windowsHide: true, stdio: ['pipe', out, out], env: { ...process.env, PORT, MEGAPOS_ROOT: ROOT, MEGAPOS_DATA_DIR: DATA, MEGAPOS_APP: id, MEGAPOS_MUST_LINK: '1' } });
    let code = null; const ended = new Promise(ok => { child.on('exit', c => { code = c === null ? -1 : c; ok(); }); child.on('error', () => { code = -1; ok(); }); });
    if (trial) {
      let good = false; const till = Date.now() + (+process.env.MEGAPOS_TRIAL_MS || 60000);
      while (code === null && Date.now() < till && !(good = !!await answers())) await wait(700);
      drop('next.json');
      if (good) {
        write('current.json', { id, before: now }); log('Updated to ' + id);
        for (const v of fs.readdirSync(at('versions'))) if (v !== id && v !== now) fs.rmSync(at('versions/' + v), { recursive: true, force: true });
      } else {
        log('Version ' + id + ' did not work, going back to ' + now); child.kill(); await ended; fs.closeSync(out); await wait(300);
        if (fs.existsSync(copy)) fs.copyFileSync(copy, db); write('bad.json', [...(read('bad.json') || []), id].slice(-20)); continue;
      }
    }
    await ended; fs.closeSync(out);
    if (code === 75) continue; // it stopped to be updated
    quick = Date.now() - began < 60000 ? quick + 1 : 0; log('MegaPOS stopped (' + code + '), starting it again'); await wait(Math.min(30000, 1000 * 2 ** quick));
  }
}
module.exports = { keep, print };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
