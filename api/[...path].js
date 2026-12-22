/* MegaPOS — Vercel catch-all serverless function.
   Invoked directly for every /api/* path (no rewrites involved, so req.url is the real path).
   Static files (/, /app.js, /style.css, screenshots) are served by Vercel's CDN from public/. */
const api = require('../api');

module.exports = async (req, res) => {
  try {
    return await api.handle(req, res);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
};
