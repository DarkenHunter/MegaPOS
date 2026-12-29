/* MegaPOS — draws a QR code as SVG. Used once per team member, to add the authenticator code to a phone,
   so the secret never goes to another website. Text up to 213 bytes, medium error correction. */
const EC = [null, [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]], [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]], [26, [43, 43, 43, 43, 44]]]; // version → [error bytes per block, data bytes of each block]
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/* arithmetic of the error correction */
const EXP = [], LOG = []; for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 285; }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;
function errorBytes(data, n) {
  let gen = [1]; for (let i = 0; i < n; i++) { const next = Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
  const rest = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); }
  return rest.slice(data.length);
}
function codewords(text) {
  const bytes = [...Buffer.from(text, 'utf8')], v = EC.findIndex((e, i) => i && e[1].reduce((a, b) => a + b, 0) >= bytes.length + (i > 9 ? 3 : 2));
  if (v < 0) throw new Error('Too much text for a QR code');
  const [n, sizes] = EC[v], total = sizes.reduce((a, b) => a + b, 0), bits = [], put = (x, len) => { for (let i = len - 1; i >= 0; i--) bits.push(x >> i & 1); };
  put(4, 4); put(bytes.length, v > 9 ? 16 : 8); bytes.forEach(b => put(b, 8)); put(0, Math.min(4, total * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; data.length < total; i++) data.push(i % 2 ? 17 : 236);
  let at = 0; const blocks = sizes.map(s => data.slice(at, at += s)), errs = blocks.map(b => errorBytes(b, n)), out = [];
  const weave = l => { for (let i = 0; i < Math.max(...l.map(b => b.length)); i++) l.forEach(b => { if (i < b.length) out.push(b[i]); }); }; weave(blocks); weave(errs);
  return { v, out };
}
/* rows of 0 and 1 */
function matrix(text) {
  const { v, out } = codewords(text), size = v * 4 + 17, m = Array.from({ length: size }, () => Array(size).fill(null)), set = (r, c, x) => { if (r >= 0 && c >= 0 && r < size && c < size) m[r][c] = x ? 1 : 0; };
  for (const [r, c] of [[0, 0], [0, size - 7], [size - 7, 0]]) for (let i = -1; i < 8; i++) for (let j = -1; j < 8; j++) { const edge = Math.max(Math.abs(i - 3), Math.abs(j - 3)); set(r + i, c + j, edge !== 2 && edge < 4); }
  for (let i = 8; i < size - 8; i++) { m[6][i] = m[i][6] = i % 2 ? 0 : 1; }
  for (const r of ALIGN[v]) for (const c of ALIGN[v]) if (m[r][c] === null || (r === 6 || c === 6) && !(r < 9 && c < 9) && !(r < 9 && c > size - 10) && !(r > size - 10 && c < 9)) for (let i = -2; i < 3; i++) for (let j = -2; j < 3; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  m[size - 8][8] = 1;
  const code = (x, len, poly, plen) => { let d = x << plen; for (let i = len + plen - 1; i >= plen; i--) if (d >> i & 1) d ^= poly << i - plen; return x << plen | d; };
  if (v > 6) { const b = code(v, 6, 0x1F25, 12); for (let i = 0; i < 18; i++) { const r = Math.floor(i / 3), c = size - 11 + i % 3; m[r][c] = m[c][r] = b >> i & 1; } }
  const format = (g, mask) => { const b = code(mask, 5, 0x537, 10) ^ 0x5412; // medium correction is 00, so only the mask number counts
    for (let i = 0; i < 15; i++) { const x = b >> i & 1; if (i < 6) g[i][8] = x; else if (i < 8) g[i + 1][8] = x; else g[size - 15 + i][8] = x; if (i < 8) g[8][size - 1 - i] = x; else if (i < 9) g[8][7] = x; else g[8][14 - i] = x; } };
  format(m, 0); // reserves the place
  const free = m.map(r => r.map(x => x === null)); let k = 0;
  for (let c = size - 1, up = true; c > 0; c -= 2, up = !up) { if (c === 6) c--; for (let i = 0; i < size; i++) { const r = up ? size - 1 - i : i; for (const q of [c, c - 1]) if (free[r][q]) { m[r][q] = k < out.length * 8 ? out[k >> 3] >> 7 - (k & 7) & 1 : 0; k++; } } }
  const MASK = [(r, c) => (r + c) % 2, r => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => r * c % 2 + r * c % 3, (r, c) => (r * c % 2 + r * c % 3) % 2, (r, c) => ((r + c) % 2 + r * c % 3) % 2];
  let best = null;
  MASK.forEach((f, n) => { const g = m.map((row, r) => row.map((x, c) => free[r][c] && !f(r, c) ? x ^ 1 : x)); format(g, n); const bad = penalty(g); if (!best || bad < best.bad) best = { g, bad }; });
  return best.g;
}
function penalty(g) {
  const n = g.length, lines = [...g, ...g[0].map((_, c) => g.map(r => r[c]))]; let bad = 0, dark = 0;
  lines.forEach(l => { const s = l.join(''); (s.match(/0{5,}|1{5,}/g) || []).forEach(x => { bad += x.length - 2; }); for (let i = 0; i + 11 <= n; i++) { const x = s.slice(i, i + 11); if (x === '10111010000' || x === '00001011101') bad += 40; } });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { dark += g[r][c]; if (r && c && g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) bad += 3; }
  return bad + Math.floor(Math.abs(dark * 20 / (n * n) - 10)) * 10;
}
const svg = text => { const g = matrix(text), n = g.length + 8; return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n}" height="${n}" fill="#fff"/><path fill="#03060E" d="${g.map((row, r) => row.map((x, c) => x ? `M${c + 4} ${r + 4}h1v1h-1z` : '').join('')).join('')}"/></svg>`; };

module.exports = { svg, matrix };
