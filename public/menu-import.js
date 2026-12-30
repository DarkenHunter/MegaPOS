/* MegaPOS — menu import wizard (Admin › Menu › Import).
   Reads a spreadsheet on the server (menu-import.js), then here: map columns, preview every item,
   attach the choices customers pick, and commit. The shape mirrors the approved mockup. */

const MI_TEMPLATES = [
  { g: 'Choice', c: ['Chicken', 'Prawn', 'Beef'], hint: 'Protein pick' },
  { g: 'Spice level', c: ['Mild', 'Medium', 'Hot', 'Very hot'], hint: 'Kitchen note' },
  { g: 'Size', c: ['Regular', 'Large | +80'], hint: 'Price bump' },
  { g: 'Side', c: ['Turkish Rice (Basmati)', 'Naan', '50/50 Rice & Naan'], hint: 'Platter side' },
  { g: 'Milk', c: ['Full cream', 'Low fat', 'Oat | +40'], hint: 'Cafe drinks' },
  { g: 'Temperature', c: ['Hot', 'Iced'], hint: 'Cafe drinks' },
];
const MI_DRINK = /coffee|espresso|latte|cappuccino|frappe|macchiato|americano|tea\b|juice|shake|smoothie|mocktail|cocktail|mojito|wine|beer|spirit|whisky|whiskey|vodka|gin\b|rum\b|brandy|liqueur|shot\b|water|soda|lassi|beverage|drink|iced tea|hot chocolate|milkshake/i;

let MI = null;
const miBlank = () => ({ step: 1, max: 1, kind: '', filename: '', sheets: [], map: { nameCol: 'B', priceCol: 'C', descCol: '', catCol: '', subCol: '' }, items: [], sugg: [], attached: {}, tplSel: {}, editor: [], editId: '', q: '', selSheet: '', dupMode: 'skip', backup: true, autoCafe: false, busy: false, done: null });

/* ---------- detection: columns, categories, items, choices ---------- */
const miCell = (row, col) => (row.find(c => c.c === col) || {}).v || '';
const miCellStyle = (row, col) => { const c = row.find(x => x.c === col); return c ? c.s : null; };
const miNum = v => { const n = Number(String(v).replace(/[,৳\s]/g, '')); return Number.isFinite(n) ? n : NaN; };
const miCols = () => { let max = 0; MI.sheets.forEach(s => s.rows.forEach(r => r.forEach(c => { const i = MI_colIdx(c.c); if (i > max) max = i; }))); return Array.from({ length: max + 1 }, (_, i) => MI_colName(i)); };
function MI_colName(i) { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; }
function MI_colIdx(c) { let n = 0; for (const ch of c) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }

function miAutoMap() {
  const m = { nameCol: '', priceCol: '', descCol: '', catCol: '', subCol: '' };
  for (const s of MI.sheets) {
    for (const row of s.rows) {
      const name = row.find(c => /item|name|dish|product|description/i.test(c.v) && !/price/i.test(c.v));
      const price = row.find(c => /price|sell|amount|rate|tk\b|৳/i.test(c.v));
      if (name && price) {
        m.nameCol = name.c; m.priceCol = price.c;
        const desc = row.find(c => /remark|note|desc/i.test(c.v)); if (desc) m.descCol = desc.c;
        const cat = row.find(c => /categor|cuisine|section/i.test(c.v)); if (cat) m.catCol = cat.c;
        const sub = row.find(c => /sub.?categor|sub.?group|^group$|^type$/i.test(c.v)); if (sub) m.subCol = sub.c;
        MI.map = m; return;
      }
    }
  }
  /* no title row: guess the busiest text column = name, busiest number column = price */
  const text = {}, num = {};
  MI.sheets.forEach(s => s.rows.forEach(r => r.forEach(c => { if (Number.isFinite(miNum(c.v))) num[c.c] = (num[c.c] || 0) + 1; else if (c.v) text[c.c] = (text[c.c] || 0) + 1; })));
  const best = o => Object.keys(o).sort((a, b) => o[b] - o[a])[0] || '';
  m.nameCol = best(text) || 'B'; m.priceCol = best(num) || 'C'; MI.map = m;
}

/* split a platter cell into name + description + an optional Side choice */
function miPlatter(name) {
  if (!/[\n•]/.test(name)) return { name, desc: '', side: null };
  const parts = name.split(/\n|•/).map(p => p.trim()).filter(Boolean);
  let base = parts[0].replace(/\s+with\s*$/i, '').trim();
  const bullets = parts.slice(1);
  let side = null; const keep = [];
  for (const b of bullets) {
    const opts = b.split(/\s+\/\s+/).map(x => x.trim()).filter(Boolean);
    const isSide = /rice.*naan|naan.*rice/i.test(b) || (opts.length >= 2 && opts.length <= 4 && b.length < 80);
    if (isSide && !side) {
      const choices = opts.map(x => x.replace(/^\(\s*/, '').replace(/\s*\)$/, '')).filter(Boolean);
      if (choices.length >= 2) { side = { group: /rice|naan/i.test(b) ? 'Side' : 'Choice', choices }; continue; }
    }
    keep.push(b);
  }
  return { name: base, desc: keep.join(', '), side };
}
/* a single-line name that hides a pick-one ("… Chicken or Prawn or Beef", "Naan Plain / Butter") */
function miInlineChoice(name) {
  if (/[\n•]/.test(name)) return null;
  if (/\s+or\s+/i.test(name)) {
    const segs = name.split(/\s+or\s+/i);
    if (segs.length >= 2 && segs.length <= 6) {
      const words = segs[0].trim().split(/\s+/);
      let base = segs[0].trim(), choices = segs.slice(1).map(s => s.replace(/\(.*\)/, '').trim());
      if (words.length > 1) { base = words.slice(0, -1).join(' '); choices = [words[words.length - 1], ...choices]; }
      base = base.replace(/\b(with|of|in)\s*$/i, '').trim();
      choices = choices.filter(c => c && !/[(),]/.test(c));
      if (choices.length >= 2 && choices.length <= 6) return { base: base || name, group: 'Choice', choices };
    }
  }
  const mm = name.match(/^(.*?)\s+([\w&]+(?:\s*\/\s*[\w&]+)+)\s*$/);
  if (mm && !/\(/.test(mm[2])) {
    const choices = mm[2].split('/').map(x => x.trim());
    if (choices.length >= 2 && choices.length <= 5) return { base: mm[1].trim(), group: 'Variant', choices };
  }
  return null;
}

function miBuild() {
  const m = MI.map;
  const items = [], sugg = [];
  const sheets = MI.selSheet ? MI.sheets.filter(s => s.name === MI.selSheet) : MI.sheets;
  const existing = new Set((ST.menu || []).map(x => x.cat + '\u0000' + x.name.toLowerCase()));
  sheets.forEach((s, si) => {
    /* style levels for section headers: first distinct style = category, next = sub-category */
    const styleLevel = {}; let nextLevel = 1;
    if (MI.kind === 'xlsx') {
      s.rows.forEach(row => {
        const a = miCell(row, 'A'), price = miCell(row, m.priceCol);
        const txt = a || miCell(row, m.nameCol);
        const isTitle = /item|name/i.test(miCell(row, m.nameCol)) && /price|sell/i.test(price || miCell(row, m.priceCol));
        if (txt && !miCell(row, m.priceCol) && !isTitle) {
          const st = miCellStyle(row, 'A') != null ? miCellStyle(row, 'A') : miCellStyle(row, m.nameCol);
          if (st != null && !(st in styleLevel)) { styleLevel[st] = nextLevel; nextLevel = Math.min(2, nextLevel + 1); }
        }
      });
    }
    let cat = '', sub = '', sawItem = false;
    s.rows.forEach((row, ri) => {
      const nameRaw = miCell(row, m.nameCol), priceRaw = miCell(row, m.priceCol);
      const a = miCell(row, 'A');
      const isTitle = /item|name|dish/i.test(nameRaw) && /price|sell|amount|rate/i.test(priceRaw || miCell(row, m.priceCol));
      if (isTitle) return;
      const price = miNum(priceRaw);
      const hasPrice = Number.isFinite(price) && priceRaw !== '';
      if (!hasPrice) {
        const txt = (a || nameRaw).trim();
        if (!txt) return;
        if (m.catCol) return; /* explicit columns mode: headers carry no items */
        if (MI.kind === 'xlsx') {
          const st = miCellStyle(row, 'A') != null ? miCellStyle(row, 'A') : miCellStyle(row, m.nameCol);
          const lvl = styleLevel[st] || 2;
          if (lvl === 1) { cat = txt; sub = ''; } else { sub = txt; }
        } else {
          /* CSV: ALL-CAPS short header = category, otherwise sub-category under the sheet */
          if (!cat || (txt === txt.toUpperCase() && txt.length <= 28 && !sawItem)) { cat = txt; sub = ''; }
          else sub = txt;
        }
        return;
      }
      if (!nameRaw) return;
      sawItem = true;
      let name = nameRaw, desc = m.descCol ? miCell(row, m.descCol) : '', side = null;
      const pl = miPlatter(name);
      if (pl.desc || pl.side || pl.name !== name) { name = pl.name; desc = desc || pl.desc; side = pl.side; }
      const inline = miInlineChoice(nameRaw);
      const id = si + ':' + ri;
      let itCat = cat, itSub = sub;
      if (m.catCol) { itCat = miCell(row, m.catCol) || cat; itSub = m.subCol ? miCell(row, m.subCol) : ''; }
      const it = { id, sheet: s.name, cat: itCat || 'Uncategorized', sub: itSub || '', name, bn: '', price, desc, station: 'kitchen', include: true, dup: existing.has((itCat || 'Uncategorized') + '\u0000' + name.toLowerCase()) };
      items.push(it);
      if (side) sugg.push({ id, name: nameRaw, base: name, group: side.group, choices: side.choices });
      else if (inline) { sugg.push({ id, name: nameRaw, base: inline.base, group: inline.group, choices: inline.choices }); }
    });
  });
  MI.items = items; MI.sugg = sugg;
  /* drop attachments for items no longer present */
  Object.keys(MI.attached).forEach(k => { if (!items.find(i => i.id === k)) delete MI.attached[k]; });
}

/* ---------- drawing ---------- */
function miDraw() {
  const sheet = document.querySelector('#modal-root .sheet');
  if (!sheet) return;
  sheet.innerHTML = miHTML();
}
function miSteps() {
  const labels = ['Upload', 'Map & preview', 'Choices', 'Import'];
  return `<div class="mi-steps">${labels.map((l, i) => { const n = i + 1; const on = MI.step === n, ok = n <= MI.max; return `<button class="mi-step ${on ? 'on' : ''}" ${ok ? `onclick="A.miGo(${n})"` : 'disabled'}><small>${n}</small>${l}</button>`; }).join('')}</div>`;
}
function miHTML() {
  return `<div class="mi-head"><h3>Import menu</h3><button class="mi-x" onclick="A.close()" title="Close">✕</button></div>
  ${miSteps()}
  <div class="mi-body">${MI.step === 1 ? miUpload() : MI.step === 2 ? miPreview() : MI.step === 3 ? miChoices() : miReview()}</div>`;
}
function miUpload() {
  const found = MI.sheets.length;
  return `<p class="muted mi-intro">Upload a spreadsheet and MegaPOS reads the categories, sub-categories, items and prices for you. Review, add customer choices, and import — a backup is taken first, so you can undo.</p>
  <div class="mi-drop" id="mi-drop" onclick="document.getElementById('mi-file').click()">
    <div class="mi-ic">⬆</div>
    <b>${MI.busy ? 'Reading…' : 'Drop your menu file here, or tap to browse'}</b>
    <p>Excel (.xlsx) or CSV (.csv) · one row per item · category headers detected automatically</p>
    <input type="file" id="mi-file" accept=".xlsx,.csv" style="display:none" onchange="A.miFile(this)">
  </div>
  <div class="mi-pills"><span class="mi-pill g">✓ .xlsx</span><span class="mi-pill g">✓ .csv</span><span class="mi-pill">Multiple sheets</span><span class="mi-pill">Bangla names supported</span></div>
  ${found ? `<div class="card mi-found"><h3 style="font-size:13px">What we found in <span class="purple">${esc(MI.filename)}</span></h3>
    <div class="mi-metrics">${miMetric(MI.items.length, 'items')}${miMetric(new Set(MI.items.map(i => i.cat)).size, 'categories')}${miMetric(new Set(MI.items.map(i => i.cat + '›' + i.sub)).size, 'sub-categories')}${miMetric(MI.sheets.length, 'sheets')}</div>
    <div class="mi-note">Columns: name <b>${esc(MI.map.nameCol)}</b> · price <b>${esc(MI.map.priceCol)}</b>${MI.map.descCol ? ` · description <b>${esc(MI.map.descCol)}</b>` : ''}. ${MI.sugg.length} items look like they have built-in choices.</div>
    <div class="mi-foot"><span class="muted small">A plain CSV with Name, Price, Category, Subcategory columns works too.</span><button class="btn" onclick="A.miGo(2)">Continue →</button></div></div>` : ''}`;
}
const miMetric = (n, l) => `<div class="mi-metric"><b>${n}</b><span>${l}</span></div>`;

function miPreview() {
  const cols = miCols();
  const opt = (sel, cur, none) => `${none ? `<option value="" ${cur === '' ? 'selected' : ''}>(none)</option>` : ''}${cols.map(c => `<option value="${c}" ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}`;
  const q = MI.q.toLowerCase();
  const list = MI.items.filter(i => !q || (i.name + ' ' + i.cat + ' ' + i.sub).toLowerCase().includes(q));
  let rows = '', lastCat = null, lastSub = null;
  list.forEach(it => {
    if (it.cat !== lastCat) { rows += `<tr class="mi-catrow"><td></td><td colspan="4"><span class="cp"><b style="background:${miCatColor(it.cat)}"></b>${esc(it.cat)}</span></td></tr>`; lastCat = it.cat; lastSub = null; }
    if (it.sub && it.sub !== lastSub) { rows += `<tr class="mi-subrow"><td></td><td colspan="4">› ${esc(it.sub)}</td></tr>`; lastSub = it.sub; }
    const ch = MI.attached[it.id];
    rows += `<tr><td><span class="sw ${it.include ? 'on' : ''}" onclick="A.miToggle('${it.id}')"><i></i></span></td>
      <td class="muted small">${esc(it.sub || '—')}</td>
      <td>${esc(it.name)}${ch ? ` <span class="tag">◦ ${ch.reduce((t, g) => t + g.c.length, 0)} choices</span>` : ''}${it.desc ? ' <span class="mi-pill" style="height:20px">desc</span>' : ''}</td>
      <td style="text-align:right"><span class="cur">৳</span>${it.price}</td>
      <td>${it.dup ? '<span class="mi-pill y">exists</span>' : '<span class="mi-pill g">new</span>'}</td></tr>`;
  });
  const sel = MI.items.filter(i => i.include).length, dups = MI.items.filter(i => i.dup).length;
  return `<p class="muted mi-intro">Check the column mapping and preview every item. Untick anything you don’t want. Items already on your menu are flagged so you don’t get duplicates.</p>
  <div class="card">
    <div class="mi-map">
      <div class="field"><label>Item name column</label><select onchange="A.miRemap('nameCol',this.value)">${opt('nameCol', MI.map.nameCol)}</select></div>
      <div class="field"><label>Price column</label><select onchange="A.miRemap('priceCol',this.value)">${opt('priceCol', MI.map.priceCol)}</select></div>
      <div class="field"><label>Description column</label><select onchange="A.miRemap('descCol',this.value)">${opt('descCol', MI.map.descCol, true)}</select></div>
      <div class="field"><label>Sheets to import</label><select onchange="A.miSheet(this.value)"><option value="" ${MI.selSheet === '' ? 'selected' : ''}>All ${MI.sheets.length} sheets</option>${MI.sheets.map(s => `<option value="${esc(s.name)}" ${MI.selSheet === s.name ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    </div>
    <div class="mi-pills" style="margin-top:10px"><span class="mi-pill p">Header rows → category / sub-category</span><span class="mi-pill">Missing categories are created automatically</span></div>
  </div>
  <div class="card">
    <div class="mi-row spread"><div class="mi-row"><input class="mi-search" placeholder="Filter items…" value="${esc(MI.q)}" oninput="A.miFilter(this.value)"><span class="mi-pill">${list.length} shown</span></div>
      <div class="mi-row"><button class="btn light mini" onclick="A.miAll(true)">Select all</button><button class="btn light mini" onclick="A.miAll(false)">Clear</button></div></div>
    <div class="mi-tblwrap"><table class="mi-tbl"><thead><tr><th style="width:36px"></th><th>Category › Sub-category</th><th>Item</th><th style="text-align:right">Price</th><th style="width:80px">Status</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted" style="padding:14px">No items match.</td></tr>'}</tbody></table></div>
    <div class="mi-foot"><span class="muted small">${sel} of ${MI.items.length} selected · ${dups} already exist</span><button class="btn" onclick="A.miGo(3)">Continue → add choices</button></div>
  </div>`;
}
const miCatColor = c => { const known = (ST.cats || []).find(x => x[0] === c); if (known) return known[1]; const i = [...new Set(MI.items.map(x => x.cat))].indexOf(c); return CAT_COLORS[i % CAT_COLORS.length]; };

function miChoices() {
  const sugg = MI.sugg.map(s => {
    const done = MI.attached[s.id];
    return `<div class="mi-sugg"><div style="flex:1;min-width:220px"><div class="nm">${esc(s.name)}</div><div class="det">→ base “${esc(s.base)}” · group <b>${esc(s.group)}</b></div>
      <div class="mi-choices">${s.choices.map(c => `<span class="mi-cchip">${esc(c)}</span>`).join('')}</div></div>
      <div class="mi-row">${done ? '<span class="mi-pill g">✓ attached</span>' : `<button class="btn purple mini" onclick="A.miAttach('${s.id}')">Attach</button><button class="btn light mini" onclick="A.miEditSugg('${s.id}')">Edit</button><button class="btn light mini" onclick="A.miSkip('${s.id}')">Skip</button>`}</div></div>`;
  }).join('');
  const subs = [...new Set(MI.items.map(i => i.cat + ' › ' + (i.sub || '—')))];
  const tpl = MI_TEMPLATES.map((t, i) => `<div class="mi-tpl ${MI.tplSel[i] ? 'on' : ''}" onclick="A.miTpl(${i})"><b>${esc(t.g)}</b><span>${t.c.map(c => c.split(' | ')[0]).join(' / ')}</span><div class="muted small" style="margin-top:3px">${esc(t.hint)}</div></div>`).join('');
  if (!MI.editId && MI.items.length) MI.editId = MI.items[0].id;
  return `<p class="muted mi-intro">Some dishes let the customer choose — e.g. <i>Fried Rice with Chicken or Prawn or Beef</i>, or a platter’s <i>Rice / Naan / 50/50</i> side. Attach those as option groups so the waiter picks one when ordering. Add your own to any item or a whole sub-category.</p>
  <div class="card"><div class="mi-row spread"><h3 style="font-size:13px">✨ Suggested from your item names</h3><span class="mi-pill p">${MI.sugg.length} suggestions</span></div>
    <div class="mi-banner">Guesses from names containing “or” / “/”, and from platter sides. Attach the ones that are right, edit any that aren’t, or skip. The dish name is trimmed to the base (e.g. “Fried Rice”).</div>
    <div style="margin-top:12px">${sugg || '<div class="muted small">No built-in choices detected — add your own below.</div>'}</div></div>
  <div class="card"><h3 style="font-size:13px">Common choice templates — tap to select, then apply to a sub-category</h3>
    <div class="mi-tpls">${tpl}</div>
    <div class="mi-row" style="margin-top:12px"><select id="mi-bulk-sub" class="mi-search" style="width:280px;height:36px;border-radius:10px">${subs.map(s => `<option>${esc(s)}</option>`).join('')}</select>
      <button class="btn purple mini" onclick="A.miBulk()">Apply to this sub-category</button><span class="muted small" id="mi-bulk-msg"></span></div></div>
  <div class="card"><div class="mi-row spread"><h3 style="font-size:13px">Edit one item’s choices</h3><span class="muted small">Same editor as “Add item › Options”</span></div>
    <div class="field"><label>Item</label><select id="mi-ed-item" onchange="A.miEdItem(this.value)">${MI.items.map(i => `<option value="${i.id}" ${i.id === MI.editId ? 'selected' : ''}>${esc(i.name)} — ৳${i.price}</option>`).join('')}</select></div>
    <div id="mi-ed-groups">${miEditorHTML()}</div>
    <button class="btn light mini" style="margin-top:10px" onclick="A.miEdAdd()">＋ Add option group</button>
    <div class="mi-note" style="margin-top:12px">One choice per line. Add a price with “| +50” (e.g. <b>Large | +50</b>). “Goes to” routes the choice to the Kitchen or the Cafe.</div>
    <div class="mi-foot"><span class="muted small" id="mi-ed-msg"></span><button class="btn" onclick="A.miGo(4)">Continue → review</button></div></div>`;
}
function miEditorHTML() {
  if (!MI.editor.length) return '<div class="mi-note">No choices yet. Add a group, or attach a suggestion above.</div>';
  return MI.editor.map((g, i) => `<div class="optedit"><input value="${esc(g.g)}" placeholder="Group name (e.g. Side)" oninput="A.miEdField(${i},'g',this.value)">
    <div class="crow"><textarea oninput="A.miEdField(${i},'raw',this.value)" placeholder="Chicken&#10;Prawn&#10;Large | +50">${esc(g.raw || '')}</textarea>
    <select onchange="A.miEdField(${i},'station',this.value)"><option value="kitchen" ${g.station !== 'barista' ? 'selected' : ''}>Kitchen</option><option value="barista" ${g.station === 'barista' ? 'selected' : ''}>Cafe</option></select></div>
    <button class="del" onclick="A.miEdRm(${i})">✕ Remove group</button></div>`).join('');
}
function miParseGroups() {
  return MI.editor.map(g => ({ g: (g.g || '').trim(), station: g.station === 'barista' ? 'barista' : 'kitchen', c: (g.raw || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const mm = l.match(/^(.*?)\s*\|\s*\+(\d+)\s*$/); return mm ? { l: mm[1].trim(), d: +mm[2] } : { l, d: 0 }; }) })).filter(g => g.g && g.c.length);
}
function miSaveEditor() { if (!MI.editId) return; const groups = miParseGroups(); if (groups.length) MI.attached[MI.editId] = groups; else delete MI.attached[MI.editId]; }

function miReview() {
  miSaveEditor();
  if (MI.done) return miDone();
  const sel = MI.items.filter(i => i.include);
  const withCh = sel.filter(i => MI.attached[i.id]).length;
  const cats = [...new Set(sel.map(i => i.cat))];
  const newCats = cats.filter(c => !(ST.cats || []).find(x => x[0] === c));
  const subs = new Set(sel.map(i => i.cat + '›' + i.sub)).size;
  return `<p class="muted mi-intro">Here’s what will happen. Categories are created with a colour, items are added with their choices, and anything already on the menu is handled the way you pick.</p>
  <div class="mi-metrics">${miMetric(sel.length, 'items to add')}${miMetric(newCats.length, 'categories to create')}${miMetric(subs, 'sub-categories')}${miMetric(withCh, 'items with choices')}</div>
  <div class="card"><h3 style="font-size:13px">${newCats.length ? 'New categories' : 'Categories (already exist)'}</h3>
    <div class="mi-pills" style="margin-top:10px">${cats.map(c => `<span class="mi-pill" style="background:${miCatColor(c)}1F;color:${miCatColor(c)}"><b style="width:9px;height:9px;border-radius:3px;background:${miCatColor(c)};display:inline-block"></b>${esc(c)} · ${sel.filter(i => i.cat === c).length}</span>`).join('')}</div></div>
  <div class="card"><h3 style="font-size:13px">Import options</h3>
    <div class="field"><label>If an item already exists (same name in the same category)</label><select onchange="MI.dupMode=this.value"><option value="skip" ${MI.dupMode === 'skip' ? 'selected' : ''}>Skip it (keep my current item)</option><option value="update" ${MI.dupMode === 'update' ? 'selected' : ''}>Update its price &amp; choices</option></select></div>
    <div class="mi-row" style="margin-top:12px"><label class="mi-toggle"><span class="sw ${MI.backup ? 'on' : ''}" onclick="MI.backup=!MI.backup;miDraw()"><i></i></span> Take a backup before importing (recommended)</label></div>
    <div class="mi-row" style="margin-top:10px"><label class="mi-toggle"><span class="sw ${MI.autoCafe ? 'on' : ''}" onclick="MI.autoCafe=!MI.autoCafe;miDraw()"><i></i></span> Send drinks &amp; juices to the Cafe automatically</label></div>
    <div class="mi-note" style="margin-top:12px">Importing adds to your menu — it never deletes existing items. Restore the pre-import menu from Settings › Recovery for 120 days.</div></div>
  <div class="mi-foot"><button class="btn light" onclick="A.miGo(3)">← Back</button><button class="btn green" ${MI.busy ? 'disabled' : ''} onclick="A.miCommit()">${MI.busy ? 'Importing…' : 'Import ' + sel.length + ' items'}</button></div>`;
}
function miDone() {
  const d = MI.done;
  return `<div class="mi-success"><div class="mi-ic ok">✓</div><h3 style="font-size:18px;text-align:center">Menu imported</h3>
    <p class="muted" style="text-align:center;margin-top:6px;font-size:12.5px">${d.added} item${d.added === 1 ? '' : 's'} added across ${d.categories.length} new categor${d.categories.length === 1 ? 'y' : 'ies'} · ${d.withChoices} with customer choices · ${d.skipped} duplicate${d.skipped === 1 ? '' : 's'} skipped${d.updated ? ` · ${d.updated} updated` : ''}. ${MI.backup ? 'Backup saved.' : ''}</p>
    <div class="mi-row" style="justify-content:center;margin-top:16px"><button class="btn" onclick="A.miViewMenu()">View menu</button><button class="btn light" onclick="A.miReset()">Import another file</button></div></div>`;
}

/* ---------- actions ---------- */
Object.assign(window.A, {
  importMenu() { if (!can('menu.edit')) return toast('⚠ You need permission to edit the menu'); MI = miBlank(); modal(miHTML(), 'mi'); const dz = document.getElementById('mi-drop'); if (dz) { dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('over'); }); dz.addEventListener('dragleave', () => dz.classList.remove('over')); dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) A.miRead(f); }); } },
  miRead(f) { if (!f) return; if (f.size > 3.5e6) return toast('⚠ That file is too large (max about 3.5 MB)'); MI.busy = true; miDraw(); const rd = new FileReader(); rd.onload = async () => { try { const b64 = String(rd.result).split(',')[1]; const r = await api('/api/menu/import', { method: 'POST', body: JSON.stringify({ op: 'parse', filename: f.name, data: b64 }) }); MI.kind = r.kind; MI.sheets = r.sheets; MI.filename = f.name; MI.busy = false; miAutoMap(); miBuild(); MI.step = 2; MI.max = Math.max(MI.max, 2); miDraw(); } catch (e) { MI.busy = false; miDraw(); toast('⚠ ' + e.message); } }; rd.onerror = () => { MI.busy = false; miDraw(); toast('⚠ Could not read that file'); }; rd.readAsDataURL(f); },
  miFile(input) { A.miRead(input.files[0]); },
  miGo(n) { if (n > MI.max + 1) return; if (MI.step === 3 && n !== 3) miSaveEditor(); MI.step = n; MI.max = Math.max(MI.max, n); if (n === 2) miBuild(); miDraw(); },
  miRemap(k, v) { MI.map[k] = v; miBuild(); miDraw(); },
  miSheet(v) { MI.selSheet = v; miBuild(); miDraw(); },
  miToggle(id) { const it = MI.items.find(i => i.id === id); if (it) it.include = !it.include; miDraw(); },
  miAll(v) { MI.items.forEach(i => i.include = v); miDraw(); },
  miFilter(q) { MI.q = q; const el = document.querySelector('.mi-tblwrap'); if (el) { const scroll = el.scrollTop; miDraw(); const ne = document.querySelector('.mi-tblwrap'); if (ne) ne.scrollTop = scroll; const inp = document.querySelector('.mi-search'); if (inp) { inp.focus(); inp.setSelectionRange(q.length, q.length); } } else miDraw(); },
  miAttach(id) { const s = MI.sugg.find(x => x.id === id); if (!s) return; MI.attached[id] = [{ g: s.group, station: 'kitchen', c: s.choices.map(c => ({ l: c, d: 0 })) }]; const it = MI.items.find(x => x.id === id); if (it) it.name = s.base; miDraw(); },
  miSkip(id) { MI.sugg = MI.sugg.filter(x => x.id !== id); miDraw(); },
  miEditSugg(id) { MI.editId = id; MI.editor = JSON.parse(JSON.stringify(MI.attached[id] || [{ g: (MI.sugg.find(s => s.id === id) || {}).group || 'Choice', raw: ((MI.sugg.find(s => s.id === id) || {}).choices || []).join('\n'), station: 'kitchen' }])); miDraw(); const g = document.getElementById('mi-ed-groups'); if (g) g.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
  miTpl(i) { MI.tplSel[i] = !MI.tplSel[i]; miDraw(); },
  miBulk() { const sel = Object.keys(MI.tplSel).filter(k => MI.tplSel[k]).map(k => MI_TEMPLATES[k]); const msg = document.getElementById('mi-bulk-msg'); if (!sel.length) { if (msg) msg.textContent = 'Select at least one template first.'; return; } const sub = document.getElementById('mi-bulk-sub').value; const [cat, s] = sub.split(' › '); let n = 0; MI.items.forEach(it => { if (it.cat === cat && (it.sub || '—') === s) { MI.attached[it.id] = sel.map(t => ({ g: t.g, station: 'kitchen', c: t.c.map(c => { const m = c.match(/^(.*?)\s*\|\s*\+(\d+)$/); return m ? { l: m[1], d: +m[2] } : { l: c, d: 0 }; }) })); n++; } }); miDraw(); const m2 = document.getElementById('mi-bulk-msg'); if (m2) m2.textContent = 'Applied to ' + n + ' items in ' + sub + '.'; },
  miEdItem(id) { miSaveEditor(); MI.editId = id; MI.editor = JSON.parse(JSON.stringify(MI.attached[id] || [])); miDraw(); },
  miEdAdd() { MI.editor.push({ g: '', raw: '', station: 'kitchen' }); const g = document.getElementById('mi-ed-groups'); if (g) g.innerHTML = miEditorHTML(); },
  miEdRm(i) { MI.editor.splice(i, 1); const g = document.getElementById('mi-ed-groups'); if (g) g.innerHTML = miEditorHTML(); },
  miEdField(i, k, v) { if (MI.editor[i]) MI.editor[i][k] = v; },
  async miCommit() {
    miSaveEditor();
    const sel = MI.items.filter(i => i.include);
    if (!sel.length) return toast('⚠ Nothing selected to import');
    const items = sel.map(i => ({ name: i.name, cat: i.cat, sub: i.sub, price: i.price, desc: i.desc, bn: i.bn, opts: MI.attached[i.id] || [], station: MI.autoCafe && MI_DRINK.test(i.name + ' ' + i.cat) ? 'barista' : i.station, parcelFee: 0 }));
    MI.busy = true; miDraw();
    try {
      const r = await api('/api/menu/import', { method: 'POST', body: JSON.stringify({ op: 'commit', items, dupMode: MI.dupMode, backup: MI.backup, autoCafe: MI.autoCafe }) });
      MI.done = r; MI.busy = false; await refresh(); miDraw(); toast('Menu imported ✓');
    } catch (e) { MI.busy = false; miDraw(); toast('⚠ ' + e.message); }
  },
  miViewMenu() { A.close(); A.go('/admin/menu'); },
  miReset() { MI = miBlank(); miDraw(); },
});