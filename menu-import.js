/* MegaPOS — menu import: reads a spreadsheet (.xlsx or .csv) into rows the page can map and preview.
   Pure parsing only — no records change here. .xlsx is a zip of XML; Node's own zlib inflates it, so there
   is nothing to install. The page decides categories, columns and choices; the commit lives in api.js. */
const zlib = require('zlib');

const unesc = s => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
  .replace(/&amp;/g, '&');

/* ---- minimal zip reader: enough for the few XML parts an .xlsx holds ---- */
function unzip(buf) {
  let eocd = -1;
  const floor = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= floor; i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('This does not look like a valid .xlsx file');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28), extraLen = buf.readUInt16LE(off + 30), commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(localOff + 26), lExtraLen = buf.readUInt16LE(localOff + 28);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const cdata = buf.slice(start, start + csize);
    files[name] = method === 0 ? cdata : method === 8 ? zlib.inflateRawSync(cdata) : null;
    off += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

function sharedStrings(xml) {
  if (!xml) return [];
  const out = []; const siRe = /<si>([\s\S]*?)<\/si>/g; let m;
  while ((m = siRe.exec(xml))) {
    let txt = ''; const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g; let t;
    while ((t = tRe.exec(m[1]))) txt += t[1];
    out.push(unesc(txt));
  }
  return out;
}

const colName = i => { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
const colIndex = c => { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

function parseSheet(xml, ss) {
  const rows = []; const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g; let rm;
  while ((rm = rowRe.exec(xml))) {
    const cells = []; const cRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let cm;
    while ((cm = cRe.exec(rm[1]))) {
      const attrs = cm[1], body = cm[2] || '';
      const refM = /r="([A-Z]+)\d+"/.exec(attrs); if (!refM) continue;
      const type = (/t="([^"]+)"/.exec(attrs) || [])[1] || 'n';
      const style = (/s="(\d+)"/.exec(attrs) || [])[1];
      let v = '';
      if (type === 'inlineStr') {
        const isM = /<is>([\s\S]*?)<\/is>/.exec(body);
        if (isM) { let txt = ''; const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g; let t; while ((t = tRe.exec(isM[1]))) txt += t[1]; v = unesc(txt); }
      } else {
        const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
        if (vM) { const raw = unesc(vM[1]); v = type === 's' ? (ss[+raw] || '') : raw; }
      }
      v = String(v).replace(/\s+/g, ' ').trim();
      if (v !== '') cells.push({ c: refM[1], v, s: style == null ? null : +style });
    }
    if (cells.length) rows.push(cells);
    if (rows.length >= 6000) break;
  }
  return rows;
}

function sheetList(files) {
  const wb = files['xl/workbook.xml'] ? files['xl/workbook.xml'].toString('utf8') : '';
  const rels = files['xl/_rels/workbook.xml.rels'] ? files['xl/_rels/workbook.xml.rels'].toString('utf8') : '';
  const relMap = {}; const relRe = /<Relationship\b[^>]*?\/?>/g; let m;
  while ((m = relRe.exec(rels))) {
    const id = (/Id="([^"]+)"/.exec(m[0]) || [])[1];
    const target = (/Target="([^"]+)"/.exec(m[0]) || [])[1];
    if (id && target) relMap[id] = target;
  }
  const sheets = []; const sRe = /<sheet\b[^>]*?\/?>/g;
  while ((m = sRe.exec(wb))) {
    const tag = m[0];
    const name = (/name="([^"]+)"/.exec(tag) || [])[1];
    const rid = (/r:id="([^"]+)"/.exec(tag) || [])[1];
    if (!name || !rid) continue;
    let target = (relMap[rid] || '').replace(/^\/?xl\//, '').replace(/^\//, '');
    sheets.push({ name: unesc(name), path: 'xl/' + target });
  }
  return sheets;
}

function parseCsv(text) {
  const rows = []; let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''))
    .map(r => r.map((v, i) => ({ c: colName(i), v: String(v).replace(/\s+/g, ' ').trim(), s: null })).filter(c => c.v !== ''))
    .filter(r => r.length).slice(0, 6000);
}

/* parse(buf, filename) → { kind, sheets:[{ name, rows:[[{c,v,s}]] }] } */
function parse(buf, filename) {
  const isZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) {
    const files = unzip(buf);
    const ss = sharedStrings(files['xl/sharedStrings.xml'] ? files['xl/sharedStrings.xml'].toString('utf8') : '');
    const list = sheetList(files);
    const sheets = [];
    for (const s of list) {
      const part = files[s.path];
      if (!part) continue;
      sheets.push({ name: s.name, rows: parseSheet(part.toString('utf8'), ss) });
    }
    if (!sheets.length) throw new Error('No worksheets found in this .xlsx');
    return { kind: 'xlsx', sheets };
  }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('This file is empty');
  return { kind: 'csv', sheets: [{ name: (filename || 'menu.csv').replace(/\.[^.]+$/, ''), rows: parseCsv(text) }] };
}

module.exports = { parse, colName, colIndex, _test: { unzip, parseCsv, parseSheet, sharedStrings } };