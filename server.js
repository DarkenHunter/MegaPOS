/* Spice Route POS — zero-dependency Node.js server (runs fully offline on LAN)
   Data: data/db.json (atomic writes). Timezone: Asia/Dhaka. */
const http = require('http'), fs = require('fs'), path = require('path');
const PUB = path.join(__dirname, 'public');
const DB_DIR = path.join(__dirname, 'data'), DB = path.join(DB_DIR, 'db.json');
const TZ = 'Asia/Dhaka';

/* ---------- time helpers (all "days" are Asia/Dhaka days) ---------- */
let _fmtDay = null, _fmtHM = null;
const dayKey = t => { _fmtDay = _fmtDay || new Intl.DateTimeFormat('en-CA', { timeZone: TZ }); return _fmtDay.format(t ? new Date(t) : new Date()); };
const monthKey = t => dayKey(t).slice(0, 7);
const dhakaTs = (day, h = 12, m = 0) => { const [y, mo, d] = day.split('-').map(Number); return Date.UTC(y, mo - 1, d, h - 6, m, 0); };
const hm = t => { _fmtHM = _fmtHM || new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }); return _fmtHM.format(new Date(t)); };
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const uid = p => p + Math.random().toString(36).slice(2, 8);

/* ---------- database ---------- */
let db = null;
function save() {
  fs.mkdirSync(DB_DIR, { recursive: true });
  const tmp = DB + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB);
}
const load = () => { db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, 'utf8')) : seed(); save(); };

/* ---------- seed ---------- */
const CATS = [['Bangla', '#FF4B24'], ['Indian', '#FF9F1C'], ['Chinese', '#744CFF'], ['Thai', '#12B76A'],
['Continental', '#2E90FA'], ['Drinks', '#06AED4'], ['Dessert', '#EE46BC'],
['Turkish', '#0E9AA7'], ['Arabian', '#B0413E'], ['Bread', '#D97706'], ['Salad', '#7CB342']];
const SIDE2 = [{ g: 'Side', c: [{ l: 'Turkish Rice (Basmati)', d: 0 }, { l: 'Naan', d: 0 }] }];
const SIDE3 = [{ g: 'Side', c: [{ l: 'Turkish Rice (Basmati)', d: 0 }, { l: 'Naan', d: 0 }, { l: '50/50 Rice & Naan', d: 0 }] }];
const MENU_T = [
  ['Turkish', 'Charcoal Grilled Beef Adana (1:1)', 'চারকোল গ্রিলড বিফ আদানা', 870, 'With Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Charcoal Grilled Chicken Adana (1:1)', 'চারকোল গ্রিলড চিকেন আদানা', 670, 'Charcoal-grilled minced chicken Adana kebab'],
  ['Turkish', 'Charcoal Grilled Beef Shish Tawuk (1:1)', 'চারকোল গ্রিলড বিফ শিশ তাউক', 1000, 'Charcoal-grilled beef skewers'],
  ['Turkish', 'Charcoal Grilled Chicken Shish Tawuk (1:1)', 'চারকোল গ্রিলড চিকেন শিশ তাউক', 680, 'Charcoal-grilled chicken skewers'],
  ['Turkish', 'Charcoal Grilled Chicken Wings (6 pcs)', 'চারকোল গ্রিলড চিকেন উইংস ৬ পিস', 599, 'Charcoal-grilled chicken wings, 6 pieces'],
  ['Turkish', 'Charcoal Grilled King Prawn (1:1)', 'চারকোল গ্রিলড কিং প্রন', 1399, 'Charcoal-grilled king prawns'],
  ['Turkish', 'Charcoal Grilled Boneless Chicken (1:1)', 'চারকোল গ্রিলড বোনলেস চিকেন', 820, 'With Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Charcoal Grilled Chicken Half (1:2)', 'চারকোল গ্রিলড হাফ চিকেন', 1030, 'Half chicken — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Charcoal Grilled Full Chicken (1:4)', 'চারকোল গ্রিলড ফুল চিকেন', 2060, 'Whole chicken — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Turkish Grilled Platter (1:4)', 'তুর্কি গ্রিলড প্ল্যাটার', 5330, 'Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana, Beef Adana, Grilled Prawn 4 pcs, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'Turkish Ottoman Platter (1:4)', 'তুর্কি অটোমান প্ল্যাটার', 9690, 'Lamb Shank, Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana 4 pcs, Beef Adana 4 pcs, Grilled Prawn 4 pcs, Hummus, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'CELESTE Special Platter (1:4)', 'সেলেস্তে স্পেশাল প্ল্যাটার', 8160, 'Lamb Chops, Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana 4 pcs, Beef Adana 4 pcs, Grilled Prawn 4 pcs, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'Turkish Grilled Fish (1:1) — Koral', 'তুর্কি গ্রিলড ফিশ (কোরাল)', 1799, 'Grilled Koral fish — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Bread', 'Turkish Special Bread', 'তুর্কি স্পেশাল ব্রেড', 140, 'Freshly baked Turkish special bread'],
  ['Bread', 'Turkish Pita Bread', 'তুর্কি পিটা ব্রেড', 140, ''],
  ['Bread', 'Turkish Khubz', 'তুর্কি খুবজ', 120, ''],
  ['Bread', 'Regular Naan (Plain / Butter)', 'রেগুলার নান (প্লেইন / বাটার)', 115, '', [{ g: 'Variant', c: [{ l: 'Plain', d: 0 }, { l: 'Butter', d: 0 }] }]],
  ['Bread', 'Turkish Garlic Naan', 'তুর্কি গার্লিক নান', 120, ''],
  ['Salad', 'Turkish Green Salad', 'তুর্কি গ্রিন সালাদ', 330, ''],
  ['Salad', 'Hummus', 'হামাস', 520, 'Chickpea & tahini dip'],
  ['Salad', 'Baba Ganoush', 'বাবা গানুশ', 499, 'Smoked aubergine dip'],
  ['Salad', 'Mutabbal', 'মুতাব্বাল', 280, 'Yogurt & aubergine dip'],
  ['Arabian', 'Arabian Chicken Mandi Platter (1:4)', 'আরবিয়ান চিকেন মান্দি প্ল্যাটার', 4580, 'Whole chicken, Chicken Adana 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Arabian', 'Arabian Lamb Mandi Platter (1:4)', 'আরবিয়ান ল্যাম্ব মান্দি প্ল্যাটার', 7299, 'Whole lamb leg (1–1.2 kg), Beef Kebab 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Arabian', 'Arabian Rice Platter (1:4)', 'আরবিয়ান রাইস প্ল্যাটার', 4880, 'Mandi Rice, Arabian Grilled Chicken 4 pcs, Chicken Kebab 4 pcs, Boiled Egg 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Dessert', 'Baklava', 'বাকলাওয়া', 199, ''],
  ['Dessert', 'Tulumba', 'তুলুম্বা', 130, ''],
  ['Dessert', 'Kunafa', 'কুনাফা', 290, ''],
];
const MENU = [
  ['Bangla', 'Mutton Kacchi', 'কাচ্চি বিরিয়ানি', 420], ['Bangla', 'Chicken Biryani', 'চিকেন বিরিয়ানি', 280],
  ['Bangla', 'Beef Bhuna', 'বিফ ভুনা', 380], ['Bangla', 'Beef Kala Bhuna', 'বিফ কালা ভুনা', 420],
  ['Bangla', 'Ilish Bhapa', 'ইলিশ ভাপা', 550], ['Bangla', 'Plain Rice', 'প্লেইন রাইজ', 30],
  ['Indian', 'Chicken Tikka Masala', 'চিকেন টিক্কা মাসালা', 390], ['Indian', 'Butter Naan', 'বাটার নান', 70],
  ['Indian', 'Garlic Naan', 'গার্লিক নান', 90], ['Indian', 'Paneer Butter Masala', 'পনির বাটার মাসালা', 360],
  ['Indian', 'Mutton Rogan Josh', 'মাটন রোগান জোশ', 480], ['Indian', 'Tandoori Chicken', 'তন্দুরি চিকেন', 420],
  ['Chinese', 'Chicken Chowmein', 'চিকেন চাওমিন', 290], ['Chinese', 'Crispy Chili Beef', 'ক্রিস্পি চিলি বিফ', 450],
  ['Chinese', 'Prawn Fried Rice', 'প্রন ফ্রাইড রাইজ', 380], ['Chinese', 'Sweet & Sour Chicken', 'সুইট অ্যান্ড সাওয়ার চিকেন', 350],
  ['Chinese', 'Chicken Manchurian', 'চিকেন মানচুরিয়ান', 320], ['Chinese', 'Egg Fried Rice', 'এগ ফ্রাইড রাইজ', 180],
  ['Thai', 'Tom Yum Soup', 'টম ইয়াম স্যুপ', 320], ['Thai', 'Thai Fried Rice', 'থাই ফ্রাইড রাইজ', 340],
  ['Thai', 'Green Curry Chicken', 'গ্রিন কারি চিকেন', 420], ['Thai', 'Thai Spring Rolls', 'থাই স্প্রিং রোলস', 240],
  ['Continental', 'Grilled Chicken Steak', 'গ্রিলড চিকেন স্টেক', 520], ['Continental', 'Beef Steak', 'বিফ স্টেক', 680],
  ['Continental', 'Chicken Alfredo Pasta', 'চিকেন আলফ্রেডো পাস্তা', 460], ['Continental', 'Fish & Chips', 'ফিশ অ্যান্ড চিপস', 520],
  ['Continental', 'Garden Salad', 'গার্ডেন সালাদ', 160],
  ['Drinks', 'Borhani', 'বোরহানি', 90], ['Drinks', 'Fresh Lime Soda', 'ফ্রেশ লাইম সোডা', 60],
  ['Drinks', 'Mango Lassi', 'মানগো লাচ্ছি', 140], ['Drinks', 'Lemon Mint Cooler', 'লেবু পুদিনা কুলার', 90],
  ['Drinks', 'Mineral Water', 'মিনারেল ওয়াটার', 20],
  ['Dessert', 'Firni', 'ফিরনি', 110], ['Dessert', 'Roshmalai', 'রসমালাই', 120],
  ['Dessert', 'Caramel Custard', 'ক্যারামেল কাস্টার্ড', 140], ['Dessert', 'Ice Cream Scoop', 'আইস ক্রিম স্কুপ', 80],
];
const EXP_CATS = [['Food stock', '#FF4B24'], ['Salary', '#FFC53D'], ['Rent', '#744CFF'], ['Electricity', '#2E90FA'],
['Gas', '#FF9F1C'], ['Operations', '#12B76A'], ['Other', '#A9ACB4']];

function pickSel(m) {
  return (m.opts || []).map(g => { const c = g.c[rnd(g.c.length)]; return { g: g.g, l: c.l, d: c.d || 0 }; });
}
function mkItem(m, qty, note, sentAt, sel) {
  return { id: uid('i_'), menuId: m.id, name: m.name, bn: m.bn, price: m.price, cat: m.cat, qty, note: note || null, sentAt: sentAt || null, sel: sel || [] };
}
function totals(o, rate) {
  const sub = o.items.reduce((s, i) => s + (i.price + (i.sel || []).reduce((t, x) => t + (x.d || 0), 0)) * i.qty, 0);
  const vat = Math.round(sub * rate / 100);
  return { sub, vat, total: sub + vat };
}
function mkOrder(no, tableId, takeaway, guests, waiter, items, status, minsAgo, rate, extras = {}) {
  const o = { id: uid('o_'), no, tableId, takeaway: !!takeaway, guests, waiter, items,
    status, createdAt: Date.now() - minsAgo * 60000, sentAt: null, readyAt: null, paidAt: null,
    method: null, served: false, ...totals({ items }, rate), ...extras };
  return o;
}

function seed() {
  const menu = [...MENU, ...MENU_T].map(([cat, name, bn, price, desc, opts]) => ({ id: uid('m_'), cat, name, bn, price, desc: desc || '', opts: opts || [], available: true }));
  const M = Object.fromEntries(menu.map(m => [m.name, m]));
  const tables = [];
  const T = [['T1', 4], ['T2', 2], ['T3', 6], ['T4', 4], ['T5', 4], ['T6', 2], ['T7', 4], ['T8', 8], ['T9', 2], ['T10', 4], ['T11', 4], ['T12', 6]];
  T.forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'Ground floor' }));
  [['F1', 4], ['F2', 4], ['F3', 4], ['F4', 4], ['F5', 6], ['F6', 6]].forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'First floor' }));
  [['C1', 8], ['C2', 8]].forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'Family cabin' }));

  const settings = { name: 'Spice Route Restaurant', vatRate: 5, currency: '৳', seq: 1042,
    staff: ['Karim', 'Sohel', 'Ripa'] };
  const rate = settings.vatRate;
  const orders = [];
  const methods = ['Cash', 'bKash', 'bKash', 'Nagad', 'Card']; // weighted

  /* --- past 30 days of paid bills --- */
  const today = dayKey();
  for (let i = 1; i <= 30; i++) {
    const d = new Date(Date.now() - i * 86400000);
    const day = dayKey(d.getTime());
    const bills = 55 + rnd(26);
    for (let b = 0; b < bills; b++) {
      const n = 1 + rnd(4);
      const items = [];
      for (let k = 0; k < n; k++) { const m = pick(menu); items.push(mkItem(m, 1 + rnd(3), null, Date.now(), pickSel(m))); }
      const o = mkOrder(0, null, rnd(10) === 0, 1 + rnd(5), pick(settings.staff), items, 'paid', 0, rate,
        { method: pick(['Cash','Cash','bKash','bKash','Nagad','Card']), paidAt: dhakaTs(day, 11 + rnd(11), rnd(60)), createdAt: dhakaTs(day, 11 + rnd(11), rnd(60)) });
      Object.assign(o, totals(o, rate));
      orders.push(o);
    }
  }

  /* --- today: paid lunch rush + live tables --- */
  const nowMin = (() => { const s = hm(Date.now()).split(':'); return (+s[0]) * 60 + (+s[1]); })();
  const winStart = dhakaTs(today, 10, 50);
  const winNow = Math.max(Date.now() - winStart, 60000);
  const rush = Math.min(90, Math.max(10, Math.floor(winNow / 60000)));
  for (let b = 0; b < rush; b++) {
    const items = [];
    const n = 1 + rnd(4);
    for (let k = 0; k < n; k++) { const m = pick(menu); items.push(mkItem(m, 1 + rnd(3), null, Date.now(), pickSel(m))); }
    const o = mkOrder(0, null, rnd(12) === 0, 1 + rnd(5), pick(settings.staff), items, 'paid', 0, rate,
      { method: pick(['Cash','Cash','bKash','bKash','Nagad','Card']), paidAt: winStart + rnd(winNow), createdAt: winStart + rnd(winNow) });
    Object.assign(o, totals(o, rate));
    orders.push(o);
  }

  const live = [
    ['T2', 'ready', 31, [['Grilled Chicken Steak', 1], ['Fresh Lime Soda', 2]], [], 'Sohel', 2],
    ['T3', 'cooking', 12, [['Chicken Biryani', 4], ['Turkish Grilled Platter (1:4)', 1, [{ g: 'Side', l: 'Naan', d: 0 }]], ['Borhani', 1]], [], 'Karim', 6],
    ['T7', 'bill', 52, [['Tom Yum Soup', 1], ['Chicken Chowmein', 2], ['Crispy Chili Beef', 1], ['Thai Fried Rice', 1]], [], 'Ripa', 3],
    ['T9', 'cooking', 6, [['Chicken Biryani', 2], ['Borhani', 2]], [], 'Sohel', 2],
    ['T11', 'cooking', 18, [['Thai Fried Rice', 2], ['Chicken Chowmein', 2]], [], 'Ripa', 4],
    ['T5', 'cooking', 24, [['Mutton Kacchi', 2], ['Chicken Tikka Masala', 1], ['Butter Naan', 3], ['Borhani', 2]],
      [['Tom Yum Soup', 1, 'less spicy'], ['Firni', 2]], 'Karim', 4],
  ];
  let no = 1037;
  for (const [tid, st, mins, sent, pend, waiter, guests] of live) {
    const items = sent.map(([n, q, sel]) => mkItem(M[n], q, null, Date.now() - Math.max(1, mins - 10) * 60000, sel));
    items.push(...pend.map(([n, q, note]) => mkItem(M[n], q, note || null, null)));
    const o = mkOrder(no++, tid, false, guests, waiter, items, st, mins, rate);
    if (st !== 'cooking') o.sentAt = o.createdAt + 60000;
    if (st === 'ready') o.readyAt = Date.now() - 4 * 60000;
    orders.push(o);
  }
  settings.seq = Math.max(...orders.map(o => o.no)) + 1;

  /* --- this month's expenses (mirror of the approved mockup) --- */
  const mk = monthKey();
  const exp = [];
  const E = (day, cat, details, sub, paidBy, amount, receipt, rec) =>
    exp.push({ id: uid('e_'), date: `${mk}-${String(day).padStart(2, '0')}`, cat, details, sub: sub || '', paidBy, amount, receipt: !!receipt, recurring: rec || null });
  E(22, 'Gas', 'Gas cylinders (refill)', 'Kitchen', 'Cash', 18200, 1);
  E(21, 'Food stock', 'Meat & fish', 'Reazuddin Bazar', 'Cash', 36500, 1);
  E(20, 'Electricity', 'PDB bill, November', 'Monthly', 'Bank', 68400, 1);
  E(18, 'Operations', 'Thermal paper & cleaning', '', 'Cash', 4300, 0);
  E(15, 'Operations', 'AC servicing', '', 'bKash', 6500, 1);
  E(14, 'Food stock', 'Weekly bazaar', 'Kawran Bazar', 'Cash', 121000, 1);
  E(12, 'Gas', 'Burner repair & pipe', 'Kitchen', 'Cash', 12200, 0);
  E(11, 'Food stock', 'Dry goods, spices & flour', '', 'Cash', 38200, 1);
  E(10, 'Salary', 'Staff salaries, November', '18 staff', 'Bank', 420000, 0, { dom: 10 });
  E(8, 'Gas', 'Cylinder refill ×2', 'Kitchen', 'Cash', 24200, 1);
  E(6, 'Operations', 'Detergent & cleaning', '', 'Cash', 7700, 0);
  E(5, 'Rent', 'Shop rent, December', '', 'Bank', 180000, 1, { dom: 5 });
  E(4, 'Operations', 'Pest control', '', 'bKash', 9500, 1);
  E(3, 'Food stock', 'Weekly bazaar', 'Kawran Bazar', 'Cash', 121000, 1);
  E(2, 'Other', 'Trade licence fee', 'Yearly', 'Bank', 22000, 1);
  E(2, 'Food stock', 'Weekly bazaar', 'Kawran Bazar', 'Cash', 121000, 1);
  E(2, 'Food stock', 'Weekly bazaar', 'Kawran Bazar', 'Cash', 120500, 1);
  E(2, 'Food stock', 'Rice & oil (wholesale)', '', 'Bank', 65000, 1);
  E(1, 'Food stock', 'Chicken, vegetables, flour', '', 'Cash', 67000, 1);
  E(1, 'Operations', 'Water cans & small repairs', '', 'Cash', 11500, 0);
  E(1, 'Food stock', 'Fish & packing', '', 'Cash', 24800, 0);

  return { settings, cats: CATS, expCats: EXP_CATS, menu, tables, orders, expenses: exp,
    recurring: [{ label: 'Rent', dom: 5, amount: 180000 }, { label: 'Salary', dom: 10, amount: 420000 }, { label: 'PDB bill', dom: 20, amount: 68400 }] };
}

/* ---------- aggregates ---------- */
const paidOn = day => db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt) === day);
function summary(day) {
  const paid = paidOn(day);
  const collected = paid.reduce((s, o) => s + o.total, 0);
  const byMethod = { Cash: 0, bKash: 0, Nagad: 0, Card: 0 };
  const byCuisine = {}, qty = {};
  paid.forEach(o => o.items.forEach(i => {
    byMethod[o.method] = (byMethod[o.method] || 0) + i.price * i.qty;
    byCuisine[i.cat] = (byCuisine[i.cat] || 0) + i.price * i.qty;
    qty[i.name] = (qty[i.name] || 0) + i.qty;
  }));
  const cashExpToday = db.expenses.filter(e => e.date === day && e.paidBy === 'Cash').reduce((s, e) => s + e.amount, 0);
  const sales30 = [];
  for (let i = 29; i >= 0; i--) { const d = dayKey(new Date(Date.now() - i * 86400000).getTime()); sales30.push({ day: d, total: paidOn(d).reduce((s, o) => s + o.total, 0) }); }
  const yTotal = sales30[28].total;
  const yCuisine = {}; paidOn(sales30[28].day).forEach(o => o.items.forEach(i => yCuisine[i.cat] = (yCuisine[i.cat] || 0) + i.price * i.qty));
  // month block
  const mk = monthKey(new Date(day + 'T12:00:00Z').getTime());
  const exp = db.expenses.filter(e => e.date.startsWith(mk));
  const expTotal = exp.reduce((s, e) => s + e.amount, 0);
  const byCat = {};
  db.expCats.forEach(([c]) => byCat[c] = 0);
  exp.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
  const buckets = { food: byCat['Food stock'] || 0, salary: byCat['Salary'] || 0,
    rest: (byCat['Rent'] || 0) + (byCat['Electricity'] || 0) + (byCat['Gas'] || 0) + (byCat['Operations'] || 0) + (byCat['Other'] || 0) };
  const monthPaid = db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt).startsWith(mk));
  const salesNet = monthPaid.reduce((s, o) => s + o.sub, 0);
  const todayDom = +day.slice(8);
  const comingUp = db.recurring.map(r => ({ ...r, due: `${r.dom > todayDom ? mk : nextMonth(mk)}-${String(r.dom).padStart(2, '0')}` }));
  return { day, collected, bills: paid.length, avgBill: paid.length ? Math.round(collected / paid.length) : 0,
    byMethod, cashExpToday, cuisine: byCuisine, top: Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, q]) => ({ name, qty: q })),
    sales30, yTotal, yCuisine, month: { key: mk, expTotal, byCat, buckets, salesNet, profit: salesNet - expTotal, comingUp } };
}
const nextMonth = mk => { const [y, m] = mk.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

function state() {
  const act = db.orders.filter(o => o.status !== 'paid');
  const tables = db.tables.map(t => {
    const o = act.find(x => x.tableId === t.id);
    if (!o) return { ...t, status: 'free' };
    return { ...t, status: o.status, orderId: o.id, total: o.total, guests: o.guests,
      mins: Math.max(1, Math.round((Date.now() - o.createdAt) / 60000)),
      items: o.items.slice(0, 2).map(i => `${i.qty}× ${i.name}`), more: Math.max(0, o.items.length - 2) };
  });
  const day = dayKey();
  const todayPaid = db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt) === day)
    .sort((a, b) => b.paidAt - a.paidAt).slice(0, 80)
    .map(o => ({ no: o.no, table: o.takeaway ? 'Takeaway' : o.tableId, method: o.method, total: o.total, paidAt: o.paidAt }));
  const todayAll = db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt) === day);
  return { settings: db.settings, cats: db.cats, expCats: db.expCats, menu: db.menu, tables,
    orders: act.map(o => ({ ...o })), todayPaid, todayTotal: todayAll.reduce((s, o) => s + o.total, 0), todayBills: todayAll.length };
}

/* ---------- http ---------- */
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { r(d ? JSON.parse(d) : {}); } catch { r({}); } }); });

const findOrder = id => db.orders.find(o => o.id === id);
function saneOpts(opts) {
  if (!Array.isArray(opts)) return [];
  return opts.filter(g => g && typeof g.g === 'string' && g.g.trim() && Array.isArray(g.c))
    .map(g => ({ g: g.g.trim().slice(0, 40), c: g.c.filter(c => c && typeof c.l === 'string' && c.l.trim())
      .map(c => ({ l: c.l.trim().slice(0, 80), d: Math.max(0, Math.round(+c.d || 0)) })) }))
    .filter(g => g.c.length);
}
function validateSel(m, sel, required) {
  if (!m.opts || !m.opts.length) return [];
  sel = Array.isArray(sel) ? sel : [];
  const out = [];
  for (const g of m.opts) {
    const ch = sel.find(x => x && x.g === g.g);
    let c = ch ? g.c.find(x => x.l === ch.l) : null;
    if (!c && g.c.length === 1) c = g.c[0];
    if (!c) return required && g.c.length > 1 ? null : null; // missing choice
    out.push({ g: g.g, l: c.l, d: c.d || 0 });
  }
  return out;
}
function orderTotals(o) { Object.assign(o, totals(o, db.settings.vatRate)); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;
  try {
    if (p.startsWith('/api/')) {
      const body = m === 'POST' || m === 'PATCH' || m === 'PUT' ? await readBody(req) : {};
      /* ---- state & admin ---- */
      if (p === '/api/state' && m === 'GET') return json(res, 200, state());
      if (p === '/api/summary' && m === 'GET') return json(res, 200, summary(url.searchParams.get('day') || dayKey()));
      if (p === '/api/expenses' && m === 'GET') {
        const mk = url.searchParams.get('month') || monthKey();
        const rows = db.expenses.filter(e => e.date.startsWith(mk)).sort((a, b) => b.date.localeCompare(a.date));
        const byCat = {}; db.expCats.forEach(([c]) => byCat[c] = 0);
        rows.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
        const total = rows.reduce((s, e) => s + e.amount, 0);
        const paid = db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt).startsWith(mk));
        const todayDom = +dayKey().slice(8);
        const comingUp = db.recurring.map(r => ({ ...r, due: `${r.dom > todayDom ? mk : nextMonth(mk)}-${String(r.dom).padStart(2, '0')}` }));
        return json(res, 200, { month: mk, rows, byCat, total, salesNet: paid.reduce((s, o) => s + o.sub, 0), comingUp });
      }
      if (p === '/api/expenses' && m === 'POST') {
        const e = { id: uid('e_'), date: body.date || dayKey(), cat: body.cat || 'Other', details: body.details || '',
          sub: body.sub || '', paidBy: body.paidBy || 'Cash', amount: Math.round(+body.amount || 0), receipt: !!body.receipt, recurring: null };
        if (!e.amount) return json(res, 400, { error: 'Amount required' });
        db.expenses.push(e); save(); return json(res, 200, e);
      }
      if (p.startsWith('/api/expenses/') && m === 'DELETE') {
        const id = p.split('/')[3];
        db.expenses = db.expenses.filter(e => e.id !== id); save(); return json(res, 200, { ok: 1 });
      }
      /* ---- menu ---- */
      if (p === '/api/menu' && m === 'POST') {
        const mi = { id: uid('m_'), cat: body.cat || 'Bangla', name: body.name || 'New item', bn: body.bn || '', price: Math.round(+body.price || 0), desc: String(body.desc || ''), opts: saneOpts(body.opts), available: true };
        db.menu.push(mi); save(); return json(res, 200, mi);
      }
      if (p.startsWith('/api/menu/') && m === 'PATCH') {
        const mi = db.menu.find(x => x.id === p.split('/')[3]); if (!mi) return json(res, 404, { error: 'No item' });
        ['name', 'bn', 'price', 'cat', 'available'].forEach(k => { if (k in body) mi[k] = k === 'price' ? Math.round(+body[k] || 0) : body[k]; });
        if ('desc' in body) mi.desc = String(body.desc || '');
        if ('opts' in body) mi.opts = saneOpts(body.opts);
        save(); return json(res, 200, mi);
      }
      if (p.startsWith('/api/menu/') && m === 'DELETE') {
        db.menu = db.menu.filter(x => x.id !== p.split('/')[3]); save(); return json(res, 200, { ok: 1 });
      }
      /* ---- settings / demo ---- */
      if (p === '/api/settings' && m === 'POST') {
        if ('name' in body) db.settings.name = body.name;
        if ('vatRate' in body) db.settings.vatRate = Math.max(0, Math.min(99, +body.vatRate || 0));
        save(); return json(res, 200, db.settings);
      }
      if (p === '/api/demo' && m === 'POST') {
        if (body.op === 'seed') { db = seed(); save(); return json(res, 200, { ok: 1 }); }
        if (body.op === 'clear') {
          db.orders = db.orders.filter(o => o.status !== 'paid' ? false : false);
          db.orders = []; db.expenses = [];
          db.settings.seq = 1000; save(); return json(res, 200, { ok: 1 });
        }
      }
      /* ---- orders ---- */
      if (p === '/api/orders' && m === 'POST') {
        const guests = Math.max(1, Math.min(20, +body.guests || 2));
        let tableId = body.tableId || null;
        if (tableId) {
          if (db.orders.find(o => o.tableId === tableId && o.status !== 'paid')) return json(res, 409, { error: 'Table busy' });
        }
        const o = { id: uid('o_'), no: db.settings.seq++, tableId, takeaway: !tableId, guests,
          waiter: db.settings.staff[db.orders.length % db.settings.staff.length], items: [], status: 'open',
          createdAt: Date.now(), sentAt: null, readyAt: null, paidAt: null, method: null, served: false, sub: 0, vat: 0, total: 0 };
        db.orders.push(o); save(); return json(res, 200, o);
      }
      let mt;
      if ((mt = p.match(/^\/api\/orders\/([\w-]+)$/))) {
        const o = findOrder(mt[1]); if (!o) return json(res, 404, { error: 'No order' });
        if (m === 'PATCH') { if ('guests' in body) o.guests = Math.max(1, Math.min(20, +body.guests || 1)); save(); return json(res, 200, o); }
        if (m === 'DELETE') {
          if (o.items.some(i => i.sentAt)) return json(res, 400, { error: 'Items already sent to kitchen' });
          db.orders = db.orders.filter(x => x.id !== o.id); save(); return json(res, 200, { ok: 1 });
        }
      }
      if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items$/)) && m === 'POST') {
        const o = findOrder(mt[1]); if (!o) return json(res, 404, { error: 'No order' });
        const mi = db.menu.find(x => x.id === body.menuId); if (!mi) return json(res, 404, { error: 'No menu item' });
        const sel = validateSel(mi, body.sel, true);
        if (sel === null) return json(res, 400, { error: 'Choose an option for ' + mi.name });
        const same = a => JSON.stringify(a || []);
        const ex = o.items.find(i => i.menuId === mi.id && !i.sentAt && (i.note || null) === (body.note || null) && same(i.sel) === same(sel));
        if (ex) ex.qty += Math.max(1, +body.qty || 1);
        else o.items.push(mkItem(mi, Math.max(1, +body.qty || 1), body.note || null, null, sel));
        orderTotals(o); save(); return json(res, 200, o);
      }
      if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/items\/([\w-]+)$/))) {
        const o = findOrder(mt[1]); const it = o && o.items.find(i => i.id === mt[2]);
        if (!it) return json(res, 404, { error: 'No item' });
        if (it.sentAt) return json(res, 400, { error: 'Item already sent to kitchen' });
        if (m === 'PATCH') {
          if ('qty' in body) { const q = +body.qty; if (q <= 0) o.items = o.items.filter(i => i.id !== it.id); else it.qty = q; }
          if ('note' in body) it.note = body.note || null;
          if ('sel' in body) {
            const mi = db.menu.find(x => x.id === it.menuId);
            const sel = validateSel(mi || {}, body.sel, false);
            if (sel) it.sel = sel;
          }
        } else if (m === 'DELETE') o.items = o.items.filter(i => i.id !== it.id);
        if (!o.items.length && o.status === 'open') { db.orders = db.orders.filter(x => x.id !== o.id); save(); return json(res, 200, { removed: 1 }); }
        orderTotals(o); save(); return json(res, 200, o);
      }
      if ((mt = p.match(/^\/api\/orders\/([\w-]+)\/(send|ready|bill|served|pay)$/)) && m === 'POST') {
        const o = findOrder(mt[1]); if (!o) return json(res, 404, { error: 'No order' });
        const act = mt[2];
        if (act === 'send') {
          const pend = o.items.filter(i => !i.sentAt);
          if (!pend.length) return json(res, 400, { error: 'Nothing new to send' });
          const t = Date.now(); pend.forEach(i => i.sentAt = t); o.sentAt = t;
          if (o.status === 'open' || o.status === 'bill') o.status = 'cooking';
        } else if (act === 'ready') {
          if (!o.items.some(i => i.sentAt)) return json(res, 400, { error: 'Nothing sent yet' });
          o.status = 'ready'; o.readyAt = Date.now();
        } else if (act === 'bill') {
          if (!o.items.some(i => i.sentAt)) return json(res, 400, { error: 'Nothing sent yet' });
          o.status = 'bill';
        } else if (act === 'served') { o.served = true; }
        else if (act === 'pay') {
          o.method = ['Cash', 'bKash', 'Nagad', 'Card'].includes(body.method) ? body.method : 'Cash';
          o.status = 'paid'; o.paidAt = Date.now(); o.served = true;
          o.items.forEach(i => { if (!i.sentAt) i.sentAt = o.sentAt || o.paidAt; });
          orderTotals(o);
        }
        orderTotals(o); save(); return json(res, 200, o);
      }
      return json(res, 404, { error: 'Unknown API' });
    }
    /* ---- static ---- */
    let f = p === '/' ? '/index.html' : p;
    f = path.normalize(f).replace(/^(\.\.[\/\\])+/, '');
    const file = path.join(PUB, f);
    if (!file.startsWith(PUB) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    const ext = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
    let data = fs.readFileSync(file);
    if (file.endsWith('index.html')) {
      const v = name => Math.floor(fs.statSync(path.join(PUB, name)).mtimeMs).toString(36);
      data = Buffer.from(data.toString()
        .replace('href="/style.css"', `href="/style.css?v=${v('style.css')}"`)
        .replace('src="/app.js"', `src="/app.js?v=${v('app.js')}"`));
    }
    res.writeHead(200, { 'Content-Type': ext + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch (e) {
    console.error(e);
    json(res, 500, { error: String(e.message || e) });
  }
});

load();
server.listen(3000, '0.0.0.0', () => console.log('POS running on http://0.0.0.0:3000  ·  TZ ' + TZ + '  ·  day ' + dayKey()));
