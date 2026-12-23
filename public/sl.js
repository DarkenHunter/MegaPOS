/* ============ ShiftLoop staff module (Admin → Staff) ============ */
let SL = { dash: null, schedule: null, att: null, payroll: null };
let SLW = null, SLD = null, SLP = null, SLDASH = null, SLDEPT = 'All', SLQ = '', SLPOP = null;

/* ---------- helpers ---------- */
const SL_MONEY = n => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const SL_TN = 'style="font-variant-numeric:tabular-nums"';
const slMon = d => { const x = new Date(d + 'T12:00:00Z'); const dow = (x.getUTCDay() + 6) % 7; return new Date(x.getTime() - dow * 86400000).toISOString().slice(0, 10); };
const slAddDays = (d, n) => new Date(new Date(d + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const slMonday = d => { const x = new Date(d + 'T12:00:00Z'); const dow = (x.getUTCDay() + 6) % 7; return new Date(x.getTime() - dow * 86400000).toISOString().slice(0, 10); };
const slRangeLbl = w => { const a = new Date(w + 'T12:00:00Z'), b = new Date(slAddDays(w, 6) + 'T12:00:00Z');
  return a.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' }) + ' – ' + b.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }); };
const slHours = coreHours => coreHours;
function slSpline(vals, w, h, stroke, fill) {
  if (!vals.length) return '';
  const mx = Math.max(...vals, 1), mn = Math.min(...vals, 0);
  const px = i => 6 + i * (w - 12) / Math.max(1, vals.length - 1);
  const py = v => h - 8 - (v - mn) / (mx - mn || 1) * (h - 20);
  const pts = vals.map((v, i) => [px(i), py(v)]);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const area = fill ? `<path d="${d} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z" fill="${fill}"/>` : '';
  const dots = pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="2.6" fill="${stroke}"/>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:${h}px;display:block">${area}<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linecap="round"/>${dots}</svg>`;
}
function slGauge(onTime, mid, off) {
  const total = Math.max(1, onTime + mid + off), C = 2 * Math.PI * 52;
  const seg = (frac, color, off0) => `<circle cx="70" cy="70" r="52" fill="none" stroke="${color}" stroke-width="14"
    stroke-dasharray="${(frac * C).toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-off0 * C).toFixed(1)}" transform="rotate(-90 70 70)"/>`;
  return `<svg viewBox="0 0 140 140" style="width:132px;height:132px">
    <circle cx="70" cy="70" r="52" fill="none" stroke="#eef0f4" stroke-width="14"/>
    ${seg(onTime / total, '#f04422', 0)}${seg(mid / total, '#f7c631', onTime / total)}${seg(off / total, '#6d4aff', (onTime + mid) / total)}
    <text x="70" y="66" text-anchor="middle" font-size="26" font-weight="600" fill="#0a0b0e" style="font-variant-numeric:tabular-nums">${onTime}</text>
    <text x="70" y="86" text-anchor="middle" font-size="10" fill="#6b7280">of ${total} staff</text></svg>`;
}
const SL_BADGE = {
  Present: 'background:#ecfdf5;color:#059669', Late: 'background:#fff1ed;color:#e03e1a',
  'Early Leave': 'background:#fef9c3;color:#a16207', Absent: 'background:#fee2e2;color:#dc2626',
  'On Leave': 'background:#ede9fe;color:#5b38f5', Off: 'background:#f3f4f6;color:#9ca3af', '—': 'background:#f3f4f6;color:#9ca3af' };
const slBadge = st => `<span class="sl-badge" style="${SL_BADGE[st] || SL_BADGE['—']}">${st || '—'}</span>`;
const SL_PILL = { morning: 'background:#ede9fe;color:#5530f0', evening: 'background:#0a0b0e;color:#fff',
  split: 'background:#fef3c7;color:#92400e', off: 'background:#f3f4f6;color:#9ca3af', custom: 'background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd' };
const slShiftPill = sh => { if (!sh || sh.preset === 'off') return `<span class="sl-shiftpill" style="${SL_PILL.off}">Off</span>`;
  if (!sh) return `<span class="sl-shiftpill" style="background:#f3f4f6;color:#9ca3af">—</span>`;
  const cls = sh.preset || 'custom';
  return `<span class="sl-shiftpill" style="${SL_PILL[cls]}">${sh.label ? esc(sh.label) : (sh.preset ? (sh.preset[0].toUpperCase() + sh.preset.slice(1)) : 'Custom')}<i>${sh.start}–${sh.end}</i></span>`; };
const slPayBadge = st => `<span class="sl-badge" style="background:${st === 'Paid' ? '#ecfdf5;color:#059669' : st === 'Approved' ? '#ede9fe;color:#5b38f5' : '#f3f4f6;color:#4b5563'}">${st}</span>`;
const slEmpInitials = n => n.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
const slAgo = ts => { const m = Math.max(1, Math.round((Date.now() - ts) / 60000)); return m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago'; };
function slCalcH(startHHMM, endHHMM, breakMin = 0) {
  if (!startHHMM || !endHHMM) return 0;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let mins = (eh * 60 + em) - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60;
  return Math.max(0, Math.round(((mins - breakMin) / 60) * 100) / 100);
}
function slMonthsBack(n) { const out = []; const now = new Date();
  for (let i = 0; i < n; i++) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); } return out; }
function slMonthLbl(mk) { const [y, m] = mk.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }); }
const slEmp = id => (ST.sl.employees || []).find(e => e.id === id);
const slFilt = list => list.filter(e => (SLDEPT === 'All' || e.department === SLDEPT) &&
  (!SLQ.trim() || (e.fullName + ' ' + e.roleTitle).toLowerCase().includes(SLQ.trim().toLowerCase())));

async function loadSL() {
  if (!ST || !ST.sl) return;
  const today = new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10);
  if (!SLP) SLP = today.slice(0, 7);
  if (!SLDASH) SLDASH = today.slice(0, 7);
  if (!SLW) SLW = slMonday(today);
  if (!SLD) SLD = today;
  try {
    if (VIEW.sub === 'dashboard') SL.dash = await api(`/api/staff/dashboard?period=${SLDASH}`);
    if (VIEW.sub === 'schedule') SL.schedule = await api(`/api/staff/schedule?week=${SLW}`);
    if (VIEW.sub === 'attendance') SL.att = await api(`/api/staff/attendance?date=${SLD}`);
    if (VIEW.sub === 'payroll' || VIEW.sub === 'dashboard' || VIEW.sub === 'directory')
      SL.payroll = await api(`/api/staff/payroll?period=${SLP}`);
  } catch (e) { console.warn('SL load', e.message); }
}

/* ---------- shared chrome ---------- */
const SL_TABS = [['dashboard', 'Dashboard'], ['schedule', 'Schedule'], ['attendance', 'Attendance'], ['leave', 'Leave'], ['payroll', 'Payroll'], ['directory', 'Staff']];
const SL_CTA = { dashboard: ['New payout', 'A.slGo("payroll")'], schedule: ['Add shift', 'A.slEditShift()'], attendance: ['Log punch', 'A.slLogPunch()'], leave: ['Add leave', 'A.slNewLeave()'], payroll: ['Batch pay', 'A.slBatchPay()'], directory: ['Add staff', 'A.slEditEmp()'] };
function slHeader(title, sub) {
  const [cta, fn] = SL_CTA[VIEW.sub] || SL_CTA.dashboard;
  return `
  <div class="head"><h1 style="font-size:30px;letter-spacing:-1px">${title}</h1><span class="sub">${sub}</span>
    <div style="margin-left:auto;display:flex;gap:8px;align-items:center">
      <button class="sl-circ" title="Attendance & payroll rules" onclick="A.slRules()"><svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/></svg></button>
      <button class="sl-circ" title="Recent activity" onclick="A.slBell()"><svg class="i" viewBox="0 0 24 24"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>${(ST.sl.leave || []).some(l => l.status === 'Pending') ? '<b class="sl-dot"></b>' : ''}</button>
      <button class="btn" style="background:#0a0b0e" onclick="${fn}">${cta}</button></div></div>
  <div class="sl-tabs">${SL_TABS.map(([id, l]) => `<button class="${VIEW.sub === id ? 'on' : ''}" onclick="A.slGo('${id}')">${l}</button>`).join('')}</div>
  <div class="sl-toolbar"><div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap">
    <select class="sl-sel" onchange="A.slDept(this.value)">${['All', 'Kitchen', 'Service', 'Delivery'].map(d => `<option ${SLDEPT === d ? 'selected' : ''}>${d === 'All' ? 'All teams' : d}</option>`).join('')}</select>
    <select class="sl-sel" onchange="A.slMonth(this.value)">${slMonthsBack(12).map(mk => `<option value="${mk}" ${(VIEW.sub === 'schedule' ? SLW.slice(0, 7) : VIEW.sub === 'attendance' ? SLD.slice(0, 7) : SLP || SLDASH) === mk ? 'selected' : ''}>${slMonthLbl(mk)}</option>`).join('')}</select>
    ${VIEW.sub === 'payroll' || VIEW.sub === 'attendance' ? `<button class="sl-pillbtn" onclick="A.slCSV()">⬇ Export CSV</button>` : ''}
  </div>
  <div style="display:flex;gap:7px;align-items:center">
    <div class="sl-searchbox"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input class="sl-search" placeholder="Search staff or role…" value="${esc(SLQ)}" oninput="A.slSearch(this.value)"></div>
    <button class="sl-circ" title="Reset filters" onclick="A.slReset()"><svg class="i" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.6-6.3M21 3v6h-6"/></svg></button></div></div>`;
}
function slShell(body) { return shell('Staff', ADMIN_TABS, `<div class="slwrap">${slHeader(...slTitle())}${body}</div>`, true); }
function slTitle() {
  const T = {
    dashboard: ['Good day, Admin!', 'Team, attendance & payroll at a glance'],
    schedule: ['Weekly schedule', `${slRangeLbl(SLW)} · shifts, presets & labor cost`],
    attendance: ['Attendance', new Date(SLD + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' })],
    leave: ['Leave & early exits', 'Approve requests, track paid & sick balances'],
    payroll: ['Payroll & payouts', `${slMonthLbl(SLP)} · salary sheet, bonuses & deductions`],
    directory: ['Staff directory', `${(ST.sl.employees || []).filter(e => e.status === 'active').length} active staff · profiles & balances`] };
  return T[VIEW.sub] || T.dashboard;
}

/* ---------- dashboard ---------- */
function slDash() {
  const D = SL.dash;
  if (!D) return `<div class="boot" style="height:340px"><div class="spin"></div></div>`;
  const pending = (ST.sl.leave || []).filter(l => l.status === 'Pending');
  const prevNet = D.trend[D.trend.length - 2] || 0, curNet = D.trend[D.trend.length - 1] || 0;
  const upPct = prevNet ? Math.round((curNet - prevNet) / prevNet * 100) : 0;
  const prevBonus = D.trendBonus[D.trendBonus.length - 2] || 0, curBonus = D.trendBonus[D.trendBonus.length - 1] || 0;
  const bPct = prevBonus ? Math.round((curBonus - prevBonus) / prevBonus * 100) : 0;
  const bar = (lbl, val, mx, cls) => `<div class="sl-planbar"><div class="l"><span>${lbl}</span><span ${SL_TN}>${SL_MONEY(val)}</span></div><div class="tr ${cls}"><i style="width:${Math.max(2, mx ? val / mx * 100 : 2)}%"></i></div></div>`;
  const punches = D.punches.filter(p => SLDEPT === 'All' || p.dept === SLDEPT);
  return `
  <div class="sl-bento">
    <div class="sl-team card">
      <div class="ch"><span>My team</span><button class="mini b" onclick="A.slEditEmp()">+ Add staff</button></div>
      <div class="sl-stack"><div class="sl-strip"></div><div class="sl-rostercard">
        <div class="rc-name">${esc(ST.settings.name)}</div>
        <div class="rc-sub">${slMonthLbl(D.period)} · Payroll period</div>
        <div class="rc-nums"><div><b ${SL_TN}>${D.activeCount}</b><span>Active staff</span></div><div><b ${SL_TN}>${D.clockedIn}</b><span>Clocked in</span></div></div>
      </div></div>
      <div class="sl-netrow"><span>Net payroll · ${slMonthLbl(D.period)}</span><b ${SL_TN}><i>৳</i>${D.netPayroll.toLocaleString('en-IN')}</b></div>
      <div class="sl-acc"><button onclick="A.slAcc(this,'pb')">▸ Payroll breakdown</button><div class="sl-accbody">
        ${bar('Base salaries', D.base, D.base, 'blk')}${bar('Bonuses, OT & tips', D.bonusOT, D.base, 'pur')}${bar('Penalties & deductions', D.deductions, D.base, 'hat')}</div>
        <button onclick="A.slAcc(this,'dp')">▸ Departments</button><div class="sl-accbody">
        ${D.depts.map(d => bar(`${d.dept} (${d.n})`, d.base, Math.max(...D.depts.map(x => x.base), 1), 'pur')).join('')}</div></div>
      <div class="sl-teamfoot"><span>${pending.length} pending leave request${pending.length === 1 ? '' : 's'}</span><button class="mini b" onclick="A.slGo('leave')">Review →</button></div>
    </div>
    <div class="sl-right">
      <div class="sl-row2">
        <div class="card sl-plan">
          <div class="ch"><span>Payroll plan</span><button class="mini b" onclick="A.slGo('payroll')">View details ›</button></div>
          <div class="sl-well"><div class="big" ${SL_TN}><i>৳</i>${D.netPayroll.toLocaleString('en-IN')}<small>net payable · ${slMonthLbl(D.period)}</small></div>
          ${bar('Base pay', D.base, D.base, 'blk')}${bar('Bonus & OT', D.bonusOT, D.base, 'pur')}${bar('Deductions', D.deductions, D.base, 'hat')}</div>
        </div>
        <div class="card sl-attd">
          <div class="ch"><span>Attendance today</span></div>
          <div style="display:grid;place-items:center">${slGauge(D.att.onTime, D.att.late + D.att.early, D.att.off)}</div>
          <div class="sl-dots"><span><b style="background:#f04422"></b>On-time ${D.att.onTime}</span><span><b style="background:#f7c631"></b>Late/Early ${D.att.late + D.att.early}</span><span><b style="background:#6d4aff"></b>Leave/Off ${D.att.off}</span></div>
        </div>
      </div>
      <div class="sl-row2">
        <div class="card sl-trend">
          <div class="ch"><span>Base & OT payout</span><span class="sl-trendpill" style="background:#ecfdf5;color:#059669">${upPct >= 0 ? '↑' : '↓'} ${Math.abs(upPct)}%</span></div>
          <div class="big" ${SL_TN}><i>৳</i>${curNet.toLocaleString('en-IN')}<small>net this month</small></div>
          ${slSpline(D.trend, 320, 92, '#6d4aff', 'rgba(109,74,255,.09)')}
        </div>
        <div class="card sl-grad">
          <div class="ch" style="color:#fff"><span>Bonuses & tips</span><span class="sl-trendpill" style="background:rgba(255,255,255,.2);color:#fff">${bPct >= 0 ? '↑' : '↓'} ${Math.abs(bPct)}%</span></div>
          <div class="big" style="color:#fff" ${SL_TN}><i>৳</i>${curBonus.toLocaleString('en-IN')}<small style="color:rgba(255,255,255,.75)">this month</small></div>
          ${slSpline(D.trendBonus, 320, 92, '#ffffff')}
        </div>
      </div>
      <div class="card sl-today">
        <div class="ch"><span>Today's arrival & departure</span><span class="sub">${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' })}</span></div>
        <div class="sl-scroll"><table class="sl-table"><thead><tr><th>Employee</th><th>Dept</th><th>Arrived</th><th>Left</th><th>Status</th><th></th></tr></thead><tbody>
        ${punches.map(p => `<tr><td><b>${esc(p.name)}</b><small>${esc(p.role)}</small></td><td>${p.dept}</td>
          <td ${SL_TN}>${p.in || '—'}</td><td ${SL_TN}>${p.out || '—'}</td><td>${slBadge(p.status)}</td>
          <td style="white-space:nowrap">${!p.in ? `<button class="mini" onclick="A.slPunch('${p.id}','in')">Clock In</button>` : !p.out ? `<button class="mini b" onclick="A.slPunch('${p.id}','out')">Clock Out</button>` : `<button class="mini b" onclick="A.slPayslip('${p.id}')">Payslip</button>`}</td></tr>`).join('')}
        </tbody></table></div>
      </div>
    </div>
  </div>`;
}

/* ---------- schedule ---------- */
function slSchedule() {
  const S = SL.schedule;
  if (!S) return `<div class="boot" style="height:340px"><div class="spin"></div></div>`;
  const emps = slFilt((ST.sl.employees || []).filter(e => e.status === 'active'));
  const DN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hoursBy = {}; S.shifts.forEach(x => hoursBy[x.employeeId] = (hoursBy[x.employeeId] || 0) + (x.hours || 0));
  const totalH = Object.values(hoursBy).reduce((t, h) => t + h, 0);
  const cost = S.shifts.reduce((t, x) => { const e = slEmp(x.employeeId); return t + (x.hours || 0) * (e ? e.hourlyRate : 0); }, 0);
  const cap = ST.sl.rules.weeklyHoursCap;
  const presets = ST.sl.presets.filter(p => p.id !== 'off');
  const cells = e => S.days.map(d => { const sh = S.shifts.find(x => x.employeeId === e.id && x.date === d);
    return `<td><button class="sl-cell" onclick="A.slEditShift('${e.id}','${d}')">${slShiftPill(sh)}</button></td>`; }).join('');
  return `
  <div class="sl-kpis">
    <div class="card sl-kpi"><span>Scheduled hours</span><b ${SL_TN}>${Math.round(totalH * 10) / 10}h</b></div>
    <div class="card sl-kpi"><span>Estimated labor cost</span><b ${SL_TN}><i>৳</i>${Math.round(cost).toLocaleString('en-IN')}</b></div>
    <div class="card sl-kpi sl-grad" style="min-height:0"><span style="color:rgba(255,255,255,.8)">Roster week</span><b style="color:#fff;font-size:14px">${slRangeLbl(SLW)}</b><button class="mini" style="background:#fff;color:#5a36f5;border:0;margin-top:6px" onclick="A.slCopyWeek()">Copy last week</button></div>
  </div>
  <div class="sl-navrow"><button class="sl-pillbtn" onclick="A.slWeek(-1)">‹ Prev</button>
    <span class="sl-weekpill">${slRangeLbl(SLW)}</span>
    <button class="sl-pillbtn" onclick="A.slWeek(1)">Next ›</button>
    <button class="sl-pillbtn" onclick="A.slThisWeek()">This week</button>
    <button class="sl-pillbtn" onclick="A.slPresets()">Edit presets</button>
    <span class="sl-legend">${presets.map(p => `<span class="sl-shiftpill" style="${SL_PILL[p.id]}">${p.name}<i>${p.start}–${p.end}</i></span>`).join('')}<span class="sl-shiftpill" style="${SL_PILL.off}">Off</span></span></div>
  <div class="card" style="padding:10px;overflow-x:auto"><table class="sl-grid"><thead><tr><th style="min-width:150px">Employee</th>${S.days.map((d, i) => `<th>${DN[i]}<small>${new Date(d + 'T12:00:00Z').getDate()}</small></th>`).join('')}<th>Hours</th></tr></thead>
  <tbody>${emps.map(e => { const h = hoursBy[e.id] || 0;
    return `<tr><td><b>${esc(e.fullName)}</b><small>${esc(e.roleTitle)} · ${e.department}</small></td>${cells(e)}
    <td class="sl-hours ${h > cap ? 'over' : ''}" ${SL_TN}>${Math.round(h * 10) / 10}h ${h > cap ? '⚠' : ''}</td></tr>`; }).join('') || '<tr><td colspan="9" class="muted" style="padding:16px">No staff match.</td></tr>'}</tbody></table></div>`;
}

/* ---------- attendance ---------- */
function slAttendance() {
  const A2 = SL.att;
  if (!A2) return `<div class="boot" style="height:340px"><div class="spin"></div></div>`;
  const c = A2.counts;
  const rows = A2.rows.filter(r => (SLDEPT === 'All' || r.employee.dept === SLDEPT) && (!SLQ.trim() || (r.employee.name + r.employee.role).toLowerCase().includes(SLQ.trim().toLowerCase())));
  return `
  <div class="sl-kpis">
    <div class="card sl-kpi"><span>On-time</span><b style="color:#059669" ${SL_TN}>${c.Present || 0}</b></div>
    <div class="card sl-kpi"><span>Late arrivals</span><b style="color:#e03e1a" ${SL_TN}>${c.Late || 0}</b></div>
    <div class="card sl-kpi"><span>Early exits</span><b style="color:#a16207" ${SL_TN}>${c['Early Leave'] || 0}</b></div>
    <div class="card sl-kpi"><span>Unexcused absent</span><b style="color:#dc2626" ${SL_TN}>${c.Absent || 0}</b></div>
  </div>
  <div class="sl-navrow"><button class="sl-pillbtn" onclick="A.slDay(-1)">‹</button>
    <span class="sl-weekpill">${new Date(A2.date + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' })}</span>
    <button class="sl-pillbtn" onclick="A.slDay(1)">›</button><button class="sl-pillbtn" onclick="A.slToday()">Today</button></div>
  <div class="card" style="padding:6px 10px;overflow-x:auto"><table class="sl-table"><thead><tr><th>Employee</th><th>Assigned shift</th><th>Arrived</th><th>Left</th><th>Break</th><th>Status</th><th>Notes</th><th style="width:170px">Actions</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td><b>${esc(r.employee.name)}</b><small>${esc(r.employee.role)} · ${r.employee.dept}</small></td>
    <td>${slShiftPill(r.shift)}</td>
    <td ${SL_TN}>${r.log && r.log.clockIn ? r.log.clockIn + (r.log.minutesLate ? `<small class="late">+${r.log.minutesLate}m late</small>` : '') : '—'}</td>
    <td ${SL_TN}>${r.log && r.log.clockOut ? r.log.clockOut + (r.log.minutesEarly ? `<small class="early">${r.log.minutesEarly}m early</small>` : '') : '—'}</td>
    <td ${SL_TN}>${r.log ? r.log.breakMin + 'm' : '—'}</td>
    <td>${slBadge(r.status)}${r.log && r.log.isManualEdit ? ' <small class="muted">✎</small>' : ''}</td>
    <td style="max-width:160px;font-size:10.5px;color:var(--muted)">${r.log && r.log.note ? esc(r.log.note) : ''}</td>
    <td style="white-space:nowrap">${!r.log || !r.log.clockIn ? `<button class="mini" onclick="A.slPunch('${r.employee.id}','in')">In</button>` : ''}
      ${r.log && r.log.clockIn && !r.log.clockOut ? `<button class="mini b" onclick="A.slPunch('${r.employee.id}','out')">Out</button>` : ''}
      ${r.log ? `<button class="mini b" onclick="A.slFix('${r.log.id}')">Fix</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted" style="padding:16px">No staff match.</td></tr>'}
  </tbody></table></div>`;
}

/* ---------- leave ---------- */
function slLeave() {
  const leave = (ST.sl.leave || []).filter(l => SLDEPT === 'All' || (slEmp(l.employeeId) || {}).department === SLDEPT);
  const emps = slFilt((ST.sl.employees || []).filter(e => e.status === 'active'));
  const pending = leave.filter(l => l.status === 'Pending');
  const paidDays = leave.filter(l => l.status === 'Approved' && l.isPaid).reduce((t, l) => t + l.days, 0);
  const unpaidDays = leave.filter(l => l.status === 'Approved' && !l.isPaid).reduce((t, l) => t + l.days, 0);
  const bar = (u, tot, color) => `<div class="sl-lvbar"><i style="width:${Math.min(100, tot ? u / tot * 100 : 0)}%;background:${color}"></i></div>`;
  return `
  <div class="sl-kpis">
    <div class="card sl-kpi"><span>Pending requests</span><b style="color:#a16207" ${SL_TN}>${pending.length}</b></div>
    <div class="card sl-kpi"><span>Approved paid leave</span><b ${SL_TN}>${Math.round(paidDays * 10) / 10}d</b></div>
    <div class="card sl-kpi"><span>Approved unpaid / early</span><b ${SL_TN}>${Math.round(unpaidDays * 10) / 10}d</b></div>
  </div>
  <div class="sl-lvgrid">
    <div class="card" style="padding:12px"><div class="ch"><span>Requests</span></div>
      ${leave.length ? leave.map(l => { const e = slEmp(l.employeeId) || {};
        return `<div class="sl-lvrow"><div><b>${esc(e.fullName || '')}</b>
        <span class="sl-badge" style="background:${l.isPaid ? 'background:#ede9fe;color:#5b38f5' : 'background:#fff1ed;color:#e03e1a'};margin-left:6px">${l.isPaid ? 'Paid' : 'Unpaid deduction'}</span>
        <div class="t2">${l.leaveType} · ${new Date(l.fromDate + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' })} · ${l.days}d · ${esc(l.reason || '')}</div></div>
        ${l.status === 'Pending' ? `<div style="display:flex;gap:6px;flex:none"><button class="mini" style="background:#10b981;color:#fff;border:0" onclick="A.slDecide('${l.id}','Approved')">Approve</button><button class="mini b" style="color:#dc2626" onclick="A.slDecide('${l.id}','Rejected')">Reject</button></div>` : slPayBadge(l.status === 'Approved' ? 'Approved' : 'Draft')}</div>`; }).join('') : '<div class="empty">No leave requests.</div>'}
    </div>
    <div class="card" style="padding:12px"><div class="ch"><span>Paid leave balances</span><small class="muted">this year</small></div>
      ${emps.map(e => `<div class="sl-balrow"><div class="l"><b>${esc(e.fullName)}</b><small>${Math.max(0, e.paidLeaveAnnual - e.paidUsed)} left</small></div>
        ${bar(e.paidUsed, e.paidLeaveAnnual, '#6d4aff')}
        <div class="l" style="margin-top:5px"><small>Sick: ${e.sickUsed}/${e.sickLeaveAnnual}</small></div>${bar(e.sickUsed, e.sickLeaveAnnual, '#f7c631')}</div>`).join('')}
    </div>
  </div>`;
}

/* ---------- payroll ---------- */
function slPayroll() {
  const P = SL.payroll;
  if (!P) return `<div class="boot" style="height:340px"><div class="spin"></div></div>`;
  const rows = P.rows.filter(r => (SLDEPT === 'All' || r.employee.dept === SLDEPT) && (!SLQ.trim() || (r.employee.name + r.employee.role).toLowerCase().includes(SLQ.trim().toLowerCase())));
  const tot = f => rows.reduce((t, r) => t + (r[f] || 0), 0);
  return `
  <div class="sl-kpis">
    <div class="card sl-kpi"><span>Base salaries</span><b ${SL_TN}><i>৳</i>${tot('basePay').toLocaleString('en-IN')}</b></div>
    <div class="card sl-kpi"><span>OT + bonuses + tips</span><b style="color:#5b38f5" ${SL_TN}><i>৳</i>${(tot('otPay') + tot('bonusTotal') + tot('tipsTotal')).toLocaleString('en-IN')}</b></div>
    <div class="card sl-kpi"><span>Penalties & deductions</span><b style="color:#e03e1a" ${SL_TN}><i>৳</i>${(tot('penaltyTotal') + tot('advanceTotal') + tot('unpaidDed')).toLocaleString('en-IN')}</b></div>
    <div class="card sl-kpi sl-grad"><span style="color:rgba(255,255,255,.8)">Total net payable</span><b style="color:#fff" ${SL_TN}><i>৳</i>${tot('netPay').toLocaleString('en-IN')}</b></div>
  </div>
  <div class="sl-navrow"><button class="sl-pillbtn" onclick="A.slPeriod(-1)">‹ ${slMonthLbl(slMonthsBack(12)[Math.max(0, slMonthsBack(12).indexOf(SLP) + 1)] || SLP)}</button>
    <span class="sl-weekpill">${slMonthLbl(SLP)}</span>
    <button class="sl-pillbtn" onclick="A.slPeriod(1)">Next month ›</button>
    <span style="flex:1"></span>
    <button class="sl-pillbtn" onclick="A.slBatchPay()">Batch pay all</button></div>
  <div class="card" style="padding:6px 10px;overflow-x:auto"><table class="sl-table"><thead><tr><th>Employee</th><th>Base</th><th>OT pay</th><th>Bonus</th><th>Tips</th><th>Penalties</th><th>Adv/Unpaid</th><th>Net pay</th><th>Status</th><th style="width:190px">Actions</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td><b>${esc(r.employee.name)}</b><small>${esc(r.employee.role)} · ${r.employee.dept}</small></td>
    <td ${SL_TN}>${r.basePay.toLocaleString('en-IN')}</td>
    <td ${SL_TN}>${r.otPay ? r.otPay.toLocaleString('en-IN') + (r.otHours ? `<small>${r.otHours}h</small>` : '') : '—'}</td>
    <td ${SL_TN}>${r.bonusTotal ? r.bonusTotal.toLocaleString('en-IN') : '—'}</td>
    <td ${SL_TN}>${r.tipsTotal ? r.tipsTotal.toLocaleString('en-IN') : '—'}</td>
    <td style="background:repeating-linear-gradient(-45deg,#f7f8fa,#f7f8fa 5px,#eff1f5 5px,#eff1f5 10px);${SL_TN}">${(r.penaltyTotal + r.unpaidDed) ? (r.penaltyTotal + r.unpaidDed).toLocaleString('en-IN') : '—'}</td>
    <td ${SL_TN}>${r.advanceTotal ? r.advanceTotal.toLocaleString('en-IN') : '—'}</td>
    <td style="font-weight:600" ${SL_TN}><i style="color:#9ca3af">৳</i>${r.netPay.toLocaleString('en-IN')}</td>
    <td>${slPayBadge(r.status)}</td>
    <td style="white-space:nowrap"><button class="mini b" onclick="A.slAdjust('${r.id}')">Bonus / Penalty</button>
      <button class="mini b" onclick="A.slPayslip('${r.employeeId}')">Payslip</button>
      ${r.status !== 'Paid' ? `<button class="mini" style="background:#10b981;color:#fff;border:0" onclick="A.slPay('${r.id}')">Pay</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="muted" style="padding:16px">No payroll rows.</td></tr>'}
  </tbody></table></div>`;
}

/* ---------- directory ---------- */
function slDirectory() {
  const emps = slFilt(ST.sl.employees || []);
  const netFor = id => { const r = (SL.payroll || {}).rows && SL.payroll.rows.find(x => x.employeeId === id); return r ? r.netPay : null; };
  return `<div class="sl-dirgrid">${emps.map(e => {
    const st = e.status === 'inactive' ? null : (e.attToday ? e.attToday.status : null);
    return `<div class="card sl-empcard ${e.status === 'inactive' ? 'inactive' : ''}">
      <div class="sl-emphd"><span class="sl-ava">${slEmpInitials(e.fullName)}</span>
        <div><b>${esc(e.fullName)}</b><small>${esc(e.roleTitle)} · ${e.department}</small></div>
        ${e.status === 'inactive' ? slBadge('Off') : slBadge(st || '—')}</div>
      <div class="sl-empmeta">
        <div><span>Monthly base</span><b ${SL_TN}><i>৳</i>${e.baseRate.toLocaleString('en-IN')}</b></div>
        <div><span>Net est. (${slMonthLbl(SLP).split(' ')[0]})</span><b ${SL_TN}>${netFor(e.id) != null ? '<i style="color:#9ca3af">৳</i>' + netFor(e.id).toLocaleString('en-IN') : '—'}</b></div>
        <div><span>Joined</span><b>${new Date(e.joinDate + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' })}</b></div>
        <div><span>Paid leave left</span><b ${SL_TN}>${Math.max(0, e.paidLeaveAnnual - e.paidUsed)}d</b></div>
        <div><span>Phone</span><b>${esc(e.phone || '—')}</b></div>
        <div><span>OT rate</span><b ${SL_TN}><i>৳</i>${e.hourlyRate}/h</b></div></div>
      <div class="sl-empacts"><button class="mini b" onclick="A.slAdjustFor('${e.id}')">Bonus / Penalty</button>
        <button class="mini b" onclick="A.slPayslip('${e.id}')">View payslip</button>
        <button class="mini b" onclick="A.slEditEmp('${e.id}')">${e.status === 'inactive' ? 'Edit / Activate' : 'Edit'}</button></div>
    </div>`; }).join('') || '<div class="empty">No staff match.</div>'}</div>`;
}

/* ---------- main hub ---------- */
function vStaffHub() {
  if (!ST || !ST.sl) return shell('Staff', ADMIN_TABS, `<div class="head"><h1>Staff</h1></div><div class="boot" style="height:300px"><div class="spin"></div></div>`, true);
  const body = { dashboard: slDash, schedule: slSchedule, attendance: slAttendance, leave: slLeave, payroll: slPayroll, directory: slDirectory }[VIEW.sub] || slDash;
  return slShell(body());
}

/* ---------- modals ---------- */
const SL_TIME_AGO = ts => slAgo(ts);
function slPayslipHtml(rec) {
  const e = slEmp(rec.employeeId) || {};
  const addRows = [['Base salary', rec.basePay], ['Overtime' + (rec.otHours ? ` (${rec.otHours}h)` : ''), rec.otPay], ['Bonus', rec.bonusTotal], ['Tips', rec.tipsTotal]];
  const dedRows = [['Penalties', rec.penaltyTotal], ['Advance / loan', rec.advanceTotal], ['Unpaid absence (' + (rec.unpaidDays || 0) + 'd)', rec.unpaidDed]];
  return `<div class="payslip">
    <div class="ps-brand"><span class="ps-logo">ShiftLoop</span><small>${esc(ST.settings.name)}</small></div>
    <div class="ps-head">SALARY PAYSLIP</div>
    <div class="ps-meta"><div><span>Employee</span><b>${esc(e.fullName || '')}</b></div><div><span>Role</span><b>${esc(e.roleTitle || '')} · ${e.department || ''}</b></div>
      <div><span>Period</span><b>${slMonthLbl(rec.period)}</b></div><div><span>Status</span><b>${rec.status}${rec.paymentMethod ? ' · ' + rec.paymentMethod : ''}</b></div></div>
    <table class="ps-t"><thead><tr><th>Additions</th><th style="text-align:right">Amount</th></tr></thead><tbody>
      ${addRows.filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td style="text-align:right" ${SL_TN}>৳${Math.round(r[1]).toLocaleString('en-IN')}</td></tr>`).join('')}
      <tr class="ps-sub"><td>Gross additions</td><td style="text-align:right" ${SL_TN}>৳${Math.round(rec.grossAdd).toLocaleString('en-IN')}</td></tr></tbody></table>
    <table class="ps-t"><thead><tr><th>Deductions</th><th style="text-align:right">Amount</th></tr></thead><tbody>
      ${dedRows.filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td style="text-align:right" ${SL_TN}>৳${Math.round(r[1]).toLocaleString('en-IN')}</td></tr>`).join('') || '<tr><td colspan="2" style="color:#9ca3af">None</td></tr>'}
      <tr class="ps-sub"><td>Total deductions</td><td style="text-align:right" ${SL_TN}>৳${Math.round(rec.grossDed).toLocaleString('en-IN')}</td></tr></tbody></table>
    <div class="ps-net"><span>NET PAYABLE AMOUNT</span><b ${SL_TN}>৳${Math.round(rec.netPay).toLocaleString('en-IN')}</b></div>
    <div class="ps-foot">Generated by ShiftLoop · ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>`;
}

Object.assign(window.A, {
  /* navigation */
  slGo(sub) { location.hash = '#/admin/staff' + (sub === 'dashboard' ? '' : '/' + sub); },
  slDept(v) { SLDEPT = v === 'All teams' ? 'All' : v; render(); },
  slMonth(mk) {
    if (VIEW.sub === 'schedule') { SLW = slMonday(mk + '-01'); SL.schedule = null; loadSL().then(render); }
    else if (VIEW.sub === 'attendance') { SLD = mk + '-01'; SL.att = null; loadSL().then(render); }
    else if (VIEW.sub === 'payroll') { SLP = mk; SL.payroll = null; loadSL().then(render); }
    else { SLDASH = mk; SL.dash = null; loadSL().then(render); }
  },
  slSearch(q) { SLQ = q; render(); const el = $('.sl-search'); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } },
  slReset() { SLQ = ''; SLDEPT = 'All'; render(); toast('Filters reset'); },
  slWeek(n) { SLW = slAddDays(SLW, n * 7); SL.schedule = null; loadSL().then(render); },
  slThisWeek() { SLW = slMonday(new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10)); SL.schedule = null; loadSL().then(render); },
  slDay(n) { SLD = slAddDays(SLD, n); SL.att = null; loadSL().then(render); },
  slToday() { SLD = new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10); SL.att = null; loadSL().then(render); },
  slPeriod(n) { const idx = slMonthsBack(12).indexOf(SLP); const next = slMonthsBack(12)[Math.max(0, Math.min(11, idx - n))]; if (next) { SLP = next; SL.payroll = null; loadSL().then(render); } },
  slAcc(btn, id) { const body = btn.nextElementSibling; const open = body.style.display !== 'block';
    body.style.display = open ? 'block' : 'none'; btn.textContent = btn.textContent.replace(open ? '▸' : '▾', open ? '▾' : '▸'); },

  /* schedule */
  slCopyWeek() { confirmModal(`Copy last week's roster (${slRangeLbl(slAddDays(SLW, -7))}) into ${slRangeLbl(SLW)}? Existing shifts this week are replaced.`, async () => {
      await api('/api/staff/schedule/copy-week', { method: 'POST', body: JSON.stringify({ weekStart: SLW }) });
      SL.schedule = null; await loadSL(); await refresh(); toast('Roster copied ✓'); }, 'Copy week'); },
  slEditShift(eid, date) {
    const emps = (ST.sl.employees || []).filter(e => e.status === 'active');
    const sel = eid || (emps[0] && emps[0].id); const d = date || SLD || SLW;
    const sh = (SL.schedule || { shifts: [] }).shifts.find(x => x.employeeId === sel && x.date === d) || {};
    const presets = ST.sl.presets;
    modal(`<h3>Edit shift & custom time</h3>
    <div class="field"><label>Employee</label><select id="sse-emp" onchange="A.slEditShift(this.value,document.getElementById('sse-date').value)">${emps.map(e => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${esc(e.fullName)}</option>`).join('')}</select></div>
    <div class="field"><label>Day</label><input id="sse-date" type="date" value="${d}" onchange="A.slEditShift(document.getElementById('sse-emp').value,this.value)"></div>
    <div class="field"><label>Quick presets</label><div class="sl-presets">${ST.sl.presets.map(p => `<button type="button" class="sl-pchip ${sh.preset === p.id ? 'on' : ''}" data-tok="${p.token}" data-p="${p.id}" onclick="A.slSetPreset('${p.id}')">${p.name}</button>`).join('')}</div></div>
    <div class="field"><label>Custom time</label><div style="display:flex;gap:6px">
      <input id="sse-start" type="time" value="${sh.start || '09:00'}" style="flex:1" oninput="A.slShiftPreview()">
      <input id="sse-end" type="time" value="${sh.end || '17:00'}" style="flex:1" oninput="A.slShiftPreview()">
      <input id="sse-break" type="number" min="0" value="${sh.breakMin || 0}" style="width:74px" title="Break (min)" oninput="A.slShiftPreview()"></div></div>
    <div class="field"><label>Shift label (optional)</label><input id="sse-label" value="${esc(sh.label || '')}" placeholder="e.g. Lunch Rush, Closing, Event"></div>
    <div class="muted" style="font-size:11.5px" id="sse-hrs"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slSaveShift()">Save shift →</button></div>`);
    A.slShiftPreview();
  },
  slShiftPreview() {
    const st = $('#sse-start').value, en = $('#sse-end').value, br = +$('#sse-break').value || 0;
    $('#sse-hrs').textContent = st && en ? `Net hours: ${slCalcH(st, en, br)}h${en <= st ? ' (overnight — ends next day)' : ''}` : 'Pick start & end';
  },
  slSetPreset(pid) { const p = (ST.sl.presets || []).find(x => x.id === pid);
    $('#sse-start').value = p.start || '09:00'; $('#sse-end').value = p.end || '17:00'; $('#sse-break').value = p.breakMin || 0;
    $$('#modal-root .sl-pchip').forEach(b => b.classList.toggle('on', b.dataset.p === pid));
    window._slPresetSel = pid; A.slShiftPreview(); },
  async slSaveShift() {
    const employeeId = $('#sse-emp').value, date = $('#sse-date').value;
    const st = $('#sse-start').value, en = $('#sse-end').value, br = +$('#sse-break').value || 0;
    const label = $('#sse-label').value.trim();
    await api('/api/staff/schedule/cell', { method: 'POST', body: JSON.stringify({ employeeId, date, start: st, end: en, breakMin: br, label }) });
    closeModalFn(); SL.schedule = null; await loadSL(); await refresh(); toast('Shift saved ✓');
  },
  slPresets() {
    const ps = ST.sl.presets.filter(p => p.id !== 'off');
    modal(`<h3>Edit shift presets</h3><div class="muted" style="font-size:11px;margin-top:-8px">Updates every preset shift across all weeks</div>
    ${ps.map(p => `<div class="field"><label>${p.name}</label><div style="display:flex;gap:6px">
      <input id="sp-${p.id}-s" type="time" value="${p.start}" style="flex:1"><input id="sp-${p.id}-e" type="time" value="${p.end}" style="flex:1">
      <input id="sp-${p.id}-b" type="number" min="0" value="${p.breakMin}" style="width:70px" title="Break min"></div></div>`).join('')}
    <div class="macts"><button class="btn light" onclick="A.slPresetReset()">Reset defaults</button><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slPresetsSave()">Save presets →</button></div>`);
  },
  async slPresetReset() { const def = { morning: ['08:00', '16:00', 0], evening: ['15:00', '23:00', 0], split: ['10:00', '20:00', 120] };
    ['morning', 'evening', 'split'].forEach(id => { $('#sp-' + id + '-s').value = def[id][0]; $('#sp-' + id + '-e').value = def[id][1]; $('#sp-' + id + '-b').value = def[id][2]; }); toast('Defaults restored — press Save'); },
  async slPresetsSave() {
    const presets = ['morning', 'evening', 'split'].map(id => ({ id, start: $('#sp-' + id + '-s').value, end: $('#sp-' + id + '-e').value, breakMin: +$('#sp-' + id + '-b').value || 0 }));
    await api('/api/staff/presets', { method: 'PUT', body: JSON.stringify({ presets }) });
    closeModalFn(); await refresh(); toast('Presets updated ✓');
  },

  /* attendance */
  async slPunch(eid, type) { try {
      await api('/api/staff/attendance/punch', { method: 'POST', body: JSON.stringify({ employeeId: eid, date: VIEW.sub === 'attendance' ? SLD : new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10), type }) });
      SL.att = null; SL.dash = null; await loadSL(); await refresh(); toast(type === 'in' ? 'Clocked in ✓' : 'Clocked out ✓');
    } catch (e) { toast('⚠ ' + e.message); } },
  slLogPunch() { const emps = slFilt((ST.sl.employees || []).filter(e => e.status === 'active'));
    modal(`<h3>Log punch</h3><div class="field"><label>Employee</label><select id="slp-emp">${emps.map(e => `<option value="${e.id}">${esc(e.fullName)}</option>`).join('')}</select></div>
    <div class="field"><label>Action</label><div class="dtyp"><button class="on" id="slp-in" onclick="this.classList.add('on');document.getElementById('slp-out').classList.remove('on')">Clock in</button><button id="slp-out" onclick="this.classList.add('on');document.getElementById('slp-in').classList.remove('on')">Clock out</button></div></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slLogPunchGo()">Log →</button></div>`); },
  async slLogPunchGo() { const type = $('#slp-out').classList.contains('on') ? 'out' : 'in';
    await A.slPunch($('#slp-emp').value, type); closeModalFn(); },
  slFix(logId) {
    const row = (SL.att || {}).rows && SL.att.rows.find(r => r.log && r.log.id === logId);
    if (!row) return; const l = row.log;
    modal(`<h3>Edit / fix attendance punch</h3>
    <div class="muted" style="font-size:11.5px;margin-top:-8px">${esc(row.employee.name)} · ${row.employee.role}</div>
    <div class="field"><label>Arrival (hh:mm)</label><input id="sf-in" type="time" value="${l.clockIn || ''}"></div>
    <div class="field"><label>Departure (hh:mm)</label><input id="sf-out" type="time" value="${l.clockOut || ''}"></div>
    <div class="field"><label>Break (min)</label><input id="sf-br" type="number" min="0" value="${l.breakMin}"></div>
    <div class="field"><label>Status</label><select id="sf-st">${['Present', 'Late', 'Early Leave', 'Absent', 'On Leave'].map(s => `<option ${l.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div class="field"><label>Audit reason (required)</label><input id="sf-note" placeholder="e.g. Forgot to punch out"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slFixSave('${logId}')">Save fix →</button></div>`);
  },
  async slFixSave(id) {
    const note = $('#sf-note').value.trim();
    if (!note) return toast('⚠ Audit note is required');
    try {
      await api(`/api/staff/attendance/${id}`, { method: 'PATCH', body: JSON.stringify({ clockIn: $('#sf-in').value, clockOut: $('#sf-out').value, breakMin: +$('#sf-br').value || 0, status: $('#sf-st').value, note }) });
      closeModalFn(); SL.att = null; await loadSL(); await refresh(); toast('Punch fixed ✓');
    } catch (e) { toast('⚠ ' + e.message); }
  },

  /* leave */
  slNewLeave() { const emps = slFilt((ST.sl.employees || []).filter(e => e.status === 'active'));
    modal(`<h3>New leave / early exit request</h3>
    <div class="field"><label>Employee</label><select id="slv-emp">${emps.map(e => `<option value="${e.id}">${esc(e.fullName)}</option>`).join('')}</select></div>
    <div class="field"><label>Type</label><select id="slv-type" onchange="A.slLeavePaid()">${['Paid Leave', 'Sick Leave', 'Early Leave', 'Unpaid Leave'].map(t => `<option>${t}</option>`).join('')}</select></div>
    <div class="field"><label>From</label><input id="slv-from" type="date" value="${new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10)}"></div>
    <div class="field"><label>Days (0.25 = partial early exit)</label><input id="slv-days" type="number" min="0.25" step="0.25" value="1"></div>
    <div class="field"><label><input type="checkbox" id="slv-paid" style="width:auto" checked> Paid leave</label></div>
    <div class="field"><label>Reason</label><input id="slv-reason" placeholder="Required"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slLeaveSave()">Submit →</button></div>`); },
  slLeavePaid() { const t = $('#slv-type').value; $('#slv-paid').checked = t === 'Paid Leave' || t === 'Sick Leave'; $('#slv-paid').disabled = t === 'Unpaid Leave' || t === 'Early Leave'; },
  async slLeaveSave() {
    const body = { employeeId: $('#slv-emp').value, leaveType: $('#slv-type').value, fromDate: $('#slv-from').value, days: +$('#slv-days').value || 1, isPaid: $('#slv-paid').checked, reason: $('#slv-reason').value };
    if (!body.reason.trim()) return toast('⚠ Reason required');
    try { await api('/api/staff/leave', { method: 'POST', body: JSON.stringify(body) }); closeModalFn(); await refresh(); toast('Request submitted ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async slDecide(id, decision) {
    try { await api(`/api/staff/leave/${id}/decide`, { method: 'PATCH', body: JSON.stringify({ decision }) }); await refresh(); toast(decision === 'Approved' ? 'Approved ✓ — balances & payroll updated' : 'Rejected'); } catch (e) { toast('⚠ ' + e.message); }
  },

  /* payroll */
  slAdjustFor(eid) { const r = (SL.payroll || { rows: [] }).rows.find(x => x.employeeId === eid);
    if (!r) return toast('⚠ Load the Payroll tab first (month with a salary row)'); A.slAdjust(r.id); },
  slAdjust(pid) {
    const r = (SL.payroll || { rows: [] }).rows.find(x => x.id === pid);
    if (!r) return;
    if (r.status === 'Paid') return toast('⚠ Already paid — payslip is locked');
    modal(`<h3>Bonus / penalty · ${esc(r.employee.name)}</h3>
    <div class="muted" style="font-size:11.5px;margin-top:-8px">${slMonthLbl(r.period)} · base ${SL_MONEY(r.basePay)} · current net ${SL_MONEY(r.netPay)}</div>
    <div class="field"><label>Overtime hours</label><input id="sa-ot" type="number" min="0" step="0.5" value="${r.otHours || 0}"></div>
    <div class="field"><label>Bonus (৳)</label><input id="sa-bonus" type="number" min="0" value="0"></div>
    <div class="field"><label>Tips (৳)</label><input id="sa-tips" type="number" min="0" value="0"></div>
    <div class="field"><label>Penalty deduction (৳)</label><input id="sa-pen" type="number" min="0" value="0"></div>
    <div class="field"><label>Advance / loan (৳)</label><input id="sa-adv" type="number" min="0" value="0"></div>
    <div class="field"><label>Reason note (required)</label><input id="sa-note" placeholder="e.g. Eid bonus, 2 days absent, salary advance"></div>
    <div class="muted" style="font-size:11px">Unpaid absence days come from approved unpaid leave: ${r.unpaidDays || 0}d → −${SL_MONEY(r.unpaidDed)}</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slAdjustSave('${pid}')">Apply →</button></div>`);
  },
  async slAdjustSave(pid) {
    const r = (SL.payroll || { rows: [] }).rows.find(x => x.id === pid);
    const note = $('#sa-note').value.trim();
    if (!note) return toast('⚠ Reason note required');
    const jobs = [];
    const add = (category, amount) => { if (amount > 0) jobs.push(api(`/api/staff/payroll/${pid}/adjustment`, { method: 'POST', body: JSON.stringify({ category, amount, note }) })); };
    add('bonus', +$('#sa-bonus').value || 0); add('tip', +$('#sa-tips').value || 0); add('penalty', +$('#sa-pen').value || 0); add('advance', +$('#sa-adv').value || 0);
    if ((+$('#sa-ot').value || 0) !== (r.otHours || 0))
      jobs.push(api(`/api/staff/payroll/${pid}/adjustment`, { method: 'POST', body: JSON.stringify({ category: 'bonus', amount: 0, otHours: +$('#sa-ot').value || 0, note }) }));
    if (!jobs.length) return toast('Nothing changed');
    try { await Promise.all(jobs); closeModalFn(); SL.payroll = null; SL.dash = null; await loadSL(); await refresh(); toast('Payroll updated ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async slPay(pid) { confirmModal('Mark this payslip as Paid? It becomes locked from further edits.', async () => {
      await api(`/api/staff/payroll/${pid}/pay`, { method: 'POST', body: JSON.stringify({ method: 'cash' }) });
      SL.payroll = null; await loadSL(); await refresh(); toast('Marked paid ✓'); }, 'Mark paid'); },
  slBatchPay() { const P = SL.payroll; if (!P) return;
    const n = P.rows.filter(r => r.status !== 'Paid').length;
    if (!n) return toast('All payslips already paid');
    confirmModal(`Mark all ${n} unpaid payslip${n > 1 ? 's' : ''} for ${slMonthLbl(P.period)} as Paid?`, async () => {
      await api('/api/staff/payroll/batch-pay', { method: 'POST', body: JSON.stringify({ period: P.period, method: 'cash' }) });
      SL.payroll = null; SL.dash = null; await loadSL(); await refresh(); toast(`${n} payslips paid ✓`); }, 'Batch pay'); },
  slPayslip(eid) { const r = (SL.payroll || { rows: [] }).rows.find(x => x.employeeId === eid);
    if (!r) return toast('⚠ Payslip not loaded — open Payroll for the month first');
    const rec = r;
    modal(`<h3>Payslip · ${esc(r.employee.name)}</h3><div id="sl-ps">${slPayslipHtml(rec)}</div>
    <div class="macts"><button class="btn light" onclick="A.close()">Close</button>
    ${rec.status !== 'Paid' ? `<button class="btn light" onclick="A.slPay('${r.id}')">Mark as Paid</button>` : ''}
    <button class="btn" onclick="A.slPrintPayslip()">Print →</button></div>`);
  },
  slPrintPayslip() { document.getElementById('print-root').innerHTML = document.getElementById('sl-ps').innerHTML; window.print(); },
  slCSV() {
    let rows;
    if (VIEW.sub === 'payroll' && SL.payroll) {
      rows = [['Name', 'Role', 'Department', 'Base', 'OvertimePay', 'Bonus', 'Tips', 'Penalty', 'Advance', 'UnpaidDed', 'NetPay', 'PayrollStatus'],
        ...SL.payroll.rows.map(r => [r.employee.name, r.employee.role, r.employee.dept, r.basePay, r.otPay, r.bonusTotal, r.tipsTotal, r.penaltyTotal, r.advanceTotal, r.unpaidDed, r.netPay, r.status])];
    } else if (VIEW.sub === 'attendance' && SL.att) {
      rows = [['Name', 'Role', 'Department', 'Arrived', 'Left', 'Status'],
        ...SL.att.rows.map(r => [r.employee.name, r.employee.role, r.employee.dept, r.log ? r.log.clockIn || '' : '', r.log ? r.log.clockOut || '' : '', r.status])];
    } else return toast('⚠ Nothing to export here');
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `shiftloop-${VIEW.sub}-${VIEW.sub === 'payroll' ? SLP : SLD}.csv`; a.click();
    toast('CSV downloaded ✓');
  },

  /* rules + bell */
  slRules() { const R = ST.sl.rules;
    modal(`<h3>Attendance & payroll rules</h3>
    <div class="field"><label>Grace minutes (late after)</label><input id="sr-grace" type="number" min="0" value="${R.graceMinutes}"></div>
    <div class="field"><label>Weekly hours cap (⚠ warning)</label><input id="sr-cap" type="number" min="1" value="${R.weeklyHoursCap}"></div>
    <div class="field"><label>Late penalty (৳)</label><input id="sr-late" type="number" min="0" value="${R.latePenaltyAmount}"></div>
    <div class="field"><label>Early-leave penalty (৳)</label><input id="sr-early" type="number" min="0" value="${R.earlyPenaltyAmount}"></div>
    <div class="field"><label>Overtime multiplier</label><input id="sr-ot" type="number" min="1" step="0.1" value="${R.overtimeMultiplier}"></div>
    <div class="field"><label>Absence deduction multiplier</label><input id="sr-abs" type="number" min="0" step="0.1" value="${R.absenceDeductionMultiplier}"></div>
    <div class="macts"><button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slRulesSave()">Save rules →</button></div>`);
  },
  async slRulesSave() {
    const body = { graceMinutes: +$('#sr-grace').value || 0, weeklyHoursCap: +$('#sr-cap').value || 48, latePenaltyAmount: +$('#sr-late').value || 0,
      earlyPenaltyAmount: +$('#sr-early').value || 0, overtimeMultiplier: +$('#sr-ot').value || 1.5, absenceDeductionMultiplier: +$('#sr-abs').value || 1 };
    await api('/api/staff/rules', { method: 'PUT', body: JSON.stringify(body) });
    closeModalFn(); await refresh(); toast('Rules saved ✓');
  },
  slBell() { SLPOP = !SLPOP; render(); },
  slPopClose() { SLPOP = false; render(); },

  /* employees */
  slEditEmp(id) {
    const e = id ? slEmp(id) : null;
    modal(`<h3>${e ? 'Edit' : 'Add'} staff</h3>
    <div class="field"><label>Full name</label><input id="se-name" value="${e ? esc(e.fullName) : ''}" placeholder="e.g. Karim Hossain"></div>
    <div class="field"><label>Role</label><input id="se-role" value="${e ? esc(e.roleTitle) : ''}" placeholder="Waiter / Chef / Cashier"></div>
    <div class="field"><label>Department</label><select id="se-dept">${['Kitchen', 'Service', 'Delivery'].map(d => `<option ${e && e.department === d ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
    <div class="field"><label>Monthly base salary (৳)</label><input id="se-base" type="number" min="0" value="${e ? e.baseRate : ''}" placeholder="12000"></div>
    <div class="field"><label>Hourly OT rate (৳/h)</label><input id="se-hourly" type="number" min="0" value="${e ? e.hourlyRate : ''}" placeholder="58"></div>
    <div class="field"><label>Phone</label><input id="se-phone" value="${e ? esc(e.phone || '') : ''}" placeholder="01XXX-XXXXXX"></div>
    <div class="field"><label>Annual paid leave (days)</label><input id="se-leave" type="number" min="0" value="${e ? e.paidLeaveAnnual : 12}"></div>
    ${e ? '' : '<div class="field"><label>Joining date</label><input id="se-join" type="date" value="' + new Date().toLocaleString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(0, 10) + '"></div>'}
    <div class="macts">${e ? `<button class="btn light" style="color:var(--red)" onclick="A.slToggleEmp('${e.id}')">${e.status === 'inactive' ? 'Activate' : 'Set Inactive'}</button>` : ''}
      <button class="btn light" onclick="A.close()">Cancel</button><button class="btn" onclick="A.slSaveEmp('${e ? e.id : ''}')">${e ? 'Save' : 'Add'} →</button></div>`);
  },
  async slSaveEmp(id) {
    const body = { fullName: $('#se-name').value, roleTitle: $('#se-role').value, department: $('#se-dept').value,
      baseRate: +$('#se-base').value || 0, hourlyRate: +$('#se-hourly').value || 0, phone: $('#se-phone').value, paidLeaveAnnual: +$('#se-leave').value || 0 };
    if (!body.fullName.trim()) return toast('⚠ Name required');
    if (id) body.hourlyRate = body.hourlyRate || Math.max(30, Math.round(body.baseRate / 208));
    else body.joinDate = $('#se-join') ? $('#se-join').value : undefined;
    try { await api(id ? `/api/staff/employees/${id}` : '/api/staff/employees', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      closeModalFn(); await refresh(); toast(id ? 'Staff updated ✓' : 'Staff added ✓'); } catch (e) { toast('⚠ ' + e.message); }
  },
  async slToggleEmp(id) { const e = slEmp(id);
    const toInactive = e.status !== 'inactive';
    confirmModal(toInactive
      ? `Set ${e.fullName} inactive? History (attendance, shifts, payslips) stays intact — they just disappear from active rosters.`
      : `Reactivate ${e.fullName}?`, async () => {
      await api(`/api/staff/employees/${id}`, { method: 'PATCH', body: JSON.stringify({ status: toInactive ? 'inactive' : 'active' }) });
      closeModalFn(); await refresh(); toast(toInactive ? 'Deactivated' : 'Reactivated ✓'); }, toInactive ? 'Deactivate' : 'Activate'); },
});

window.vStaffHub = vStaffHub;
