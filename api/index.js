/* MegaPOS — Vercel serverless entry.
   Serves /api/* (storage = Vercel Postgres via DATABASE_URL) and "/" (cache-busted index.html).
   Static assets (app.js, style.css, images) are served by Vercel's CDN from public/. */
const fs = require('fs'), path = require('path');
const api = require('../api');

const INDEX = path.join(__dirname, '..', 'public', 'index.html');
const PUB = path.join(__dirname, '..', 'public');

module.exports = async (req, res) => {
  try {
    const p = req.url.split('?')[0];
    if (p === '/' || p === '/index.html') {
      let html = fs.readFileSync(INDEX, 'utf8');
      const v = name => {
        try { return Math.floor(fs.statSync(path.join(PUB, name)).mtimeMs).toString(36); }
        catch { return '1'; }
      };
      html = html.replace('href="/style.css"', `href="/style.css?v=${v('style.css')}"`)
                 .replace('src="/app.js"', `src="/app.js?v=${v('app.js')}"`);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }
    if (p.startsWith('/api/')) return api.handle(req, res);
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
};
