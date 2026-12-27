/* Spice Route POS — frontend (vanilla JS, no build step) */
let ST = null, SUM = null, EXP = null, ST_SYNCED = false, IN_FLIGHT = 0;
let VIEW = { name: 'tables' }, CAT = 'All', SUB = 'All', FLOOR = '', EMO = null, CONFIRM = null, MODAL_OPEN = false, BILLQ = '', EXPQ = '', MQ = '', TQ = '', OQ = '', WADD = false;

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = n => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const fmtD = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
const minsAgo = ts => Math.max(1, Math.round((Date.now() - ts) / 60000));
const catColor = c => (ST.cats.find(x => x[0] === c) || ['', '#999'])[1];
const expColor = c => (ST.expCats.find(x => x[0] === c) || ['', '#999'])[1];

async function api(p, opts = {}) {
  const isMut = opts.method && opts.method !== 'GET';
  const headers = { 'Content-Type': 'application/json', ...(isMut ? { 'X-With-State': '1' } : {}), ...(opts.headers || {}) };
  if (isMut) IN_FLIGHT++;
  try {
    const r = await fetch(p, { ...opts, headers });
    if (!r.ok) { let e = {}; try { e = await r.json(); } catch {} throw new Error(e.error || ('HTTP ' + r.status)); }
    const data = await r.json();
    if (data && data._state) {
      const st = data._state;
      delete data._state;
      if (!isMut || IN_FLIGHT === 1) { ST = st; ST_SYNCED = true; }
    }
    return data;
  } finally {
    if (isMut) IN_FLIGHT = Math.max(0, IN_FLIGHT - 1);
  }
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2400); }
function modal(html, cls) { MODAL_OPEN = true; const r = $('#modal-root'); r.innerHTML = `<div class="ovl${cls ? ' ' + cls : ''}" onclick="if(event.target===this)A.close()"><div class="sheet">${html}</div></div>`; r.classList.add('open'); }
function closeModalFn() { MODAL_OPEN = false; const r = $('#modal-root'); r.classList.remove('open'); r.innerHTML = ''; }
function confirmModal(msg, fn, yes = 'Yes, do it') { CONFIRM = fn; modal(`<h3>Are you sure?</h3><p style="font-size:12.5px;color:var(--muted);line-height:18px">${msg}</p><div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.confirmYes()">${yes}</button></div>`); }

/* ---------- shapes ---------- */
const LOGO = '<svg width="24" height="24" viewBox="0 0 24 24"><circle cx="8.5" cy="12" r="6" fill="none" stroke="#03060E" stroke-width="3"/><circle cx="15.5" cy="12" r="6" fill="none" stroke="#744CFF" stroke-width="3"/></svg>';
const STC = { open: ['New order', '#8A8D96'], cooking: ['Cooking', '#744CFF'], ready: ['Food ready', '#E39B00'], served: ['Food served', '#0E9F5D'], bill: ['Bill asked', '#FF4B24'] };
const USERS = '<svg class="i" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 5a3.5 3.5 0 0 1 0 6M18 14.5a6 6 0 0 1 3.5 5.5"/></svg>';
const CLOCK = '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const chip = (label, color, inv) => `<span class="st" ${inv ? 'style="background:rgba(255,255,255,.18)"' : ''}><b style="background:${inv ? '#fff' : color}"></b>${label}</span>`;

function shell(active, tabs, body, admin) {
  const gear = admin ? `<button class="circ" title="Settings" onclick="A.go('/admin/settings')"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.24a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.24a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.24a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.24a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg></button>` : '';
  const mode = `<button class="modetoggle ${admin ? 'on' : ''}" onclick="A.go('${admin ? '/tables' : '/admin'}')" title="Toggle POS / Admin"><i></i><span class="mo">POS</span><span class="ma">Admin</span></button>`;
  return `<div class="frame">
  <div class="nav">
    <div class="navl"><button class="logo" title="Home" onclick="A.go('${admin ? '/admin' : '/tables'}')">${ST.settings.logo ? `<img src="${esc(ST.settings.logo)}" alt="logo" style="width:30px;height:30px;object-fit:cover;border-radius:9px;display:block">` : LOGO}</button>${mode}</div>
    <div class="tabs">${tabs.map(t => `<button class="tab ${t[0] === active ? 'on' : ''}" onclick="A.go('${t[1]}')">${t[0]}</button>`).join('')}</div>
    <div class="icons">${gear}<span class="circ"><svg class="i" viewBox="0 0 24 24"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/></svg><span class="dot"></span></span><span class="ava">${admin ? 'AD' : esc((ST.settings.staff[0] || 'S')[0])}</span></div>
  </div>${body}</div>`;
}

/* ---------- views ---------- */
function vTables() {
  const floors = [...new Set(ST.tables.map(t => t.floor))];
  if (!floors.includes(FLOOR)) FLOOR = floors[0];
  const cnt = { free: 0, cooking: 0, ready: 0, served: 0, bill: 0 };
  ST.tables.filter(t => t.floor === FLOOR).forEach(t => cnt[t.status] = (cnt[t.status] || 0) + 1);
  const legend = [['Free', cnt.free || 0, 'transparent', true], ['Cooking', cnt.cooking || 0, '#744CFF'], ['Ready', cnt.ready || 0, '#E39B00'], ['Served', cnt.served || 0, '#0E9F5D'], ['Bill asked', cnt.bill || 0, '#FF4B24']];
  const cards = ST.tables.filter(t => t.floor === FLOOR).map(t => {
    if (t.status === 'free') return `<button class="tc free" onclick="A.startOrder('${t.id}')">
      <div class="top"><span class="tname">${t.name}</span><span class="st" style="background:#fff">${t.seats} seats</span></div>
      <div class="plus"><i>+</i>Tap to start order</div></button>`;
    const [lb, col] = STC[t.status];
    return `<button class="tc full" style="background:${col};border-color:${col};--tc:${col}" onclick="A.go('/t/${t.orderId}')">
      <div class="top"><span class="tname">${t.name}</span>${chip(lb, col, true)}</div>
      <div class="meta"><span>${USERS}${t.guests} guests</span><span>${CLOCK}${t.mins} min</span></div>
      <div class="lines">${t.items.map(esc).join('<br>') || '—'}${t.more ? `<br><span class="more">+ ${t.more} more item${t.more > 1 ? 's' : ''}</span>` : ''}</div>
      <div class="tot"><span class="amt"><span class="cur">৳</span>${Math.round(t.total).toLocaleString('en-IN')}</span><span class="mini" style="background:#fff;color:var(--tc)">Open ›</span></div></button>`;
  }).join('');
  return shell('Tables', POS_TABS, `
  <div class="head"><h1>Choose a table</h1><button class="btn" onclick="A.takeaway()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Takeaway order</button></div>
  <div class="floors">
    <div class="fl">${floors.map(f => `<button class="pill ${f === FLOOR ? 'on' : ''}" onclick="A.floor('${f}')">${f}</button>`).join('')}</div>
    <div class="legend">${legend.map(([n, v, c, dash]) => `<span style="display:inline-flex;gap:5px;align-items:center"><b style="background:${c};${dash ? 'border:1.5px dashed #a3a3ab;width:8px;height:8px' : ''}"></b>${n} ${v}</span>`).join('')}</div>
  </div>
  <div class="tgrid">${cards}</div>`);
}

function vOrder() {
  const o = ST.orders.find(x => x.id === VIEW.id);
  if (!o) return shell('Tables', POS_TABS, `<div class="head"><h1>Order closed</h1></div><p class="muted" style="margin-top:16px;font-size:13px">This order was paid or removed.</p><div style="margin-top:14px"><button class="btn" onclick="A.go('/tables')">← All tables</button></div>`);
  const tkLbl = ST.settings.tkLabel || 'Takeaway';
  const tname = o.takeaway ? `${tkLbl}${o.token ? ' · ' + o.token + ' #' + o.no : ''}` : ('Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?'));
  const title = tname + ' <span class="st" style="vertical-align:3px">' + (o.status === 'open' ? 'New order' : chip('', '').replace('', '')) + '</span>';
  const [lb, col] = o.status === 'open' ? ['New', '#8A8D96'] : STC[o.status];
  const sent = o.items.filter(i => i.sentAt), pend = o.items.filter(i => !i.sentAt);
  const sub = o.items.reduce((s, i) => s + (i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty, 0);
  const parcel = o.parcel || 0, disc0 = o.disc || 0;
  const vat = Math.round((sub + parcel - disc0) * ST.settings.vatRate / 100);
  const cats = ['All', ...ST.cats.map(c => c[0])];
  const q = (MQ || '').trim().toLowerCase();
  const catItems = ST.menu.filter(m => m.available !== false && (CAT === 'All' || m.cat === CAT));
  const subs = q ? [] : (CAT === 'All' ? [] : [...new Set(catItems.map(m => m.sub || 'Other'))]);
  const items = q
    ? ST.menu.filter(m => m.available !== false && (m.name.toLowerCase().includes(q) || (m.bn || '').includes(q) || (m.sub || '').toLowerCase().includes(q)))
    : catItems.filter(m => SUB === 'All' || (SUB === 'Other' ? !m.sub : m.sub === SUB));
  const inOrder = {}; o.items.forEach(i => inOrder[i.menuId] = (inOrder[i.menuId] || 0) + i.qty);
  const wAll = [o.waiter, ...(o.waiters || [])].filter(Boolean);
  return shell('Tables', POS_TABS, `
  <div class="head"><div style="display:flex;align-items:baseline;flex-wrap:wrap"><h1>${esc(tname)}</h1><span class="sub">${o.takeaway ? `Order #${o.no} · ${wAll.length ? 'Waiters: ' + esc(wAll.join(', ')) + ' · placed ' : 'placed '}${minsAgo(o.createdAt)} min` : `Order #${o.no} · ${o.guests} guests · ${wAll.length ? 'Waiters: ' + esc(wAll.join(', ')) + ' · seated ' : 'seated '}${minsAgo(o.createdAt)} min`}${o.paidEarly ? ' · <b style="color:var(--green)">Paid early ✓</b>' : ''}</span>
    ${!o.takeaway ? `<span class="stepper" style="margin-left:14px">${USERS}<button onclick="A.guests('${o.id}',-1)">−</button><b>${o.guests}</b><button onclick="A.guests('${o.id}',1)">+</button></span>` : ''}</div>
    <div class="fl">${chip(lb, col)}${pickChip(o)}<button class="btn light" onclick="A.go('${o.takeaway ? '/takeaway' : '/tables'}')">← ${o.takeaway ? esc(ST.settings.tkLabel || 'Takeaway') : 'All tables'}</button></div></div>
  ${o.takeaway ? `<div class="tkbar"><input id="tk-name" placeholder="Customer name (optional)" value="${esc(o.customerName || '')}">
    <input id="tk-phone" placeholder="Phone (optional)" value="${esc(o.customerPhone || '')}">
    <input id="tk-time" type="time" title="Pickup time" value="${o.pickupAt ? new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}">
    <button class="btn light" onclick="A.tkSave('${o.id}')">Save</button></div>` : ''}
  <div class="ogrid">
    <div data-sc>
      <div class="cats">${cats.map(c => `<button class="pill ${c === CAT ? 'on' : ''}" onclick="A.cat('${c}')">${c}</button>`).join('')}</div>
      <div class="msearch"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="m-q" placeholder="Search the menu — name, Bangla name or subcategory" value="${esc(MQ)}" oninput="A.mSearch(this.value)">${MQ ? `<button class="clear" onclick="A.mSearch('')">✕</button>` : ''}</div>
      ${subs.length ? `<div class="subcats"><button class="pill ${SUB === 'All' ? 'on' : ''}" onclick="A.sub('All')">All ${esc(CAT)}</button>
      ${subs.map(sc => `<button class="pill ${SUB === sc ? 'on' : ''}" onclick="A.sub('${esc(sc)}')">${esc(sc)}</button>`).join('')}</div>` : ''}
      <div class="menu">${items.map(m => `<button class="mi ${inOrder[m.id] ? 'in' : ''}" onclick="A.addItem('${o.id}','${m.id}')">
        <div class="tag"><b style="background:${catColor(m.cat)}"></b>${m.cat}${m.sub ? ' › ' + esc(m.sub) : ''}${m.station === 'barista' ? '<span class="optsig">☕ Cafe</span>' : ''}${(m.opts || []).length ? `<span class="optsig">◦ ${m.opts.reduce((t, g) => t + g.c.length, 0)} options</span>` : ''}</div>
        <div class="n">${esc(m.name)}</div>${m.bn ? `<div class="bn">${esc(m.bn)}</div>` : ''}${m.desc ? `<div class="d">${esc(m.desc)}</div>` : ''}
        <div class="pr"><span><span class="cur">৳</span>${m.price}</span><span class="add">${inOrder[m.id] ? inOrder[m.id] + '×' : '+'}</span></div></button>`).join('')}</div>
    </div>
    <div class="rcol">
    <div class="card ticket" data-sc>
      <div class="ch"><span>${o.takeaway ? esc(o.token ? o.token + ' #' + o.no : '#' + o.no) + ' · parcel' : 'Order #' + o.no}</span>${chip(lb, col)}</div>
      ${sent.length ? `<div class="sec"><span>Sent to kitchen${o.sentAt ? ' · ' + new Date(o.sentAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}</span><span>🔒</span></div>
      ${sent.map(i => `<div class="row"><span class="q">${i.qty}×</span><span>${esc(i.name)}${barTag(i)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : ''}</span><span><span class="cur">৳</span>${(i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty}</span></div>`).join('')}` : ''}
      <div class="sec" style="color:var(--purple)"><span>${sent.length ? 'Add-on · not sent yet' : 'New items'}</span><span>${pend.length} item${pend.length !== 1 ? 's' : ''}</span></div>
      ${pend.length ? `<div class="new">${pend.map(i => `<div class="row">
        <span>${esc(i.name)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : `<button class="nchip" onclick="A.noteModal('${o.id}','${i.id}')">＋ note</button>`}</span>
        <span class="stepper"><button onclick="A.qty('${o.id}','${i.id}',${i.qty - 1})">−</button><b>${i.qty}</b><button onclick="A.qty('${o.id}','${i.id}',${i.qty + 1})">+</button></span>
        <span style="text-align:right"><span class="cur">৳</span>${(i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty} <button class="del" title="Remove" onclick="A.rmItem('${o.id}','${i.id}')">✕</button></span></div>`).join('')}</div>`
      : `<div class="empty">Tap menu items on the left to add them. Sent items are locked — add-ons go in this section.</div>`}
      <div class="sum">
        <div><span>Subtotal</span><span>${fmt(sub)}</span></div>
        ${o.takeaway ? `<div><span>Parcel packing</span><span>${fmt(parcel)} <button class="mini" title="Edit flat packing charge" onclick="A.parcelModal('${o.id}')">✎</button></span></div>` : ''}
        <div><span>VAT ${ST.settings.vatRate}%</span><span>${fmt(vat)}</span></div>
        <div class="g"><span>Total</span><span><span class="cur">৳</span>${(sub + parcel - disc0 + vat).toLocaleString('en-IN')}</span></div>
      </div>
      ${o.paidEarly ? `<div class="tkpaid">Paid early ✓ ${fmt(o.paidAmt)} (${esc(o.method)})${o.change ? ' · return ' + fmt(o.change) : ''}</div>` : ''}
      <div class="acts">
        ${o.takeaway && ST.settings.tkPayFirst && o.status === 'open' && !o.paidEarly
          ? `<button class="btn" ${o.items.length ? '' : 'disabled'} onclick="A.payFirst('${o.id}')">Pay &amp; print token</button>`
          : `<button class="btn" ${pend.length && !o.paidEarly ? '' : 'disabled'} onclick="A.send('${o.id}')">${o.paidEarly ? 'Sent to kitchen ✓' : 'Send to kitchen'}</button>`}
        ${o.paidEarly && o.status === 'ready' ? `<button class="btn purple" onclick="A.collect('${o.id}')">Collect &amp; close</button>` : ''}
        <button class="btn light" ${o.items.length ? '' : 'disabled'} onclick="A.billModal('${o.id}')">Bill</button>
        <button class="btn light print" ${o.items.length ? '' : 'disabled'} title="Print bill (58 mm receipt)" onclick="A.printBill('${o.id}')"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button></div>
      ${o.items.some(i => i.sentAt) && o.status !== 'paid' ? `<div class="acts kotrow">
        <button class="btn light print aa" title="Reprint KOT - ALL — food + drinks on one ticket" onclick="A.reprintAll('${o.id}')">ALL</button>
        ${kotLines(o, 'kitchen').length ? `<button class="btn light print kk" title="Reprint kitchen KOT — food only" onclick="A.reprintKOT('${o.id}')"><svg viewBox="0 0 640 640" fill="#000"><path d="M129.1 64C138 64.7 144.6 72.3 144 81.1L132.9 236.6C130.9 264.4 152.9 288 180.8 288L235.3 288C263.2 288 285.2 264.4 283.2 236.6L272 81.1C271.4 72.3 278 64.7 286.9 64C295.8 63.3 303.3 70 304 78.9L315.1 234.3C318.4 280.6 281.7 320 235.3 320L224 320L224 560C224 568.8 216.8 576 208 576C199.2 576 192 568.8 192 560L192 320L180.7 320C134.3 320 97.6 280.6 100.9 234.3L112 78.9C112.7 70 120.3 63.4 129.1 64zM184.8 64C193.6 64.4 200.4 72 200 80.8L192 240.8C191.6 249.6 184 256.4 175.2 256C166.4 255.6 159.6 248 160 239.2L168 79.2C168.5 70.4 176 63.6 184.8 64zM231.2 64C240 63.6 247.5 70.4 248 79.2L256 239.2C256.4 248 249.6 255.5 240.8 256C232 256.5 224.5 249.6 224 240.8L216 80.8C215.6 72 222.4 64.5 231.2 64zM384 200C384 124.9 444.9 64 520 64L528 64C536.8 64 544 71.2 544 80L544 560C544 568.8 536.8 576 528 576C519.2 576 512 568.8 512 560L512 416L448 416C412.7 416 384 387.3 384 352L384 200zM512 384L512 96.3C458.3 100.4 416 145.3 416 200L416 352C416 369.7 430.3 384 448 384L512 384z"/></svg></button>` : ''}
        ${kotLines(o, 'barista').length ? `<button class="btn light print cc" title="Reprint cafe KOT — drinks only" onclick="A.reprintCafe('${o.id}')"><svg viewBox="0 0 640 640" fill="#000"><path d="M432 128L448 128L448 368C448 403.3 419.3 432 384 432L192 432C156.7 432 128 403.3 128 368L128 128L432 128zM480 288L480 128L496 128C540.2 128 576 163.8 576 208C576 252.2 540.2 288 496 288L480 288zM480 368L480 320L496 320C557.9 320 608 269.9 608 208C608 146.1 557.9 96 496 96L128 96C110.3 96 96 110.3 96 128L96 368C96 421 139 464 192 464L384 464C437 464 480 421 480 368zM80 544C71.2 544 64 551.2 64 560C64 568.8 71.2 576 80 576L496 576C504.8 576 512 568.8 512 560C512 551.2 504.8 544 496 544L80 544z"/></svg></button>` : ''}
      </div>` : ''}
    </div>
    ${!o.takeaway ? `<div class="wbox"><div class="wb-h">Handled by</div>
      <div class="wb-chips">${wAll.length ? wAll.map((w, i) => `<span class="wb-chip">${esc(w)}<button title="Remove" onclick="A.waiterRm('${o.id}',${i})">✕</button></span>`).join('') : (WADD ? '' : `<span class="wb-none">No waiter yet</span>`)}
        ${WADD ? `<span class="wb-add wwrap"><input id="wb-new" class="waiter-input" placeholder="Name — suggestions from Staff call names" oninput="A.waiterSuggest(this)" onkeydown="if(event.key==='Enter'){event.preventDefault();A.waiterAdd('${o.id}')}"><div class="wdd"></div><button class="mini" onclick="A.waiterAdd('${o.id}')">Add</button><button class="wb-x" title="Cancel" onclick="A.waiterAddClose()">✕</button></span>`
          : `<button class="wb-plus" onclick="A.waiterAddOpen()">＋ Add waiter</button>`}
      </div></div>` : ''}
    </div>
  </div>`);
}

let KT_SEEN = null;
/* board cards render per-send BATCHES: newest cooking batch flows under the older one (divider "new");
   once cooked/served, batches sort cooked/served first with "cooked earlier" / "served earlier" dividers */
function ktier(st) { return st === 'cooking' ? 0 : st === 'cooked' ? 1 : 2; }
function kbatchSt(gs, bt) { const ls = gs.filter(g => g.bt === bt); return ls.some(g => g.st === 'served') ? 'served' : ls.some(g => g.st === 'cooked') ? 'cooked' : 'cooking'; }
function kline(g) {
  const main = `${g.qty}× ${esc(g.name)}${(g.sel || []).map(x => ` <span class="selchip">${esc(x.l)}</span>`).join('')}${g.note ? `<span class="note">· ${esc(g.note)}</span>` : ''}`;
  return `${g.st === 'served' ? `<span class="kstrike">${main}</span>` : main}${g.st === 'cooked' ? ' <span class="ktag kc">cooked</span>' : g.st === 'served' ? ' <span class="ktag ks">served</span>' : ''}`;
}
function kbatchHTML(o, station, keep) {
  const gs = kotGroups(o, station).filter(g => keep(g.st));
  if (!gs.length) return '';
  const tag = g => g.st === 'cooked' ? ' <span class="ktag kc">cooked</span>' : g.st === 'served' ? ' <span class="ktag ks">served</span>' : '';
  /* cafe cards show the drink lines flat — a combo's food parent name never appears on the cafe board */
  const line = g => (station === 'barista' && (g.children || []).length)
    ? g.children.map(c => `${g.st === 'served' ? `<span class="kstrike">${c.qty || 1}× ${esc(c.name)}</span>` : `${c.qty || 1}× ${esc(c.name)}`}${tag(g)}`).join('<br>')
    : kline(g) + (g.children || []).map(c => `<div class="kid${g.st === 'served' ? ' kstrike' : ''}">${c.qty || 1}× ${esc(c.name)}</div>`).join('');
  const bts = [...new Set(gs.map(g => g.bt))].sort((a, b) => { const ta = ktier(kbatchSt(gs, a)), tb = ktier(kbatchSt(gs, b)); return ta !== tb ? ta - tb : (ta === 0 ? a - b : b - a); });
  return bts.map((bt, bi) => {
    const lines = gs.filter(g => g.bt === bt);
    const html = `<div class="ki">${lines.map(line).join('<br>')}</div>`;
    if (bi === 0) return html;
    const st = kbatchSt(gs, bt);
    return `<div class="kdiv"><span class="${st === 'cooking' ? 'new' : 'old'}">${st === 'cooking' ? 'new' : st === 'cooked' ? 'cooked earlier' : 'served earlier'}</span></div>` + html;
  }).join('');
}
function vKitchen() {
  const kg = o => kotGroups(o, 'kitchen');
  const act = ST.orders.filter(o => o.status !== 'paid' && kotLines(o, 'kitchen').length);
  const cooking = act.filter(o => kg(o).some(g => g.st === 'cooking')), ready = act.filter(o => kg(o).some(g => g.st === 'cooked'));
  const unsent = ST.orders.filter(o => o.status !== 'paid' && o.items.some(i => !i.sentAt));
  const isNew = id => KT_SEEN && !KT_SEEN.includes(id);
  const card = (o, mode) => `<div class="kcard ${mode === 'ready' ? 'ready' : ''} ${mode === 'cooking' && isNew(o.id) ? 'pop' : ''}"><span class="bar"></span>
    <div class="kh"><span>${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?') + ' · #' + o.no}</span><span class="muted" style="font-size:10.5px;font-weight:400">${minsAgo(o.sentAt || o.createdAt)} min</span></div>
    ${o.takeaway && o.pickupAt ? `<div style="margin:-4px 0 6px">${pickChip(o)}</div>` : ''}
    ${kbatchHTML(o, 'kitchen', mode === 'cooking' ? (st => true) : (st => st !== 'cooking'))}
    ${o.baristaDoneAt ? '' : kotLines(o, 'barista').length ? `<div class="kibar">☕ Cafe: ${kotLines(o, 'barista').map(i => i.qty + '× ' + esc(i.name)).join(', ')}${o.baristaDoneAt ? ' ✓' : ' · pending'}</div>` : ''}
    ${mode === 'cooking' ? `<button class="btn kbtn" onclick="A.ready('${o.id}')">Mark ready</button>` : o.takeaway && o.paidEarly ? `<button class="btn purple kbtn" onclick="A.collect('${o.id}')">✓ Collected · close</button>` : `<button class="btn purple kbtn" onclick="A.served('${o.id}')">✓ ${o.takeaway ? 'Collected' : 'Served'}</button>`}</div>`;
  return shell('Kitchen', POS_TABS, `
  <div class="head"><h1>Kitchen board</h1><span class="sub">Food only — drinks live on the Cafe board (separate)</span></div>
  ${unsent.length ? `<div class="waitbar">⏳ ${unsent.map(o => `<button class="pill" onclick="A.go('/t/${o.id}')">${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}` : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?')} · ${o.items.filter(i => !i.sentAt).length} item${o.items.filter(i => !i.sentAt).length > 1 ? 's' : ''} not sent</button>`).join('')}</div>` : ''}
  <div class="kgrid"><div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:var(--purple);display:inline-block"></b>Cooking · ${cooking.length}</h2>${cooking.map(o => card(o, 'cooking')).join('') || '<div class="empty">Nothing cooking right now.</div>'}</div>
  <div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:#E39B00;display:inline-block"></b>Ready · ${ready.length}</h2>${ready.map(o => card(o, 'ready')).join('') || '<div class="empty">No food waiting.</div>'}</div></div>`);
  KT_SEEN = act.map(o => o.id);
}

function vBarista() {
  /* cafe board is a separate entity: its columns follow the DRINKS (baristaDoneAt), not the order/kitchen status */
  const cg = o => kotGroups(o, 'barista');
  const act = ST.orders.filter(o => o.status !== 'paid' && kotLines(o, 'barista').length);
  const cooking = act.filter(o => cg(o).some(g => g.st === 'cooking')), ready = act.filter(o => cg(o).some(g => g.st === 'cooked'));
  const isNew = id => KT_SEEN && !KT_SEEN.includes(id);
  const card = (o, mode) => `<div class="kcard ${mode === 'ready' ? 'ready' : ''} ${mode === 'cooking' && isNew(o.id) ? 'pop' : ''}"><span class="bar" style="background:#0E9F5D"></span>
    <div class="kh"><span>☕ ${o.takeaway ? `${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?') + ' · #' + o.no}</span><span class="muted" style="font-size:10.5px;font-weight:400">${minsAgo(o.sentAt || o.createdAt)} min</span></div>
    ${kbatchHTML(o, 'barista', mode === 'cooking' ? (st => true) : (st => st !== 'cooking'))}
    ${mode === 'cooking' ? `<button class="btn kbtn" onclick="A.baristaReady('${o.id}')">Mark ready</button>`
      : o.takeaway && o.paidEarly ? `<button class="btn purple kbtn" onclick="A.collect('${o.id}')">✓ Collected · close</button>`
      : `<button class="btn purple kbtn" onclick="A.baristaServed('${o.id}')">✓ Served</button>`}</div>`;
  return shell('Cafe', POS_TABS, `
  <div class="head"><h1>☕ Cafe board</h1><span class="sub">Drinks &amp; juices route here — kitchen gets only food</span></div>
  <div class="kgrid"><div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:var(--purple);display:inline-block"></b>Preparing · ${cooking.length}</h2>${cooking.map(o => card(o, 'cooking')).join('') || '<div class="empty">No drinks waiting.</div>'}</div>
  <div class="kcol"><h2><b style="width:8px;height:8px;border-radius:50%;background:#E39B00;display:inline-block"></b>Ready to serve · ${ready.length}</h2>${ready.map(o => card(o, 'ready')).join('') || '<div class="empty">No drinks waiting.</div>'}</div></div>`);
}

function vOrders() {
  const act = ST.orders.filter(o => o.status !== 'paid').sort((a, b) => b.createdAt - a.createdAt);
  const f = (OQ || '').trim().toLowerCase();
  const actF = f ? act.filter(o => [o.token, '#' + o.no, o.token && o.token + ' #' + o.no, o.customerName, o.customerPhone, o.waiter, ...(o.waiters || []), o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name, o.status].filter(Boolean).some(s => String(s).toLowerCase().includes(f))) : act;
  return shell('Orders', POS_TABS, `
  <div class="head"><h1>Open orders</h1><span class="sub">${actF.length} of ${act.length} active</span></div>
  <div class="searchrow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="ord-q" placeholder="Search orders — table, token, order no, waiter, customer or status" value="${esc(OQ)}" oninput="A.oSearch(this.value)">${OQ ? `<button class="clear" onclick="A.oSearch('')">✕</button>` : ''}</div>
  <div class="list">${actF.map(o => {
    const [lb, col] = o.status === 'open' ? ['New', '#8A8D96'] : STC[o.status];
    return `<button class="lrow" onclick="A.go('/t/${o.id}')"><div><div class="t1">${o.takeaway ? `🥡 ${esc(ST.settings.tkLabel || 'Takeaway')}${o.token ? ' ' + o.token + ' #' + o.no : ''}${o.customerName ? ' · ' + esc(o.customerName) : ''}` : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?') + ' · #' + o.no}</div>
    <div class="t2">${o.items.length} items · ${fmt(o.total)} · ${minsAgo(o.createdAt)} min</div></div>${chip(lb, col)}</button>`;
  }).join('') || '<div class="empty">No open orders.</div>'}</div>`);
}

function vBills() {
  const q = BILLQ.trim().toLowerCase();
  const list = q ? ST.todayPaid.filter(b => String(b.no).includes(q) || (b.table || '').toLowerCase().includes(q) || (b.method || '').toLowerCase().includes(q) || String(b.total).includes(q) || (b.token || '').toLowerCase().includes(q) || (b.customerName || '').toLowerCase().includes(q) || (b.customerPhone || '').includes(q)) : ST.todayPaid;
  const rows = list.map(b => `<div class="lrow"><div><div class="t1">Bill #${b.no} · ${esc(b.table)}${b.customerName ? ' · ' + esc(b.customerName) : ''}</div>
    <div class="t2">${new Date(b.paidAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div></div>
    <span class="cp"><b style="background:${{ Cash: '#12B76A', bKash: '#E2136E', Nagad: '#F6921E', Card: '#2E90FA' }[b.method]}"></b>${b.method}</span>
    <div class="t1">${fmt(b.total)}</div>
    <button class="pmini" title="Print receipt (58 mm)" onclick="A.printBill('${b.id}')"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg></button></div>`).join('');
  return shell('Bills', POS_TABS, `
  <div class="head"><h1>Today's bills</h1><span class="sub">${ST.todayPaid.length} bills · collected ${fmt(ST.todayTotal)}</span></div>
  <div class="searchrow"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="bill-q" placeholder="Search bill no, table, method, amount…" oninput="A.billSearch(this.value)" value="${esc(BILLQ)}">${BILLQ ? '<button onclick="A.billSearch(&quot;&quot;)">✕</button>' : ''}</div>
  <div class="list">${rows || `<div class="empty">${q ? 'No bills match your search.' : 'No bills yet today.'}</div>`}</div>`);
}

/* ---------- admin ---------- */
function vTakeaway() {
  const lbl = ST.settings.tkLabel || 'Takeaway';
  const low = lbl.toLowerCase();
  const all = ST.orders.filter(o => o.takeaway);
  const act = all.filter(o => o.status !== 'paid' && o.status !== 'served');
  const doneUnpaid = all.filter(o => o.status === 'served');
  const donePaid = (ST.todayPaid || []).filter(b => b.takeaway && b.collectedAt);
  const stMap = { open: ['New', 's-open'], cooking: ['Cooking', 's-cooking'], ready: ['Food ready', 's-ready'], bill: ['Bill asked', 's-bill'] };
  const tab = o => {
    const [word, cls] = stMap[o.status] || stMap.open;
    return `<button class="tk-tab ${cls}" onclick="A.go('/t/${o.id}')">
      <span class="tt-tok">${o.token ? o.token + ' <span style="color:var(--muted);font-weight:500;font-size:11px">#' + o.no + '</span>' : '#' + o.no}</span><span class="tt-st">${word}</span>
      <span class="tt-name">${o.customerName ? esc(o.customerName) : (o.customerPhone ? esc(o.customerPhone) : 'Walk-in')}</span>
      <span class="tt-meta">${o.items.length} item${o.items.length !== 1 ? 's' : ''} · ${fmt(o.total)}${o.paidEarly ? ' · paid ✓' : ''}</span>
      ${pickChip(o)}</button>`;
  };
  const doneTab = o => `<button class="tk-tab s-done" onclick="A.go('/t/${o.id}')">
      <span class="tt-tok">${o.token || '#' + o.no}</span><span class="tt-st">Collected</span>
      <span class="tt-name">${o.customerName ? esc(o.customerName) : (o.customerPhone ? esc(o.customerPhone) : 'Walk-in')}</span>
      <span class="tt-meta">${o.items.length} item${o.items.length !== 1 ? 's' : ''} · ${fmt(o.total)}${o.paidEarly ? ' · paid ✓' : ' · not paid'}</span></button>`;
  const paidTab = b => `<button class="tk-tab s-done" onclick="A.tabPaid(${b.no})">
      <span class="tt-tok">${b.token ? b.token + ' <span style="color:var(--muted);font-weight:500;font-size:11px">#' + b.no + '</span>' : 'Bill #' + b.no}</span><span class="tt-st">Collected</span>
      <span class="tt-name">${b.customerName ? esc(b.customerName) : 'Walk-in'}</span>
      <span class="tt-meta">${fmt(b.total)} · ${b.method || 'paid'}</span></button>`;
  const f = (TQ || '').trim().toLowerCase();
  const has = (o, extra) => !f || [o.token, '#' + o.no, o.token && o.token + ' #' + o.no, o.customerName, o.customerPhone, extra].filter(Boolean).some(s => String(s).toLowerCase().includes(f));
  const actF = act.filter(o => has(o)), doneUnpaidF = doneUnpaid.filter(o => has(o)), donePaidF = donePaid.filter(b => !f || [b.token, '#' + b.no, b.token && b.token + ' #' + b.no, b.customerName, b.customerPhone].filter(Boolean).some(s => String(s).toLowerCase().includes(f)));
  return shell(lbl, POS_TABS, `
  <div class="head"><h1>${esc(lbl)} counter</h1><button class="btn" onclick="A.takeaway()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New ${esc(low)} order</button></div>
  <div class="searchrow"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="tk-q" placeholder="Search orders — token, order no, customer name or phone" value="${esc(TQ)}" oninput="A.tkSearch(this.value)">${TQ ? `<button class="clear" onclick="A.tkSearch('')">✕</button>` : ''}</div>
  <div class="tk-sec"><div class="sec-h">On the counter · ${actF.length}</div>
    <div class="tk-tabs">${actF.map(tab).join('') || `<p class="muted" style="font-size:12.5px;margin:0">${f ? 'No matching orders.' : `No open ${esc(low)} orders — tap “New ${esc(low)} order” to start one. Tabs turn yellow when the kitchen marks food ready, green when it's collected.`}</p>`}</div></div>
  <div class="tk-sec"><div class="sec-h">Collected today · ${doneUnpaidF.length + donePaidF.length}</div>
    <div class="tk-tabs">${[...doneUnpaidF.map(doneTab), ...donePaidF.map(paidTab)].join('') || `<p class="muted" style="font-size:12.5px;margin:0">${f ? 'No matching collected orders.' : 'Nothing collected yet today.'}</p>`}</div></div>
  `, false);
}

function vDash() {
  if (!SUM) return shell('Dashboard', ADMIN_TABS, `<div class="head"><h1>Good day, Admin!</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const s = SUM;
  const drawer = (s.byMethod.Cash || 0) - s.cashExpToday;
  const dayLbl = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
  const h = +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }).format(new Date());
  const greet = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
  const ents = Object.entries(s.cuisine).sort((a, b) => b[1] - a[1]);
  const top3 = ents.slice(0, 3);
  const max = top3.length ? top3[0][1] : 1;
  const yEnts = Object.entries(s.yCuisine || {});
  let bub = null;
  top3.forEach(([c, v], idx) => { const yv = (yEnts.find(x => x[0] === c) || [0, 0])[1]; if (yv > 0) { const d = Math.round((v - yv) / yv * 100); if (d > 0 && (!bub || d > bub.d)) bub = { d, idx }; } });
  const heights = [76, 59, 50];
  const mk = s.month.key, mkLbl = new Date(mk + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'Asia/Dhaka' });
  const b = s.month.buckets, bt = s.month.expTotal || 1;
  const shares = [b.food / bt, b.salary / bt, b.rest / bt];
  const arc = (a1, a2, col) => { const cx = 151, cy = 128, r = 92, P = (a) => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)]; const [x1, y1] = P(a1), [x2, y2] = P(a2); return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${col}" stroke-width="13" stroke-linecap="round"/>`; };
  let a = -220, gap = 9; const arcsSvg = shares.map((sh, i) => { const a2 = a + sh * (260 - gap * 2); const sgm = arc(a, a2, ['#FF4B24', '#FFC53D', '#744CFF'][i]); a = a2 + gap; return sgm; }).join('');
  const pts = s.sales30.map((d, i) => [i / 29 * 288 + 8, 70 - (d.total - Math.min(...s.sales30.map(x => x.total))) / ((Math.max(...s.sales30.map(x => x.total)) - Math.min(...s.sales30.map(x => x.total))) || 1) * 62]);
  const smooth = p => { let d = `M${p[0][0].toFixed(1)} ${p[0][1].toFixed(1)}`; for (let i = 0; i < p.length - 1; i++) { const p0 = p[Math.max(0, i - 1)], p1 = p[i], p2 = p[i + 1], p3 = p[Math.min(p.length - 1, i + 2)]; d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`; } return d; };
  const last = pts[pts.length - 1];
  const diff = s.yTotal ? Math.round((s.collected - s.yTotal) / s.yTotal * 100) : null;
  const spark = col => `<svg viewBox="0 0 304 80" preserveAspectRatio="none" style="position:absolute;right:0;bottom:64px;width:100%;height:86px">
    <path d="${smooth(pts)}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <line x1="${last[0].toFixed(1)}" y1="0" x2="${last[0].toFixed(1)}" y2="80" stroke="${col}" opacity=".35" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.2" fill="${col}" stroke="#fff" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>
    <span class="tip" style="right:6px;bottom:118px">${fmtD(s.day)}</span>`;
  return shell('Dashboard', ADMIN_TABS, `
  <div class="head"><h1>Good ${greet}, Admin!</h1><button class="btn" onclick="A.expModal()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add expense</button></div>
  <div class="floors"><div class="fl"><span class="pill">${dayLbl} · today</span></div><div class="legend" style="color:var(--muted)">${esc(ST.settings.name)}</div></div>
  <div class="dgrid">
    <div class="card" style="grid-row:span 2">
      <div class="ch"><span>Cash &amp; payments</span><button class="mini" onclick="A.go('/bills')">Bills ›</button></div>
      <div class="paycard">
        <div class="pc-name">${esc(ST.settings.name)}</div>
        <div class="pc-date">${fmtD(s.day)}</div>
        <div class="pc-lbl">CASH IN DRAWER</div>
        <div class="pc-amt"><span class="cur">৳</span>${Math.max(0, drawer).toLocaleString('en-IN')}</div>
        <div class="pc-cap">cash sales − cash expenses</div>
        <div class="pc-foot"><span>Avg bill ${fmt(s.avgBill)}</span><span><b>${s.bills}</b> bills</span></div>
      </div>
      ${s.tk ? `<div class="kv"><span>${esc(ST.settings.tkLabel || 'Takeaway')} today</span><span>${s.tk.tkN} bills · ${fmt(s.tk.tkTotal)}</span></div>
      <div class="kv s"><span>Dine-in today</span><span>${s.tk.dineN} bills · ${fmt(s.tk.dineTotal)}</span></div>` : ''}
      <div class="kv total"><span>Collected today</span><span>${fmt(s.collected)}</span></div>
      <div class="kv"><span>▾ Cash</span><span>${fmt(s.byMethod.Cash || 0)}</span></div>
      <div class="kv"><span>▾ bKash / Bangla QR</span><span>${fmt((s.byMethod.bKash || 0) + (s.byMethod.Nagad || 0))}</span></div>
      <div class="kv s"><span>bKash</span><span>${fmt(s.byMethod.bKash || 0)}</span></div>
      <div class="kv s"><span>Nagad</span><span>${fmt(s.byMethod.Nagad || 0)}</span></div>
      <div class="kv"><span>▾ Card</span><span>${fmt(s.byMethod.Card || 0)}</span></div>
      <div class="kv b"><span class="muted">Top sellers today</span><span class="muted">Sold</span></div>
      ${s.top.map((t, i) => `<div class="kv"><span>${i + 1}. ${esc(t.name)}</span><span>${t.qty}</span></div>`).join('') || '<div class="kv s"><span>No sales yet today</span></div>'}
    </div>
    <div class="card">
      <div class="ch"><span>Sales by cuisine</span><button class="mini mini-b" onclick="A.go('/admin/sales')">View details ›</button></div>
      <div class="inner">
        <div style="display:flex;align-items:center;gap:9px"><div class="big"><span class="cur">৳</span>${Math.round(s.collected / 1000)}k</div><div class="muted" style="font-size:10px;line-height:13px">Sales<br>today</div></div>
        <div class="cols">${top3.map(([c, v], i) => `<div class="col">৳${Math.round(v).toLocaleString('en-IN')}<small>${c}</small>
          <div class="b" style="height:${heights[i]}px;background:${i === 0 ? '#080808' : i === 1 ? 'var(--purple)' : 'repeating-linear-gradient(135deg,#fff 0 4px,#ECEEF2 4px 6px)'}"></div>
          ${bub && bub.idx === i ? `<span style="position:absolute;left:50%;bottom:${heights[i] - 12}px;transform:translateX(-50%);width:30px;height:30px;border-radius:50%;background:var(--purple);border:2px solid #fff;color:#fff;font-size:8.5px;display:grid;place-items:center">+${bub.d}%</span>` : ''}</div>`).join('')}</div>
      </div>
      <div class="muted" style="font-size:9.5px;margin-top:7px;text-align:center">${ents.slice(3).map(([c, v]) => `${c} ৳${Math.round(v).toLocaleString('en-IN')}`).join(' · ') || '—'}</div>
    </div>
    <div class="card gwrap">
      <svg viewBox="0 0 302 262" style="position:absolute;inset:0;width:100%;height:100%">${arcsSvg}
        <text x="151" y="123" text-anchor="middle" font-size="28" font-weight="350" letter-spacing="-1" fill="#03060E" font-family="inherit"><tspan fill="#A9ACB4">৳</tspan>${s.month.expTotal.toLocaleString('en-IN')}</text>
        <text x="151" y="147" text-anchor="middle" font-size="11" fill="#8A8D96">Spent in ${mkLbl}</text></svg>
      <div class="glegend"><span><b style="background:#FF4B24"></b>Food stock</span><span><b style="background:#FFC53D"></b>Salary</span><span><b style="background:#744CFF"></b>Rent &amp; bills</span></div>
    </div>
    <div class="card" style="position:relative;padding-bottom:0;height:250px">
      <div class="ch"><span>Sales today</span><span class="muted" style="font-size:10.5px;font-weight:400">Past 30 days</span></div>
      ${spark('var(--purple)')}
      <div style="position:absolute;left:16px;bottom:52px" class="big"><span class="cur" style="color:var(--ink)">৳</span>${s.collected.toLocaleString('en-IN')}</div>
      <div style="position:absolute;left:16px;bottom:24px" class="up ${diff !== null && diff < 0 ? 'dn' : ''}"><i>${diff !== null && diff < 0 ? '↓' : '↑'}</i><span style="color:${diff !== null && diff < 0 ? 'var(--red)' : 'var(--green)'}">${diff === null ? '—' : Math.abs(diff) + '%'}</span><span class="muted">vs yesterday</span></div>
    </div>
    <div class="card purple" style="position:relative;padding-bottom:0;height:250px">
      <div class="ch"><span>Net profit</span><span style="font-size:10.5px;font-weight:400;opacity:.85">${mkLbl}</span></div>
      ${spark('#fff')}
      <div style="position:absolute;left:16px;bottom:52px" class="big">${fmt(s.month.profit)}</div>
      <div style="position:absolute;left:16px;bottom:24px;font-size:11px;opacity:.9">Sales ${fmt(s.month.salesNet)} − costs ${fmt(s.month.expTotal)}</div>
    </div>
  </div>`, true);
}

function accRangeSeg() {
  return `<div class="seg accseg">${['day', 'month', 'year', 'custom'].map(r => `<button class="${ACCR.range === r ? 'on' : ''}" onclick="A.accRange('${r}')">${r[0].toUpperCase() + r.slice(1)}</button>`).join('')}</div>`;
}
function accNav() {
  if (ACCR.range === 'custom') return `<input type="date" id="acc-from" value="${ACCR.from || ''}" onchange="A.accFrom(this.value)"><span class="muted">→</span><input type="date" id="acc-to" value="${ACCR.to || ''}" onchange="A.accTo(this.value)">`;
  const cur = ACCR.range === 'day' ? (ACCR.date || ACC.start) : ACCR.range === 'month' ? (ACCR.month || ACC.start.slice(0, 7)) : (ACCR.year || ACC.start.slice(0, 4));
  const lbl = ACC ? ACC.label : '';
  const today = ACCR.range === 'day' && cur !== dayNow() ? `<span class="pill cp2" onclick="A.accToday()">Today</span>` : '';
  return `<span class="pill cp2" onclick="A.accNav(-1)">‹</span><span class="pill">${lbl}</span><span class="pill cp2" onclick="A.accNav(1)">›</span>${today}`;
}
const dayNow = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
function vAccount() {
  if (!ACC) return shell('Account', ADMIN_TABS, `<div class="head"><h1>Account</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const t = ACC.totals;
  const pct = t.sell ? Math.round(t.cost / t.sell * 1000) / 10 : 0;
  const sheet = `
    <div class="r"><span class="lbl">Brought forward</span><span>${fmtMoney(ACC.opening)}</span></div>
    <div class="r"><span class="lbl"><span class="arrow">→</span>Sell</span><span>${fmtMoney(t.sell)}</span></div>
    <div class="r tot"><span class="lbl">Total cash</span><span>${fmtMoney(ACC.opening + t.sell)}</span></div>
    <div class="r"><span class="lbl"><span class="arrow">→</span>Cost</span><span>${fmtMoney(t.cost)}</span></div>
    ${t.inn || t.out ? `<div class="r sub"><span class="lbl">cash added</span><span class="pos">+${fmtMoney(t.inn)}</span></div><div class="r sub"><span class="lbl">cash paid out</span><span class="neg">−${fmtMoney(t.out)}</span></div>` : ''}
    <div class="r bal"><span class="lbl">Balance <span class="carry">carries forward</span></span><span>${fmtMoney(t.closing)}</span></div>`;
  const ents = ACC.entries.length ? `<div class="cashio">${ACC.entries.map(e => `<div class="r"><span>${e.dir === 'in' ? 'Cash added' : 'Cash paid out'} — ${esc(e.label)}${e.paidBy ? ' · ' + esc(e.paidBy) : ''} <button class="del" title="Delete" onclick="A.delCash('${e.id}')">✕</button></span><span class="${e.dir === 'in' ? 'pos' : 'neg'}">${e.dir === 'in' ? '+' : '−'}${fmtMoney(e.amount)}</span></div>`).join('')}</div>` : '';
  const monthTbl = ACCR.range !== 'day' ? `<div class="card" style="margin-top:14px"><h3>${esc(ACC.label)} — rows</h3>
    <div class="tblwrap"><table><thead><tr><th>Date</th><th class="r">B/F open</th><th class="r">Sell</th><th class="r">Cost</th><th class="r">Cash ±</th><th class="r">Balance</th></tr></thead>
    <tbody>${ACC.rows.map(r => `<tr><td>${esc(r.label)}</td><td class="r">${fmtMoney(r.bf)}</td><td class="r">${fmtMoney(r.sell)}</td><td class="r">${fmtMoney(r.cost)}</td><td class="r">${r.inn || r.out ? '+' + Math.round(r.inn).toLocaleString('en-IN') + ' −' + Math.round(r.out).toLocaleString('en-IN') : '—'}</td><td class="r"><b>${fmtMoney(r.balance)}</b></td></tr>`).join('')}</tbody>
    <tfoot><tr class="tot"><td>${esc(ACC.label)} total</td><td class="r">${fmtMoney(ACC.opening)}</td><td class="r">${fmtMoney(t.sell)}</td><td class="r">${fmtMoney(t.cost)}</td><td class="r">—</td><td class="r">${fmtMoney(t.closing)}</td></tr></tfoot></table></div></div>` : '';
  const dsActs = ACCR.range === 'day' ? `<div class="dsacts"><button class="btn light" onclick="A.cashModal('in')">＋ Cash in</button><button class="btn light" onclick="A.cashModal('out')">− Cash out</button></div>` : '';
  return shell('Account', ADMIN_TABS, `
  <div class="head"><h1>Account</h1><button class="btn light" onclick="A.printDaySheet()">🖨 Print day sheet</button></div>
  <div class="floors"><div class="fl">${accRangeSeg()}</div><div class="fl">${accNav()}</div></div>
  <div class="kpi">
    <div class="card"><div class="big">${fmtMoney(ACC.opening + t.sell)}</div><small>Cash in hand (B/F + sell)</small></div>
    <div class="card"><div class="big">${fmtMoney(t.cost)}</div><small>Cost — ${esc(ACC.label)}</small></div>
    <div class="card"><div class="big good">${fmtMoney(t.closing)}</div><small>Balance → carries forward</small></div>
    <div class="card"><div class="big ${!t.sell ? '' : pct <= 35 ? 'good' : pct <= 60 ? 'warn' : 'bad'}">${pct}%</div><small>Cost vs sell${t.sell ? (pct <= 35 ? ' · healthy' : pct <= 60 ? ' · watch' : ' · too high') : ''}</small></div>
  </div>
  <div class="grid" style="margin-top:14px">
    <div class="card"><div class="dshead"><h3>Day sheet — ${esc(ACC.label)}</h3>${dsActs}</div><div class="daysheet">${sheet}${ents}</div></div>
    ${monthTbl}
  </div>`, true);
}
function vSales() {
  if (!SAL) return shell('Sales', ADMIN_TABS, `<div class="head"><h1>Sales</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const t = SAL.totals;
  const seg = `<div class="seg accseg">${['day', 'month', 'year', 'custom'].map(r => `<button class="${SALR.range === r ? 'on' : ''}" onclick="A.salesRange('${r}')">${r[0].toUpperCase() + r.slice(1)}</button>`).join('')}</div>`;
  const nav = SALR.range === 'custom'
    ? `<input type="date" id="sal-from" value="${SALR.from || ''}" onchange="A.salFrom(this.value)"><span class="muted">→</span><input type="date" id="sal-to" value="${SALR.to || ''}" onchange="A.salTo(this.value)">`
    : `<span class="pill cp2" onclick="A.salNav(-1)">‹</span><span class="pill">${esc(SAL.label)}</span><span class="pill cp2" onclick="A.salNav(1)">›</span>`;
  const crumb = `<div class="crumb"><a onclick="A.salesHome()">Sales</a><span>›</span>${SALR.level === 'cuisine' ? `<b>${esc(SAL.label)}</b>` : `<a onclick="A.salesHome()">${esc(SAL.label)}</a>`}${SALR.level !== 'cuisine' ? `<span>›</span><b>${SALR.level === 'item' ? esc(SALR.cat) + ' · ' + t.itemCount + ' items · ' + fmtMoney(t.amt) : esc(SALR.name) + ' · ' + t.qty + ' sold · ' + fmtMoney(t.amt)}</b>` : ''}</div>`;
  const mx = SAL.rows.length ? SAL.rows[0].amt || SAL.rows[0].amt || 1 : 1;
  let body = '';
  if (SALR.level === 'cuisine') {
    body = `<div class="tblwrap"><table><thead><tr><th>Cuisine</th><th class="r">Items sold</th><th class="r">Total ৳</th><th>Share</th></tr></thead><tbody>
      ${SAL.rows.map(r => `<tr class="click" onclick="A.salesItem('${escA(r.cat)}')"><td><span class="cp"><b style="background:${expColor(r.cat)}"></b>${esc(r.cat)}</span></td><td class="r">${r.qty}</td><td class="r">${fmtMoney(r.amt)}</td><td><div class="share"><b style="width:${mx ? Math.max(4, Math.round(r.amt / SAL.rows[0].amt * 100)) : 0}%"></b></div></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No sales in this period</td></tr>'}
      ${SAL.rows.length ? `</tbody><tfoot><tr class="tot"><td>Total</td><td class="r">${t.itemCount}</td><td class="r">${fmtMoney(t.amt)}</td><td></td></tr></tfoot>` : '</tbody>'}</table></div>`;
  } else if (SALR.level === 'item') {
    body = `<div class="tblwrap"><table><thead><tr><th>Item</th><th class="r">Qty sold</th><th class="r">Total ৳</th><th class="r">Bills</th></tr></thead><tbody>
      ${SAL.rows.map(r => `<tr class="click" onclick="A.salesBills('${r.menuId || ''}', '${escA(r.name)}')"><td>${esc(r.name)}</td><td class="r">${r.qty}</td><td class="r">${fmtMoney(r.amt)}</td><td class="r">${r.bills}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No items</td></tr>'}
      ${SAL.rows.length ? `</tbody><tfoot><tr class="tot"><td>${esc(SALR.cat)} total</td><td class="r">${t.itemCount}</td><td class="r">${fmtMoney(t.amt)}</td><td></td></tr></tfoot>` : '</tbody>'}</table></div>`;
  } else {
    body = `<div class="tblwrap"><table><thead><tr><th>Bill</th><th>When</th><th class="r">Qty in bill</th><th class="r">Item amount</th><th class="r">Bill total</th></tr></thead><tbody>
      ${SAL.rows.map(r => `<tr class="click" onclick="A.go('/bills')"><td><b>#${r.no}</b> ${r.takeaway ? `<span class="cp">${r.token || ''}</span>` : `<span class="cp">${esc(r.tableName || '')}</span>`}</td><td class="muted">${new Date(r.when).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ${new Date(r.when).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</td><td class="r">${r.qty}×</td><td class="r">${fmtMoney(r.amt)}</td><td class="r">${fmtMoney(r.total)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No bills</td></tr>'}
      ${SAL.rows.length ? `</tbody><tfoot><tr class="tot"><td>${SAL.rows.length} bill${SAL.rows.length > 1 ? 's' : ''}</td><td></td><td class="r">${t.qty}×</td><td class="r">${fmtMoney(t.amt)}</td><td class="r">—</td></tr></tfoot>` : '</tbody>'}</table></div>`;
  }
  const sold = SALR.level === 'bills' ? t.qty : t.itemCount;
  return shell('Sales', ADMIN_TABS, `
  <div class="head"><h1>Sales</h1></div>
  <div class="floors"><div class="fl">${seg}</div><div class="fl">${nav}</div></div>
  <div class="kpi">
    <div class="card"><div class="big">${fmtMoney(t.amt)}</div><small>Sales — ${esc(SAL.label)}</small></div>
    <div class="card"><div class="big">${sold == null ? '—' : sold}</div><small>Items sold</small></div>
    <div class="card"><div class="big">${sold && t.amt ? fmtMoney(t.amt / sold) : '—'}</div><small>Average per item</small></div>
    <div class="card"><div class="big">${SALR.level === 'cuisine' ? t.billCount : SAL.rows.length}</div><small>${SALR.level === 'cuisine' ? 'Bills' : SALR.level === 'item' ? 'Items listed' : 'Bills listed'}</small></div>
  </div>
  <div class="card" style="margin-top:14px">${crumb}${body}</div>`, true);
}
function vExpenses() {
  if (!EXP) return shell('Expenses', ADMIN_TABS, `<div class="head"><h1>Expenses</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const mkLbl = new Date(EXP.month + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
  const mkShort = new Date(EXP.month + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  const bars = Object.entries(EXP.byCat).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const mx = bars.length ? bars[0][1] : 1;
  const q = EXPQ.trim().toLowerCase();
  const elist = q ? EXP.rows.filter(e => e.date.includes(q) || fmtD(e.date).toLowerCase().includes(q) || e.cat.toLowerCase().includes(q) || (e.details || '').toLowerCase().includes(q) || (e.sub || '').toLowerCase().includes(q) || (e.paidBy || '').toLowerCase().includes(q) || String(e.amount).includes(q)) : EXP.rows;
  const rows = elist.map(e => `<tr><td class="muted">${fmtD(e.date)}</td>
    <td><span class="cp"><b style="background:${expColor(e.cat)}"></b>${e.cat}</span></td>
    <td style="white-space:normal">${esc(e.details)} ${e.receipt ? '📎' : ''}${e.sub ? `<small>${esc(e.sub)}</small>` : ''}${e.recurring ? '<span class="chip2">↻ monthly</span>' : ''}</td>
    <td>${e.paidBy}</td><td style="text-align:right;font-weight:500">${fmt(e.amount)}</td>
    <td style="width:26px"><button class="del" title="Delete" onclick="A.delExpense('${e.id}')">✕</button></td></tr>`).join('');
  const rngLbl = EXPR.range === 'custom' ? `${EXPR.from || '…'} → ${EXPR.to || '…'}` : EXPR.range === 'day' ? new Date((EXPR.date || EXP.month + '-01') + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) : EXPR.range === 'year' ? (EXPR.year || dayNow().slice(0, 4)) : mkLbl;
  const dayCount = [...new Set(EXP.rows.map(e => e.date))].length || 1;
  const byDay = {}; EXP.rows.forEach(e => byDay[e.date] = (byDay[e.date] || 0) + e.amount);
  const biggest = Object.values(byDay).sort((a, b) => b - a)[0] || 0;
  const recur = EXP.rows.filter(e => e.recurring).length;
  const expNav = EXPR.range === 'custom'
    ? `<input type="date" value="${EXPR.from || ''}" onchange="A.expFrom(this.value)"><span class="muted">→</span><input type="date" value="${EXPR.to || ''}" onchange="A.expTo(this.value)">`
    : EXPR.range === 'day'
      ? `<input type="date" value="${EXPR.date || EXP.month + '-01'}" onchange="A.expDate(this.value)">`
      : `<span class="pill cp2" onclick="A.expMonth(-1)">‹</span><span class="pill">${rngLbl}</span><span class="pill cp2" onclick="A.expMonth(1)">›</span>`;
  return shell('Expenses', ADMIN_TABS, `
  <div class="head"><h1>Expenses</h1><button class="btn" onclick="A.expModal()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add expense</button></div>
  <div class="floors"><div class="fl">
    <div class="seg accseg">${['day', 'month', 'year', 'custom'].map(r => `<button class="${EXPR.range === r ? 'on' : ''}" onclick="A.expRange('${r}')">${r[0].toUpperCase() + r.slice(1)}</button>`).join('')}</div></div>
    <div class="fl">${expNav}</div>
    <div class="legend" style="color:var(--muted)">📎 = photo of receipt attached</div></div>
  <div class="kpi">
    <div class="card"><div class="big">${fmtMoney(EXP.total)}</div><small>Total — ${esc(rngLbl)}</small></div>
    <div class="card"><div class="big">${fmtMoney(EXP.total / dayCount)}</div><small>Average per ${EXPR.range === 'year' ? 'active day' : 'day with expenses'}</small></div>
    <div class="card"><div class="big" style="color:var(--red)">${fmtMoney(biggest)}</div><small>Biggest single day</small></div>
    <div class="card"><div class="big">${recur} ↻</div><small>Recurring entries</small></div>
  </div>
  <div class="searchrow"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="exp-q" placeholder="Search date, category, details, paid by, amount…" oninput="A.expSearch(this.value)" value="${esc(EXPQ)}">${EXPQ ? '<button onclick="A.expSearch(&quot;&quot;)">✕</button>' : ''}</div>
  <div class="egrid">
    <div class="card ecard">
      <div class="ch"><span>${mkShort}</span><button class="mini" onclick="A.expModal()">＋ Add</button></div>
      <div class="big" style="margin-top:12px"><span class="cur">৳</span>${EXP.total.toLocaleString('en-IN')}</div>
      <div class="muted" style="font-size:10.5px">${EXP.rows.length} entries${q ? ` · ${elist.length} shown` : ''}</div>
      ${bars.map(([c, v]) => `<div class="cat"><div class="l"><span>${c}</span><span>${fmt(v)}</span></div><div class="track"><i style="width:${Math.max(3, v / mx * 100)}%;background:${expColor(c)}"></i></div></div>`).join('')}
      <div style="margin-top:16px;border-top:1px solid var(--line);padding-top:9px;font-size:11px;line-height:19px">
        <div class="muted">Coming up (repeating)</div>
        ${EXP.comingUp.map(r => `<div style="display:flex;justify-content:space-between"><span>${r.label} · ${fmtD(r.due)}</span><span>${fmt(r.amount)}</span></div>`).join('')}
      </div>
    </div>
    <div class="card" style="padding:15px 10px 12px">
      <div class="tblwrap" style="max-height:480px"><table><thead><tr><th>Date</th><th>Category</th><th>Details</th><th>Paid by</th><th style="text-align:right">Amount</th><th></th></tr></thead>
      <tbody>${rows || `<tr><td colspan="6" class="muted" style="padding:14px 8px">${q ? 'No expenses match your search.' : 'No expenses this month.'}</td></tr>`}</tbody></table></div>
      <div class="strip"><div><small>Sales (without VAT)</small><span>${fmt(EXP.salesNet)}</span></div><em>−</em>
        <div><small>Expenses</small><span>${fmt(EXP.total)}</span></div><em>=</em>
        <div><small>Profit so far</small><span style="font-weight:600">${fmt(EXP.salesNet - EXP.total)}</span></div></div>
    </div>
  </div>`, true);
}

let ADMQ = '';
function vMenuAdmin() {
  const q = (ADMQ || '').trim().toLowerCase();
  const list = q ? ST.menu.filter(m => (m.name + ' ' + (m.bn || '') + ' ' + m.cat + ' ' + (m.sub || '')).toLowerCase().includes(q)) : ST.menu;
  const rows = list.map(m => `<div class="mrow">
    <span class="cp" style="min-width:104px"><b style="background:${catColor(m.cat)}"></b>${m.cat}${m.sub ? ' › ' + esc(m.sub) : ''}</span>
    <span class="mn">${esc(m.name)}</span><span class="mb">${esc(m.bn)}</span>
    <span style="min-width:70px;text-align:right"><span class="cur">৳</span>${m.price}</span>
    <button class="sw ${m.available !== false ? 'on' : ''}" title="Available" onclick="A.toggleItem('${m.id}',${m.available !== false ? 'false' : 'true'})"><i></i></button>
    <button class="mini" onclick="A.itemModal('${m.id}')">Edit</button></div>`).join('');
  return shell('Menu', ADMIN_TABS, `
  <div class="head"><h1>Menu</h1><button class="btn" onclick="A.itemModal()"><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add item</button></div>
  <div class="msearch" style="margin-top:12px"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8A8D96" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="adm-q" placeholder="Search the menu — name, Bangla name, category or subcategory" value="${esc(ADMQ)}" oninput="A.menuSearch(this.value)">${ADMQ ? `<button class="clear" onclick="A.menuSearch('')">✕</button>` : ''}</div>
  <div class="card" style="margin-top:14px;padding:6px 12px">${rows || '<div class="empty" style="padding:14px">No menu items match.</div>'}</div>
  <p class="muted" style="font-size:11px;margin-top:10px">Toggle availability when a dish runs out — waiters can't order it and the kitchen doesn't see it.</p>`, true);
}

function vSettings() {
  return shell('Settings', ADMIN_TABS, `
  <div class="head"><h1>Settings</h1></div>
  <div class="dgrid" style="grid-template-columns:1fr 1fr">
    <div class="card" style="padding:16px">
      <div class="ch">Restaurant</div>
      <div class="field" style="margin-top:14px"><label>Restaurant name</label><input id="s-name" value="${esc(ST.settings.name)}"></div>
      <div class="field"><label>Restaurant location — prints on thermal bills</label><input id="s-addr" value="${esc(ST.settings.addr || '')}" placeholder="e.g. Gulshan 2, Dhaka 1212"></div>
      <div class="field"><label>Mobile number — prints on thermal bills</label><input id="s-phone" value="${esc(ST.settings.phone || '')}" placeholder="e.g. 01712-345678"></div>
      <div class="field"><label>Opening balance — first Brought Forward for the Account day sheet (৳)</label><input id="s-ob" type="number" step="1" value="${ST.settings.openingBalance || 0}"></div>
      <div class="field"><label>VAT rate (%) — default 5% for restaurants</label><input id="s-vat" type="number" min="0" max="99" step="0.5" value="${ST.settings.vatRate}"></div>
      <div class="field"><label>Restaurant logo — shows on the Staff dashboard card</label>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span id="logo-prev">${A._logoDraft ? `<img src="${A._logoDraft}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`
            : ST.settings.logo ? `<img src="${ST.settings.logo}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`
            : `<span style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:9px;border:1px dashed var(--line);color:var(--muted);font-size:9px;text-align:center">no logo</span>`}</span>
          <button class="btn light mini2" onclick="A.logoPick()">Upload</button>
          <button class="btn light mini2" style="color:var(--red)" onclick="A.logoClear()">Remove</button>
        </div></div>
      <div class="muted" style="font-size:11px;line-height:16px">The VAT rate applies to new bills. An NBR EFD/SDC fiscal device can print the Mushak 6.3 receipt on top of these bills — that step plugs in later.</div>
      <div style="margin-top:14px"><button class="btn" onclick="A.saveSettings()">Save settings</button></div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Data ${ST.meta && ST.meta.cloud ? '<span class="cp" style="background:#F5F2FF;color:#744CFF"><b style="background:#744CFF"></b>Cloud · Postgres</span>' : '<span class="cp"><b style="background:#12B76A"></b>Local · db.json</span>'}</div>
      <div class="muted" style="font-size:11.5px;line-height:18px;margin-top:12px">${ST.meta && ST.meta.cloud
        ? 'This POS is hosted online — data lives in your Postgres database (survives redeploys, reachable from anywhere).'
        : 'Data lives in <b>pos-app/data/db.json</b> on this machine. Back that file up to keep history safe. On Vercel, data lives in Postgres instead.'}<br><br>This demo contains generated sample sales &amp; expenses so the dashboard looks alive. When you go live, clear it — orders start from zero.</div>
      <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        <button class="btn light" onclick="A.demo('seed')">Reload demo data</button>
        <button class="btn light" style="color:var(--red)" onclick="A.demo('clear')">Clear all data</button></div>
      <div class="muted" style="font-size:11px;line-height:16px;margin-top:14px">Data lives in <b>pos-app/data/db.json</b> on the server. Back that file up (or copy it) to keep history safe.</div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Takeaway / parcel</div>
      <div class="field" style="margin-top:14px"><label>Channel label — Takeaway or Parcel</label><input id="s-tk-label" value="${esc(ST.settings.tkLabel || 'Takeaway')}"></div>
      <div class="field"><label>Flat packing charge per parcel order (৳) — 0 = off</label><input id="s-tk-fee" type="number" min="0" value="${ST.settings.tkParcelFee || 0}"></div>
      <div class="field"><label>Pay-first mode</label>
        <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--ink);font-weight:450"><input id="s-tk-payfirst" type="checkbox" ${ST.settings.tkPayFirst ? 'checked' : ''} style="width:auto"> Customers pay when ordering — kitchen ticket prints after payment</label></div>
      <div class="muted" style="font-size:11px;line-height:16px">Pickup tokens run continuously (TK-401, 402 …) and never repeat. Per-item packing fees are set in the menu editor. Phone orders take a pickup time and surface on the kitchen board as it approaches.</div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">KOT Print Settings</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">What prints when an order is sent to the kitchen.</div>
      <div class="field" style="margin-top:12px">
        <div class="seg3" id="s-kot-seg">
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'off' ? 'on' : ''}" onclick="A.kotModeSet('off')">OFF</button>
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'all' ? 'on' : ''}" onclick="A.kotModeSet('all')">ALL</button>
          <button type="button" class="${(ST.settings.kotMode || 'split') === 'split' ? 'on' : ''}" onclick="A.kotModeSet('split')">SPLIT</button>
        </div>
        <div class="seg3-lbl"><span>Off</span><span>ALL ORDERS<br>IN ONE KOT</span><span>Separate ORDERS<br>IN Separate KOT</span></div></div>
      <div class="field" style="margin-top:14px"><label>Ticket content on send</label>
        <div class="seg2" id="s-ksend-seg" style="margin-top:8px">
          <button type="button" class="${(ST.settings.kotSend || 'latest') === 'full' ? 'on' : ''}" onclick="A.kotSendSet('full')">FULL KOT</button>
          <button type="button" class="${(ST.settings.kotSend || 'latest') === 'latest' ? 'on' : ''}" onclick="A.kotSendSet('latest')">LATEST ONLY</button>
        </div>
        <div class="muted" style="font-size:10.5px;line-height:16px;margin-top:8px">After items were already sent, print only the newly sent items (ADD-ON ticket) instead of the whole order again. First ticket is always the same. Reprints always print the full order.</div></div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Print roll size</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">Thermal roll width — applies to KOTs and bills. 57 mm is the classic 58 mm stock.</div>
      <div class="seg2" id="s-roll-seg" style="margin-top:12px">
        <button type="button" class="${ST.settings.rollSize !== '80' ? 'on' : ''}" onclick="A.rollSet('57')">57 mm</button>
        <button type="button" class="${ST.settings.rollSize === '80' ? 'on' : ''}" onclick="A.rollSet('80')">80 mm</button>
      </div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Print style</div>
      <div class="muted" style="font-size:11.5px;margin-top:10px">Ticket look — Style 1 is the new thermal-mono layout (Roboto Mono, spaced items); Style 2 is the previous design.</div>
      <div class="field" style="margin-top:12px"><label>Bill print style</label>
        <div class="seg2" id="s-bstyle-seg" style="margin-top:8px">
          <button type="button" class="${ST.settings.billStyle !== '2' ? 'on' : ''}" onclick="A.billStyleSet('1')">Style 1</button>
          <button type="button" class="${ST.settings.billStyle === '2' ? 'on' : ''}" onclick="A.billStyleSet('2')">Style 2</button>
        </div></div>
      <div class="field" style="margin-top:12px"><label>KOT print style</label>
        <div class="seg2" id="s-kstyle-seg" style="margin-top:8px">
          <button type="button" class="${ST.settings.kotStyle !== '2' ? 'on' : ''}" onclick="A.kotStyleSet('1')">Style 1</button>
          <button type="button" class="${ST.settings.kotStyle === '2' ? 'on' : ''}" onclick="A.kotStyleSet('2')">Style 2</button>
        </div></div>
    </div>
    <div class="card" style="padding:16px">
      <div class="ch">Floors &amp; tables</div>
      <div class="muted" style="font-size:11px;line-height:16px;margin-top:10px">Add or rename floors, add or remove tables, change seats. Every floor needs at least one table. Tables with an open order can't be removed.</div>
      ${vFloorsAdmin()}
      <div class="flooradd"><input id="nf-name" placeholder="New floor name — e.g. Rooftop" maxlength="30"><button class="btn light" onclick="A.floorAdd()">＋ Add floor</button></div>
    </div>
  </div>`, true);
}

function vFloorsAdmin() {
  const floors = [...new Set(ST.tables.map(t => t.floor))];
  return floors.map(f => {
    const ts = ST.tables.filter(t => t.floor === f);
    return `<div class="floorblk">
      <div class="frow">
        <input class="fname" value="${esc(f)}" maxlength="30" onchange="A.floorRename('${esc(f)}', this)">
        <span class="fcount">${ts.length} table${ts.length !== 1 ? 's' : ''}</span>
        <button class="fdel" title="Delete floor and all its tables" onclick="A.floorDelete('${esc(f)}')">Delete floor</button>
      </div>
      <div class="tchips">${ts.map(t => `<button class="tchip" onclick="A.tableEdit('${t.id}')">${esc(t.name)} <i>${t.seats}p</i></button>`).join('')}
        <button class="tchip add" onclick="A.tableAdd('${esc(f)}')">＋ table</button></div>
    </div>`;
  }).join('');
}

const POS_TABS = [['Tables', '/tables'], ['Takeaway', '/takeaway'], ['Orders', '/orders'], ['Kitchen', '/kitchen'], ['Cafe', '/barista'], ['Bills', '/bills']];
const ADMIN_TABS = [['Dashboard', '/admin'], ['Account', '/admin/account'], ['Expenses', '/admin/expenses'], ['Sales', '/admin/sales'], ['Menu', '/admin/menu'], ['Staff', '/admin/staff'], ['Settings', '/admin/settings']];

/* ---------- modals ---------- */
A_modals = {
  startOrder(tid) {
    const t = ST.tables.find(x => x.id === tid);
    modal(`<h3>Start order · ${t.name}</h3>
    <div class="field"><label>Waiter — optional, can be added later from the Handled by box. Suggestions come from Staff management (call names); a new name is a day-hire.</label>
      <span class="wwrap"><input id="w-name" class="waiter-input" placeholder="Type to search — e.g. W for Wahid, Wasim…" oninput="A.waiterSuggest(this)" autocomplete="off"><div class="wdd"></div></span></div>
    <div class="field"><label>Guests</label>
      <div class="stepper" style="width:110px;justify-content:space-between;padding:8px 12px"><button onclick="A.gstep(-1)">−</button><b id="gval">2</b><button onclick="A.gstep(1)">+</button></div></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.createOrder('${tid}')">Open table →</button></div>`);
  },
  takeaway() {
    modal(`<h3>New ${esc(ST.settings.tkLabel || 'takeaway')} order</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px">${ST.settings.tkParcelFee ? `Flat packing charge ৳${ST.settings.tkParcelFee} will apply. ` : ''}A continuous pickup token is assigned automatically. Customer details optional.</div>
    <div class="field"><label>Customer name (optional)</label><input id="tk-n" placeholder="e.g. Rahim"></div>
    <div class="field"><label>Phone (optional)</label><input id="tk-p" placeholder="01XXX-XXXXXX"></div>
    <div class="field"><label>Pickup time (optional — for phone/WhatsApp orders)</label><input id="tk-t" type="time"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.createTK()">Create →</button></div>`);
  },
  async createTK() {
    const t = document.getElementById('tk-t').value;
    let pickupAt = null;
    if (t) { const [h, m] = t.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); pickupAt = d.getTime(); }
    try {
      const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: null, customerName: document.getElementById('tk-n').value, customerPhone: document.getElementById('tk-p').value, pickupAt }) });
      closeModalFn(); await refresh();
      toast(`${ST.settings.tkLabel || 'Takeaway'} ${o.token} #${o.no} opened`);
      location.hash = '#/t/' + o.id;
    } catch (e) { toast('⚠ ' + e.message); }
  },
  pay(o, mode) {
    if (typeof o === 'string') o = ST.orders.find(x => x.id === o);
    if (!o) return;
    modal(`<h3>${mode === 'payfirst' ? 'Pay & print token' : 'Bill #' + o.no} · ${o.takeaway ? esc(ST.settings.tkLabel || 'Takeaway') + (o.token ? ' ' + o.token + ' #' + o.no : '') : 'Table ' + (ST.tables.find(t => t.id === o.tableId) || {}).name}</h3>
    <div class="sum" style="border:0;padding:0"><div><span>Subtotal</span><span>${fmt(o.sub)}</span></div>
    ${o.disc ? `<div><span style="color:var(--red)">Discount</span><span style="color:var(--red)">&minus;${fmt(o.disc)}</span></div>` : ''}
    <div><span>VAT ${ST.settings.vatRate}%</span><span>${fmt(o.vat)}</span></div>
    <div class="g"><span>Total due</span><span><span class="cur">৳</span>${(o.total || 0).toLocaleString('en-IN')}</span></div></div>
    <div class="pm">
      <button onclick="A.pmethod('${o.id}','Cash','${mode || ''}')">💵 Cash</button>
      <button onclick="A.pmethod('${o.id}','bKash','${mode || ''}')">📱 bKash · Bangla QR</button>
      <button onclick="A.pmethod('${o.id}','Nagad','${mode || ''}')">🧾 Nagad</button>
      <button onclick="A.pmethod('${o.id}','Card','${mode || ''}')">💳 Card</button>
    </div>
    <div class="macts"><button class="btn light" onclick="A.printBill('${o.id}')">Print pre-bill</button><button class="btn light" onclick="A.close()">Close</button></div>`);
  },
  pmethod(oid, method, mode) {
    if (method === 'Cash') { const o = ST.orders.find(x => x.id === oid); A.cash(oid, o ? o.total : 0, mode); }
    else A.pay(oid, method, null, mode);
  },
  cash(oid, total, mode) {
    const o = ST.orders.find(x => x.id === oid);
    modal(`<h3>Cash payment · Bill #${o ? o.no : ''}</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px">Amount due: <b>${fmt(total)}</b></div>
    <div class="field"><label>Customer paid (৳)</label><input id="cash-amt" type="number" min="0" inputmode="numeric" placeholder="e.g. 2000" oninput="A.cashCalc(${total})"></div>
    <div class="qcash"><button onclick="A.cashFill(500,${total})">৳500</button><button onclick="A.cashFill(1000,${total})">৳1,000</button><button onclick="A.cashFill(1500,${total})">৳1,500</button><button onclick="A.cashFill(2000,${total})">৳2,000</button><button onclick="A.cashFill(5000,${total})">৳5,000</button><button onclick="A.cashFill(${total},${total})">Exact</button></div>
    <div class="cashret" id="cash-ret"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="cash-ok" disabled onclick="A.pay('${oid}','Cash',+document.getElementById('cash-amt').value,'${mode || ''}')">Confirm &amp; print →</button></div>`);
  },
  cashCalc(total) {
    const v = +document.getElementById('cash-amt').value || 0, el = document.getElementById('cash-ret'), ok = document.getElementById('cash-ok');
    el.style.fontSize = '15px';
    if (!v) { el.textContent = 'Enter the amount the customer handed over'; el.style.color = 'var(--muted)'; ok.disabled = true; return; }
    if (v >= total) { el.textContent = `Return ৳${(v - total).toLocaleString('en-IN')}`; el.style.color = 'var(--green)'; ok.disabled = false; }
    else { el.textContent = `Due ৳${(total - v).toLocaleString('en-IN')} — not enough`; el.style.color = 'var(--red)'; ok.disabled = true; }
  },
  cashFill(v, total) { document.getElementById('cash-amt').value = v; A.cashCalc(total); },
  async discType(oid, t) {
    try {
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discType: t || null }) });
      await refresh(); closeModalFn();
      if (ST.orders.find(x => x.id === oid)) A.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async discApply(oid) {
    try {
      const v = +document.getElementById('disc-val').value || 0;
      const o = ST.orders.find(x => x.id === oid);
      if (o && o.discType === 'pct' && v > 100) return toast('⚠ Max 100%');
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ discVal: v }) });
      await refresh(); closeModalFn();
      if (ST.orders.find(x => x.id === oid)) A.billReview(oid);
      toast('Discount applied ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  note(oid, iid) {
    const o = ST.orders.find(x => x.id === oid), it = o.items.find(i => i.id === iid);
    modal(`<h3>Note · ${esc(it.name)}</h3><div class="field"><textarea id="note-input" rows="2" placeholder="e.g. less spicy, no onion">${esc(it.note || '')}</textarea></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveNote('${oid}','${iid}')">Save note</button></div>`);
  },
  billReview(oid) {
    const o = ST.orders.find(x => x.id === oid);
    if (!o) return;
    const canEdit = o.status === 'bill' && !o.paidEarly && o.status !== 'paid';
    const row = i => `<div class="row"><span class="q">${canEdit ? `<span class="stepper"><button ${i.qty <= 1 ? 'disabled' : ''} onclick="A.billQty('${o.id}','${i.id}',-1)">−</button><b>${i.qty}×</b><button onclick="A.billQty('${o.id}','${i.id}',1)">+</button></span>` : `${i.qty}×`}</span><span>${esc(i.name)}${selChips(i)}${i.note ? `<div class="note">Note: ${esc(i.note)}</div>` : ''}</span><span class="br-amt"><span class="cur">৳</span>${((i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty).toLocaleString('en-IN')}<button class="del" title="Remove from bill" onclick="A.rmBillItem('${o.id}','${i.id}')">✕</button></span></div>`;
    modal(`<h3>Bill review · ${o.takeaway && o.token ? o.token + ' #' + o.no : '#' + o.no}</h3>
    <div class="muted" style="font-size:11px;margin-top:-8px;margin-bottom:10px">${canEdit ? 'Change quantity with − / + or remove items — even ones already sent to kitchen. The bill updates live.' : "Remove anything the guest doesn't want — even items already sent to kitchen. The bill updates live."}</div>
    ${o.items.map(row).join('') || '<div class="empty">Every item was removed.</div>'}
    <div class="discrow"><span class="dlab">Discount</span>
      <div class="dtyp">
        <button class="${o.discType === 'pct' ? 'on' : ''}" onclick="A.discType('${o.id}','pct')">%</button>
        <button class="${o.discType === 'amt' ? 'on' : ''}" onclick="A.discType('${o.id}','amt')">৳</button>
        <button class="${!o.discType ? 'on' : ''}" onclick="A.discType('${o.id}','')">None</button></div>
      ${o.discType ? `<input id="disc-val" class="din" type="number" min="0" value="${o.discVal || ''}" onchange="A.discApply('${o.id}')"><button class="btn light mini2" onclick="A.discApply('${o.id}')">Apply</button>` : ''}</div>
    <div class="sum" style="margin-top:12px">
      <div><span>Subtotal</span><span>${fmt(o.sub)}</span></div>
      ${o.takeaway ? `<div><span>Parcel packing</span><span style="display:inline-flex;gap:6px;align-items:center">${o.paidEarly || o.status === 'paid' ? fmt(o.parcel || 0) : `<input id="pf-val" class="din" style="width:76px;height:30px;text-align:right" type="number" min="0" value="${o.parcelFlat || 0}" onchange="A.parcelApply('${o.id}')" title="Flat packing charge — edit and press Enter">`}</span></div>` : ''}
      ${o.disc ? `<div><span style="color:var(--red)">Discount${o.discType === 'pct' ? ' (' + o.discVal + '%)' : ''}</span><span style="color:var(--red)">&minus;${fmt(o.disc)}</span></div>` : ''}
      <div><span>VAT ${ST.settings.vatRate}%</span><span>${fmt(o.vat)}</span></div>
      <div class="g"><span>Total</span><span><span class="cur">৳</span>${o.total.toLocaleString('en-IN')}</span></div></div>
    <div class="macts" style="justify-content:space-between">
      <button class="btn light" style="color:var(--red)" onclick="A.voidOrder('${o.id}')">Void bill</button>
      <div style="display:flex;gap:8px"><button class="btn light" ${o.items.length ? '' : 'disabled'} onclick="A.printBill('${o.id}')"><svg class="i" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>Print bill</button>
      <button class="btn light" onclick="A.close()">Keep editing</button>
      <button class="btn" ${o.items.length ? '' : 'disabled'} onclick="A.close();A_modals.pay(ST.orders.find(x=>x.id==='${o.id}'))">Take payment →</button></div></div>`, 'brw');
  },
  choose(oid, m, groups) {
    modal(`<h3>${esc(m.name)}</h3><div class="muted" style="font-size:11px;margin-top:-8px;margin-bottom:14px">Choose option${groups.length > 1 ? 's' : ''} before adding</div>
    ${groups.map(g => `<div class="optg" data-g="${esc(g.g)}"><div class="optgt">${esc(g.g)}</div>
      ${g.c.map(c => `<button class="optc" data-l="${esc(c.l)}" onclick="A.pickOpt('${esc(g.g)}','${esc(c.l)}',this)">${esc(c.l)}${c.d ? ` <b style="color:var(--purple)">+${fmt(c.d)}</b>` : ''}</button>`).join('')}</div>`).join('')}
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" id="opt-add" disabled onclick="A.chooseAdd('${oid}','${m.id}')">Add to order →</button></div>`);
  },
  orderMenu(oid) {
    const o = ST.orders.find(x => x.id === oid);
    const canCancel = !o.items.some(i => i.sentAt);
    modal(`<h3>Order #${o.no}</h3><div class="macts" style="justify-content:flex-start">
    ${canCancel ? `<button class="btn light" style="color:var(--red)" onclick="A.cancelOrder('${oid}')">Cancel whole order</button>` : `<div class="muted" style="font-size:12px">Items already sent — ask the kitchen to void them manually.</div>`}</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Close</button></div>`);
  },
  exp() {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    modal(`<h3>Add expense</h3>
    <div class="field"><label>Date</label><input id="e-date" type="date" value="${today}"></div>
    <div class="field"><label>Category</label><select id="e-cat">${ST.expCats.map(([c]) => `<option>${c}</option>`).join('')}</select></div>
    <div class="field"><label>Details</label><input id="e-det" placeholder="e.g. Gas cylinder refill"></div>
    <div class="field"><label>Place / note (optional)</label><input id="e-sub" placeholder="e.g. Reazuddin Bazar"></div>
    <div class="field"><label>Paid by</label><select id="e-pay"><option>Cash</option><option>Bank</option><option>bKash</option><option>Nagad</option><option>Card</option></select></div>
    <div class="field"><label>Amount (৳)</label><input id="e-amt" type="number" min="1" placeholder="0"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveExpense()">Save expense</button></div>`);
  },
  item(editId) {
    const m = editId ? ST.menu.find(x => x.id === editId) : null;
    OPTEDIT = JSON.parse(JSON.stringify(m ? (m.opts || []) : []));
    COMPS = ['kitchen', 'barista'].map(st => ({ raw: ((m && m.components) || []).filter(c => (c.station || 'kitchen') === st).map(c => c.name).join('\n'), station: st })).filter(r => r.raw);
    const allSubs = [...new Set(ST.menu.map(x => x.sub).filter(Boolean))];
    modal(`<h3>${m ? 'Edit' : 'Add'} menu item</h3>
    <div class="field"><label>Category</label><select id="m-cat">${ST.cats.map(([c]) => `<option ${m && m.cat === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
    <div class="field"><label>Subcategory (optional) — e.g. Biryani, Grill, Curry</label>
      <input id="m-sub" list="sub-list" value="${m ? esc(m.sub || '') : ''}" placeholder="e.g. Biryani">
      <datalist id="sub-list">${allSubs.map(sc => `<option value="${esc(sc)}">`).join('')}</datalist></div>
    <div class="field"><label>Name (English)</label><input id="m-name" value="${m ? esc(m.name) : ''}"></div>
    <div class="field"><label>Name (Bangla)</label><input id="m-bn" value="${m ? esc(m.bn) : ''}"></div>
    <div class="field"><label>Price (৳)</label><input id="m-price" type="number" min="0" value="${m ? m.price : ''}"></div>
    <div class="field"><label>Parcel fee (৳) — packing charge added when this item is sold as takeaway, 0 = none</label><input id="m-pf" type="number" min="0" value="${m ? (m.parcelFee || 0) : 0}"></div>
    <div class="field"><label>Goes to — Kitchen = food, Cafe = drinks &amp; juice</label><select id="m-station"><option value="kitchen" ${!m || m.station !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${m && m.station === 'barista' ? 'selected' : ''}>Cafe (drinks &amp; juice)</option></select></div>
    <div class="field"><label>Combo components — each row goes to ONE station, one per line; quantity with “| 6” (e.g. Wings | 6). “＋ Add Items” adds another station row. Leave empty for normal items.</label>
      <div id="compedit">${compsEditHTML()}</div>
      <button class="mini" onclick="A.compAdd()">＋ Add Items</button></div>
    <div class="field"><label>Description — what's included (optional)</label><textarea id="m-desc" rows="2">${m ? esc(m.desc || '') : ''}</textarea></div>
    <div class="field"><label>Options — customer picks one per group before adding (e.g. Side: Turkish Rice (Basmati) / Naan / 50/50 Rice &amp; Naan). One choice per line; extra price: "Large | +50"</label>
      <div id="optedit">${optEditHTML()}</div>
      <button class="mini" onclick="A.optAdd()">＋ Add options</button></div>
    <div class="macts">${m ? `<button class="btn light" style="color:var(--red);margin-right:auto" onclick="A.delItem('${m.id}')">Delete</button>` : ''}
    <button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.saveItem(${m ? `'${m.id}'` : 'null'})">Save</button></div>`, 'wide');
  },
};

function selChips(i) { return (i.sel || []).length ? `<span class="selwrap">${i.sel.map(x => `<span class="selchip">${esc(x.l)}</span>`).join('')}</span>` : ''; }
function pickChip(o) {
  if (!o.pickupAt) return '';
  const mins = Math.round((o.pickupAt - Date.now()) / 60000);
  const [l, c] = mins < 0 ? [`pickup ${-mins}m overdue`, '#FF4B24'] : mins <= 15 ? [`pickup in ${mins}m`, '#E39B00'] : [`pickup in ${mins}m`, '#8A8D96'];
  return `<span class="pickchip" style="background:${c}">${l}</span>`;
}
const barTag = i => i && i.station === 'barista' && !(i.components || []).length ? ' <span class="bar-tag">☕</span>' : '';
function kotLines(o, station) {
  const out = [];
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const comps = (i.components || []).length ? i.components : [{ name: i.name, station: i.station || 'kitchen' }];
    const inSt = comps.filter(c => (c.station || 'kitchen') === station);
    /* selected options route by THEIR OWN station — a barista option on a food item rides the BOT */
    const selHere = (i.sel || []).filter(x => (x.station || 'kitchen') === station);
    if (inSt.length) {
      inSt.forEach((c, ci) => out.push({ qty: c.qty || 1, name: c.name, sel: ci === 0 ? selHere : [], note: ci === 0 ? i.note : null }));
    } else if (selHere.length) {
      selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, sel: [], note: null }));
    }
  });
  return out;
}

/* ticket groups: parent plate lines with their components as children (recipe qty — never multiplied by order qty) */
function kotGroups(o, station) {
  const out = [];
  const meta = i => ({ bt: i.batch || i.sentAt, st: (station === 'barista' ? i.cstatus : i.kstatus) || 'cooking' });
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const selHere = (i.sel || []).filter(x => (x.station || 'kitchen') === station);
    const comps = (i.components || []).length ? i.components : null;
    if (comps) {
      const inSt = comps.filter(c => (c.station || 'kitchen') === station);
      if (!inSt.length) {
        selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, children: [], sel: [], note: null, ...meta(i) }));
        return;
      }
      out.push({ qty: i.qty, name: i.name, children: inSt.map(c => ({ qty: c.qty || 1, name: c.name })), sel: selHere, note: i.note, ...meta(i) });
    } else {
      if ((i.station || 'kitchen') === station) out.push({ qty: i.qty, name: i.name, children: [], sel: selHere, note: i.note, ...meta(i) });
      else selHere.forEach(x => out.push({ qty: i.qty, name: `${x.g}: ${x.l}`, children: [], sel: [], note: null, ...meta(i) }));
    }
  });
  return out;
}
const CUP_PATH = 'M432 128L448 128L448 368C448 403.3 419.3 432 384 432L192 432C156.7 432 128 403.3 128 368L128 128L432 128zM480 288L480 128L496 128C540.2 128 576 163.8 576 208C576 252.2 540.2 288 496 288L480 288zM480 368L480 320L496 320C557.9 320 608 269.9 608 208C608 146.1 557.9 96 496 96L128 96C110.3 96 96 110.3 96 128L96 368C96 421 139 464 192 464L384 464C437 464 480 421 480 368zM80 544C71.2 544 64 551.2 64 560C64 568.8 71.2 576 80 576L496 576C504.8 576 512 568.8 512 560C512 551.2 504.8 544 496 544L80 544z';
const CUPMARK = '<svg class="cupmark" viewBox="0 0 640 640" fill="#000"><path d="' + CUP_PATH + '"/></svg>';
function kotGroupsAll(o) {
  const out = [];
  (o.items || []).filter(i => i.sentAt).forEach(i => {
    const comps = (i.components || []).length ? i.components : [];
    out.push({ qty: i.qty, name: i.name, bt: i.batch || i.sentAt, children: comps.map(c => ({ qty: c.qty || 1, name: c.name, cafe: c.station === 'barista' })), sel: i.sel || [], note: i.note, cafe: (i.station || 'kitchen') === 'barista' || comps.some(c => c.station === 'barista') });
  });
  return out;
}

/* ---------- actions ---------- */
let OPTEDIT = [];
let COMPS = []; // combo-component rows: {raw: names one per line, station: 'kitchen'|'barista'}
function compsEditHTML() {
  return COMPS.map((r, i) => `<div class="optedit crow"><textarea id="mc-${i}" rows="2" placeholder="Component name — one per line; quantity: Wings | 6">${esc(r.raw || '')}</textarea>
    <select id="mcs-${i}" class="stsel" title="Where these components go"><option value="kitchen" ${(r.station || 'kitchen') !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${r.station === 'barista' ? 'selected' : ''}>Cafe (drinks &amp; juice)</option></select>
    <button class="del" title="Remove row" onclick="A.compRm(${i})">✕</button></div>`).join('');
}
function compSync() {
  document.querySelectorAll('#compedit .optedit').forEach((el, i) => {
    if (!COMPS[i]) return;
    const ta = el.querySelector('textarea'), sel = el.querySelector('select');
    if (ta) COMPS[i].raw = ta.value;
    if (sel) COMPS[i].station = sel.value;
  });
}
function optEditHTML() {
  return OPTEDIT.map((g, i) => `<div class="optedit"><input id="og-${i}" value="${esc(g.g)}" placeholder="Group name (e.g. Side)">
    <div class="crow"><textarea id="oc-${i}" rows="2" placeholder="Turkish Rice (Basmati)&#10;Naan&#10;Large | +50">${esc(g.c ? g.c.map(c => c.l + (c.d ? ` | +${c.d}` : '')).join('\n') : (g.raw || ''))}</textarea>
    <select id="os-${i}" class="stsel" title="Where this option goes"><option value="kitchen" ${(g.station || 'kitchen') !== 'barista' ? 'selected' : ''}>Kitchen (food)</option><option value="barista" ${g.station === 'barista' ? 'selected' : ''}>Cafe (drinks)</option></select></div>
    <button class="del" onclick="A.optRm(${i})">✕ Remove group</button></div>`).join('');
}
function optSync() {
  document.querySelectorAll('#optedit .optedit').forEach((el, i) => {
    if (!OPTEDIT[i]) return;
    const gn = el.querySelector('input'), gt = el.querySelector('textarea'), st = el.querySelector('select');
    if (gn) OPTEDIT[i].g = gn.value;
    if (gt) OPTEDIT[i].raw = gt.value;
    if (st) OPTEDIT[i].station = st.value;
  });
}
function parseOpts() {
  return OPTEDIT.map(g => ({ g: (g.g || '').trim(), station: g.station === 'barista' ? 'barista' : 'kitchen', c: (g.raw || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const mm = l.match(/^(.*?)\s*\|\s*\+(\d+)\s*$/);
    return mm ? { l: mm[1].trim(), d: +mm[2] } : { l: l, d: 0 };
  }) })).filter(g => g.g && g.c.length);
}

const A = {
  billSearch(q) { BILLQ = q; render(); const el = $('#bill-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  mSearch(q) { MQ = q; render(); const el = $('#m-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  tkSearch(q) { TQ = q; render(); const el = $('#tk-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  oSearch(q) { OQ = q; render(); const el = $('#ord-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  expSearch(q) { EXPQ = q; render(); const el = $('#exp-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  /* delegates to A_modals (modals + shared actions) */
  pmethod(oid, m, mode) { A_modals.pmethod(oid, m, mode); },
  cash(oid, total, mode) { A_modals.cash(oid, total, mode); },
  cashCalc(total) { A_modals.cashCalc(total); },
  cashFill(v, total) { A_modals.cashFill(v, total); },
  discType(oid, t) { A_modals.discType(oid, t); },
  discApply(oid) { A_modals.discApply(oid); },
  billReview(oid) { A_modals.billReview(oid); },
  go(h) { location.hash = '#/' + String(h).replace(/^\/+/, ''); },
  close() { closeModalFn(); },
  confirmYes() { const f = CONFIRM; CONFIRM = null; closeModalFn(); f && f(); },
  /* tables */
  takeaway() { A_modals.takeaway(); },
  createTK() { A_modals.createTK(); },
  floor(f) { FLOOR = f; render(); },
  gstep(d) { const el = $('#gval'); el.textContent = Math.max(1, Math.min(20, +el.textContent + d)); },
  async startOrder(tid) { A_modals.startOrder(tid); },
  async createOrder(tid) {
    const guests = tid ? +($('#gval') || {}).textContent || 2 : 1;
    const waiter = (($('#w-name') || {}).value || '').trim();
    try { const o = await api('/api/orders', { method: 'POST', body: JSON.stringify({ tableId: tid, guests, waiter }) }); closeModalFn(); await refresh(); toast(`${tid ? 'Table ' + tid : 'Takeaway'} opened · order #${o.no}${o.waiter ? ' · ' + o.waiter : ''}`); location.hash = '#/t/' + o.id; }
    catch (e) { toast('⚠ ' + e.message); }
  },
  /* order view */
  cat(c) { CAT = c; SUB = 'All'; render(); },
  sub(sc) { SUB = sc; render(); },
  async addItem(oid, mid) {
    const m = ST.menu.find(x => x.id === mid);
    const groups = (m.opts || []).filter(g => g.c.length > 1);
    if (groups.length) return A_modals.choose(oid, m, groups);
    A._addItem(oid, mid, []);
  },
  async _addItem(oid, mid, sel) {
    const snap = optimistic(oid, o => {
      const mi = ST.menu.find(x => x.id === mid);
      if (!mi) return;
      const same = a => JSON.stringify(a || []);
      const ex = o.items.find(i => i.menuId === mi.id && !i.sentAt && !i.note && same(i.sel) === same(sel));
      if (ex) ex.qty += 1;
      else o.items.push({ id: 'tmp_' + Date.now(), menuId: mi.id, name: mi.name, price: mi.price, pf: mi.parcelFee || 0, qty: 1, note: null, sel: sel || [], sentAt: null });
    });
    try { await api(`/api/orders/${oid}/items`, { method: 'POST', body: JSON.stringify({ menuId: mid, qty: 1, sel }) }); await refresh(); }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  pickOpt(g, l, btn) {
    const w = btn.closest('.optg');
    w.querySelectorAll('.optc').forEach(b => b.classList.remove('sel'));
    btn.classList.add('sel');
    const all = [...document.querySelectorAll('#modal-root .optg')].every(x => x.querySelector('.optc.sel'));
    const add = document.querySelector('#opt-add');
    if (add) add.disabled = !all;
  },
  async chooseAdd(oid, mid) {
    const sel = [...document.querySelectorAll('#modal-root .optg')].map(w => ({ g: w.dataset.g, l: w.querySelector('.optc.sel').dataset.l }));
    closeModalFn(); A._addItem(oid, mid, sel);
  },
  async qty(oid, iid, q) {
    const snap = optimistic(oid, o => {
      if (q <= 0) o.items = o.items.filter(i => i.id !== iid);
      else { const it = o.items.find(i => i.id === iid); if (it) it.qty = q; }
    });
    try { await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ qty: q }) }); await refresh(); }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  async rmItem(oid, iid) {
    const snap = optimistic(oid, o => { o.items = o.items.filter(i => i.id !== iid); });
    try { await api(`/api/orders/${oid}/items/${iid}`, { method: 'DELETE' }); await refresh(); }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  noteModal(oid, iid) { A_modals.note(oid, iid); },
  async saveNote(oid, iid) { await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ note: $('#note-input').value }) }); closeModalFn(); await refresh(); toast('Note saved'); },
  async guests(oid, d) { const o = ST.orders.find(x => x.id === oid); await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ guests: o.guests + d }) }); await refresh(); },
  async send(oid) {
    const oo = ST.orders.find(x => x.id === oid);
    const hadPending = oo ? oo.items.some(i => !i.sentAt) : false;
    const hadSent = oo ? oo.items.some(i => i.sentAt) : false;
    const snap = optimistic(oid, o => {
      const t = Date.now();
      o.items.forEach(i => { if (!i.sentAt) i.sentAt = t; });
      if (o.status !== 'paid') o.status = 'cooking';
    });
    try {
      await api(`/api/orders/${oid}/send`, { method: 'POST' });
      await refresh();
      const mode = ST.settings.kotMode || 'split';
      const latestOnly = (ST.settings.kotSend || 'latest') === 'latest';
      if (mode !== 'off' && oo) {
        const fr = ST.orders.find(x => x.id === oid) || oo;
        /* latest-only: print just the batch the server stamped on this send (i.batch === fr.sentAt) */
        const newly = latestOnly && hadPending && fr.sentAt ? fr.items.filter(i => i.sentAt && i.batch === fr.sentAt) : null;
        if (newly && !newly.length) { toast('Sent to kitchen 🔥 · nothing new to print'); return; }
        const isAddon = !!(newly && newly.length && hadSent); /* first send prints plain, no ADD-ON badge */
        const src = isAddon ? { ...fr, items: newly } : fr;
        const tno = isAddon ? kind => new Set((kind === 'all' ? kotGroupsAll(fr) : kotGroups(fr, kind)).map(g => g.bt || 0)).size : null;
        if (mode === 'all') {
          const all = kotGroupsAll(src);
          if (all.length) A.printKOT(src, all, 'all', tno ? tno('all') : 0);
          toast('Sent to kitchen 🔥 · 1 ticket printed');
        } else {
          const kl = kotGroups(src, 'kitchen'), bl = kotGroups(src, 'barista');
          if (kl.length) A.printKOT(src, kl, 'kitchen', tno ? tno('kitchen') : 0);
          if (bl.length) A.printKOT(src, bl, 'barista', tno ? tno('barista') : 0);
          toast('Sent to kitchen 🔥' + (kl.length || bl.length ? ' · tickets printed' : ''));
        }
      } else toast('Sent to kitchen 🔥');
    }
    catch (e) { rollbackOrder(oid, snap); toast('⚠ ' + e.message); }
  },
  async ready(oid) { await api(`/api/orders/${oid}/ready`, { method: 'POST' }); await refresh(); toast('Marked ready ✓'); },
  async baristaDone(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST' }); await refresh(); toast('☕ Drinks done ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async baristaReady(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST' }); await refresh(); toast('☕ Drinks ready ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async baristaServed(oid) { try { await api(`/api/orders/${oid}/barista`, { method: 'POST', body: JSON.stringify({ serve: 1 }) }); await refresh(); toast('☕ Drinks served ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async served(oid) { await api(`/api/orders/${oid}/served`, { method: 'POST' }); await refresh(); },
  orderMenu(oid) { A_modals.orderMenu(oid); },
  async cancelOrder(oid) { confirmModal('This removes the order and frees the table. Nothing has been sent to kitchen yet.', async () => { await api(`/api/orders/${oid}`, { method: 'DELETE' }); await refresh(); location.hash = '#/tables'; toast('Order cancelled'); }, 'Cancel order'); },
  async billModal(oid) {
    try {
      await api(`/api/orders/${oid}/bill`, { method: 'POST' });
      await refresh();
      A_modals.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async rmBillItem(oid, iid) {
    try {
      await api(`/api/orders/${oid}/items/${iid}`, { method: 'DELETE' });
      await refresh();
      closeModalFn();
      const o = ST.orders.find(x => x.id === oid);
      if (o && o.status === 'bill') A_modals.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async billQty(oid, iid, d) {
    const o = ST.orders.find(x => x.id === oid), it = o && o.items.find(i => i.id === iid);
    if (!it) return;
    const nq = it.qty + d;
    if (nq < 1) return;
    try {
      await api(`/api/orders/${oid}/items/${iid}`, { method: 'PATCH', body: JSON.stringify({ qty: nq }) });
      await refresh(); closeModalFn();
      const oo = ST.orders.find(x => x.id === oid);
      if (oo && oo.status === 'bill') A_modals.billReview(oid);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async voidOrder(oid) {
    confirmModal('Void the whole bill? All items are removed and the table is freed without payment. Use only for cancelled orders or mistakes.', async () => {
      await api(`/api/orders/${oid}?force=1`, { method: 'DELETE' });
      await refresh(); location.hash = '#/tables'; toast('Bill voided');
    }, 'Void bill');
  },
  async printBill(ref) {
    A.rollCss();
    const o = typeof ref === 'object' ? ref : (ST.orders.find(x => x.id === ref) || await api(`/api/orders/${ref}`).catch(() => null));
    if (!o) { toast('⚠ Order not found'); return; }
    const paid = o.status === 'paid';
    const tkLbl2 = ST.settings.tkLabel || 'Takeaway';
    const tname = o.takeaway ? tkLbl2 : 'Table ' + (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || '?');
    const when = new Date(o.paidAt || o.earlyPayAt || Date.now()).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
    const rows = o.items.map(i => `<tr><td class="q">${i.qty}×</td><td>${esc(i.name)}${(i.sel || []).map(x => `<div class="rc-sel">${esc(x.l)}</div>`).join('')}${i.note ? `<div class="rc-note">Note: ${esc(i.note)}</div>` : ''}</td><td class="a">৳${((i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty).toLocaleString('en-IN')}</td></tr>`).join('');
    if (ST.settings.billStyle !== '2') {
      /* print style 1 — new thermal-mono design (Roboto Mono, items gap +50%) */
      const dt = new Date(o.paidAt || o.earlyPayAt || Date.now());
      const dstr = dt.toLocaleDateString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short' }).toUpperCase();
      const tstr = dt.toLocaleTimeString('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true });
      const wl1 = [o.waiter, ...(o.waiters || [])].filter(Boolean);
      const rows1 = o.items.map(i => {
        const amt = ((i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty).toLocaleString('en-IN');
        const subs = (i.sel || []).map(x => esc(x.l)).concat(i.note ? ['Note: ' + esc(i.note)] : []);
        return `<div class="r-it"><span class="q">${i.qty}×</span><span class="nm">${esc(i.name).toUpperCase()}</span><span class="pr">৳${amt}</span>${subs.length ? `<div class="r-sub">${subs.join(' · ')}</div>` : ''}</div>`;
      }).join('');
      document.getElementById('print-root').innerHTML = `<div class="rcpt rcpt1">
      ${ST.settings.logo ? `<img class="r-logo" src="${ST.settings.logo}" alt="logo">` : ''}
      <div class="r-name">${esc(ST.settings.name).toUpperCase()}</div>
      ${ST.settings.addr ? `<div class="r-addr">${esc(ST.settings.addr)}</div>` : ''}
      ${ST.settings.phone ? `<div class="r-addr">${esc(ST.settings.phone)}</div>` : ''}
      <div class="r-title">${paid ? 'FINAL BILL' : 'PRE-BILL'} · ${o.takeaway && o.token ? esc(o.token) + ' #' + o.no : '#' + o.no}</div>
      <div class="r-dash"></div>
      ${o.takeaway ? `<div class="r-tk">${esc(tkLbl2).toUpperCase()}</div>` : ''}
      <div class="r-meta">
        <div class="two"><span>DATE: ${dstr}</span><span>TIME: ${tstr}</span></div>
        ${o.takeaway ? '' : `<div class="r-tk">TABLE : ${esc(tname.replace(/^Table /, ''))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>`}
        ${o.takeaway ? '' : `<div>WAITERS: ${esc(wl1.length ? wl1.join(', ') : '—')}</div>`}
        ${o.takeaway && o.customerName ? `<div>CUSTOMER: ${esc(o.customerName).toUpperCase()}</div>` : ''}
        ${!o.takeaway && (o.customerName || o.customerPhone) ? `<div>${esc(o.customerName || '')}${o.customerPhone ? ' · ' + esc(o.customerPhone) : ''}</div>` : ''}
        ${o.takeaway && o.pickupAt ? `<div>PICKUP: ${new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}</div>` : ''}
      </div>
      <div class="r-dash"></div>
      <div class="r-items">${rows1 || '<div class="r-it"><span class="q">—</span><span class="nm">NO ITEMS</span></div>'}</div>
      <div class="r-dash"></div>
      <div class="r-tot"><span>SUBTOTAL</span><span>৳${(o.sub || 0).toLocaleString('en-IN')}</span></div>
      ${o.parcel ? `<div class="r-tot"><span>PARCEL PACKING</span><span>৳${o.parcel.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.disc ? `<div class="r-tot"><span>DISCOUNT${o.discType === 'pct' ? ' (' + o.discVal + '%)' : ''}</span><span>−৳${o.disc.toLocaleString('en-IN')}</span></div>` : ''}
      <div class="r-tot"><span>VAT ${ST.settings.vatRate}%</span><span>৳${(o.vat || 0).toLocaleString('en-IN')}</span></div>
      <div class="r-total"><span>TOTAL</span><span>৳${(o.total || 0).toLocaleString('en-IN')}</span></div>
      ${o.paidAmt ? `<div class="r-tot"><span>CUSTOMER PAID (${esc((o.method || 'Cash').toUpperCase())})</span><span>৳${o.paidAmt.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.change ? `<div class="r-tot"><span>RETURNED</span><span>৳${o.change.toLocaleString('en-IN')}</span></div>` : ''}
      ${paid ? '' : '<div class="r-unpaid">Not paid yet</div>'}
      <div class="r-thanks">Thank you — please visit again!</div>
      <div class="r-foot">MegaPOS · bill #${o.no}<br>one stop solution for restaurant management</div></div>`;
    } else {
    document.getElementById('print-root').innerHTML = `<div class="rcpt">
      ${ST.settings.logo ? `<img class="rc-logo" src="${ST.settings.logo}" alt="logo">` : ''}
      <div class="rc-name">${esc(ST.settings.name)}</div>
      ${o.takeaway ? `<div class="rc-tk">${esc(tkLbl2).toUpperCase()}</div>` : ''}
      <div class="rc-sub">${paid ? 'FINAL BILL' : 'PRE-BILL'} · ${o.takeaway && o.token ? esc(o.token) + ' #' + o.no : '#' + o.no}</div>
      ${o.takeaway && o.customerName ? `<div class="rc-sub">CUSTOMER: ${esc(o.customerName)}</div>` : ''}
      ${o.takeaway && o.pickupAt ? `<div class="rc-sub">Pickup: ${new Date(o.pickupAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}</div>` : ''}
      ${o.takeaway ? '' : `<div class="rc-tk">TABLE : ${esc(tname.replace(/^Table /, ''))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>`}
      <div class="rc-sub">${when}${o.takeaway ? '' : ' · ' + (() => { const wl = [o.waiter, ...(o.waiters || [])].filter(Boolean); return wl.length ? 'Waiters: ' + esc(wl.join(', ')) : 'Waiter: —'; })()}</div>
      <table>${rows || '<tr><td colspan="3" style="text-align:center;padding:8px 0">No items</td></tr>'}</table>
      <div class="rc-t"><span>Subtotal</span><span>৳${(o.sub || 0).toLocaleString('en-IN')}</span></div>
      ${o.parcel ? `<div class="rc-t"><span>Parcel packing</span><span>৳${o.parcel.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.disc ? `<div class="rc-t"><span>Discount${o.discType === 'pct' ? ' (' + o.discVal + '%)' : ''}</span><span>&minus;৳${o.disc.toLocaleString('en-IN')}</span></div>` : ''}
      <div class="rc-t"><span>VAT ${ST.settings.vatRate}%</span><span>৳${(o.vat || 0).toLocaleString('en-IN')}</span></div>
      <div class="rc-t rc-g"><span>TOTAL</span><span>৳${(o.total || 0).toLocaleString('en-IN')}</span></div>
      ${o.paidAmt ? `<div class="rc-t"><span>Customer paid (${esc(o.method || 'Cash')})</span><span>৳${o.paidAmt.toLocaleString('en-IN')}</span></div>` : ''}
      ${o.change ? `<div class="rc-t"><span>Returned</span><span>৳${o.change.toLocaleString('en-IN')}</span></div>` : ''}
      ${paid ? '' : '<div class="rc-sub">Not paid yet</div>'}
      <div class="rc-thanks">Thank you — please visit again!</div>
      <div class="rc-foot">MegaPOS · bill #${o.no}</div></div>`;
    }
    window.print();
  },
  rollCss() {
    const roll = ST.settings.rollSize === '80' ? '80' : '57';
    let st = document.getElementById('roll-style');
    if (!st) { st = document.createElement('style'); st.id = 'roll-style'; document.head.appendChild(st); }
    st.textContent = `@media print{ @page{size:${roll}mm auto;margin:2mm} }`;
    const pr = document.getElementById('print-root');
    if (pr) pr.classList.toggle('roll80', roll === '80');
  },
  printKOT(o, items, kind, addonNo) {
    if (!o || !items || !items.length) return;
    A.rollCss();
    kind = kind || 'kitchen';
    const tname = o.takeaway ? `${ST.settings.tkLabel || 'Takeaway'}${o.token ? ' ' + o.token + ' #' + o.no : ''}` : (o.tableName || (ST.tables.find(t => t.id === o.tableId) || {}).name || 'Table');
    const wl = [o.waiter, ...(o.waiters || [])].filter(Boolean);
    const wline = `Waiter: ${esc(wl.length ? wl.join(', ') : '—')}`;
    const when = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const rows = items.map(i => `<div class="kot-row"><span class="kot-qty">${i.qty}×</span><span><b>${esc(i.name)}</b>${kind === 'all' && i.cafe ? CUPMARK : ''}${(i.sel || []).map(x => ` <span class="selchip">${esc(x.l)}</span>`).join('')}${i.note ? `<span class="note">· ${esc(i.note)}</span>` : ''}${(i.children || []).length ? `<div class="kot-kids">${i.children.map(k => `<div class="kot-kid"><span class="kot-qty">${k.qty}×</span>${esc(k.name)}${kind === 'all' && k.cafe ? CUPMARK : ''}</div>`).join('')}</div>` : ''}</span></div>`).join('');
    const title = kind === 'barista' ? 'CAFE ORDER TICKET' : kind === 'all' ? 'KOT - ALL' : 'KITCHEN ORDER TICKET';
    if (ST.settings.kotStyle !== '2') {
      /* print style 1 — new thermal-mono KOT (no prices, batch dividers, cup marks) */
      const dt = new Date();
      const dstr = dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).toUpperCase();
      const tstr = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true });
      const row1 = i => `<div class="r-it kot-row"><span class="kot-qty">${i.qty}×</span><span><b>${esc(i.name)}</b>${kind === 'all' && i.cafe ? CUPMARK : ''}${(i.sel || []).map(x => ` <span class="r-chip">${esc(x.l)}</span>`).join('')}${i.note ? `<span class="note">· ${esc(i.note)}</span>` : ''}${(i.children || []).length ? `<div class="kot-kids">${i.children.map(k => `<div class="kot-kid r-kid"><span class="kot-qty">${k.qty || 1}×</span>${esc(k.name)}${kind === 'all' && k.cafe ? CUPMARK : ''}</div>`).join('')}</div>` : ''}</span></div>`;
      const bts = [...new Set(items.map(i => i.bt || 0))];
      let html1 = '';
      bts.forEach((bt, bi) => {
        if (bi > 0) html1 += `<div class="r-dash r-bdiv"><span>NEW</span></div>`;
        html1 += items.filter(i => (i.bt || 0) === bt).map(row1).join('');
      });
      document.getElementById('print-root').innerHTML = `<div class="rcpt rcpt1 kot">
      ${ST.settings.logo ? `<img class="r-logo" src="${ST.settings.logo}" alt="logo">` : ''}
      <div class="r-name">${esc(ST.settings.name).toUpperCase()}</div>
      <div class="r-title">${title}${o.takeaway ? '' : ' · #' + o.no}</div>
      ${o.takeaway ? `<div class="r-no">#${o.no}</div>` : ''}
      ${addonNo ? `<div class="r-dash"><span>ADD-ON · TICKET ${addonNo}</span></div>` : '<div class="r-dash"></div>'}
      <div class="r-meta">
        <div class="two"><span>DATE: ${dstr}</span><span>TIME: ${tstr}</span></div>
        ${o.takeaway ? '' : `<div class="r-tk">TABLE : ${esc(tname.replace(/^Table /, ''))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>`}
        ${o.takeaway ? '' : `<div>${wline}</div>`}
        ${o.takeaway ? `<div class="r-tk">${esc(ST.settings.tkLabel || 'Takeaway').toUpperCase()}</div>` : ''}
      </div>
      <div class="r-dash"></div>
      <div class="r-items">${html1}</div></div>`;
    } else {
    document.getElementById('print-root').innerHTML = `<div class="rcpt kot">
      <div class="rc-name">${esc(ST.settings.name)}</div>
      <div class="rc-kot">${title}</div>
      ${o.takeaway ? `<div class="rc-sub">#${o.no}</div><div class="rc-tk">${esc(ST.settings.tkLabel || 'Takeaway').toUpperCase()}</div>` : `<div class="rc-tk">TABLE : ${esc(tname.replace(/^Table /, ''))}&nbsp;&nbsp;${o.guests || 0} GUESTS</div>`}
      ${addonNo ? `<div class="rc-sub">ADD-ON · TICKET ${addonNo}</div>` : ''}
      <div class="kot-meta"><span>${o.takeaway ? when : '#' + o.no + ' &nbsp; ' + when}</span>${o.takeaway ? '' : `<span>${wline}</span>`}</div>
      <div class="kot-dash"></div>
      <div class="kot-items">${rows}</div>
    </div>`;
    }
    window.print();
  },
  reprintKOT(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const kl = kotGroups(o, 'kitchen');
    if (!kl.length) return toast('⚠ Nothing sent to the kitchen yet');
    A.printKOT(o, kl, 'kitchen');
    toast('Kitchen KOT re-printed ✓');
  },
  reprintAll(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const all = kotGroupsAll(o);
    if (!all.length) return toast('⚠ Nothing sent to the kitchen yet');
    A.printKOT(o, all, 'all');
    toast('KOT - ALL re-printed ✓');
  },
  reprintCafe(oid) {
    const o = typeof oid === 'object' ? oid : ST.orders.find(x => x.id === oid);
    if (!o) return;
    const bl = kotGroups(o, 'barista');
    if (!bl.length) return toast('⚠ Nothing sent to the cafe yet');
    A.printKOT(o, bl, 'barista');
    toast('Cafe KOT re-printed ✓');
  },
  async pay(oid, method, paid, mode) {
    try {
      const o = await api(`/api/orders/${oid}/${mode === 'payfirst' ? 'payfirst' : 'pay'}`, { method: 'POST', body: JSON.stringify(paid != null ? { method, paid } : { method }) });
      closeModalFn(); await refresh();
      toast(mode === 'payfirst' ? `${o.token ? o.token + ' #' + o.no : 'Order'} paid · ${fmt(o.total)} (${method}) · kitchen notified` : `Bill #${o.no} paid · ${fmt(o.total)} (${method}) ✓`);
      A.printBill(o);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  payFirst(oid) { const o = ST.orders.find(x => x.id === oid); if (o) A_modals.pay(o, 'payfirst'); },
  async collect(oid) { try { const o = await api(`/api/orders/${oid}/collect`, { method: 'POST' }); await refresh(); toast(`${o.token ? o.token + ' #' + o.no : 'Order'} collected ✓`); } catch (e) { toast('⚠ ' + e.message); } },
  tabPaid(no) { const b = (ST.todayPaid || []).find(x => x.no === no); if (b) toast(`${b.token || 'Bill #' + b.no} collected · ${fmt(b.total)} (${b.method || 'paid'}) ✓`); },
  waiterAddOpen() { WADD = true; render(); setTimeout(() => { const el = $('#wb-new'); if (el) el.focus(); }, 30); },
  waiterAddClose() { WADD = false; render(); },
  waiterSuggest(el) {
    const dd = el.closest('.wwrap') ? el.closest('.wwrap').querySelector('.wdd') : null;
    if (!dd) return;
    const q = (el.value || '').trim().toLowerCase();
    if (!q || !(ST.staffList || []).length) { dd.classList.remove('open'); dd.innerHTML = ''; return; }
    const hits = ST.staffList.filter(s => s.callName.toLowerCase().startsWith(q) || (s.fullName || '').toLowerCase().startsWith(q)).slice(0, 8);
    if (hits.length) {
      dd.innerHTML = hits.map(s => `<div class="wdd-item" data-v="${esc(s.callName)}" onmousedown="event.preventDefault()" onclick="A.waiterPick(this)"><b>${esc(s.callName)}</b><small>${esc(s.fullName || '')} · ${esc(s.dept || '')}</small></div>`).join('');
    } else {
      dd.innerHTML = `<div class="wdd-none">No staff match — «${esc(el.value.trim())}» will be used as a temporary name</div>`;
    }
    dd.classList.add('open');
  },
  waiterPick(item) {
    const dd = item.closest('.wdd');
    const el = dd.closest('.wwrap').querySelector('input');
    el.value = item.dataset.v;
    dd.classList.remove('open'); dd.innerHTML = '';
    el.focus();
    if (el.dataset.oid) A.waiterSave(el.dataset.oid, el);
  },
  async waiterSave(oid, el) {
    const v = (el.value || '').trim();
    if (!v) return refresh();
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiter: v.slice(0, 40) }) }); await refresh(); toast('Waiter updated ✓'); }
    catch (e) { toast('⚠ ' + e.message); await refresh(); }
  },
  async waiterAdd(oid) {
    const el = $('#wb-new'); const v = ((el || {}).value || '').trim();
    if (!v) return toast('⚠ Type a name first');
    const o = ST.orders.find(x => x.id === oid);
    if (!o || [o.waiter, ...(o.waiters || [])].some(w => w.toLowerCase() === v.toLowerCase())) { WADD = false; return render(); }
    WADD = false;
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiters: [...(o.waiters || []), v.slice(0, 40)] }) }); await refresh(); toast('Waiter added ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  async waiterRm(oid, i) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    const all = [o.waiter, ...(o.waiters || [])].filter(Boolean);
    const rest = all.filter((_, idx) => idx !== i);
    /* combined-chips model: chip 0 is the primary — removing it promotes the next one */
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ waiter: rest[0] || '', waiters: rest.slice(1) }) }); await refresh(); }
    catch (e) { toast('⚠ ' + e.message); await refresh(); }
  },
  async tkSave(oid) {
    const t = document.getElementById('tk-time').value;
    let pickupAt = null;
    if (t) { const [h, m] = t.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); pickupAt = d.getTime(); }
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ customerName: document.getElementById('tk-name').value, customerPhone: document.getElementById('tk-phone').value, pickupAt }) }); await refresh(); toast('Customer details saved ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  parcelModal(oid) {
    const o = ST.orders.find(x => x.id === oid); if (!o) return;
    const perItem = (o.items || []).reduce((s, i) => s + (i.pf || 0) * i.qty, 0);
    modal(`<h3>Parcel packing charge</h3>
    <div class="field"><label>Flat charge for this order (৳)</label><input id="pf-flat" type="number" min="0" value="${o.parcelFlat || 0}"></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:-6px 0 10px">${[10, 20, 50, 100].map(v => `<button class="pill" onclick="A.parcelFill(${v})">৳${v}</button>`).join('')}</div>
    <div class="muted" style="font-size:11px;line-height:16px">Per-item packing fees from the menu add ${fmt(perItem)} on this order (edit them in Menu). Total packing on this bill: <b>${fmt((o.parcelFlat || 0) + perItem)}</b>.</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.parcelSave('${oid}')">Save →</button></div>`);
  },
  /* floors & tables */
  async floorRename(from, el) {
    const to = (el.value || '').trim();
    if (!to || to === from) return refresh();
    try { await api('/api/floors', { method: 'POST', body: JSON.stringify({ from, to }) }); await refresh(); toast('Floor renamed ✓'); }
    catch (e) { toast('⚠ ' + e.message); await refresh(); }
  },
  floorDelete(from) {
    confirmModal(`Delete <b>${esc(from)}</b> and every table on it? Tables with open orders block this. Past bills keep their history.`, async () => {
      try { await api('/api/floors', { method: 'POST', body: JSON.stringify({ from, op: 'delete' }) }); await refresh(); toast('Floor deleted'); }
      catch (e) { toast('⚠ ' + e.message); }
    }, 'Delete floor');
  },
  floorAdd() {
    const el = $('#nf-name'); const name = ((el || {}).value || '').trim();
    if (!name) return toast('⚠ Type a floor name');
    A.tableAdd(name, true);
  },
  tableAdd(floor, clearFloorInput) {
    modal(`<h3>Add table · ${esc(floor)}</h3>
    <div class="field"><label>Table name / number</label><input id="t-name" placeholder="e.g. T21 or Cabin 1"></div>
    <div class="field"><label>Seats</label><input id="t-seats" type="number" min="1" max="30" value="4"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.tableAddSave('${esc(floor)}', ${clearFloorInput ? 'true' : 'false'})">Add table →</button></div>`);
    setTimeout(() => { const el = $('#t-name'); if (el) el.focus(); }, 30);
  },
  async tableAddSave(floor, clearFloorInput) {
    try {
      await api('/api/tables', { method: 'POST', body: JSON.stringify({ floor, name: $('#t-name').value, seats: +$('#t-seats').value || 4 }) });
      closeModalFn(); await refresh();
      if (clearFloorInput) { const el = $('#nf-name'); if (el) el.value = ''; }
      toast('Table added ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  tableEdit(id) {
    const t = ST.tables.find(x => x.id === id); if (!t) return;
    modal(`<h3>Edit table · ${esc(t.name)}</h3>
    <div class="field"><label>Name / number</label><input id="t-name" value="${esc(t.name)}"></div>
    <div class="field"><label>Seats</label><input id="t-seats" type="number" min="1" max="30" value="${t.seats}"></div>
    <div class="macts" style="justify-content:space-between">
      <button class="btn light" style="color:var(--red)" onclick="A.tableDelete('${t.id}')">Delete</button>
      <div style="display:flex;gap:8px"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.tableEditSave('${t.id}')">Save →</button></div></div>`);
  },
  async tableEditSave(id) {
    try {
      await api(`/api/tables/${id}`, { method: 'PATCH', body: JSON.stringify({ name: $('#t-name').value, seats: +$('#t-seats').value || 4 }) });
      closeModalFn(); await refresh(); toast('Table saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  tableDelete(id) {
    const t = ST.tables.find(x => x.id === id); if (!t) return;
    confirmModal(`Delete table <b>${esc(t.name)}</b>? Only possible when it has no open order.`, async () => {
      try { await api(`/api/tables/${id}`, { method: 'DELETE' }); closeModalFn(); await refresh(); toast('Table deleted'); }
      catch (e) { toast('⚠ ' + e.message); }
    }, 'Delete table');
  },
  async parcelSave(oid) {
    try { await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ parcelFlat: +document.getElementById('pf-flat').value || 0 }) }); closeModalFn(); await refresh(); toast('Packing charge saved ✓'); }
    catch (e) { toast('⚠ ' + e.message); }
  },
  async parcelApply(oid) {
    try {
      const v = +document.getElementById('pf-val').value || 0;
      await api(`/api/orders/${oid}`, { method: 'PATCH', body: JSON.stringify({ parcelFlat: v }) });
      await refresh();
      if (ST.orders.find(x => x.id === oid)) A_modals.billReview(oid);
      toast('Packing charge saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  parcelFill(v) { const el = document.getElementById('pf-flat'); if (el) el.value = v; },
  /* expenses */
  expModal() { A_modals.exp(); },
  async saveExpense() {
    const body = { date: $('#e-date').value, cat: $('#e-cat').value, details: $('#e-det').value, sub: $('#e-sub').value, paidBy: $('#e-pay').value, amount: +$('#e-amt').value };
    if (!body.amount) return toast('⚠ Enter an amount');
    await api('/api/expenses', { method: 'POST', body: JSON.stringify(body) }); closeModalFn(); toast('Expense saved');
    await loadExpenses(); await refresh();
  },
  async delExpense(id) { confirmModal('Delete this expense entry permanently?', async () => { await api(`/api/expenses/${id}`, { method: 'DELETE' }); await loadExpenses(); await refresh(); toast('Expense deleted'); }, 'Delete'); },
  async accRange(r) { ACCR.range = r; if (r === 'day' && !ACCR.date) ACCR.date = ACC ? ACC.start : null; if (r === 'month' && !ACCR.month) ACCR.month = ACC ? ACC.start.slice(0, 7) : null; if (r === 'year' && !ACCR.year) ACCR.year = ACC ? ACC.start.slice(0, 4) : null; render(); await loadAccount(); render(); },
  async accNav(d) {
    if (ACCR.range === 'day') { const base = ACCR.date || ACC.start; const dt = new Date(base + 'T12:00:00Z'); dt.setUTCDate(dt.getUTCDate() + d); ACCR.date = dt.toISOString().slice(0, 10); }
    else if (ACCR.range === 'month') { const base = ACCR.month || ACC.start.slice(0, 7); const dt = new Date(base + '-02T12:00:00Z'); dt.setUTCMonth(dt.getUTCMonth() + d); ACCR.month = dt.toISOString().slice(0, 7); }
    else if (ACCR.range === 'year') { ACCR.year = String((+(ACCR.year || ACC.start.slice(0, 4))) + d); }
    render(); await loadAccount(); render();
  },
  async accToday() { ACCR.date = dayNow(); render(); await loadAccount(); render(); },
  async accFrom(v) { ACCR.from = v; render(); await loadAccount(); render(); },
  async accTo(v) { ACCR.to = v; render(); await loadAccount(); render(); },
  async salesRange(r) { SALR.level = 'cuisine'; SALR.cat = SALR.menuId = SALR.name = null; SALR.range = r; if (r === 'day' && !SALR.date) SALR.date = SAL ? SAL.start : null; if (r === 'month' && !SALR.month) SALR.month = SAL ? SAL.start.slice(0, 7) : null; if (r === 'year' && !SALR.year) SALR.year = SAL ? SAL.start.slice(0, 4) : null; render(); await loadSales(); render(); },
  async salNav(d) {
    if (SALR.range === 'day') { const base = SALR.date || SAL.start; const dt = new Date(base + 'T12:00:00Z'); dt.setUTCDate(dt.getUTCDate() + d); SALR.date = dt.toISOString().slice(0, 10); }
    else if (SALR.range === 'month') { const base = SALR.month || SAL.start.slice(0, 7); const dt = new Date(base + '-02T12:00:00Z'); dt.setUTCMonth(dt.getUTCMonth() + d); SALR.month = dt.toISOString().slice(0, 7); }
    else if (SALR.range === 'year') { SALR.year = String((+(SALR.year || SAL.start.slice(0, 4))) + d); }
    render(); await loadSales(); render();
  },
  async salFrom(v) { SALR.from = v; render(); await loadSales(); render(); },
  async salTo(v) { SALR.to = v; render(); await loadSales(); render(); },
  async salesItem(cat) { SALR.level = 'item'; SALR.cat = cat; render(); await loadSales(); render(); },
  async salesBills(menuId, name) { SALR.level = 'bills'; SALR.menuId = menuId || null; SALR.name = name; render(); await loadSales(); render(); },
  async salesHome() { SALR.level = 'cuisine'; SALR.cat = SALR.menuId = SALR.name = null; render(); await loadSales(); render(); },
  cashModal(dir) {
    modal(`<h3>${dir === 'in' ? 'Cash in — add to hand' : 'Cash out — paid from hand'}</h3>
      <div class="field"><label>Label — what is this for</label><input id="ce-label" maxlength="60" placeholder="${dir === 'in' ? 'Owner deposit' : 'Supplier advance'}"></div>
      <div class="field"><label>Paid by</label><select id="ce-by"><option>Cash</option><option>bKash</option><option>Nagad</option><option>Bank</option></select></div>
      <div class="field"><label>Amount (৳)</label><input id="ce-amt" type="number" min="1" placeholder="0"></div>
      <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.cashSave('${dir}')">Save</button></div>`);
  },
  async cashSave(dir) {
    try {
      const body = { dir, label: $('#ce-label').value, paidBy: $('#ce-by').value, amount: +$('#ce-amt').value };
      if (!body.label || !body.amount) return toast('⚠ Label and amount required');
      await api('/api/cash-entries', { method: 'POST', body: JSON.stringify(body) });
      A.close(); await loadAccount(); render(); toast('Cash entry saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  async delCash(id) { try { await api('/api/cash-entries/' + id, { method: 'DELETE' }); await loadAccount(); render(); toast('Entry removed'); } catch (e) { toast('⚠ ' + e.message); } },
  printDaySheet() {
    if (!ACC) return;
    const t = ACC.totals;
    document.getElementById('print-root').innerHTML = `<div class="rcpt rcpt1">
      <div class="r-name">${esc((ST.settings.name || '')).toUpperCase()} — DAY SHEET</div>
      <div class="r-title">${esc(ACC.label)}</div>
      <div class="r-dash"></div>
      <div class="r-meta">
        <div style="display:flex;justify-content:space-between"><span class="lbl2">BROUGHT FORWARD</span><span>${fmtMoney(ACC.opening)}</span></div>
        <div style="display:flex;justify-content:space-between"><span class="lbl2">SELL</span><span>${fmtMoney(t.sell)}</span></div>
        <div style="display:flex;justify-content:space-between"><span class="lbl2">TOTAL CASH</span><span><b>${fmtMoney(ACC.opening + t.sell)}</b></span></div>
        <div style="display:flex;justify-content:space-between"><span class="lbl2">COST</span><span>${fmtMoney(t.cost)}</span></div>
        ${t.inn ? `<div style="display:flex;justify-content:space-between"><span class="lbl2">CASH ADDED</span><span>+${fmtMoney(t.inn)}</span></div>` : ''}
        ${t.out ? `<div style="display:flex;justify-content:space-between"><span class="lbl2">CASH PAID OUT</span><span>−${fmtMoney(t.out)}</span></div>` : ''}
        <div style="display:flex;justify-content:space-between"><span class="lbl2">BALANCE (CARRIES FORWARD)</span><span><b>${fmtMoney(t.closing)}</b></span></div>
      </div>
      <div class="r-dash"></div>
      ${ACC.entries.length ? `<div class="r-meta">${ACC.entries.map(e => `<div style="display:flex;justify-content:space-between"><span class="lbl2">${e.dir === 'in' ? 'IN' : 'OUT'} · ${esc(e.label)}</span><span>${e.dir === 'in' ? '+' : '−'}${fmtMoney(e.amount)}</span></div>`).join('')}</div><div class="r-dash"></div>` : ''}
      <div class="r-foot">MegaPOS · day sheet · ${esc(ACC.label)}</div></div>`;
    window.print();
  },
  async expRange(r) { EXPR.range = r; if (r === 'month' && !EXPR.month) EXPR.month = EXP ? EXP.month : null; if (r === 'year' && !EXPR.year) EXPR.year = EXP && EXP.year ? String(EXP.year) : dayNow().slice(0, 4); if (r === 'day' && !EXPR.date) EXPR.date = EXP ? EXP.month + '-01' : null; render(); await loadExpenses(); render(); },  async expFrom(v) { EXPR.from = v; render(); await loadExpenses(); render(); },
  async expTo(v) { EXPR.to = v; render(); await loadExpenses(); render(); },
  async expDate(v) { EXPR.date = v; render(); await loadExpenses(); render(); },

  async expMonth(d) { EXPR.range = 'month';
    const [y, m] = (EXP ? EXP.month : new Date().toISOString().slice(0, 7)).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + d, 1));
    EMO = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    await loadExpenses(); render();
  },
  /* menu admin */
  itemModal(id) { A_modals.item(id); },
  menuSearch(q) { ADMQ = q; render(); const el = $('#adm-q'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  optAdd() { optSync(); OPTEDIT.push({ g: '', raw: '', station: 'kitchen' }); const el = document.getElementById('optedit'); if (el) el.innerHTML = optEditHTML(); },
  compAdd() { compSync(); COMPS.push({ raw: '', station: 'kitchen' }); const el = document.getElementById('compedit'); if (el) el.innerHTML = compsEditHTML(); },
  compRm(i) { compSync(); COMPS.splice(i, 1); const el = document.getElementById('compedit'); if (el) el.innerHTML = compsEditHTML(); },
  optRm(i) { optSync(); OPTEDIT.splice(i, 1); const el = document.getElementById('optedit'); if (el) el.innerHTML = optEditHTML(); },
  async saveItem(id) {
    optSync();
    const parseComps = () => { compSync(); return COMPS.flatMap(r => (r.raw || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => { const mm = l.match(/^(.*?)\s*\|\s*(\d{1,2})\s*$/); return { name: (mm ? mm[1] : l).trim().slice(0, 40), qty: mm ? Math.max(1, +mm[2]) : 1, station: r.station === 'barista' ? 'barista' : 'kitchen' }; }).filter(c => c.name)); };
    const body = { cat: $('#m-cat').value, sub: $('#m-sub').value, name: $('#m-name').value, bn: $('#m-bn').value, price: +$('#m-price').value, desc: $('#m-desc').value, parcelFee: +$('#m-pf').value || 0, station: $('#m-station') ? $('#m-station').value : 'kitchen', components: parseComps(), opts: parseOpts() };
    if (!body.name || !body.price) return toast('⚠ Name and price required');
    if (id) await api(`/api/menu/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    else await api('/api/menu', { method: 'POST', body: JSON.stringify(body) });
    closeModalFn(); await refresh(); toast('Menu saved');
  },
  async toggleItem(id, av) { await api(`/api/menu/${id}`, { method: 'PATCH', body: JSON.stringify({ available: av }) }); await refresh(); },
  async delItem(id) { confirmModal('Delete this item from the menu? Past bills keep their records.', async () => { await api(`/api/menu/${id}`, { method: 'DELETE' }); closeModalFn(); await refresh(); toast('Item deleted'); }, 'Delete'); },
  /* settings */
  logoPick() {
    const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
    f.onchange = () => { const file = f.files[0]; if (!file) return;
      const img = new Image(); const url = URL.createObjectURL(file);
      img.onload = () => { const c = document.createElement('canvas'); const M = 256;
        const s = Math.min(1, M / Math.max(img.width, img.height));
        c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        A._logoDraft = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
        URL.revokeObjectURL(url);
        document.getElementById('logo-prev').innerHTML = `<img src="${A._logoDraft}" style="height:44px;width:44px;object-fit:contain;border-radius:9px;border:1px solid var(--line);background:#fff;padding:3px">`;
        toast('Logo ready — press Save settings'); };
      img.onerror = () => { URL.revokeObjectURL(url); toast('⚠ Could not read that image'); };
      img.src = url; };
    f.click();
  },
  logoClear() { A._logoDraft = ''; const p = document.getElementById('logo-prev');
    if (p) p.innerHTML = `<span style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:9px;border:1px dashed var(--line);color:var(--muted);font-size:9px;text-align:center">no logo</span>`;
    toast('Logo cleared — press Save settings'); },
  async rollSet(r) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ rollSize: r }) }); await refresh(); toast('Roll size: ' + r + ' mm'); } catch (e) { toast('⚠ ' + e.message); } },
  async billStyleSet(v) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ billStyle: v }) }); await refresh(); toast('Bill print style ' + v + ' ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async kotStyleSet(v) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotStyle: v }) }); await refresh(); toast('KOT print style ' + v + ' ✓'); } catch (e) { toast('⚠ ' + e.message); } },
  async kotSendSet(m) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotSend: m }) }); await refresh(); toast('On send: ' + (m === 'latest' ? 'LATEST ONLY' : 'FULL KOT')); } catch (e) { toast('⚠ ' + e.message); } },
  async kotModeSet(m) { try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ kotMode: m }) }); await refresh(); toast('KOT print: ' + m.toUpperCase()); } catch (e) { toast('⚠ ' + e.message); } },
  async saveSettings() {
    const body = { name: $('#s-name').value, openingBalance: $('#s-ob') ? +$('#s-ob').value || 0 : undefined, addr: $('#s-addr') ? $('#s-addr').value : undefined, phone: $('#s-phone') ? $('#s-phone').value : undefined, vatRate: +$('#s-vat').value, tkLabel: $('#s-tk-label') ? $('#s-tk-label').value : undefined, tkParcelFee: $('#s-tk-fee') ? +$('#s-tk-fee').value || 0 : undefined, tkPayFirst: $('#s-tk-payfirst') ? $('#s-tk-payfirst').checked : undefined };
    if (A._logoDraft != null) body.logo = A._logoDraft;
    await api('/api/settings', { method: 'POST', body: JSON.stringify(body) });
    A._logoDraft = null; await refresh(); toast('Settings saved ✓');
  },
  demo(op) {
    if (op === 'clear') confirmModal('All orders, bills and expenses will be erased. Tables and menu stay. Use this when going live.', doDemo, 'Clear everything');
    else confirmModal('Regenerate the sample sales, live tables and expenses?', doDemo, 'Reload demo');
    async function doDemo() { await api('/api/demo', { method: 'POST', body: JSON.stringify({ op }) }); location.hash = '#/tables'; location.reload(); }
  },
};
window.A = A; window.A_modals = A_modals;

/* ---------- routing & polling ---------- */
function viewHTML() {
  switch (VIEW.name) {
    case 'tables': return vTables();
    case 'takeaway': return vTakeaway();
    case 'order': return vOrder();
    case 'kitchen': return vKitchen();
    case 'barista': return vBarista();
    case 'orders': return vOrders();
    case 'bills': return vBills();
    case 'dash': return vDash();
    case 'expenses': return vExpenses();
    case 'account': return vAccount();
    case 'sales': return vSales();
    case 'menu': return vMenuAdmin();
    case 'staff': return vStaffHub();
    case 'settings': return vSettings();
    default: return vTables();
  }
}
function render() {
  if (!ST) return;
  const sc = $$('[data-sc]').map(el => el.scrollTop);
  $('#app').innerHTML = viewHTML();
  $$('[data-sc]').forEach((el, i) => { if (sc[i] != null) el.scrollTop = sc[i]; });
}
function recalcOrder(o) {
  const rate = (ST && ST.settings && ST.settings.vatRate) || 0;
  const sub = o.items.reduce((s, i) => s + (i.price + (i.sel || []).reduce((t, x) => t + (x.d || 0), 0)) * i.qty, 0);
  let disc = 0;
  if (o.discType === 'pct') disc = Math.round(sub * Math.min(100, Math.max(0, +o.discVal || 0)) / 100);
  else if (o.discType === 'amt') disc = Math.min(sub, Math.max(0, Math.round(+o.discVal || 0)));
  const parcel = o.takeaway ? Math.max(0, Math.round(+o.parcelFlat || 0)) + o.items.reduce((s, i) => s + (i.pf || 0) * i.qty, 0) : 0;
  const vat = Math.round((sub + parcel - disc) * rate / 100);
  Object.assign(o, { sub, parcel, disc, vat, total: sub + parcel - disc + vat });
}
function optimistic(oid, fn) {
  const idx = ST && ST.orders ? ST.orders.findIndex(x => x.id === oid) : -1;
  if (idx < 0) return null;
  const snap = JSON.parse(JSON.stringify(ST.orders[idx]));
  fn(ST.orders[idx]);
  recalcOrder(ST.orders[idx]);
  if (!MODAL_OPEN) render();
  return snap;
}
function rollbackOrder(oid, snap) {
  if (!snap || !ST || !ST.orders) return;
  const idx = ST.orders.findIndex(x => x.id === oid);
  if (idx >= 0) ST.orders[idx] = snap;
  if (!MODAL_OPEN) render();
}
async function refresh(force = false) {
  if (!force && ST_SYNCED) { ST_SYNCED = false; if (IN_FLIGHT === 0 && !MODAL_OPEN) render(); return; }
  ST_SYNCED = false;
  ST = await api('/api/state');
  if (!MODAL_OPEN) render();
}
let ACC = null, ACCR = { range: 'day', date: null, month: null, year: null, from: null, to: null };
async function loadAccount() { ACC = await api('/api/account' + accQs()); }
function accQs() {
  const p = new URLSearchParams({ range: ACCR.range });
  if (ACCR.range === 'day' && ACCR.date) p.set('date', ACCR.date);
  if (ACCR.range === 'month' && ACCR.month) p.set('month', ACCR.month);
  if (ACCR.range === 'year' && ACCR.year) p.set('year', ACCR.year);
  if (ACCR.range === 'custom') { if (ACCR.from) p.set('from', ACCR.from); if (ACCR.to) p.set('to', ACCR.to); }
  return '?' + p.toString();
}
const fmtMoney = v => '৳' + Math.round(v).toLocaleString('en-IN');
const escA = v => esc(v).replace(/'/g, "\\'");
async function loadSales() { SAL = await api('/api/sales' + salQs()); }
let SAL = null, SALR = { range: 'month', month: null, year: null, date: null, from: null, to: null, level: 'cuisine', cat: null, menuId: null, name: null };
function salQs() {
  const p = new URLSearchParams({ range: SALR.range, level: SALR.level });
  if (SALR.range === 'day' && SALR.date) p.set('date', SALR.date);
  if (SALR.range === 'month' && SALR.month) p.set('month', SALR.month);
  if (SALR.range === 'year' && SALR.year) p.set('year', SALR.year);
  if (SALR.range === 'custom') { if (SALR.from) p.set('from', SALR.from); if (SALR.to) p.set('to', SALR.to); }
  if (SALR.level === 'item' && SALR.cat) p.set('cat', SALR.cat);
  if (SALR.level === 'bills') { if (SALR.menuId) p.set('menuId', SALR.menuId); if (SALR.name) p.set('name', SALR.name); }
  return '?' + p.toString();
}
async function loadExpenses() { EXP = await api('/api/expenses' + (EXPR.range === 'custom' && EXPR.from && EXPR.to ? '?from=' + EXPR.from + '&to=' + EXPR.to : EXPR.range === 'year' && EXPR.year ? '?year=' + EXPR.year : EXPR.range === 'day' && EXPR.date ? '?from=' + EXPR.date + '&to=' + EXPR.date : EMO ? '?month=' + EMO : '')); EMO = EXP.month; }
let EXPR = { range: 'month', month: null, year: null, date: null, from: null, to: null };
async function loadSummary() { SUM = await api('/api/summary'); }

async function route() {
  const h = (location.hash || '#/tables').slice(2);
  const seg = h.split('/').filter(Boolean);
  VIEW = { name: seg[0] || 'tables' };
  if (seg[0] === 't') { VIEW = { name: 'order', id: seg[1] }; }
  else if (seg[0] === 'admin') { VIEW = { name: seg[1] || 'dash' }; if (VIEW.name === 'dash') await loadSummary(); if (VIEW.name === 'expenses' && !EMO) EMO = null; if (VIEW.name === 'expenses') await loadExpenses();
    if (VIEW.name === 'account') await loadAccount(); if (VIEW.name === 'sales') await loadSales();
    if (VIEW.name === 'staff') { VIEW.sub = seg[2] || 'dashboard'; await loadSL(); } }
  else if (!['tables', 'takeaway', 'orders', 'kitchen', 'barista', 'bills'].includes(VIEW.name)) VIEW = { name: 'tables' };
  render();
}
window.addEventListener('hashchange', route);

let prevKOT = null;
async function poll() {
  if (document.hidden || MODAL_OPEN || !ST || IN_FLIGHT > 0) return;
  try {
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    const kotIds = VIEW.name === 'kitchen' ? () => ST.orders.filter(o => o.status !== 'paid' && o.items.some(i => i.sentAt)).map(o => o.id) : null;
    const before = kotIds ? kotIds() : null;
    ST = await api('/api/state');
    if (VIEW.name === 'dash') await loadSummary();
    if (VIEW.name === 'expenses') await loadExpenses();
    if (VIEW.name === 'staff') await loadSL();
    render();
    if (kotIds) {
      const after = kotIds();
      const fresh = after.filter(id => !before.includes(id));
      if (prevKOT && fresh.length) toast('🔔 New KOT: ' + fresh.map(id => { const o = ST.orders.find(x => x.id === id); return o ? (o.takeaway ? 'Takeaway' : 'Table ' + (ST.tables.find(t => t.id === o.tableId) || {}).name) : ''; }).join(', '));
      prevKOT = after;
    }
    $('#offline').hidden = true;
  } catch (e) { const el = $('#offline'); el.textContent = '⚠ ' + (e.message || 'Server unreachable, retrying…'); el.hidden = false; }
}
const pollDelay = () => (ST && ST.meta && ST.meta.cloud) ? 6000 : 2000;
(function pollLoop() { setTimeout(async () => { if (!document.hidden) await poll(); pollLoop(); }, pollDelay()); })();
document.addEventListener('visibilitychange', () => { if (!document.hidden && ST && !MODAL_OPEN) poll(); });

(async function boot() {
  for (let i = 0; i < 40; i++) {
    try {
      ST = await api('/api/state');
      $('#offline').hidden = true;
      return route();
    } catch (e) {
      $('#app').innerHTML = `<div class="boot">⚠ ${esc(e.message || 'Cannot reach the MegaPOS server.')}<br><span class="muted">Retrying… (${i + 1})</span></div>`;
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  $('#app').innerHTML = '<div class="boot">⚠ MegaPOS server is not responding. Check the deployment on Vercel (Settings → Runtime Logs) and reload this page.</div>';
})();
