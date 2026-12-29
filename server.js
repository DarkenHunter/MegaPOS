/* MegaPOS — local server (mini-PC / LAN mode).
   Same app as the Vercel deployment, but storage = data/db.json and no internet needed. */
const http = require('http'), fs = require('fs'), path = require('path');
const api = require('./api');
const core = require('./core');
const PUB = path.join(__dirname, 'public');

const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) return api.handle(req, res);
    let f = req.url.split('?')[0];
    f = f === '/' || /^\/r\/[^/]+\/?$/.test(f) ? '/index.html' : /^\/o\/[^/]+\/?$/.test(f) ? '/org.html' : f === '/console' || f === '/console/' ? '/console.html' : f; // the same as in vercel.json
    f = path.normalize(f).replace(/^(\.\.[\/\\])+/, '');
    const file = path.join(PUB, f);
    if (!file.startsWith(PUB) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    const ext = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
    let data = fs.readFileSync(file);
    if (file.endsWith('.html')) { // a changed file gets a new address, so browsers never keep the old one
      const v = name => Math.floor(fs.statSync(path.join(PUB, name)).mtimeMs).toString(36);
      data = Buffer.from(data.toString().replace(/(href|src)="\/([\w.-]+\.(?:css|js))"/g, (all, k, name) => fs.existsSync(path.join(PUB, name)) ? `${k}="/${name}?v=${v(name)}"` : all));
    }
    res.writeHead(200, { 'Content-Type': ext + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('Server error');
  }
});

if (!process.env.DATABASE_URL) require('./sync').start(); // a main computer keeps its records and the cloud the same

/* started by start.js: when that is stopped, this stops too, so two programs never work with the same records */
if (process.env.MEGAPOS_ROOT && !process.env.DATABASE_URL) { const end = () => require('./store').local.idle().finally(() => process.exit(0)); process.stdin.on('end', end).on('close', end).on('error', end).resume(); }

const PORT = process.env.PORT || 3000;
server.listen(PORT, process.env.HOST || '0.0.0.0', () =>
  console.log('MegaPOS running on http://' + (process.env.HOST || '0.0.0.0') + ':' + PORT + '  ·  storage: ' +
    (process.env.DATABASE_URL ? 'Postgres (DATABASE_URL)' : 'data/db.json (offline mode)') +
    '  ·  TZ ' + core.TZ + '  ·  day ' + core.dayKey()));
