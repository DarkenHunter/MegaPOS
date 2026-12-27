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
    f = f === '/' ? '/index.html' : f;
    f = path.normalize(f).replace(/^(\.\.[\/\\])+/, '');
    const file = path.join(PUB, f);
    if (!file.startsWith(PUB) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    const ext = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
    let data = fs.readFileSync(file);
    if (file.endsWith('index.html')) {
      const v = name => Math.floor(fs.statSync(path.join(PUB, name)).mtimeMs).toString(36);
      data = Buffer.from(data.toString()
        .replace('href="/style.css"', `href="/style.css?v=${v('style.css')}"`)
        .replace('href="/finance.css"', `href="/finance.css?v=${v('finance.css')}"`)
        .replace('href="/sl.css"', `href="/sl.css?v=${v('sl.css')}"`)
        .replace('src="/app.js"', `src="/app.js?v=${v('app.js')}"`)
        .replace('src="/sl.js"', `src="/sl.js?v=${v('sl.js')}"`));
    }
    res.writeHead(200, { 'Content-Type': ext + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    console.error(e);
    res.writeHead(500); res.end('Server error');
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, process.env.HOST || '0.0.0.0', () =>
  console.log('MegaPOS running on http://' + (process.env.HOST || '0.0.0.0') + ':' + PORT + '  ·  storage: ' +
    (process.env.DATABASE_URL ? 'Postgres (DATABASE_URL)' : 'data/db.json (offline mode)') +
    '  ·  TZ ' + core.TZ + '  ·  day ' + core.dayKey()));
