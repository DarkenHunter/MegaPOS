/* MegaPOS — internet: the Offline label, warnings, the lock, the evening reminder, connecting a main computer,
   and the page Settings › Internet. The server decides (../sync.js on a main computer, ../sync-cloud.js online). */
const pcLink = () => (ST && ST.meta && ST.meta.link) || null; // on a main computer { pc, off, level… } · online, when there is a main computer { name, at, waiting }
const clock12 = t => new Date(t).toLocaleTimeString('en-US', { timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit' });
const nChanges = n => n === 1 ? '1 change' : n + ' changes';
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 120 ? 'an hour ago' : m < 1440 ? Math.round(m / 60) + ' hours ago' : m < 2880 ? 'yesterday' : Math.floor(m / 1440) + ' days ago'; };
const leftText = ms => { const h = Math.floor(ms / 36e5); return h >= 48 ? Math.floor(h / 24) + ' days' : h >= 24 ? '1 day and ' + (h - 24) + ' hours' : h >= 2 ? h + ' hours' : 'less than 2 hours'; };
/* why this computer takes no new orders, or '' */
const stopped = () => { const l = pcLink(); return !l || !l.pc ? '' : l.ended || (l.first ? 'first' : l.level === 'lock' ? 'lock' : ''); };
const STOPPED = {
  lock: ['MegaPOS is locked', 'This restaurant has not connected to the internet for too long, so its newest records are not backed up. Everything is still safe on this computer.', 'Connect to the internet and MegaPOS opens again by itself.'],
  first: ['Getting your records', 'This computer is downloading everything of your restaurant. It takes a minute or two.', 'Please keep the internet on.'],
  moved: ['Another computer is the main computer now', 'New orders are taken there. Two main computers at the same time would mix up tables and bill numbers.', 'You can still finish the bills that are open here.'],
  removed: ['This computer was disconnected', 'Someone disconnected it from the restaurant in MegaPOS online, so new orders are off here.', 'You can still finish the bills that are open here.'],
  closed: ['This restaurant was closed', 'MegaPOS closed this restaurant, so new orders are off. Your records are still on this computer.', 'Contact MegaPOS to open it again.'],
};
/* instead of the tables: nobody can start an order now */
function stopScreen() {
  const k = stopped(), l = pcLink(), [t, a, b] = STOPPED[k], open = ST.orders.filter(o => o.status !== 'paid').length, boss = can('settings.edit', 'access.people');
  return `<div class="lk"><div><h1>${t}</h1><p>${a}</p><p>${b}</p>${k === 'first' && l.progress ? `<p class="num"><b>${esc(l.progress)}</b></p>` : ''}
    <div class="lk-acts">${k === 'lock' ? '<button class="btn" onclick="A.linkNow(this)">Try to connect</button><button class="btn light" onclick="A.unlockForm()">Enter unlock code</button>' : k === 'first' ? '<div class="spin"></div>' : boss ? '<button class="btn" onclick="A.go(\'/admin/internet\')">Connect this computer again</button>' : ''}
    ${open && mayOpen('orders') && k !== 'first' ? `<button class="btn light" onclick="A.go('/orders')">Finish ${open} open bill${open === 1 ? '' : 's'}</button>` : ''}</div></div></div>`;
}
/* above the menu */
function linkBars() {
  const l = pcLink(); if (!l) return '';
  const test = l.test ? `<div class="testbar"><b>Test only</b>${[['on', 'Internet on'], ['off', 'Internet off'], ['evening', 'Evening'], ['d3', 'Day 3'], ['d5', 'Day 5']].map(([k, t]) => `<button class="${l.test === k ? 'on' : ''}" aria-pressed="${l.test === k}" onclick="A.pretend('${k}')">${t}</button>`).join('')}</div>` : '';
  if (!l.pc) return `<div class="pcbar ${l.late ? 'old' : ''}" role="status"><b>Orders and payments are taken at the restaurant.</b> ${esc(l.name)} last sent them ${ago(l.at)}.${l.every > 1 && !l.late ? ` It sends every ${l.every} minutes, and every minute while you look here.` : ''}${l.waiting ? ` ${nChanges(l.waiting)} you made here ${l.waiting === 1 ? 'waits' : 'wait'} until it connects.` : ''}</div>`;
  const s = stopped(), here = ['tables', 'takeaway'].includes(VIEW.name);
  if (s && !here) return test + `<div class="subbar stop" role="alert"><b>${STOPPED[s][0]}.</b> New orders are off. Open bills can still be paid.${s === 'lock' ? ' <button class="lnk" onclick="A.unlockForm()">Enter unlock code</button>' : ''}</div>`;
  if (!s && l.level === 'warn') return test + `<div class="subbar stop" role="alert"><b>${l.off ? 'No internet connection' : 'Not backed up'} since ${esc(when(l.at))}.</b> Connect within ${leftText(l.left)}, or new orders stop.${l.waiting ? ` ${nChanges(l.waiting)} ${l.waiting === 1 ? 'is' : 'are'} only on this computer.` : ''} <button class="lnk" onclick="A.linkNow(this)">Try now</button> <button class="lnk" onclick="A.unlockForm()">Enter unlock code</button></div>`;
  return test;
}
const netPill = () => { const l = pcLink(); if (!l || !l.pc || l.ended) return ''; const off = l.off || l.level === 'lock'; return `<button class="netp ${off ? 'off' : ''}" title="${off ? 'No internet: MegaPOS works on, and sends everything later' : 'Connected: everything is sent online by itself'}" onclick="A.netInfo()"><i></i><span>${off ? 'Offline' : 'Online'}</span></button>`; };

/* once every evening on every screen that is used, while there is no internet */
function remind() {
  const l = pcLink(); if (!l || !l.pc || !l.evening || stopped() || MODAL_OPEN || !['on', 'ok', 'off', 'warn'].includes(l.level)) return;
  const k = 'mp_evening', d = new Date(Date.now() - 4 * 36e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }) + (l.test || ''); try { if (localStorage.getItem(k) === d) return; localStorage.setItem(k, d); } catch { return; }
  modal(`<h3>Connect to the internet before you close</h3><p class="lk-p">${l.waiting ? `${nChanges(l.waiting)} from today ${l.waiting === 1 ? 'is' : 'are'} only on this computer. If it breaks tonight, ${l.waiting === 1 ? 'it is' : 'they are'} lost.` : 'MegaPOS has no internet connection now.'} A phone hotspot is enough: it takes less than a minute.</p><p class="lk-p">Keep this computer on until it says Online at the top.</p>
    <div class="macts"><button class="btn light" onclick="A.close()">Later</button><button class="btn" onclick="A.linkNow(this)">Try to connect</button></div>`);
}

/* ---------- a new computer: connect it to the restaurant ---------- */
let LOOK = null; // { url, code, restaurant, orders… } after the code was checked
const linkFields = url => `${auField('lk-code', 'Code', 'autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"', 'Open MegaPOS online as the owner, then Settings › Internet › Connect a computer.')}${auField('lk-url', 'MegaPOS address', `autocapitalize="none" spellcheck="false" autocomplete="off" placeholder="for example megapos.vercel.app" value="${esc(url || '')}"`)}<div class="au-err" id="au-err" role="alert" hidden></div>`;
function drawConnect() {
  $('#app').innerHTML = `<div class="au"><form class="au-box" onsubmit="event.preventDefault();A.linkLook()"><div class="au-mark">${LOGO}<b>MegaPOS</b></div><h1>Connect this computer</h1><p class="muted">It becomes the main computer of your restaurant: tablets connect to it, and it works on without internet.</p>${linkFields(AUTH.link.url)}<button class="btn au-go" id="au-go">Continue</button></form></div>`; $('#lk-code').focus();
}
/* the first download is still going on */
function drawFirst(l) {
  const [t, a, b] = STOPPED.first; $('#app').innerHTML = `<div class="lk"><div><h1>${t}</h1><p>${a}</p><p>${b}</p>${l.progress ? `<p class="num"><b>${esc(l.progress)}</b></p>` : ''}<div class="lk-acts"><div class="spin"></div></div></div></div>`;
  setTimeout(async () => { try { if (await showAuth()) await enter(); } catch { drawFirst(l); } }, 2000);
}
/* what will happen, before it happens. fresh = nothing is on this computer yet */
function linkAsk(fresh) {
  const r = LOOK, name = `<div class="field" style="margin-top:12px"><label for="lk-name">Name for this computer</label><input id="lk-name" maxlength="40" value="Counter PC"></div>`, go = keep => A.linkGo(keep), warn = r.linked && !r.same ? ' <b>The main computer used until now is replaced and stops taking new orders.</b>' : '';
  if (r.same || fresh) return ask({ t: `Connect to ${r.restaurant}?`, p: (r.same ? 'This computer goes on where it was, and sends what is still waiting.' : `Everything of ${esc(r.restaurant)} is downloaded: ${r.orders} orders, ${r.menu} menu items and ${r.people} ${r.people === 1 ? 'person' : 'people'}. Then sign in as usual.`) + warn, extra: name, y: 'Connect', n: 'Cancel', calm: true, fn: () => go('online') });
  modal(`<h3>Connect to ${esc(r.restaurant)}</h3><p class="lk-p">There are records online and on this computer. Which ones do you want to use? Both sides are backed up first.${warn}</p>${name}
    <label class="lk-opt"><input type="radio" name="lk-keep" value="online" checked><span><b>The records online</b><small>${r.orders} orders and ${r.menu} menu items. They replace what is on this computer.</small></span></label>
    <label class="lk-opt"><input type="radio" name="lk-keep" value="here"><span><b>The records on this computer</b><small>They replace what is online. Choose this if you worked here without MegaPOS online until now.</small></span></label>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.linkSure()">Continue</button></div>`);
}

/* ---------- Settings › Internet ---------- */
let PCP = null;
async function loadLink() { PCP = await api('/api/link'); }
const kv = rows => `<dl class="lk-kv">${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;
function vLink() {
  if (!PCP) return setPage('internet');
  return setPage('internet', `<div class="dgrid setgrid ac-grid">${PCP.cloud ? cloudCards(PCP) : hereCards({ ...PCP, ...(pcLink() || {}) })}</div>`);
}
function cloudCards(p) {
  const pc = p.pc, boss = ST.me.owner, l = pcLink();
  if (!pc) return `<section class="card"><div class="ch">Work without internet</div><p class="lk-p">Now MegaPOS needs the internet. With a <b>main computer</b> at the counter it works on when the internet is down: tablets and the kitchen connect to that computer, and it sends everything here when it is online again.</p>
      <ol class="lk-steps"><li>Choose a Windows computer that stays on at the counter.</li><li>Make a code here and download the installer on that computer.</li><li>Open the file. MegaPOS installs itself and gets all your records.</li></ol>
      ${boss ? '<button class="btn" onclick="A.linkCode()">Connect a computer</button>' : '<p class="muted lk-p">Only the owner can connect a computer.</p>'}</section>
    <section class="card"><div class="ch">After that</div><p class="lk-p">Orders and payments happen at the restaurant only. From here you still see sales, bills and expenses, and change the menu, prices, people and settings.</p></section>`;
  return `<section class="card"><div class="ch">Main computer</div>${kv([['Name', esc(pc.name)], ['Last connected', esc(when(new Date(pc.seen_at).getTime()))], ['Waiting here', (l && l.waiting) || p.waiting ? nChanges((l && l.waiting) || p.waiting) + ', until it connects' : 'Nothing'], ['Connected by', esc(pc.made_by) + ', ' + esc(when(new Date(pc.made_at).getTime()))], ['Version', esc(pc.version)]])}
      ${boss ? '<div class="lk-acts l"><button class="btn light" onclick="A.linkCode()">Use another computer</button><button class="btn light red" onclick="A.unlink()">Disconnect</button></div>' : ''}</section>
    <section class="card"><div class="ch">Good to know</div><p class="lk-p">Orders and payments happen on that computer. The menu, prices, people and settings can be changed here too.</p><p class="lk-p">If the same thing is changed in both places, the later change is used and the other one is written in Activity.</p></section>`;
}
function hereCards(p) {
  const tablets = p.nets.length ? p.nets.map(a => `<div class="lk-addr">${esc(a)}</div>`).join('') + (p.qr ? `<div class="lk-qr">${p.qr}<span>Or scan this with the camera of the tablet.</span></div>` : '') : '<p class="lk-p muted">This computer is not on a network now.</p>', wifi = `<section class="card"><div class="ch">Tablets and other screens</div><p class="lk-p">On the same Wi-Fi, open this address in the browser. This also works without internet.</p>${tablets}</section>`;
  if (!p.link) return `<section class="card"><div class="ch">Connect to MegaPOS online</div><p class="lk-p">Now everything is only on this computer. Connected, it is backed up online by itself, and you can see your restaurant from anywhere.</p>
      ${p.can ? `<form onsubmit="event.preventDefault();A.linkLook()">${linkFields('')}<button class="btn" id="au-go">Continue</button></form>` : '<p class="muted lk-p">Only the owner can do this.</p>'}</section>${wifi}`;
  const up = p.update ? `<p class="lk-p">A new version is ready. It installs by itself at night, or now: MegaPOS stops for about 10 seconds. If the new version does not work, this one comes back.</p><button class="btn" onclick="A.updateNow(this)">Update now</button>` : `<p class="lk-p">${esc(p.version)}${p.auto ? '. This is the newest version. Updates install by themselves at night.' : ''}</p>`;
  const big = p.ended ? ['r', STOPPED[p.ended][0]] : p.level === 'lock' ? ['r', 'Locked'] : p.off ? ['a', 'No internet'] : p.waiting && !p.next ? ['a', 'Sending…'] : p.waiting ? ['g', 'Online'] : ['g', 'Online. Everything is backed up'];
  return `<div class="lk-col"><section class="card"><div class="ch">Internet</div><div class="lk-big ${big[0]}"><i></i>${big[1]}</div>${kv([['Last connected', esc(when(p.at))], ['Waiting to be sent', (p.waiting ? nChanges(p.waiting) : 'Nothing') + (p.waiting && p.next ? ', goes at ' + clock12(p.next) : '')], ...(p.off && !p.ended ? [['New orders', p.level === 'lock' ? 'Off now' : 'Stop in ' + leftText(p.left)]] : [])])}
      ${p.old ? '<p class="lk-p"><b>MegaPOS online has a newer version.</b> Your changes are sent after this computer is updated.</p>' : ''}<div class="lk-acts l"><button class="btn light" onclick="A.linkNow(this)">${p.off ? 'Try to connect' : 'Send now'}</button>${['warn', 'lock'].includes(p.level) ? '<button class="btn light" onclick="A.unlockForm()">Enter unlock code</button>' : ''}</div></section>
    <section class="card"><div class="ch">Version</div>${up}</section></div>
    <div class="lk-col"><section class="card"><div class="ch">This computer</div>${kv([['Restaurant', esc(p.link.restaurant)], ['Name', esc(p.link.name)], ['Online address', esc(p.link.url.replace(/^https?:\/\//, ''))], ['Connected', esc(when(p.link.at))]])}
      ${p.can ? `<details class="lk-more" ${p.ended ? 'open' : ''}><summary>Connect with a new code</summary><form onsubmit="event.preventDefault();A.linkLook()">${linkFields(p.link.url)}<button class="btn light" id="au-go">Continue</button></form></details>` : ''}</section>${wifi}</div>`;
}

Object.assign(window.A, {
  /* a main computer */
  async linkNow(el) {
    if (el) el.disabled = true; try { await api('/api/link/now', { method: 'POST', body: '{}' }); closeModalFn(); toast('Connected. Everything is backed up'); } catch (e) { toast(e.message); if (el) el.disabled = false; }
    ST = await api('/api/state'); if (VIEW.name === 'internet') await loadLink(); if (!MODAL_OPEN) render();
  },
  netInfo() {
    const l = pcLink(); if (mayOpen('internet')) return A.go('/admin/internet');
    modal(`<h3>${l.off ? 'No internet connection' : 'Online'}</h3><p class="lk-p">${l.off ? `You can work on as usual. ${nChanges(l.waiting)} will be sent when the internet is back.` : l.waiting ? `${nChanges(l.waiting)} ${l.waiting === 1 ? 'is' : 'are'} sent at ${clock12(l.next || Date.now())}. Everything before that is backed up online.` : 'Everything is backed up online.'}</p><div class="macts"><button class="btn" onclick="A.close()">Close</button></div>`);
  },
  unlockForm() {
    const n = (pcLink() || {}).number || '';
    modal(`<form onsubmit="event.preventDefault();A.unlock()"><h3>Unlock without internet</h3><p class="lk-p">Call MegaPOS and read out this number. They give you a code for 3 more days. An emergency code from MegaPOS works here too.</p><div class="lk-num">${esc(n.slice(0, 4))} ${esc(n.slice(4))}</div>
      <div class="field"><label for="ul-code">Unlock code</label><input id="ul-code" autocomplete="off" autocapitalize="characters" maxlength="20"></div><div class="au-err" id="ul-err" role="alert" hidden></div><div class="macts"><button type="button" class="btn light" onclick="A.close()">Cancel</button><button class="btn">Unlock</button></div></form>`); $('#ul-code').focus();
  },
  async unlock() { try { const r = await api('/api/link/unlock', { method: 'POST', body: JSON.stringify({ code: $('#ul-code').value }) }); closeModalFn(); toast(`Open for ${r.days} more days`); ST = await api('/api/state'); render(); } catch (e) { const x = $('#ul-err'); x.textContent = e.message; x.hidden = false; } },
  async pretend(name) { try { await api('/api/link/pretend', { method: 'POST', body: JSON.stringify({ name }) }); try { localStorage.removeItem('mp_evening'); } catch {} ST = await api('/api/state'); if (VIEW.name === 'internet') await loadLink(); render(); remind(); } catch (e) { toast(e.message); } },
  updateNow() {
    ask({ t: 'Update MegaPOS now?', p: 'It stops for about 10 seconds on all tablets. Nothing you saved is lost, open orders stay open.', y: 'Update now', n: 'Later', calm: true, fn: async () => {
      closeModalFn(); toast('Downloading…'); try { await api('/api/link/update', { method: 'POST', body: '{}' }); } catch (e) { return toast(e.message); }
      $('#app').innerHTML = '<div class="boot"><div class="spin"></div>Updating MegaPOS…</div>'; ST = null; for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 2000)); try { await fetch('/api/auth').then(r => r.json()); break; } catch {} } location.reload();
    } });
  },
  async linkLook() {
    const b = $('#au-go'), body = { code: $('#lk-code').value, url: $('#lk-url').value }; authErr(''); b.disabled = true;
    try { LOOK = { ...body, ...await api('/api/link/connect', { method: 'POST', body: JSON.stringify({ ...body, look: true }) }) }; linkAsk(!ST); } catch (e) { authErr(e.message); } finally { b.disabled = false; }
  },
  linkSure() {
    const keep = $('[name=lk-keep]:checked').value, name = $('#lk-name').value, here = keep === 'here'; LOOK.name = name;
    ask({ t: here ? 'Replace the records online?' : 'Replace the records on this computer?', p: here ? `The ${LOOK.orders} orders and the menu of ${esc(LOOK.restaurant)} online are replaced by what is on this computer.` : `The orders, menu and people on this computer are replaced by those of ${esc(LOOK.restaurant)} online. Then sign in again.`, extra: '<div class="ask-keep">A backup of both sides is made first, so MegaPOS can put it back.</div>', keep: false, y: 'Yes, replace', n: 'No, go back', fn: () => A.linkGo(keep) });
  },
  async linkGo(keep) {
    const f = $('#lk-name'), name = LOOK.name || (f && f.value) || 'Counter PC', body = { url: LOOK.url, code: LOOK.code, name, keep }; closeModalFn(); $('#app').innerHTML = `<div class="boot"><div class="spin"></div>Getting the records of ${esc(LOOK.restaurant)}…</div>`;
    try { await api('/api/link/connect', { method: 'POST', body: JSON.stringify(body), headers: CONFIRMED }); location.hash = ''; location.reload(); } catch (e) { toast(e.message); LOOK = null; if (ST) await route(); else { await showAuth(); authErr(e.message); } }
  },
  /* online */
  async linkCode() {
    const make = async () => { const r = await api('/api/link/code', { method: 'POST', body: '{}' }), file = location.origin + r.file; closeModalFn();
      modal(`<h3>Connect a computer</h3><p class="lk-p"><b>On the new main computer</b> (Windows), open MegaPOS online, come back to this page and download the installer there. Or send yourself this link:</p><div class="lk-acts l"><a class="btn" href="${esc(r.file)}" download>Download for Windows</a><button class="btn light" onclick="A.copyText(${esc(JSON.stringify(file))})">Copy link</button></div>
        <p class="lk-p muted" style="margin-top:10px">Windows may say it does not know the file. Choose <b>More info</b>, then <b>Run anyway</b>.</p><p class="lk-p" style="margin-top:16px"><b>MegaPOS is already on that computer?</b> Open Settings › Internet there and type this code:</p><div class="lk-num">${esc(r.code)}</div><p class="lk-p muted">Address: ${esc(r.address.replace(/^https?:\/\//, ''))}. The code works once, within 24 hours.</p><div class="macts"><button class="btn" onclick="A.close()">Done</button></div>`); };
    if (!PCP || !PCP.pc) return make().catch(e => toast(e.message));
    ask({ t: 'Use another computer?', p: `When you type the code on the new computer, <b>${esc(PCP.pc.name)}</b> stops taking new orders. Connect it to the internet first, so everything on it has arrived here. It was last connected ${esc(when(new Date(PCP.pc.seen_at).getTime()))}.`, y: 'Make a code', n: 'Cancel', calm: true, fn: make });
  },
  unlink() {
    ask({ t: `Disconnect ${PCP.pc.name}?`, p: `New orders stop on that computer, and orders are taken online again. Anything it did not send yet stays only there. It was last connected ${esc(when(new Date(PCP.pc.seen_at).getTime()))}.`, y: 'Yes, disconnect', n: 'No, keep it', keep: false, fn: async () => { await api('/api/link', DEL); closeModalFn(); toast('Disconnected'); ST = await api('/api/state'); await loadLink(); render(); } });
  },
  async copyText(t) { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { toast('Copy it by hand: ' + t); } },
});
