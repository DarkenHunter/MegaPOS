/* ============================================================
   ShiftLoop — staff & payroll module (rebuilt from scratch to
   mirror the approved design file, powered by MegaPOS APIs)
   ============================================================ */
let SLV = { dash: null, schedule: null, att: null, payroll: null };
let SLW = null, SLD = null, SLP = null, SLDASH = null;
let SLDEPT = 'All', SLQ = '', SL_MENU = null, SL_SEEN = 0;
let SL_ACC = { pb: true, dp: true };
let SLPSEL = ''; // preset picked/typed in the shift modal

/* ---------- tiny helpers ---------- */
const sl$ = s => document.querySelector(s);
const slF = n => Math.round(n || 0).toLocaleString('en-IN');
const slK = n => { n = Math.round(n || 0); return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n); };
const slT = 'class="tnum"';
const slCur = n => `<span class="tnum"><span style="color:#9CA3AF">৳</span>${slF(n)}</span>`;
const slToday = () => new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10);
const slMonday = d => { const x = new Date(d + 'T12:00:00Z'); return new Date(x.getTime() - ((x.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10); };
const slAddD = (d, n) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const slMon1 = mk => { const [y, m] = mk.split('-').map(Number); let mon = slMonday(`${mk}-01`); if (mon.slice(0, 7) !== mk) mon = slAddD(mon, 7); return mon; };
const slRange = w => { const a = new Date(w + 'T12:00:00Z'), b = new Date(slAddD(w, 6) + 'T12:00:00Z');
  return a.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' }) + ' – ' +
    b.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }); };
const slMonthLbl = mk => { const [y, m] = mk.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }); };
const slMonths = () => { const out = [], now = new Date(); for (let i = 0; i < 12; i++) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); } return out; };
const slAgo = ts => { const m = Math.max(1, Math.round((Date.now() - ts) / 60000)); return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`; };
const slInit = n => n.split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase();
const slH = h => Number.isInteger(h) ? `${h}h` : `${(+h).toFixed(1)}h`;
function slCalcH(startHHMM, endHHMM, breakMin = 0) {
  if (!startHHMM || !endHHMM) return 0;
  const [sh, sm] = startHHMM.split(':').map(Number), [eh, em] = endHHMM.split(':').map(Number);
  let mins = (eh * 60 + em) - (sh * 60 + sm); if (mins <= 0) mins += 24 * 60;
  return Math.max(0, Math.round(((mins - (Number(breakMin) || 0)) / 60) * 100) / 100);
}
const slEmp = id => (ST.sl.employees || []).find(e => e.id === id);
function slFiltered() {
  return (ST.sl.employees || []).filter(e => (SLDEPT === 'All' || e.department === SLDEPT) &&
    (!SLQ.trim() || (e.fullName + ' ' + e.roleTitle).toLowerCase().includes(SLQ.trim().toLowerCase())));
}
const slBadge = st => `<span class="sl-badge sl-b-${String(st || 'none').replace(' ', '')}">${st || '—'}</span>`;
const slPayBadge = st => `<span class="sl-badge sl-pay-${st}">${st}</span>`;
const slCellCls = sh => !sh || sh.preset === 'off' ? 'sl-c-off' : sh.preset ? `sl-c-${sh.preset}` : 'sl-c-custom';
function slCellInner(sh) {
  if (!sh || sh.preset === 'off') return `<div>Off</div><div class="t">—</div>`;
  const nm = sh.label ? sh.label : sh.preset ? sh.preset[0].toUpperCase() + sh.preset.slice(1) : 'Custom';
  return `<div>${esc(nm)}</div><div class="t">${sh.start}–${sh.end}</div>`;
}
function slSpline(vals, stroke, dotFill, txt) {
  const w = 300, h = 90;
  if (!vals.length) return '';
  const mx = Math.max(...vals, 1), mn = Math.min(...vals, 0);
  const px = i => 4 + i * (w - 8) / (vals.length - 1);
  const py = v => h - 10 - (v - mn) / (mx - mn || 1) * (h - 22);
  const pts = vals.map((v, i) => [px(i), py(v)]);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const mid = pts[Math.floor(pts.length / 2)];
  const dot = `<circle cx="${mid[0]}" cy="${mid[1]}" r="4.5" fill="${dotFill}" stroke="${stroke}" stroke-width="2.5"/>`;
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:90px;display:block">${txt || ''}<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round"/>${dot}</svg>`;
}
/* --- fresh build: attendance gauge — EXACT copy of admin dashboard spend gauge --- */
function slAttArc(onTime, late, off) {
  const total = Math.max(1, onTime + late + off);
  const shares = [onTime / total, late / total, off / total];
  const arc = (a1, a2, col) => { const cx = 151, cy = 128, r = 92, P = a => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)]; const [x1, y1] = P(a1), [x2, y2] = P(a2); return `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${a2 - a1 > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="${col}" stroke-width="13" stroke-linecap="round"/>`; };
  let a = -220; const gap = 9;
  return shares.map((sh, i) => { const a2 = a + sh * (260 - gap * 2); const sgm = a2 > a ? arc(a, a2, ['#FF4B24', '#FFC53D', '#744CFF'][i]) : ''; a = a2 + gap; return sgm; }).join('');
}
const slTodayLong = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
const ICO = {
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  gear: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.24a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.24a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.24a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.24a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
  bell: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M6 12h12M10 18h4"/></svg>',
  chevD: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  chevL: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 6-6 6 6 6"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v2m0 0v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5m16 6h-4a2 2 0 0 0 0 4h4"/></svg>',
  wifi: '<svg class="wifi" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12.5a10 10 0 0 1 14 0M8.5 15.5a6 6 0 0 1 7 0M12 18.7h.01"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/></svg>',
  reset: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></svg>',
};

/* salaries: only for people with "See and pay salaries" (the server leaves the amounts out for everyone else) */
const slPay = () => can('staff.pay');

/* ---------- data loading ---------- */
const SLSEQ = {};
async function loadSL() {
  if (!ST || !ST.sl) return;
  if (!SLP) SLP = slToday().slice(0, 7);
  if (!SLDASH) SLDASH = slToday().slice(0, 7);
  if (!SLW) SLW = slMonday(slToday());
  if (!SLD) SLD = slToday();
  const grab = async (key, url, assign) => {
    const seq = SLSEQ[key] = (SLSEQ[key] || 0) + 1;
    try { const d = await api(url); if (SLSEQ[key] === seq) assign(d); } catch (e) { console.warn('SL load', e.message); }
  };
  if (VIEW.sub === 'dashboard') { await grab('dash', `/api/staff/dashboard?period=${SLDASH}`, d => SLV.dash = d); if (slPay()) await grab('payroll', `/api/staff/payroll?period=${SLDASH}`, d => SLV.payroll = d); }
  if (VIEW.sub === 'schedule') await grab('schedule', `/api/staff/schedule?week=${SLW}`, d => SLV.schedule = d);
  if (VIEW.sub === 'attendance') await grab('att', `/api/staff/attendance?date=${SLD}`, d => SLV.att = d);
  if (VIEW.sub === 'payroll') await grab('payroll', `/api/staff/payroll?period=${SLP}`, d => SLV.payroll = d);
  if (VIEW.sub === 'staff' && slPay()) await grab('payroll', `/api/staff/payroll?period=${SLP}`, d => SLV.payroll = d);
}
const slReload = async (...keys) => { for (const k of keys) SLV[k] = null; await loadSL(); };

/* ---------- chrome: header, hero, subbar ---------- */
const SL_TABS = [['dashboard', 'Dashboard'], ['schedule', 'Schedule'], ['attendance', 'Attendance'], ['leave', 'Leave'], ['payroll', 'Payroll'], ['staff', 'Staff']];
const SL_CTA = { dashboard: ['New payout', "A.slGo('payroll')"], schedule: ['Add shift', 'A.slEditShift()'], attendance: ['Log punch', 'A.slPunchChooser()'], leave: ['New request', 'A.slNewLeave()'], payroll: ['Mark all Paid', 'A.slBatchPay()'], staff: ['Add staff', 'A.slEditEmp()'] };
function slHero() {
  const T = {
    dashboard: null,
    schedule: ['Weekly schedule', `${slRange(SLW)} · shifts${slPay() ? ', presets & labor cost' : ' and presets'}`],
    attendance: ['Attendance', 'Daily arrival & departure log with auto-flagging'],
    leave: ['Leave & early exits', 'Approve requests and track paid & sick balances'],
    payroll: ['Payroll & payouts', `${slMonthLbl(SLP)} · salary sheet, bonuses & deductions`],
    staff: ['Staff directory', `${slFiltered().filter(e => e.status === 'active').length} active staff · profiles & balances`],
  }[VIEW.sub];
  const h = +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }).format(new Date());
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const [cta, fn] = SL_CTA[VIEW.sub] || SL_CTA.dashboard;
  return `
  <section class="sl-hero">
    <div><h1>${T ? T[0] : `${greet}, ${esc(ST.me.name.split(' ')[0])}!`}</h1><p>${T ? T[1] : `${esc(ST.settings.name)} · Live shift coverage${slPay() ? ', attendance & payroll' : ' and attendance'} overview`}</p></div>
    <button class="sl-ctab" onclick="${fn}">${ICO.plus}<span>${cta}</span></button>
  </section>`;
}
function slSubbar() {
  const periods = slMonths();
  const curPeriod = VIEW.sub === 'schedule' ? SLW.slice(0, 7) : VIEW.sub === 'attendance' ? SLD.slice(0, 7) : VIEW.sub === 'payroll' ? SLP : SLDASH;
  const showExport = VIEW.sub === 'payroll' || VIEW.sub === 'attendance';
  return `
  <section class="sl-subbar">
    <div class="sl-subleft">
      <div class="sl-dd">
        <button class="sl-ddbtn" onclick="event.stopPropagation();A.slMenu('dept')">${ICO.filter}<span>${SLDEPT === 'All' ? 'All teams' : SLDEPT === 'Kitchen' ? 'Kitchen (BOH)' : SLDEPT === 'Service' ? 'Service (FOH)' : 'Delivery'}</span>${ICO.chevD}</button>
        <div class="sl-ddmenu ${SL_MENU === 'dept' ? 'open' : ''}">${[['All', 'All teams'], ['Kitchen', 'Kitchen (BOH)'], ['Service', 'Service (FOH)'], ['Delivery', 'Delivery']].map(([v, l]) => `<button class="${SLDEPT === v ? 'sel' : ''}" onclick="A.slDept('${v}')">${l}</button>`).join('')}</div>
      </div>
      <div class="sl-dd">
        <button class="sl-ddbtn" onclick="event.stopPropagation();A.slMenu('period')">${ICO.cal}<span>${slMonthLbl(curPeriod)}</span>${ICO.chevD}</button>
        <div class="sl-ddmenu ${SL_MENU === 'period' ? 'open' : ''}" style="width:200px">${periods.map(mk => `<button class="${curPeriod === mk ? 'sel' : ''}" onclick="A.slJumpMonth('${mk}')">${slMonthLbl(mk)}</button>`).join('')}</div>
      </div>
      ${showExport ? `<button class="sl-ddbtn" onclick="A.slCSV()">${ICO.down}<span>Export</span></button>` : ''}
    </div>
    <div style="display:flex;align-items:center;gap:8px">
      <div class="sl-searchwrap">${ICO.search}<input class="sl-search" placeholder="Search staff or role..." value="${esc(SLQ)}" oninput="A.slSearch(this.value)"></div>
      <button class="sl-icobtn" title="Reset demo filters" onclick="A.slResetFilters()" style="width:36px;height:36px">${ICO.reset}</button>
    </div>
  </section>`;
}
function slChrome(body) {
  const pending = (ST.sl.leave || []).filter(l => l.status === 'Pending').length;
  const unread = pending && !SL_SEEN;
  return `<div class="sl-root" onclick="A.slMenuClose()">
    <div class="sl-brand">
      <nav class="sl-nav">${SL_TABS.filter(t => t[0] !== 'payroll' || slPay()).map(([id, l]) => `<button class="sl-navtab ${VIEW.sub === id ? 'on' : ''}" onclick="A.slGo('${id}')">${l}</button>`).join('')}</nav>
      <div class="sl-utils">
        <button class="sl-icobtn" title="Payroll & attendance rules" onclick="A.slRules()">${ICO.gear}</button>
        <button class="sl-icobtn" title="Notifications" onclick="event.stopPropagation();A.slBell()">${ICO.bell}${unread ? '<span class="sl-notifdot"></span>' : ''}</button>
        ${SL_MENU === 'bell' ? slBellPop() : ''}
      </div>
    </div>
    ${slHero()}
    ${slSubbar()}
    <main>${body}</main>
  </div>`;
}
function slBellPop() {
  const items = (ST.sl.audit || []).slice(0, 8);
  return `<div class="sl-pop" onclick="event.stopPropagation()"><h4>Alerts <button class="sl-link" onclick="A.slMarkRead()">Mark read</button></h4>
    ${items.length ? items.map(a => `<div class="item"><span class="tm">${slAgo(a.at)}</span><span>${esc(a.summary)}</span></div>`).join('') : '<div class="item">No activity yet.</div>'}</div>`;
}

/* ---------- VIEW 1: dashboard ---------- */
function slViewDashboard() {
  const D = SLV.dash, pay = slPay(), P = pay ? SLV.payroll : { rows: [] };
  if (!D || !P) return slBoot();
  const list = slFiltered();
  const rows = P.rows.filter(r => list.some(e => e.id === r.employeeId));
  const tot = f => rows.reduce((t, r) => t + (r[f] || 0), 0);
  const totalBase = tot('basePay'), totalAdd = tot('otPay') + tot('bonusTotal') + tot('tipsTotal'),
    totalDed = tot('penaltyTotal') + tot('advanceTotal') + tot('unpaidDed'), totalNet = tot('netPay');
  const deptNet = dep => rows.filter(r => r.employee.dept === dep).reduce((t, r) => t + r.netPay, 0);
  const presentCount = D.att.onTime, lateOrEarly = D.att.late + D.att.early, offAll = D.att.off;
  const pendingLeave = (ST.sl.leave || []).filter(l => l.status === 'Pending').length;
  const mx = Math.max(totalBase, totalAdd, totalDed, 1);
  const hB = Math.max(24, Math.round(totalBase / mx * 100)), hA = Math.max(24, Math.round(totalAdd / mx * 100)), hD = Math.max(18, Math.round(totalDed / mx * 100));
  const tr = D.trend.slice(-5), trB = D.trendBonus.slice(-5);
  const cur = tr[tr.length - 1] || 0, prev = tr[tr.length - 2] || 0;
  const upBase = prev ? Math.round((cur - prev) / prev * 100) : 0;
  const curB = trB[trB.length - 1] || 0, prevB = trB[trB.length - 2] || 0;
  const upB = prevB ? Math.round((curB - prevB) / prevB * 100) : 0;
  const netOf = id => { const r = P.rows.find(x => x.employeeId === id); return r ? r.netPay : 0; };
  const punches = D.punches.filter(p => (SLDEPT === 'All' || p.dept === SLDEPT) && (!SLQ.trim() || (p.name + p.role).toLowerCase().includes(SLQ.trim().toLowerCase())));
  const accChev = open => open ? ICO.chevD : ICO.chevR;
  return `
  <div class="sl-grid12">
    <div class="sl-bento sl-p5" style="display:flex;flex-direction:column;justify-content:space-between${pay ? '' : ';align-self:start'}">
      <div>
        <div class="sl-ch"><h2>My team</h2><button class="sl-pill sl-g" style="padding:6px 13px;font-size:12px;display:inline-flex;align-items:center;gap:5px" onclick="A.slEditEmp()">${ICO.plus} Add staff</button></div>
        <div class="sl-teamcard">
          <div class="sl-tcname">${esc((ST.settings.name || 'Restaurant').toUpperCase())}</div>
          <div class="sl-tcdate">${slTodayLong()}</div>
          <div class="sl-tcstats">
            <div><span class="l">Active staff</span><b class="tnum">${list.filter(e => e.status === 'active').length}</b></div>
            <div><span class="l">Clocked in</span><b class="tnum">${presentCount + lateOrEarly}</b></div>
          </div>
        </div>
        ${pay ? `<div class="sl-netrow"><div class="l">${ICO.wallet} Net payroll</div><div class="v">${slCur(totalNet)}</div></div>
        <div style="display:flex;flex-direction:column;gap:2px;font-size:13px">
          <button class="sl-accbtn" onclick="A.slAcc('pb')"><span class="l">${accChev(SL_ACC.pb)} Payroll breakdown</span><span class="v tnum">${slCur(totalNet)}</span></button>
          ${SL_ACC.pb ? `<div class="sl-accbody">
            <div class="row"><span>Base salaries</span><span class="tnum" style="color:#374151">${slCur(totalBase)}</span></div>
            <div class="row"><span>Bonuses, OT & tips</span><span class="tnum" style="color:#059669">+${slCur(totalAdd)}</span></div>
            <div class="row"><span>Penalties & deductions</span><span class="tnum" style="color:#E03E1A">−${slCur(totalDed)}</span></div></div>` : ''}
          <button class="sl-accbtn" onclick="A.slAcc('dp')"><span class="l">${accChev(SL_ACC.dp)} Departments</span><span class="v tnum" style="color:#6B7280">${list.filter(e => e.status === 'active').length} staff</span></button>
          ${SL_ACC.dp ? `<div class="sl-accbody">
            ${['Kitchen', 'Service', 'Delivery'].map(d => `<div class="row"><span>${d === 'Kitchen' ? 'Kitchen (BOH)' : d === 'Service' ? 'Service (FOH)' : 'Delivery'}</span><span class="tnum" style="color:#374151">${slCur(deptNet(d))}</span></div>`).join('')}</div>` : ''}
        </div>` : `<div class="sl-depts">${['Kitchen', 'Service', 'Delivery'].map(d => `<div><span>${d}</span><b class="tnum">${list.filter(e => e.department === d && e.status === 'active').length}</b></div>`).join('')}</div>`}
      </div>
      <div class="sl-teamfoot"><span>${pendingLeave} pending leave requests</span><button class="sl-link" onclick="A.slGo('leave')">Review &rarr;</button></div>
    </div>
    <div class="sl-colr">
      <div class="sl-row2" ${pay ? '' : 'style="grid-template-columns:1fr"'}>
        ${pay ? `<div class="sl-bento sl-p5" style="display:flex;flex-direction:column;justify-content:space-between">
          <div class="sl-ch"><h2>Payroll plan</h2><button class="sl-view" onclick="A.slGo('payroll')">View details ${ICO.chevR}</button></div>
          <div class="sl-well">
            <div style="display:flex;align-items:flex-end;gap:10px">
              <div class="sl-bignum tnum"><span class="cur">৳</span>${slK(totalNet)}</div>
              <div class="sl-bignum-lbl">Net payroll<br/>for the month</div>
            </div>
            <div class="sl-bars">
              <div class="col"><div class="val tnum">${slK(totalBase)}</div><div class="lbl">Base pay</div><div class="bar" style="height:${Math.min(72, hB * .72)}px"></div></div>
              <div class="col"><div class="val tnum">${slK(totalAdd)}</div><div class="lbl">Bonus &amp; OT</div><div class="bar pur" style="height:${Math.max(44, hA * .72)}px">${upB ? `<span class="fpill">+${Math.abs(upB)}%</span>` : ''}</div></div>
              <div class="col"><div class="val tnum">${slK(totalDed)}</div><div class="lbl">Deductions</div><div class="bar hat" style="height:${Math.max(30, hD * .72)}px"></div></div>
            </div>
          </div>
        </div>
        ` : ''}<div class="sl-bento sl-p5 sl-attcard" style="display:flex;flex-direction:column;justify-content:space-between">
          <div class="sl-ch"><h2>Attendance today</h2><button class="sl-link" style="font-size:11px" onclick="A.slGo('attendance')">Live log &rarr;</button></div>
          <div class="sl2-gwrap">
            <svg viewBox="0 0 302 262" style="position:absolute;inset:0;width:100%;height:100%">${slAttArc(presentCount, lateOrEarly, offAll)}
              <text x="151" y="123" text-anchor="middle" font-size="28" font-weight="350" letter-spacing="-1" fill="#03060E" font-family="inherit"><tspan fill="#03060E">${presentCount + lateOrEarly}</tspan><tspan fill="#A9ACB4">/${list.filter(e => e.status === 'active').length}</tspan></text>
              <text x="151" y="147" text-anchor="middle" font-size="11" fill="#8A8D96">Clocked in today</text></svg>
            <div class="sl2-glegend"><span><b style="background:#FF4B24"></b>On-time (${presentCount})</span><span><b style="background:#FFC53D"></b>Late/Early (${lateOrEarly})</span><span><b style="background:#744CFF"></b>Leave/Off (${offAll})</span></div>
          </div>
        </div>
      </div>
      ${pay ? `<div class="sl-row2">
        <div class="sl-bento sl-p5" style="display:flex;flex-direction:column;justify-content:space-between;min-height:175px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><span style="font-size:14px;font-weight:500;color:#111827">Base &amp; OT payout</span><span style="font-size:11px;color:#9CA3AF">Past 6 months ▾</span></div>
          <div class="sl-trend"><div><div class="amt tnum"><span style="color:#9CA3AF;font-weight:400">৳</span>${slK(cur)}</div>
            <div class="up"><b>${upBase >= 0 ? '↑' : '↓'}</b>${Math.abs(upBase)}%</div></div>
            <div class="sl-chartbox">${slSpline(tr, '#6D4AFF', '#fff')}</div></div>
        </div>
        <div class="sl-grad sl-p5" style="display:flex;flex-direction:column;justify-content:space-between;min-height:175px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px"><span style="font-size:14px;font-weight:500;color:rgba(255,255,255,.95)">Bonuses &amp; tips</span><span style="font-size:11px;color:rgba(255,255,255,.75)">Past 6 months ▾</span></div>
          <div class="sl-trend"><div><div class="amt tnum" style="color:#fff"><span style="color:rgba(255,255,255,.7);font-weight:400">৳</span>${slK(curB)}</div>
            <div class="up wh"><b>${upB >= 0 ? '↑' : '↓'}</b>${Math.abs(upB)}%</div></div>
            <div class="sl-chartbox">${slSpline(trB, '#ffffff', '#fff')}</div></div>
        </div>
      </div>` : ''}
      <div class="sl-bento sl-p5">
        <div class="sl-ch" style="align-items:flex-start"><div><h2>Today's arrival &amp; departure</h2><p style="font-size:12px;color:#6B7280;margin:2px 0 0">Quickly clock staff in/out or inspect late arrivals and early exits</p></div>
          <button class="sl-pill sl-g" onclick="A.slGo('attendance')">Open full attendance</button></div>
        <div class="sl-twrap"><table class="sl-table" style="min-width:680px"><thead><tr>
          <th>Employee</th><th>Shift</th><th>Arrived</th><th>Left</th><th>Status</th>${pay ? '<th class="r">Net Pay</th>' : ''}<th class="r">Action</th></tr></thead><tbody>
          ${punches.slice(0, 8).map(p => { const canIn = !p.in && p.status !== 'On Leave' && p.status !== 'Absent'; const canOut = p.in && !p.out;
            return `<tr><td><div class="nm">${esc(p.name)}</div><div class="sub">${esc(p.role)} · ${p.dept}</div></td>
            <td class="tnum" style="color:#374151">${p.shiftStart || '—'} – ${p.shiftEnd || '—'}</td>
            <td class="tnum" style="font-weight:600">${p.in || '—'}</td><td class="tnum" style="font-weight:600">${p.out || '—'}</td>
            <td>${slBadge(p.status)}</td>${pay ? `<td class="r tnum" style="font-weight:600">${slCur(netOf(p.id))}</td>` : ''}
            <td class="r" style="white-space:nowrap">${canIn ? `<button class="sl-pill sl-b" onclick="A.slPunch('${p.id}','in')">Clock In</button>` : ''}
            ${canOut ? `<button class="sl-pill sl-p" onclick="A.slPunch('${p.id}','out')">Clock Out</button>` : ''}
            ${!canIn && !canOut ? `<button class="sl-pill sl-xs" onclick="A.slPayslip('${p.id}')">Payslip</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="7" style="color:#6B7280;padding:16px 0">No staff match the current filter.</td></tr>'}
        </tbody></table></div>
      </div>
    </div>
  </div>`;
}

/* ---------- VIEW 2: schedule ---------- */
function slViewSchedule() {
  const S = SLV.schedule;
  if (!S) return slBoot();
  const list = slFiltered().filter(e => e.status === 'active');
  const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const shiftOf = (eid, d) => S.shifts.find(x => x.employeeId === eid && x.date === d) || null;
  const hoursOf = eid => (S.days || []).reduce((t, d) => { const sh = shiftOf(eid, d); return t + (sh && sh.start ? slCalcH(sh.start, sh.end, sh.breakMin) : 0); }, 0);
  const totalH = Math.round(list.reduce((t, e) => t + hoursOf(e.id), 0) * 10) / 10;
  const est = Math.round(list.reduce((t, e) => t + hoursOf(e.id) * e.hourlyRate, 0));
  const curMon = slMonday(slToday());
  const isCurrent = SLW === curMon;
  const weekTag = isCurrent ? 'current week' : SLW < curMon ? `${Math.round((new Date(curMon) - new Date(SLW)) / 6048e5)}w ago` : 'upcoming';
  const cap = ST.sl.rules.weeklyHoursCap;
  const presetBtn = (id, name) => { const p = ST.sl.presets.find(x => x.id === id);
    return `<button class="sl-cellbtn sl-chip c-${id}" style="padding:5px 11px" onclick="A.slPresetsModal()" title="Click to edit ${name} preset">${name} <span style="opacity:.8;font-size:9px">${p.start.slice(0, 5)}–${p.end.slice(0, 5)}</span></button>`; };
  return `
  <div class="sl-kpis ${slPay() ? 's3' : 's2'}">
    <div class="sl-bento sl-kpi"><div class="l">Scheduled hours (${esc(weekTag)})</div><div class="v tnum">${totalH} hrs</div></div>
    ${slPay() ? `<div class="sl-bento sl-kpi"><div class="l">Estimated weekly labor</div><div class="v tnum"><span style="color:#9CA3AF">৳</span>${slF(est)}</div></div>` : ''}
    <div class="sl-grad sl-kpi" style="display:flex;align-items:center;justify-content:space-between;gap:10px"><div><div class="l" style="color:rgba(255,255,255,.8)">Presets or custom times</div><div style="font-size:14px;font-weight:500;margin-top:4px;color:#fff">Click any cell or preset pill</div></div>
      <button class="sl-pill" style="background:#fff;color:#5A36F5;font-size:12px;font-weight:600;padding:9px 14px;white-space:nowrap" onclick="A.slCopyWeek()">Copy last week</button></div>
  </div>
  <div class="sl-bento sl-p5">
    <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px;align-items:flex-start;justify-content:space-between" class="lgrow">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <button class="sl-pill sl-g" onclick="A.slWeek(-1)">${ICO.chevL} Prev</button>
        <div class="sl-weekpill tnum">${slRange(SLW)}</div>
        <button class="sl-pill sl-g" onclick="A.slWeek(1)">Next ${ICO.chevR}</button>
        ${isCurrent ? '<span class="sl-curpill">Current</span>' : `<button class="sl-pill sl-lav" style="font-weight:600" onclick="A.slThisWeek()">This week</button>`}
      </div>
      <div class="sl-legendrow">
        ${presetBtn('morning', 'Morning')}${presetBtn('evening', 'Evening')}${presetBtn('split', 'Split')}
        <span class="sl-cellbtn sl-c-custom" style="padding:5px 11px;cursor:default">Custom</span>
        <span class="sl-cellbtn sl-c-off" style="padding:5px 11px;cursor:default">Off</span>
        <button class="sl-editpresets" onclick="A.slPresetsModal()">${ICO.sliders} Edit presets</button>
      </div>
    </div>
    <div class="sl-twrap"><table class="sl-grid-card" style="min-width:820px"><thead><tr>
      <th>Employee</th>${S.days.map((d, i) => `<th>${DN[i]} <span style="color:#0A0B0E;font-weight:600">${new Date(d + 'T12:00:00Z').getDate()}</span></th>`).join('')}<th>Hrs</th></tr></thead><tbody>
      ${list.map(e => { const hrs = Math.round(hoursOf(e.id) * 10) / 10; const over = hrs > cap;
        return `<tr><td><div class="nm" style="font-size:13px">${esc(e.fullName)}</div><div class="sub">${esc(e.callName || e.fullName.split(' ')[0])} · ${esc(e.roleTitle)}</div></td>
        ${S.days.map(d => `<td><button class="sl-cellbtn ${slCellCls(shiftOf(e.id, d))}" onclick="A.slEditShift('${e.id}','${d}')" title="Click to set preset or custom time">${slCellInner(shiftOf(e.id, d))}</button></td>`).join('')}
        <td class="tnum" style="font-size:13px;font-weight:600;${over ? 'color:#E03E1A' : 'color:#0A0B0E'}">${slH(hrs)} ${over ? '⚠' : ''}</td></tr>`; }).join('') || '<tr><td colspan="9" style="color:#6B7280;padding:14px">No staff match.</td></tr>'}
    </tbody></table></div>
    <p class="sl-hint">Use <strong>Prev / Next</strong> to browse past and future weeks, or the month selector above to jump to previous months. Click <strong>Edit presets</strong> to customize Morning, Evening &amp; Split times globally.</p>
  </div>`;
}

/* ---------- VIEW 3: attendance ---------- */
function slViewAttendance() {
  const A2 = SLV.att;
  if (!A2) return slBoot();
  const rows = A2.rows.filter(r => (SLDEPT === 'All' || r.employee.dept === SLDEPT) && (!SLQ.trim() || (r.employee.name + r.employee.role).toLowerCase().includes(SLQ.trim().toLowerCase())));
  const c = A2.counts;
  const longDate = new Date(A2.date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  const R = ST.sl.rules;
  return `
  <div class="sl-kpis s4">
    <div class="sl-bento sl-kpi"><div class="l">On-time</div><div class="v tnum" style="color:#059669">${c.Present || 0}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Late arrivals</div><div class="v tnum" style="color:#F04422">${c.Late || 0}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Early exits</div><div class="v tnum" style="color:#D97706">${c['Early Leave'] || 0}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Unexcused absent</div><div class="v tnum" style="color:#DC2626">${c.Absent || 0}</div></div>
  </div>
  <div class="sl-bento sl-p5">
    <div class="sl-ch" style="align-items:flex-start">
      <div><h2>Daily Attendance Log — ${longDate}</h2>
      <p style="font-size:12px;color:#6B7280;margin:2px 0 0">Grace period: ${R.graceMinutes} min${slPay() ? ` · Late penalty: ৳${slF(R.latePenaltyAmount)} · Early exit penalty: ৳${slF(R.earlyPenaltyAmount)}` : ''}</p></div>
      <div style="display:flex;align-items:center;gap:8px">
        <button class="sl-pill sl-g sl-circ" title="Previous day" onclick="A.slDay(-1)">${ICO.chevL}</button>
        <input type="date" value="${A2.date}" onchange="A.slSetDate(this.value)" style="border:1px solid var(--sborder);border-radius:9999px;padding:7px 13px;font-size:12.5px;color:#111827;background:#fff;font-family:inherit">
        <button class="sl-pill sl-g sl-circ" title="Next day" onclick="A.slDay(1)">${ICO.chevR}</button>
        <button class="sl-pill sl-blk" onclick="A.slPunchChooser()">+ Edit / Fix punch</button></div>
    </div>
    <div class="sl-twrap"><table class="sl-table" style="min-width:780px"><thead><tr>
      <th>Employee</th><th>Assigned Shift</th><th>Arrived</th><th>Left</th><th>Break</th><th>Status</th><th>Notes / Flag</th><th class="r">Clock Action</th></tr></thead><tbody>
      ${rows.map(r => { const l = r.log;
        return `<tr><td><div class="nm">${esc(r.employee.name)}</div><div class="sub">${esc(r.employee.role)}</div></td>
        <td class="tnum" style="color:#374151">${r.shift && r.shift.start ? `${r.shift.start} – ${r.shift.end}` : '—'}</td>
        <td class="tnum" style="font-weight:600">${l && l.clockIn ? l.clockIn + (l.minutesLate ? `<span style="color:#E03E1A;font-size:10px;font-weight:500"> +${l.minutesLate}m late</span>` : '') : '—'}</td>
        <td class="tnum" style="font-weight:600">${l && l.clockOut ? l.clockOut + (l.minutesEarly ? `<span style="color:#A16207;font-size:10px;font-weight:500"> ${l.minutesEarly}m early</span>` : '') : '—'}</td>
        <td class="tnum" style="color:#6B7280">${l && l.breakMin ? l.breakMin + 'm' : '—'}</td>
        <td>${slBadge(r.status)}${l && l.isManualEdit ? ' <span style="color:#9CA3AF;font-size:10px">✎</span>' : ''}</td>
        <td class="notes" title="${esc(l && l.note || '')}">${l && l.note ? esc(l.note) : 'On track'}</td>
        <td class="r" style="white-space:nowrap">
          ${(!l || !l.clockIn) && r.status !== 'On Leave' ? `<button class="sl-pill sl-b" onclick="A.slPunch('${r.employee.id}','in')">In</button>` : ''}
          ${l && l.clockIn && !l.clockOut ? `<button class="sl-pill sl-p" onclick="A.slPunch('${r.employee.id}','out')">Out</button>` : ''}
          ${l ? `<button class="sl-pill sl-xs" onclick="A.slFix('${l.id}')">Fix</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="8" style="color:#6B7280;padding:16px 0">No staff match.</td></tr>'}
    </tbody></table></div>
  </div>`;
}

/* ---------- VIEW 4: leave ---------- */
function slViewLeave() {
  const ids = new Set(slFiltered().map(e => e.id));
  const reqs = (ST.sl.leave || []).filter(l => ids.has(l.employeeId));
  const pending = reqs.filter(l => l.status === 'Pending').length;
  const appPaid = reqs.filter(l => l.status === 'Approved' && l.isPaid).reduce((t, l) => t + l.days, 0);
  const appUn = reqs.filter(l => l.status === 'Approved' && !l.isPaid).reduce((t, l) => t + l.days, 0);
  const emps = slFiltered().filter(e => e.status === 'active');
  const fd = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  return `
  <div class="sl-kpis s3">
    <div class="sl-bento sl-kpi"><div class="l">Pending requests</div><div class="v tnum" style="color:#6D4AFF">${pending}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Approved paid leave</div><div class="v tnum" style="color:#059669">${Math.round(appPaid * 10) / 10} days</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Approved unpaid / early</div><div class="v tnum" style="color:#E03E1A">${Math.round(appUn * 10) / 10} days</div></div>
  </div>
  <div class="sl-grid12">
    <div class="sl-bento sl-p5" style="grid-column:1/-1;display:grid;grid-template-columns:1fr;gap:20px" id="lvwrap">
      <div>
        <div class="sl-ch"><h2>Leave &amp; Early Exit Requests</h2><button class="sl-pill sl-blk" onclick="A.slNewLeave()">+ New request</button></div>
        <div style="display:flex;flex-direction:column;gap:12px">
          ${reqs.length ? reqs.map(l => { const e = slEmp(l.employeeId) || {};
            return `<div class="sl-lvitem"><div>
              <div class="tags"><span style="font-weight:600;font-size:14px;color:#0A0B0E">${esc(e.fullName || '')}</span>
                <span class="type">${l.leaveType}</span>
                <span class="${l.isPaid ? 'paid' : 'unpaid'}">${l.isPaid ? 'Paid' : 'Unpaid deduction'}</span></div>
              <div class="meta">${fd(l.fromDate)}${l.toDate !== l.fromDate ? ' → ' + fd(l.toDate) : ''} (${l.days} day${l.days !== 1 ? 's' : ''}) · ${esc(l.reason || '')}</div></div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
              ${l.status === 'Pending' ? `<button class="sl-pill sl-blk" onclick="A.slDecide('${l.id}','Approved')">Approve</button>
                <button class="sl-pill sl-wht" style="color:#DC2626" onclick="A.slDecide('${l.id}','Rejected')">Reject</button>`
                : `<span class="sl-badge sl-pay-${l.status}">${l.status}</span>`}</div></div>`; }).join('')
            : '<p style="font-size:13px;color:#6B7280;padding:24px 0;text-align:center">No leave requests for current filter.</p>'}
        </div>
      </div>
      <div>
        <h2 style="font-size:16px;font-weight:500;color:#0A0B0E;margin:0 0 14px">Paid Leave Balances</h2>
        <div style="display:flex;flex-direction:column;gap:12px">
          ${emps.map(e => { const remain = Math.max(0, e.paidLeaveAnnual - e.paidUsed);
            const pct = Math.min(100, Math.round((e.paidUsed || 0) / Math.max(1, e.paidLeaveAnnual) * 100));
            return `<div class="sl-lvbal"><div class="top"><b>${esc(e.fullName)}</b><span class="left tnum">${remain} left</span></div>
            <div class="bar"><i style="width:${pct}%"></i></div>
            <div class="sub"><span>Used: ${e.paidUsed || 0}/${e.paidLeaveAnnual} paid</span><span>Sick: ${e.sickUsed || 0}/${e.sickLeaveAnnual}</span></div></div>`; }).join('')}
        </div>
      </div>
    </div>
  </div>`;
}

/* ---------- VIEW 5: payroll ---------- */
function slViewPayroll() {
  const P = SLV.payroll;
  if (!P) return slBoot();
  const rows = P.rows.filter(r => (SLDEPT === 'All' || r.employee.dept === SLDEPT) && (!SLQ.trim() || (r.employee.name + r.employee.role).toLowerCase().includes(SLQ.trim().toLowerCase())));
  const tot = f => rows.reduce((t, r) => t + (r[f] || 0), 0);
  const totAdd = tot('otPay') + tot('bonusTotal') + tot('tipsTotal');
  const totDed = tot('penaltyTotal') + tot('advanceTotal') + tot('unpaidDed');
  const mons = slMonths();
  return `
  <div class="sl-kpis s4">
    <div class="sl-bento sl-kpi"><div class="l">Base salaries</div><div class="v sm tnum"><span style="color:#9CA3AF">৳</span>${slF(tot('basePay'))}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">OT + Bonuses + Tips</div><div class="v sm tnum" style="color:#059669">+৳${slF(totAdd)}</div></div>
    <div class="sl-bento sl-kpi"><div class="l">Penalties &amp; deductions</div><div class="v sm tnum" style="color:#E03E1A">−৳${slF(totDed)}</div></div>
    <div class="sl-grad sl-kpi"><div class="l" style="color:rgba(255,255,255,.8)">Total net payable</div><div class="v sm tnum" style="color:#fff;font-weight:600">৳${slF(tot('netPay'))}</div></div>
  </div>
  <div class="sl-bento sl-p5">
    <div class="sl-ch">
      <div><h2>Salary Sheet — ${slMonthLbl(P.period)}</h2>
      <p style="font-size:12px;color:#6B7280;margin:2px 0 0">Formula: Base + Overtime (${ST.sl.rules.overtimeMultiplier}x) + Bonus + Tips − Unpaid Leave − Penalties − Advances</p></div>
      <button class="sl-pill sl-blk" onclick="A.slBatchPay()">Mark all Paid</button>
    </div>
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
      <button class="sl-pill sl-g sl-circ" title="Previous month" onclick="A.slPeriod(1)">${ICO.chevL}</button>
      <div class="sl-weekpill">${slMonthLbl(P.period)}</div>
      <button class="sl-pill sl-g sl-circ" title="Next month" onclick="A.slPeriod(-1)">${ICO.chevR}</button>
      <span style="flex:1"></span>
      <button class="sl-pill sl-g" onclick="A.slCSV()">${ICO.down} Export CSV</button>
    </div>
    <div class="sl-twrap"><table class="sl-table" style="min-width:900px"><thead><tr>
      <th>Employee</th><th class="r">Base</th><th class="r">OT Pay</th><th class="r">Bonus</th><th class="r">Tips</th><th class="r">Penalties</th><th class="r">Adv/Unpaid</th><th class="r">Net Pay</th><th>Status</th><th class="r">Actions</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><div class="nm">${esc(r.employee.name)}</div><div class="sub">${esc(r.employee.role)} · ${r.employee.dept}</div></td>
      <td class="r tnum">${slF(r.basePay)}</td>
      <td class="r tnum" style="color:#374151">${r.otPay ? '+' + slF(r.otPay) : '—'}</td>
      <td class="r tnum pos">${r.bonusTotal ? '+' + slF(r.bonusTotal) : '—'}</td>
      <td class="r tnum pos">${r.tipsTotal ? '+' + slF(r.tipsTotal) : '—'}</td>
      <td class="r tnum neg">${r.penaltyTotal ? '−' + slF(r.penaltyTotal) : '—'}</td>
      <td class="r tnum neg">${(r.advanceTotal + r.unpaidDed) ? '−' + slF(r.advanceTotal + r.unpaidDed) : '—'}</td>
      <td class="r tnum" style="font-weight:700;color:#0A0B0E">৳${slF(r.netPay)}</td>
      <td>${slPayBadge(r.status)}</td>
      <td class="r" style="white-space:nowrap"><button class="sl-pill sl-lav" onclick="A.slAdjust('${r.id}')">Bonus / Penalty</button>
        <button class="sl-pill sl-xs" onclick="A.slPayslipById('${r.id}')">Payslip</button>
        ${r.status !== 'Paid' ? ` <button class="sl-pill sl-b" onclick="A.slPayOne('${r.id}')">Pay</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" style="color:#6B7280;padding:16px 0">No payroll rows.</td></tr>'}
    </tbody></table></div>
  </div>`;
}

/* ---------- VIEW 6: staff directory ---------- */
function slViewStaff() {
  const P = slPay() ? SLV.payroll : null;
  const list = slFiltered();
  const netOf = id => { if (!P) return null; const r = P.rows.find(x => x.employeeId === id); return r ? r.netPay : null; };
  const fd = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
  return `<div class="sl-dirgrid">${list.map(e => {
    const st = e.status === 'inactive' ? 'Off' : (e.attToday ? e.attToday.status : null);
    const net = netOf(e.id);
    return `<div class="sl-bento sl-p5 sl-emp" ${e.status === 'inactive' ? 'style="opacity:.6"' : ''}>
      <div class="hd"><div class="who"><div class="avaw">${slInit(e.fullName)}</div>
        <div><div class="nm">${esc(e.fullName)}</div><div class="rl">${esc(e.roleTitle)} · ${e.department}</div></div></div>
        ${slBadge(st)}</div>
      ${slPay() ? `<div class="tiles">
        <div class="tile"><div class="l">Monthly Base</div><div class="v tnum">৳${slF(e.baseRate)}</div></div>
        <div class="tile"><div class="l">Net Est.</div><div class="v pur tnum">${net != null ? '৳' + slF(net) : '—'}</div></div></div>` : ''}
      <div class="lines">
        <div class="row"><span>Joined</span><span>${fd(e.joinDate)}</span></div>
        <div class="row"><span>Paid Leave Left</span><span style="font-weight:500">${Math.max(0, e.paidLeaveAnnual - e.paidUsed)} days</span></div>
        <div class="row"><span>Phone</span><span>${esc(e.phone || '—')}</span></div></div>
      ${can('staff.edit', 'staff.pay') ? `<div class="acts">
        <button class="sl-pill sl-g" onclick="A.slAdjustFor('${e.id}')">Bonus / Penalty</button>
        <button class="sl-pill sl-blk" onclick="A.slPayslip('${e.id}')">View Payslip</button>
        <button class="sl-pill sl-wht" style="flex:0 0 auto;padding:9px 13px" onclick="A.slEditEmp('${e.id}')">✎</button></div>` : ''}
    </div>`; }).join('') || '<p style="font-size:13px;color:#6B7280">No staff match the current filter.</p>'}</div>`;
}

/* ---------- hub ---------- */
function slBoot() { return `<div style="display:grid;place-items:center;height:320px"><div class="spin"></div></div>`; }
function vStaffHub() {
  if (!ST || !ST.sl) return shell('Staff', ADMIN_TABS, `<div class="head"><h1>Staff</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const body = { dashboard: slViewDashboard, schedule: slViewSchedule, attendance: slViewAttendance, leave: slViewLeave, payroll: slViewPayroll, staff: slViewStaff }[VIEW.sub] || slViewDashboard;
  return shell('Staff', ADMIN_TABS, slChrome(body()), true);
}
window.vStaffHub = vStaffHub;

/* ---------- modals ---------- */
function slModal(html) { modal(html, 'sl'); }
const slModalHead = h => `<h3 style="font-size:17px;font-weight:600;letter-spacing:-.01em;margin:0 0 14px;color:#0A0B0E">${h}</h3>`;
const slField = (label, inner) => `<div class="sl-field"><label style="font-size:11px;text-transform:uppercase;letter-spacing:.05em">${label}</label>${inner}</div>`;
const slIn = (id, val, ph, type) => `<input id="${id}" type="${type || 'text'}" value="${val == null ? '' : esc(val)}" placeholder="${ph || ''}">`;
const slSel = (id, opts, sel) => `<select id="${id}">${opts.map(o => `<option value="${esc(o[0])}" ${o[0] === sel ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
const slActs = (cancel, okJs, okLbl, left) => `<div class="sl-macts">${left ? `<div class="left">${left}</div>` : ''}<button class="sl-pill sl-wht" onclick="A.close()">Cancel</button><button class="sl-pill sl-blk" onclick="${okJs}">${okLbl}</button></div>`;
const slPayslipHtml = rec => {
  const e = slEmp(rec.employeeId) || {};
  const add = [['Base salary', rec.basePay], ['Overtime' + (rec.otHours ? ` (${rec.otHours}h)` : ''), rec.otPay], ['Bonus', rec.bonusTotal], ['Tips', rec.tipsTotal]];
  const ded = [['Penalties', rec.penaltyTotal], ['Advance / loan', rec.advanceTotal], [`Unpaid absence (${rec.unpaidDays || 0}d)`, rec.unpaidDed]];
  return `<div class="payslip">
    <div class="ps-brand"><span class="ps-logo">ShiftLoop</span><small>${esc(ST.settings.name)}</small></div>
    <div class="ps-head">SALARY PAYSLIP</div>
    <div class="ps-meta"><div><span>Employee</span><b>${esc(e.fullName || '')}</b></div><div><span>Role</span><b>${esc(e.roleTitle || '')} · ${e.department || ''}</b></div>
      <div><span>Period</span><b>${slMonthLbl(rec.period)}</b></div><div><span>Status</span><b>${rec.status}${rec.paymentMethod ? ' · ' + rec.paymentMethod : ''}</b></div></div>
    <table class="ps-t"><thead><tr><th>Additions</th><th style="text-align:right">Amount</th></tr></thead><tbody>
      ${add.filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td style="text-align:right" class="tnum">৳${slF(r[1])}</td></tr>`).join('')}
      <tr class="ps-sub"><td>Gross additions</td><td style="text-align:right" class="tnum">৳${slF(rec.grossAdd)}</td></tr></tbody></table>
    <table class="ps-t"><thead><tr><th>Deductions</th><th style="text-align:right">Amount</th></tr></thead><tbody>
      ${ded.filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td style="text-align:right" class="tnum">৳${slF(r[1])}</td></tr>`).join('') || '<tr><td colspan="2" style="color:#9CA3AF">None</td></tr>'}
      <tr class="ps-sub"><td>Total deductions</td><td style="text-align:right" class="tnum">৳${slF(rec.grossDed)}</td></tr></tbody></table>
    <div class="ps-net"><span>NET PAYABLE AMOUNT</span><b class="tnum">৳${slF(rec.netPay)}</b></div>
    <div class="ps-foot">Generated by ShiftLoop · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>`;
};

/* ---------- actions ---------- */
Object.assign(window.A, {
  slGo(sub) { SL_MENU = null; location.hash = '#/admin/staff' + (sub === 'dashboard' ? '' : '/' + sub); },
  slMenu(id) { SL_MENU = SL_MENU === id ? null : id; render(); },
  slMenuClose() { if (SL_MENU && SL_MENU !== 'bell') { SL_MENU = null; render(); } },
  slDept(v) { SLDEPT = v; SL_MENU = null; render(); },
  slJumpMonth(mk) {
    SL_MENU = null;
    if (VIEW.sub === 'schedule') { SLW = slMon1(mk); slReload('schedule'); }
    else if (VIEW.sub === 'attendance') { SLD = `${mk}-01`; slReload('att'); }
    else if (VIEW.sub === 'payroll') { SLP = mk; slReload('payroll'); }
    else { SLDASH = mk; slReload('dash', 'payroll'); }
  },
  slSearch(q) { SLQ = q; render(); const el = sl$('.sl-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  slResetFilters() { SLQ = ''; SLDEPT = 'All'; render(); toast('Filters reset'); },
  slAcc(id) { SL_ACC[id] = !SL_ACC[id]; render(); },
  slBell() { SL_MENU = SL_MENU === 'bell' ? null : 'bell'; render(); },
  slMarkRead() { SL_SEEN = Date.now(); SL_MENU = null; render(); },

  slWeek(n) { SLW = slAddD(SLW, n * 7); slReload('schedule'); },
  slThisWeek() { SLW = slMonday(slToday()); slReload('schedule'); },
  slDay(n) { SLD = slAddD(SLD, n); slReload('att'); },
  slSetDate(d) { if (/^\d{4}-\d{2}-\d{2}$/.test(d || '')) { SLD = d; slReload('att'); } },
  slPeriod(back) { const ms = slMonths(); const i = ms.indexOf(SLP); const nx = ms[Math.min(11, i + back)]; if (nx && nx !== SLP) { SLP = nx; slReload('payroll'); } },

  async slPunch(eid, type) {
    try {
      const date = VIEW.sub === 'attendance' ? SLD : slToday();
      await api('/api/staff/attendance/punch', { method: 'POST', body: JSON.stringify({ employeeId: eid, date, type }) });
      await slReload('att', 'dash'); await refresh();
      const e = slEmp(eid);
      toast(`${e ? e.fullName : 'Staff'} clocked ${type === 'in' ? 'in' : 'out'} ✓`);
    } catch (e) { toast('⚠ ' + e.message); }
  },
  slPunchChooser() {
    const emps = slFiltered().filter(e => e.status === 'active');
    slModal(`${slModalHead('Log punch')}
      ${slField('Employee', slSel('slp-emp', emps.map(e => [e.id, e.fullName])))}
      ${slField('Action', `<div class="sl-chips"><button type="button" class="sl-chip c-evening on" id="slp-in" onclick="this.classList.add('on');document.getElementById('slp-out').classList.remove('on')">Clock in</button><button type="button" class="sl-chip c-off" id="slp-out" onclick="this.classList.add('on');document.getElementById('slp-in').classList.remove('on')">Clock out</button></div>`)}
      ${slActs(null, "A.slPunchGo()", 'Log →')}`);
  },
  async slPunchGo() { const type = sl$('#slp-out').classList.contains('on') ? 'out' : 'in', who = sl$('#slp-emp').value; closeModalFn(); await A.slPunch(who, type); },
  slFix(logId) {
    const row = (SLV.att || {}).rows && SLV.att.rows.find(r => r.log && r.log.id === logId);
    if (!row) return; const l = row.log;
    slModal(`${slModalHead('Edit / Fix attendance punch')}
      <p style="font-size:12px;color:#6B7280;margin:-6px 0 12px">${esc(row.employee.name)} · ${esc(row.employee.role)}</p>
      ${slField('Arrival (hh:mm)', slIn('sf-in', l.clockIn || '', '', 'time'))}
      ${slField('Departure (hh:mm)', slIn('sf-out', l.clockOut || '', '', 'time'))}
      ${slField('Break (min)', slIn('sf-br', l.breakMin, '0', 'number'))}
      ${slField('Status', slSel('sf-st', [['Present', 'Present'], ['Late', 'Late'], ['Early Leave', 'Early Leave'], ['Absent', 'Absent'], ['On Leave', 'On Leave']], l.status))}
      ${slField('Audit reason (required)', slIn('sf-note', '', 'e.g. Forgot to punch out'))}
      ${slActs(null, `A.slFixSave('${logId}')`, 'Save fix →')}`);
  },
  async slFixSave(id) {
    const note = sl$('#sf-note').value.trim();
    if (!note) return toast('⚠ Audit note is required');
    try {
      await api(`/api/staff/attendance/${id}`, { method: 'PATCH', body: JSON.stringify({ clockIn: sl$('#sf-in').value, clockOut: sl$('#sf-out').value, breakMin: +sl$('#sf-br').value || 0, status: sl$('#sf-st').value, note }) });
      closeModalFn(); await slReload('att', 'dash'); await refresh(); toast('Punch fixed ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },

  slEditShift(eid, date) {
    const emps = slFiltered().filter(e => e.status === 'active');
    const sel = eid || (emps[0] && emps[0].id); const d = date || SLD || slToday();
    const sh = ((SLV.schedule || {}).shifts || []).find(x => x.employeeId === sel && x.date === d) || {};
    slModal(`${slModalHead('Edit shift & custom time')}
      ${slField('Employee', `<select id="sse-emp" onchange="A.slEditShift(this.value,document.getElementById('sse-date').value)">${emps.map(e => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.fullName)}</option>`).join('')}</select>`)}
      ${slField('Day', `<input id="sse-date" type="date" value="${d}" onchange="A.slEditShift(document.getElementById('sse-emp').value,this.value)" style="border:1px solid var(--sborder);border-radius:12px;padding:10px 12px;font-size:13px;color:#0A0B0E;font-family:inherit;background:#fff">`)}
      ${slField('Quick presets', `<div class="sl-chips">${(ST.sl.presets || []).map(p => `<button type="button" class="sl-chip c-${p.token} ${sh.preset === p.id ? 'on' : ''}" data-p="${p.id}" onclick="A.slSetPreset('${p.id}')">${p.name}</button>`).join('')}</div>`)}
      ${slField('Custom time', `<div class="sl-times"><input id="sse-start" type="time" value="${sh.preset === 'off' ? '' : (sh.start || '09:00')}" oninput="A.slShiftPreview()"><input id="sse-end" type="time" value="${sh.preset === 'off' ? '' : (sh.end || '17:00')}" oninput="A.slShiftPreview()"><input id="sse-break" type="number" min="0" value="${sh.preset === 'off' ? 0 : (sh.breakMin || 0)}" class="brk" title="Break (min)" oninput="A.slShiftPreview()"></div>`)}
      ${slField('Shift label (optional)', slIn('sse-label', sh.label || '', 'e.g. Lunch Rush, Closing, Event'))}
      <div class="sl-live" id="sse-hrs"></div>
      ${slActs(null, 'A.slSaveShift()', 'Save shift →')}`);
    SLPSEL = sh.preset || '';
    A.slShiftPreview(true);
  },
  slSetPreset(pid) {
    const p = (ST.sl.presets || []).find(x => x.id === pid); if (!p) return;
    SLPSEL = pid;
    sl$('#sse-start').value = p.start || ''; sl$('#sse-end').value = p.end || ''; sl$('#sse-break').value = p.breakMin || 0;
    document.querySelectorAll('#modal-root .sl-chip').forEach(b => b.classList.toggle('on', b.dataset.p === pid));
    A.slShiftPreview(true);
  },
  slShiftPreview(keepSel) {
    const st = sl$('#sse-start').value, en = sl$('#sse-end').value, br = +sl$('#sse-break').value || 0;
    if (!keepSel) {
      SLPSEL = '';
      const match = (ST.sl.presets || []).find(p => p.id !== 'off' && p.start === st && p.end === en && (p.breakMin || 0) === br);
      document.querySelectorAll('#modal-root .sl-chip').forEach(b => b.classList.toggle('on', !!match && b.dataset.p === match.id));
      if (match) SLPSEL = match.id;
    }
    sl$('#sse-hrs').innerHTML = SLPSEL === 'off' && !st ? 'Off day — no shift times'
      : st && en ? `Net hours: <b>${slH(slCalcH(st, en, br))}</b>${en <= st ? ' · overnight shift (ends next day)' : ''}${SLPSEL && SLPSEL !== 'off' ? ` · saves as <b>${SLPSEL[0].toUpperCase() + SLPSEL.slice(1)}</b>` : ' · saves as <b>Custom</b>'}` : 'Pick start & end';
  },
  async slSaveShift() {
    const employeeId = sl$('#sse-emp').value, date = sl$('#sse-date').value;
    const st = sl$('#sse-start').value, en = sl$('#sse-end').value, br = +sl$('#sse-break').value || 0;
    let payload;
    if (SLPSEL === 'off' && !st) payload = { employeeId, date, preset: 'off' };
    else {
      const match = (ST.sl.presets || []).find(p => p.id !== 'off' && p.start === st && p.end === en && (p.breakMin || 0) === br);
      if (match) payload = { employeeId, date, preset: match.id };
      else {
        if (!st || !en) return toast('⚠ Start & end required (or pick Off)');
        payload = { employeeId, date, start: st, end: en, breakMin: br, label: sl$('#sse-label').value.trim() };
      }
    }
    try {
      await api('/api/staff/schedule/cell', { method: 'POST', body: JSON.stringify(payload) });
      SLPSEL = ''; closeModalFn(); await slReload('schedule'); await refresh(); toast('Shift saved ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  slPresetsModal() {
    const ps = (ST.sl.presets || []).filter(p => p.id !== 'off');
    slModal(`${slModalHead('Edit shift presets')}
      <p style="font-size:12px;color:#6B7280;margin:-6px 0 12px">Updates every preset shift across all weeks</p>
      ${ps.map(p => slField(`${p.name} · start / end / break`, `<div class="sl-times"><input id="sp-${p.id}-s" type="time" value="${p.start}"><input id="sp-${p.id}-e" type="time" value="${p.end}"><input id="sp-${p.id}-b" type="number" min="0" value="${p.breakMin}" class="brk"></div>`)).join('')}
      ${slActs('<button class="sl-pill sl-wht" onclick="A.slPresetReset()">Reset defaults</button>', 'A.slPresetsSave()', 'Save presets →')}`);
  },
  slPresetReset() { const def = { morning: ['08:00', '16:00', 0], evening: ['15:00', '23:00', 0], split: ['10:00', '20:00', 120] };
    Object.keys(def).forEach(id => { sl$(`#sp-${id}-s`).value = def[id][0]; sl$(`#sp-${id}-e`).value = def[id][1]; sl$(`#sp-${id}-b`).value = def[id][2]; }); toast('Defaults restored — press Save'); },
  async slPresetsSave() {
    const presets = ['morning', 'evening', 'split'].map(id => ({ id, start: sl$(`#sp-${id}-s`).value, end: sl$(`#sp-${id}-e`).value, breakMin: +sl$(`#sp-${id}-b`).value || 0 }));
    await api('/api/staff/presets', { method: 'PUT', body: JSON.stringify({ presets }) });
    closeModalFn(); await slReload('schedule'); await refresh(); toast('Presets updated ✓');
  },
  async slCopyWeek() {
    const prev = slAddD(SLW, -7);
    let src;
    try { src = await api(`/api/staff/schedule?week=${prev}`); } catch (e) { return toast('⚠ ' + e.message); }
    const n = (src.shifts || []).filter(s => s.preset !== 'off').length;
    if (!n) return toast(`⚠ No shifts in ${slRange(prev)} to copy`);
    confirmModal(`Copy <b>${n} shift${n > 1 ? 's' : ''}</b> from <b>${slRange(prev)}</b> into <b>${slRange(SLW)}</b>? Existing shifts that week are replaced.`, async () => {
      const r = await api('/api/staff/schedule/copy-week', { method: 'POST', body: JSON.stringify({ weekStart: SLW }) });
      await slReload('schedule'); await refresh(); toast(`Copied ${(r && r.copied) || n} shifts ✓`);
    }, 'Copy week');
  },

  slNewLeave() {
    const emps = slFiltered().filter(e => e.status === 'active');
    slModal(`${slModalHead('New leave / early exit request')}
      ${slField('Employee', slSel('slv-emp', emps.map(e => [e.id, e.fullName])))}
      ${slField('Type', slSel('slv-type', [['Paid Leave', 'Paid Leave'], ['Sick Leave', 'Sick Leave'], ['Early Leave', 'Early Leave'], ['Unpaid Leave', 'Unpaid Leave']], 'Paid Leave'))}
      ${slField('From', slIn('slv-from', slToday(), '', 'date'))}
      ${slField('Days (0.25 = partial early exit)', slIn('slv-days', '1', '', 'number'))}
      ${slField('Reason', slIn('slv-reason', '', 'Required'))}
      ${slActs(null, 'A.slLeaveSave()', 'Submit →')}`);
  },
  async slLeaveSave() {
    const body = { employeeId: sl$('#slv-emp').value, leaveType: sl$('#slv-type').value, fromDate: sl$('#slv-from').value, days: +sl$('#slv-days').value || 1, isPaid: ['Paid Leave', 'Sick Leave'].includes(sl$('#slv-type').value), reason: sl$('#slv-reason').value };
    if (!body.reason.trim()) return toast('⚠ Reason required');
    try { await api('/api/staff/leave', { method: 'POST', body: JSON.stringify(body) }); closeModalFn(); await refresh(); toast('Request submitted ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async slDecide(id, decision) {
    try { await api(`/api/staff/leave/${id}/decide`, { method: 'PATCH', body: JSON.stringify({ decision }) }); await refresh(); toast(decision === 'Approved' ? 'Approved ✓ — balances & payroll updated' : 'Rejected'); } catch (e) { toast('⚠ ' + e.message); }
  },

  slAdjust(pid) {
    const r = ((SLV.payroll || {}).rows || []).find(x => x.id === pid); if (!r) return;
    if (r.status === 'Paid') return toast('⚠ Already paid — payslip is locked');
    slModal(`${slModalHead(`Bonus / penalty · ${esc(r.employee.name)}`)}
      <p style="font-size:12px;color:#6B7280;margin:-6px 0 12px">${slMonthLbl(r.period)} · base ৳${slF(r.basePay)} · current net ৳${slF(r.netPay)} · unpaid absence ${r.unpaidDays || 0}d (−৳${slF(r.unpaidDed)}) auto from approved unpaid leave</p>
      ${slField('Overtime hours', slIn('sa-ot', r.otHours || 0, '', 'number'))}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${slField('Bonus (৳)', slIn('sa-bonus', '', '0', 'number'))}
        ${slField('Tips (৳)', slIn('sa-tips', '', '0', 'number'))}
        ${slField('Penalty deduction (৳)', slIn('sa-pen', '', '0', 'number'))}
        ${slField('Advance / loan (৳)', slIn('sa-adv', '', '0', 'number'))}</div>
      ${slField('Reason note (required)', slIn('sa-note', '', 'e.g. Eid bonus, 2 days absent, salary advance'))}
      ${slActs(null, `A.slAdjustSave('${pid}')`, 'Apply →')}`);
  },
  async slAdjustSave(pid) {
    const r = ((SLV.payroll || {}).rows || []).find(x => x.id === pid);
    const note = sl$('#sa-note').value.trim();
    if (!note) return toast('⚠ Reason note required');
    const jobs = [];
    const add = (category, amount) => { if (amount > 0) jobs.push(api(`/api/staff/payroll/${pid}/adjustment`, { method: 'POST', body: JSON.stringify({ category, amount, note }) })); };
    add('bonus', +sl$('#sa-bonus').value || 0); add('tip', +sl$('#sa-tips').value || 0); add('penalty', +sl$('#sa-pen').value || 0); add('advance', +sl$('#sa-adv').value || 0);
    if ((+sl$('#sa-ot').value || 0) !== (r.otHours || 0)) jobs.push(api(`/api/staff/payroll/${pid}/adjustment`, { method: 'POST', body: JSON.stringify({ category: 'bonus', amount: 0, otHours: +sl$('#sa-ot').value || 0, note }) }));
    if (!jobs.length) return toast('Nothing changed');
    try { await Promise.all(jobs); closeModalFn(); await slReload('payroll', 'dash'); await refresh(); toast('Payroll updated ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  slAdjustFor(eid) { const r = ((SLV.payroll || {}).rows || []).find(x => x.employeeId === eid); if (!r) return toast('⚠ Open Payroll for this month first'); A.slAdjust(r.id); },
  async slPayOne(pid) {
    confirmModal('Mark this payslip as Paid? It becomes locked from further edits.', async () => {
      await api(`/api/staff/payroll/${pid}/pay`, { method: 'POST', body: JSON.stringify({ method: 'cash' }) });
      await slReload('payroll', 'dash'); await refresh(); toast('Marked paid ✓');
    }, 'Mark paid');
  },
  slBatchPay() {
    const P = SLV.payroll; if (!P) return;
    const n = P.rows.filter(r => r.status !== 'Paid').length;
    if (!n) return toast('All payslips already paid');
    confirmModal(`Mark all ${n} unpaid payslip${n > 1 ? 's' : ''} for ${slMonthLbl(P.period)} as Paid?`, async () => {
      await api('/api/staff/payroll/batch-pay', { method: 'POST', body: JSON.stringify({ period: P.period, method: 'cash' }) });
      await slReload('payroll', 'dash'); await refresh(); toast(`${n} payslips paid ✓`);
    }, 'Batch pay');
  },
  slPayslipById(pid) { const r = ((SLV.payroll || {}).rows || []).find(x => x.id === pid); if (r) A.slShowPayslip(r); },
  slPayslip(eid) { const r = ((SLV.payroll || {}).rows || []).find(x => x.employeeId === eid); if (!r) return toast('⚠ Open Payroll for this month first'); A.slShowPayslip(r); },
  slShowPayslip(r) {
    slModal(`${slModalHead(`Payslip · ${esc(r.employee.name)}`)}
      <div id="sl-ps">${slPayslipHtml(r)}</div>
      ${slActs(r.status !== 'Paid' ? `<button class="sl-pill sl-wht" onclick="A.slPayOne('${r.id}')">Mark as Paid</button>` : '', 'A.slPrintPayslip()', 'Print →')}`);
  },
  slPrintPayslip() { document.getElementById('print-root').innerHTML = document.getElementById('sl-ps').innerHTML; window.print(); },
  slCSV() {
    let rows;
    if (VIEW.sub === 'payroll' && SLV.payroll) rows = [['Name', 'Role', 'Department', 'Base', 'OvertimePay', 'Bonus', 'Tips', 'Penalty', 'Advance', 'UnpaidDed', 'NetPay', 'PayrollStatus'],
      ...SLV.payroll.rows.map(r => [r.employee.name, r.employee.role, r.employee.dept, r.basePay, r.otPay, r.bonusTotal, r.tipsTotal, r.penaltyTotal, r.advanceTotal, r.unpaidDed, r.netPay, r.status])];
    else if (VIEW.sub === 'attendance' && SLV.att) rows = [['Name', 'Role', 'Department', 'Shift', 'Arrived', 'Left', 'Break', 'Status'],
      ...SLV.att.rows.map(r => [r.employee.name, r.employee.role, r.employee.dept, r.shift && r.shift.start ? `${r.shift.start}-${r.shift.end}` : '', r.log ? r.log.clockIn || '' : '', r.log ? r.log.clockOut || '' : '', r.log ? r.log.breakMin || 0 : '', r.status])];
    else return toast('⚠ Nothing to export here');
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `shiftloop-${VIEW.sub}-${VIEW.sub === 'payroll' ? SLP : SLD}.csv`; a.click();
    toast('CSV downloaded ✓');
  },

  slRules() {
    const R = ST.sl.rules;
    slModal(`${slModalHead('Attendance & payroll rules')}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${slField('Grace minutes (late after)', slIn('sr-grace', R.graceMinutes, '', 'number'))}
        ${slField('Weekly hours cap', slIn('sr-cap', R.weeklyHoursCap, '', 'number'))}
        ${slField('Late penalty (৳)', slIn('sr-late', R.latePenaltyAmount, '', 'number'))}
        ${slField('Early-leave penalty (৳)', slIn('sr-early', R.earlyPenaltyAmount, '', 'number'))}
        ${slField('Overtime multiplier', slIn('sr-ot', R.overtimeMultiplier, '', 'number'))}
        ${slField('Absence deduction multiplier', slIn('sr-abs', R.absenceDeductionMultiplier, '', 'number'))}</div>
      ${slActs(null, 'A.slRulesSave()', 'Save rules →')}`);
  },
  async slRulesSave() {
    const body = { graceMinutes: +sl$('#sr-grace').value || 0, weeklyHoursCap: +sl$('#sr-cap').value || 48, latePenaltyAmount: +sl$('#sr-late').value || 0,
      earlyPenaltyAmount: +sl$('#sr-early').value || 0, overtimeMultiplier: +sl$('#sr-ot').value || 1.5, absenceDeductionMultiplier: +sl$('#sr-abs').value || 1 };
    await api('/api/staff/rules', { method: 'PUT', body: JSON.stringify(body) });
    closeModalFn(); await refresh(); toast('Rules saved ✓');
  },

  slEditEmp(id) {
    const e = id ? slEmp(id) : null;
    slModal(`${slModalHead(`${e ? 'Edit' : 'Add'} staff`)}
      ${slField('Full name', slIn('se-name', e ? e.fullName : '', 'e.g. Karim Hossain'))}
      ${slField('Call name — shown in POS waiter suggestions', slIn('se-call', e ? (e.callName || '') : '', 'Short name, e.g. Karim'))}
      ${slField('Role', slIn('se-role', e ? e.roleTitle : '', 'Waiter / Chef / Cashier'))}
      ${slField('Department', slSel('se-dept', [['Kitchen', 'Kitchen (BOH)'], ['Service', 'Service (FOH)'], ['Delivery', 'Delivery']], e ? e.department : 'Service'))}
      ${slPay() ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        ${slField('Monthly base salary (৳)', slIn('se-base', e ? e.baseRate : '', '12000', 'number'))}
        ${slField('Hourly OT rate (৳/h)', slIn('se-hourly', e ? e.hourlyRate : '', '58', 'number'))}</div>` : ''}
      ${slField('Phone', slIn('se-phone', e ? e.phone : '', '01XXX-XXXXXX'))}
      ${e ? '' : slField('Joining date', slIn('se-join', slToday(), '', 'date'))}
      ${slActs(e ? `<button class="sl-pill sl-wht" style="color:#DC2626" onclick="A.slToggleEmp('${e.id}')">${e.status === 'inactive' ? 'Activate' : 'Set Inactive'}</button>` : '', `A.slSaveEmp('${e ? e.id : ''}')`, `${e ? 'Save' : 'Add'} →`)}`);
    if (e && !can('staff.edit')) document.querySelectorAll('#modal-root .sheet input, #modal-root .sheet select').forEach(x => { x.disabled = !['se-base', 'se-hourly'].includes(x.id); }); // may change the salary only
  },
  async slSaveEmp(id) {
    const body = { fullName: sl$('#se-name').value, callName: sl$('#se-call') ? sl$('#se-call').value : '', roleTitle: sl$('#se-role').value, department: sl$('#se-dept').value, phone: sl$('#se-phone').value };
    if (slPay()) Object.assign(body, { baseRate: +sl$('#se-base').value || 0, hourlyRate: +sl$('#se-hourly').value || 0 });
    if (!body.fullName.trim()) return toast('⚠ Name required');
    if (slPay() && body.hourlyRate <= 0) body.hourlyRate = Math.max(30, Math.round(body.baseRate / 208));
    if (!id) body.paidLeaveAnnual = 12;
    try {
      await api(id ? `/api/staff/employees/${id}` : '/api/staff/employees', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      closeModalFn(); await refresh(); toast(id ? 'Staff updated ✓' : 'Staff added ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },
  slToggleEmp(id) {
    const e = slEmp(id); const toInactive = e.status !== 'inactive';
    confirmModal(toInactive ? `Set ${e.fullName} inactive? History (attendance, shifts, payslips) stays intact — they just disappear from active rosters.` : `Reactivate ${e.fullName}?`, async () => {
      await api(`/api/staff/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ status: toInactive ? 'inactive' : 'active' }) });
      closeModalFn(); await refresh(); toast(toInactive ? 'Deactivated' : 'Reactivated ✓');
    }, toInactive ? 'Deactivate' : 'Activate');
  },
});
