/* MegaPOS — core logic: constants, helpers, seed data, dashboard math. Pure functions only. */
const roles = require('./roles'), RL = require('./public/rules');
const TZ = 'Asia/Dhaka';
const VERSION = 'v0.2.45-a'; // shown in Settings

/* ---------- time helpers (all "days" are Asia/Dhaka days) ---------- */
let _fmtDay = null, _fmtHM = null;
const dayKey = t => { _fmtDay = _fmtDay || new Intl.DateTimeFormat('en-CA', { timeZone: TZ }); return _fmtDay.format(t ? new Date(t) : new Date()); };
const monthKey = t => dayKey(t).slice(0, 7);
const dhakaTs = (day, h = 12, m = 0) => { const [y, mo, d] = day.split('-').map(Number); return Date.UTC(y, mo - 1, d, h - 6, m, 0); };
const hm = t => { _fmtHM = _fmtHM || new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }); return _fmtHM.format(new Date(t)); };
const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); // time + random: records are kept for years, so ids must never repeat
const nextMonth = mk => { const [y, m] = mk.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

/* ---------- catalogue ---------- */
const CATS = [['Bangla', '#FF4B24'], ['Indian', '#FF9F1C'], ['Chinese', '#744CFF'], ['Thai', '#12B76A'],
['Continental', '#2E90FA'], ['Drinks', '#06AED4'], ['Dessert', '#EE46BC'],
['Turkish', '#0E9AA7'], ['Arabian', '#B0413E'], ['Bread', '#D97706'], ['Salad', '#7CB342']];
const EXP_CATS = [['Food stock', '#FF4B24'], ['Salary', '#FFC53D'], ['Rent', '#744CFF'], ['Electricity', '#2E90FA'],
['Gas', '#FF9F1C'], ['Operations', '#12B76A'], ['Other', '#A9ACB4']];
/* permanent fallback category: the default home when a category is deleted,
   and the one category that can never be deleted itself */
const UNCATEGORIZED = 'Uncategorized';
const UNC_COLOR = '#999999';
const SIDE2 = [{ g: 'Side', c: [{ l: 'Turkish Rice (Basmati)', d: 0 }, { l: 'Naan', d: 0 }] }];
const SIDE3 = [{ g: 'Side', c: [{ l: 'Turkish Rice (Basmati)', d: 0 }, { l: 'Naan', d: 0 }, { l: '50/50 Rice & Naan', d: 0 }] }];
const MENU_T = [
  ['Turkish', 'Grill', 'Charcoal Grilled Beef Adana (1:1)', 'চারকোল গ্রিলড বিফ আদানা', 870, 'With Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Grill', 'Charcoal Grilled Chicken Adana (1:1)', 'চারকোল গ্রিলড চিকেন আদানা', 670, 'Charcoal-grilled minced chicken Adana kebab'],
  ['Turkish', 'Grill', 'Charcoal Grilled Beef Shish Tawuk (1:1)', 'চারকোল গ্রিলড বিফ শিশ তাউক', 1000, 'Charcoal-grilled beef skewers'],
  ['Turkish', 'Grill', 'Charcoal Grilled Chicken Shish Tawuk (1:1)', 'চারকোল গ্রিলড চিকেন শিশ তাউক', 680, 'Charcoal-grilled chicken skewers'],
  ['Turkish', 'Grill', 'Charcoal Grilled Chicken Wings (6 pcs)', 'চারকোল গ্রিলড চিকেন উইংস ৬ পিস', 599, 'Charcoal-grilled chicken wings, 6 pieces'],
  ['Turkish', 'Grill', 'Charcoal Grilled King Prawn (1:1)', 'চারকোল গ্রিলড কিং প্রন', 1399, 'Charcoal-grilled king prawns'],
  ['Turkish', 'Grill', 'Charcoal Grilled Boneless Chicken (1:1)', 'চারকোল গ্রিলড বোনলেস চিকেন', 820, 'With Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Grill', 'Charcoal Grilled Chicken Half (1:2)', 'চারকোল গ্রিলড হাফ চিকেন', 1030, 'Half chicken — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Grill', 'Charcoal Grilled Full Chicken (1:4)', 'চারকোল গ্রিলড ফুল চিকেন', 2060, 'Whole chicken — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Turkish', 'Platter', 'Turkish Grilled Platter (1:4)', 'তুর্কি গ্রিলড প্ল্যাটার', 5330, 'Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana, Beef Adana, Grilled Prawn 4 pcs, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'Platter', 'Turkish Ottoman Platter (1:4)', 'তুর্কি অটোমান প্ল্যাটার', 9690, 'Lamb Shank, Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana 4 pcs, Beef Adana 4 pcs, Grilled Prawn 4 pcs, Hummus, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'Platter', 'CELESTE Special Platter (1:4)', 'সেলেস্তে স্পেশাল প্ল্যাটার', 8160, 'Lamb Chops, Chicken Shish Tawuk 6 pcs, Chicken Wings 6 pcs, Chicken Adana 4 pcs, Beef Adana 4 pcs, Grilled Prawn 4 pcs, French Fries, Onion Salad, Grilled Vegetable, Garlic & Hot Sauce', SIDE3],
  ['Turkish', 'Fish', 'Turkish Grilled Fish (1:1) — Koral', 'তুর্কি গ্রিলড ফিশ (কোরাল)', 1799, 'Grilled Koral fish — with Turkish rice (Basmati)/Naan, French Fries, Onion Salad, Grilled Vegetable, Garlic Sauce', SIDE2],
  ['Bread', 'Turkish Bread', 'Turkish Special Bread', 'তুর্কি স্পেশাল ব্রেড', 140, 'Freshly baked Turkish special bread'],
  ['Bread', 'Turkish Bread', 'Turkish Pita Bread', 'তুর্কি পিটা ব্রেড', 140, ''],
  ['Bread', 'Turkish Bread', 'Turkish Khubz', 'তুর্কি খুবজ', 120, ''],
  ['Bread', 'Naan', 'Regular Naan (Plain / Butter)', 'রেগুলার নান (প্লেইন / বাটার)', 115, '', [{ g: 'Variant', c: [{ l: 'Plain', d: 0 }, { l: 'Butter', d: 0 }] }]],
  ['Bread', 'Naan', 'Turkish Garlic Naan', 'তুর্কি গার্লিক নান', 120, ''],
  ['Salad', 'Fresh', 'Turkish Green Salad', 'তুর্কি গ্রিন সালাদ', 330, ''],
  ['Salad', 'Dips', 'Hummus', 'হামাস', 520, 'Chickpea & tahini dip'],
  ['Salad', 'Dips', 'Baba Ganoush', 'বাবা গানুশ', 499, 'Smoked aubergine dip'],
  ['Salad', 'Dips', 'Mutabbal', 'মুতাব্বাল', 280, 'Yogurt & aubergine dip'],
  ['Arabian', 'Mandi', 'Arabian Chicken Mandi Platter (1:4)', 'আরবিয়ান চিকেন মান্দি প্ল্যাটার', 4580, 'Whole chicken, Chicken Adana 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Arabian', 'Mandi', 'Arabian Lamb Mandi Platter (1:4)', 'আরবিয়ান ল্যাম্ব মান্দি প্ল্যাটার', 7299, 'Whole lamb leg (1–1.2 kg), Beef Kebab 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Arabian', 'Mandi', 'Arabian Rice Platter (1:4)', 'আরবিয়ান রাইস প্ল্যাটার', 4880, 'Mandi Rice, Arabian Grilled Chicken 4 pcs, Chicken Kebab 4 pcs, Boiled Egg 4 pcs, Green Salad, Yogurt Salad, Spicy Sauce'],
  ['Dessert', 'Turkish', 'Baklava', 'বাকলাওয়া', 199, ''],
  ['Dessert', 'Turkish', 'Tulumba', 'তুলুম্বা', 130, ''],
  ['Dessert', 'Turkish', 'Kunafa', 'কুনাফা', 290, ''],
];

const MENU = [
  ['Bangla', 'Biryani', 'Mutton Kacchi', 'কাচ্চি বিরিয়ানি', 420],
  ['Bangla', 'Biryani', 'Chicken Biryani', 'চিকেন বিরিয়ানি', 280],
  ['Bangla', 'Biryani', 'Beef Tehari', 'বিফ তেহারি', 260, 'Bangla-style spiced tehari rice'],
  ['Bangla', 'Curry', 'Beef Bhuna', 'বিফ ভুনা', 380],
  ['Bangla', 'Curry', 'Beef Kala Bhuna', 'বিফ কালা ভুনা', 420],
  ['Bangla', 'Curry', 'Ilish Bhapa', 'ইলিশ ভাপা', 550],
  ['Bangla', 'Rice', 'Plain Rice', 'প্লেইন রাইজ', 30],
  ['Indian', 'Biryani', 'Hyderabadi Chicken Biryani', 'হায়দ্রাবাদি চিকেন বিরিয়ানি', 380, 'Dum-cooked with saffron & mint'],
  ['Indian', 'Biryani', 'Awadhi Mutton Biryani', 'অবধি মাটন বিরিয়ানি', 540, 'Slow-cooked Lucknowi style'],
  ['Indian', 'Biryani', 'Vegetable Biryani', 'ভেজিটেবল বিরিয়ানি', 260, ''],
  ['Indian', 'Curry', 'Chicken Tikka Masala', 'চিকেন টিক্কা মাসালা', 390],
  ['Indian', 'Curry', 'Paneer Butter Masala', 'পনির বাটার মাসালা', 360],
  ['Indian', 'Curry', 'Mutton Rogan Josh', 'মাটন রোগান জোশ', 480],
  ['Indian', 'Curry', 'Tandoori Chicken', 'তন্দুরি চিকেন', 420],
  ['Indian', 'Bread', 'Butter Naan', 'বাটার নান', 70],
  ['Indian', 'Bread', 'Garlic Naan', 'গার্লিক নান', 90],
  ['Chinese', 'Noodles', 'Chicken Chowmein', 'চিকেন চাওমিন', 290],
  ['Chinese', 'Wok', 'Crispy Chili Beef', 'ক্রিস্পি চিলি বিফ', 450],
  ['Chinese', 'Wok', 'Sweet & Sour Chicken', 'সুইট অ্যান্ড সাওয়ার চিকেন', 350],
  ['Chinese', 'Wok', 'Chicken Manchurian', 'চিকেন মানচুরিয়ান', 320],
  ['Chinese', 'Fried Rice', 'Prawn Fried Rice', 'প্রন ফ্রাইড রাইজ', 380],
  ['Chinese', 'Fried Rice', 'Egg Fried Rice', 'এগ ফ্রাইড রাইজ', 180],
  ['Thai', 'Soup', 'Tom Yum Soup', 'টম ইয়াম স্যুপ', 320],
  ['Thai', 'Curry', 'Green Curry Chicken', 'গ্রিন কারি চিকেন', 420],
  ['Thai', 'Rice', 'Thai Fried Rice', 'থাই ফ্রাইড রাইজ', 340],
  ['Thai', 'Starters', 'Thai Spring Rolls', 'থাই স্প্রিং রোলস', 240],
  ['Continental', 'Mains', 'Grilled Chicken Steak', 'গ্রিলড চিকেন স্টেক', 520],
  ['Continental', 'Mains', 'Beef Steak', 'বিফ স্টেক', 680],
  ['Continental', 'Mains', 'Chicken Alfredo Pasta', 'চিকেন আলফ্রেডো পাস্তা', 460],
  ['Continental', 'Mains', 'Fish & Chips', 'ফিশ অ্যান্ড চিপস', 520],
  ['Continental', 'Salad', 'Garden Salad', 'গার্ডেন সালাদ', 160],
  ['Drinks', 'Traditional', 'Borhani', 'বোরহানি', 90],
  ['Drinks', 'Coolers', 'Fresh Lime Soda', 'ফ্রেশ লাইম সোডা', 60],
  ['Drinks', 'Coolers', 'Lemon Mint Cooler', 'লেবু পুদিনা কুলার', 90],
  ['Drinks', 'Lassi', 'Mango Lassi', 'মানগো লাচ্ছি', 140],
  ['Drinks', 'Water', 'Mineral Water', 'মিনারেল ওয়াটার', 20],
  ['Dessert', 'Traditional', 'Firni', 'ফিরনি', 110],
  ['Dessert', 'Traditional', 'Roshmalai', 'রসমালাই', 120],
  ['Dessert', 'Western', 'Caramel Custard', 'ক্যারামেল কাস্টার্ড', 140],
  ['Dessert', 'Western', 'Ice Cream Scoop', 'আইস ক্রিম স্কুপ', 80],
];

/* ---------- order helpers ---------- */
function pickSel(m) {
  return (m.opts || []).map(g => { const c = g.c[rnd(g.c.length)]; return { g: g.g, l: c.l, d: c.d || 0, station: g.station === 'barista' ? 'barista' : 'kitchen' }; });
}
function mkItem(m, qty, note, sentAt, sel) {
  return { id: uid('i_'), menuId: m.id, name: m.name, bn: m.bn, price: m.price, cat: m.cat, qty, note: note || null, sentAt: sentAt || null, sel: sel || [], pf: m.parcelFee || 0,
    station: m.station || 'kitchen', components: (m.components || []).map(c => ({ name: c.name, station: c.station === 'barista' ? 'barista' : 'kitchen', qty: Math.max(1, Math.min(99, Math.round(+c.qty || 1))) })) };
}
const totals = RL.totals; // (order, settings or only the VAT rate): the screens count with the same code
function mkOrder(no, tableId, takeaway, guests, waiter, items, status, minsAgo, rate, extras = {}) {
  const o = { id: uid('o_'), no, tableId, takeaway: !!takeaway, guests, waiter, items,
    status, createdAt: Date.now() - minsAgo * 60000, sentAt: null, readyAt: null, paidAt: null,
    method: null, served: false, ...totals({ items }, rate), ...extras };
  return o;
}
function saneOpts(opts) {
  if (!Array.isArray(opts)) return [];
  return opts.filter(g => g && typeof g.g === 'string' && g.g.trim() && Array.isArray(g.c))
    .map(g => ({ g: g.g.trim().slice(0, 40), station: g.station === 'barista' ? 'barista' : 'kitchen', c: g.c.filter(c => c && typeof c.l === 'string' && c.l.trim())
      .map(c => ({ l: c.l.trim().slice(0, 80), d: Math.max(0, Math.round(+c.d || 0)) })) }))
    .filter(g => g.c.length);
}
function validateSel(m, sel) {
  if (!m.opts || !m.opts.length) return [];
  sel = Array.isArray(sel) ? sel : [];
  const out = [];
  for (const g of m.opts) {
    const ch = sel.find(x => x && x.g === g.g);
    let c = ch ? g.c.find(x => x.l === ch.l) : null;
    if (!c && g.c.length === 1) c = g.c[0];
    if (!c) return null; // missing choice
    out.push({ g: g.g, l: c.l, d: c.d || 0, station: g.station === 'barista' ? 'barista' : 'kitchen' });
  }
  return out;
}

/* ---------- seed ---------- */
function seed() {
  const menu = [...MENU, ...MENU_T].map(([cat, sub, name, bn, price, desc, opts]) => ({ id: uid('m_'), cat, sub: sub || '', name, bn, price, desc: desc || '', opts: opts || [], available: true }));
  const M = Object.fromEntries(menu.map(m => [m.name, m]));
  const menuPool = menu.flatMap(m => m.price > 3000 ? [m] : m.price > 1000 ? [m, m, m] : [m, m, m, m, m, m, m, m, m, m]);
  const tables = [];
  const T = [['T1', 4], ['T2', 2], ['T3', 6], ['T4', 4], ['T5', 4], ['T6', 2], ['T7', 4], ['T8', 8], ['T9', 2], ['T10', 4], ['T11', 4], ['T12', 6]];
  T.forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'Ground floor' }));
  [['F1', 4], ['F2', 4], ['F3', 4], ['F4', 4], ['F5', 6], ['F6', 6]].forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'First floor' }));
  [['C1', 8], ['C2', 8]].forEach(([n, s]) => tables.push({ id: n, name: n, seats: s, floor: 'Family cabin' }));

  const settings = { name: 'MegaPOS Demo Restaurant', vatRate: 5, currency: '৳', seq: 1042, openingBalance: 50000,
    staff: ['Karim', 'Sohel', 'Ripa'] };
  const rate = settings.vatRate;
  const orders = [];

  /* past 30 days of paid bills */
  const today = dayKey();
  let billNo = 1;
  for (let i = 1; i <= 30; i++) {
    const d = new Date(Date.now() - i * 86400000);
    const day = dayKey(d.getTime());
    const bills = 30 + rnd(12);
    for (let b = 0; b < bills; b++) {
      const n = 1 + rnd(4);
      const items = [];
      for (let k = 0; k < n; k++) { const m = pick(menuPool); items.push(mkItem(m, 1 + rnd(3), null, Date.now(), pickSel(m))); }
      const o = mkOrder(billNo++, null, true, 1 + rnd(5), pick(settings.staff), items, 'paid', 0, rate,
        { method: pick(['Cash','Cash','bKash','bKash','Nagad','Card']), paidAt: dhakaTs(day, 11 + rnd(11), rnd(60)), createdAt: dhakaTs(day, 11 + rnd(11), rnd(60)) });
      Object.assign(o, totals(o, rate));
      orders.push(o);
    }
  }

  /* today: paid sales so far + live tables */
  const winStart = dhakaTs(today, 10, 50);
  const winNow = Math.max(Date.now() - winStart, 60000);
  const rush = Math.min(40, Math.max(10, Math.floor(winNow / 60000)));
  for (let b = 0; b < rush; b++) {
    const items = [];
    const n = 1 + rnd(4);
    for (let k = 0; k < n; k++) { const m = pick(menuPool); items.push(mkItem(m, 1 + rnd(3), null, Date.now(), pickSel(m))); }
    const o = mkOrder(billNo++, null, true, 1 + rnd(5), pick(settings.staff), items, 'paid', 0, rate,
      { method: pick(['Cash','Cash','bKash','bKash','Nagad','Card']), paidAt: winStart + rnd(winNow), createdAt: winStart + rnd(winNow) });
    Object.assign(o, totals(o, rate));
    orders.push(o);
  }

  const live = [
    ['T2', 'served', 31, [['Grilled Chicken Steak', 1], ['Fresh Lime Soda', 2]], [], 'Sohel', 2],
    ['T6', 'ready', 8, [['Borhani', 2], ['Firni', 1]], [], 'Ripa', 3],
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
    if (st === 'served') { o.readyAt = Date.now() - 6 * 60000; o.served = true; o.servedAt = Date.now() - 2 * 60000; }
    orders.push(o);
  }
  settings.seq = Math.max(...orders.map(o => o.no)) + 1;

  /* this month's expenses (mirror of the approved mockup) */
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

  /* ShiftLoop staff module */
  const slSeed = { slEmployees: null };
  slDefaults(slSeed, null);
  settings.seq = billNo; // continue real bill numbers after the seeded history

  return { menuVer: 4, settings, cats: [...CATS.map(c => [...c]), [UNCATEGORIZED, UNC_COLOR]], expCats: [...EXP_CATS.map(c => [...c]), [UNCATEGORIZED, UNC_COLOR]], menu, tables, orders, expenses: exp,
    slEmployees: slSeed.slEmployees, slPresets: slSeed.slPresets, slRules: slSeed.slRules, slShifts: slSeed.slShifts,
    slAttendance: slSeed.slAttendance, slLeave: slSeed.slLeave, slPayroll: slSeed.slPayroll, slAdjustments: slSeed.slAdjustments, slAudit: slSeed.slAudit,
    recurring: [{ label: 'Rent', dom: 5, amount: 180000 }, { label: 'Salary', dom: 10, amount: 420000 }, { label: 'PDB bill', dom: 20, amount: 68400 }] };
}

/* ---------- aggregates ---------- */
/* money that came in, each on the day it was paid: a bill counts without the advance, because that was already counted when it was paid.
   Giving an advance back counts below zero */
function takings(db) {
  const out = [];
  db.orders.forEach(o => { const at = o.status === 'paid' ? o.paidAt : o.paidEarly ? o.earlyPayAt : null; if (at) out.push({ at, day: dayKey(at), amount: (o.total || 0) - (o.adv || 0), method: o.method || 'Other', o }); });
  (db.bookings || []).forEach(b => b.pays.forEach(p => out.push({ at: p.at, day: dayKey(p.at), amount: p.amount, method: p.method, b })));
  return out;
}
const sum = l => l.reduce((s, x) => s + x.amount, 0);
/* what a bill earned besides food: rent, extra charges and service charge */
const besides = o => (o.rentDue || 0) + (o.extra || 0) + (o.svc || 0);
/* advances that stay, of people who cancelled or did not come */
const keptIn = (db, inside) => (db.bookings || []).filter(b => ['cancel', 'noshow'].includes(b.status)).reduce((s, b) => s + b.pays.filter(p => inside(dayKey(p.at))).reduce((t, p) => t + p.amount, 0), 0);
function summary(db, day) {
  const all = takings(db), on = d => all.filter(x => x.day === d), now = on(day);
  const paidOn = d => db.orders.filter(o => (o.status === 'paid' && dayKey(o.paidAt) === d) || (o.paidEarly && o.status !== 'paid' && dayKey(o.earlyPayAt) === d));
  const paid = paidOn(day);
  const collected = sum(now);
  const byMethod = { Cash: 0, bKash: 0, Nagad: 0, Card: 0 };
  const byCuisine = {}, qty = {};
  now.forEach(x => { byMethod[x.method] = (byMethod[x.method] || 0) + x.amount; });
  paid.forEach(o => o.items.forEach(i => {
    byCuisine[i.cat] = (byCuisine[i.cat] || 0) + i.price * i.qty;
    qty[i.name] = (qty[i.name] || 0) + i.qty;
  }));
  const cashExpToday = db.expenses.filter(e => (e.due ? e.paidOn : e.date) === day && e.paidBy === 'Cash' && !e.fromStored).reduce((s, e) => s + e.amount, 0);
  const sales30 = [];
  for (let i = 29; i >= 0; i--) { const d = dayKey(new Date(Date.now() - i * 86400000).getTime()); sales30.push({ day: d, total: 0 }); }
  const at30 = new Map(sales30.map(x => [x.day, x])); all.forEach(x => { const r = at30.get(x.day); if (r) r.total += x.amount; });
  const yTotal = sales30[28].total;
  const yCuisine = {}; paidOn(sales30[28].day).forEach(o => o.items.forEach(i => yCuisine[i.cat] = (yCuisine[i.cat] || 0) + i.price * i.qty));
  const mk = monthKey(new Date(day + 'T12:00:00Z').getTime());
  const exp = db.expenses.filter(e => ((e.due ? e.paidOn : e.date) || '').startsWith(mk));
  const expTotal = exp.reduce((s, e) => s + e.amount, 0);
  const byCat = {};
  db.expCats.forEach(([c]) => byCat[c] = 0);
  exp.forEach(e => byCat[e.cat] = (byCat[e.cat] || 0) + e.amount);
  const food = byCat['Food stock'] || 0, salary = byCat['Salary'] || 0;
  const buckets = { food, salary, rest: expTotal - food - salary }; // custom categories count as "rest"
  const monthPaid = db.orders.filter(o => o.status === 'paid' && dayKey(o.paidAt).startsWith(mk));
  const salesNet = monthPaid.reduce((s, o) => s + o.sub + besides(o), 0) + keptIn(db, d => d.startsWith(mk));
  const tkOrders = paid.filter(o => o.takeaway && !o.bookingId), dineOrders = paid.filter(o => !o.takeaway && !o.bookingId);
  const bkMoney = now.filter(x => x.b || (x.o && x.o.bookingId)), bkTotal = sum(bkMoney);
  const bkIds = [...new Set(bkMoney.map(x => x.b ? x.b.id : x.o.bookingId))];
  const P = pots(db), stored = (db.stored || []).map(storedView);
  const dueList = db.expenses.filter(e => e.due && !e.paidOn);
  const todayDom = +day.slice(8);
  const comingUp = db.recurring.map(r => ({ ...r, due: recDue(r) })).sort((a, b) => a.due.localeCompare(b.due));
  return { day, collected, bills: paid.length, avgBill: paid.length ? Math.round(paid.reduce((s, o) => s + o.total, 0) / paid.length) : 0, advances: sum(now.filter(x => x.b)),
    byMethod, cashExpToday, cuisine: byCuisine, top: Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, q]) => ({ name, qty: q })),
    tk: { tkN: tkOrders.length, tkTotal: tkOrders.reduce((s, o) => s + o.total, 0), dineN: dineOrders.length, dineTotal: collected - tkOrders.reduce((s, o) => s + o.total, 0) - bkTotal },
    bk: { n: bkIds.length, total: bkTotal, adv: sum(now.filter(x => x.b && x.amount > 0)), finals: sum(now.filter(x => x.o && x.o.bookingId)), back: sum(now.filter(x => x.b && x.amount < 0)) },
    drawer: P.Cash.available, storedTotal: stored.reduce((s, x) => s + x.left, 0), dueTotal: dueList.reduce((s, e) => s + e.amount, 0), dueN: dueList.length,
    sales30, yTotal, yCuisine, month: { key: mk, expTotal, byCat, buckets, salesNet, profit: salesNet - expTotal, comingUp } };
}

function state(db) {
  const act = db.orders.filter(o => o.status !== 'paid'), books = new Map(db.bookings.map(b => [b.id, b]));
  const tables = db.tables.map(t => {
    const o = act.find(x => x.tableId === t.id || (x.tableIds || []).includes(t.id));
    if (!o) return { ...t, status: 'free' };
    return { ...t, status: o.status, orderId: o.id, total: o.total, guests: o.guests,
      mins: Math.max(1, Math.round((Date.now() - o.createdAt) / 60000)),
      items: o.items.slice(0, 2).map(i => `${i.qty}× ${i.name}`), more: Math.max(0, o.items.length - 2) };
  });
  const day = dayKey();
  const settledToday = o => (o.status === 'paid' && dayKey(o.paidAt) === day) || (o.paidEarly && o.status !== 'paid' && dayKey(o.earlyPayAt) === day);
  const todayPaid = db.orders.filter(settledToday)
    .sort((a, b) => (b.paidAt || b.earlyPayAt) - (a.paidAt || a.earlyPayAt)).slice(0, 80)
    .map(o => ({ id: o.id, no: o.no, table: o.takeaway ? (db.settings.tkLabel || 'Takeaway') + (o.token ? ' ' + o.token : '') : o.tableName || (db.tables.find(t => t.id === o.tableId) || {}).name || 'Table',
      method: o.method, total: o.total, paidAt: o.paidAt || o.earlyPayAt, token: o.token || null, ...(o.bookingId ? { bookNo: o.bookNo, place: o.place, adv: o.adv || 0 } : {}),
      customerName: o.customerName || null, customerPhone: o.customerPhone || null, takeaway: !!o.takeaway, collectedAt: o.collectedAt || null }));
  const todayAll = db.orders.filter(settledToday), got = takings(db).filter(x => x.day === day);
  const staffList = (db.slEmployees || []).filter(e => e.status !== 'inactive')
    .map(e => ({ id: e.id, callName: e.callName || String(e.fullName || '').split(' ')[0], fullName: e.fullName, dept: e.department })).slice(0, 80);
  const yr = dayKey().slice(0, 4);
  const leave = db.slLeave || [];
  const employees = (db.slEmployees || []).map(e => {
    const paidUsed = leave.filter(l => l.employeeId === e.id && l.status === 'Approved' && l.isPaid && l.fromDate.startsWith(yr)).reduce((t, l) => t + l.days, 0);
    const sickUsed = leave.filter(l => l.employeeId === e.id && l.status === 'Approved' && l.leaveType === 'Sick Leave').reduce((t, l) => t + l.days, 0);
    const todayLog = (db.slAttendance || []).find(a => a.employeeId === e.id && a.workDate === dayKey());
    return { ...e, paidUsed, sickUsed,
      attToday: todayLog ? { status: todayLog.status, clockIn: todayLog.clockIn, clockOut: todayLog.clockOut } : null };
  });
  const expUse = {}; db.expenses.forEach(e => expUse[e.cat] = (expUse[e.cat] || 0) + 1);
  return { settings: db.settings, cats: uncLast([...db.cats]), expCats: uncLast([...db.expCats]), expUse, menu: db.menu, tables,
    orders: act.map(o => { const b = o.bookingId && books.get(o.bookingId); return b ? { ...o, book: { d: b.d, from: b.from, to: b.to, auto: b.auto, status: b.status } } : { ...o }; }),
    lounges: db.lounges, bk: db.bk, bookings: require('./bookings').current(db), todayPaid, todayTotal: sum(got), todayAdv: sum(got.filter(x => x.b)), todayBills: todayAll.length, staffList,
    reminders: reminders(db),
    sl: { employees, presets: db.slPresets, rules: db.slRules, leave, audit: (db.slAudit || []).slice(0, 20) } };
}

/* ---------- ShiftLoop staff system (v4) ---------- */
const SL_PRESETS_DEF = [
  { id: 'morning', name: 'Morning', start: '08:00', end: '16:00', breakMin: 0, token: 'morning' },
  { id: 'evening', name: 'Evening', start: '15:00', end: '23:00', breakMin: 0, token: 'evening' },
  { id: 'split', name: 'Split', start: '10:00', end: '20:00', breakMin: 120, token: 'split' },
  { id: 'off', name: 'Off', start: null, end: null, breakMin: 0, token: 'off' },
];
const SL_RULES_DEF = { graceMinutes: 10, weeklyHoursCap: 48, latePenaltyAmount: 15, earlyPenaltyAmount: 20, overtimeMultiplier: 1.5, absenceDeductionMultiplier: 1.0 };

function calcShiftHours(startHHMM, endHHMM, breakMin = 0) {
  if (!startHHMM || !endHHMM) return 0;
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  let mins = (eh * 60 + em) - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60;
  return Math.max(0, Math.round(((mins - breakMin) / 60) * 100) / 100);
}

function calcPayroll(baseRate, hourlyRate, rules, inp) {
  const dailyRate = baseRate / 26;
  const otPay = Math.round((inp.otHours || 0) * hourlyRate * rules.overtimeMultiplier);
  const unpaidDed = Math.round((inp.unpaidDays || 0) * dailyRate * rules.absenceDeductionMultiplier);
  const grossAdd = otPay + (inp.bonus || 0) + (inp.tips || 0);
  const grossDed = unpaidDed + (inp.penalty || 0) + (inp.advance || 0);
  const netPay = Math.max(0, Math.round(baseRate + grossAdd - grossDed));
  return { dailyRate: Math.round(dailyRate), otPay, unpaidDed, grossAdd, grossDed, netPay };
}

function slRecalcPayroll(db, rec) {
  const emp = db.slEmployees.find(e => e.id === rec.employeeId) || { baseRate: 0, hourlyRate: 0 };
  const adjs = (db.slAdjustments || []).filter(a => a.payrollId === rec.id);
  rec.bonusTotal = adjs.filter(a => a.category === 'bonus').reduce((t, a) => t + a.amount, 0);
  rec.tipsTotal = adjs.filter(a => a.category === 'tip').reduce((t, a) => t + a.amount, 0);
  rec.penaltyTotal = adjs.filter(a => a.category === 'penalty').reduce((t, a) => t + a.amount, 0);
  rec.advanceTotal = adjs.filter(a => a.category === 'advance').reduce((t, a) => t + a.amount, 0);
  rec.unpaidDays = (db.slLeave || []).filter(l => l.employeeId === rec.employeeId && l.status === 'Approved' && !l.isPaid &&
    l.fromDate.startsWith(rec.period)).reduce((t, l) => t + l.days, 0);
  Object.assign(rec, calcPayroll(emp.baseRate, emp.hourlyRate, db.slRules,
    { otHours: rec.otHours, bonus: rec.bonusTotal, tips: rec.tipsTotal, penalty: rec.penaltyTotal, advance: rec.advanceTotal, unpaidDays: rec.unpaidDays }));
  return rec;
}

function slEnsurePayroll(db, period) {
  db.slEmployees.filter(e => e.status === 'active').forEach(e => {
    let rec = db.slPayroll.find(r => r.employeeId === e.id && r.period === period);
    if (!rec) { rec = { id: uid('pr_'), employeeId: e.id, period, basePay: e.baseRate, otHours: 0, status: 'Draft', paymentMethod: null, paidAt: null }; db.slPayroll.push(rec); }
    slRecalcPayroll(db, rec);
  });
}

function slAudit(db, action, summary) {
  db.slAudit.unshift({ id: uid('au_'), action, summary, at: Date.now() });
  if (db.slAudit.length > 200) db.slAudit.length = 200;
}

/* ---------- staff (v3) ---------- */
const STAFF_T = [
  ['Rahim Uddin', 'Head Chef', '01711-223344', 22000, '2024-03-01'],
  ['Karim Hossain', 'Waiter', '01822-334455', 12000, '2024-06-15'],
  ['Sohel Ahmed', 'Waiter', '01933-445566', 12000, '2025-01-10'],
  ['Ripa Akter', 'Cashier', '01644-556677', 15000, '2024-09-20'],
  ['Mina Begum', 'Cleaner', '01555-667788', 9000, '2025-04-05'],
];
function slDefaults(db, fromOld) {
  const old = fromOld || [];
  const DEPT = { 'Head Chef': 'Kitchen', Chef: 'Kitchen', Cook: 'Kitchen', Cleaner: 'Kitchen', Helper: 'Kitchen',
    Waiter: 'Service', Cashier: 'Service', Manager: 'Service', Rider: 'Delivery', Driver: 'Delivery' };
  db.slEmployees = (old.length ? old : STAFF_T.map(([name, role, phone, salary, join]) => ({ name, role, phone, salary, join }))).map((o, i) => ({
    id: uid('e_'), fullName: o.name, roleTitle: o.role, department: DEPT[o.role] || 'Service',
    payType: 'monthly', baseRate: o.salary, hourlyRate: Math.max(30, Math.round(o.salary / 208)),
    phone: o.phone || '', joinDate: o.join || '2025-01-01', paidLeaveAnnual: 12, sickLeaveAnnual: 6, status: 'active' }));
  db.slPresets = SL_PRESETS_DEF.map(p => ({ ...p }));
  db.slRules = { ...SL_RULES_DEF };
  db.slShifts = []; db.slAttendance = []; db.slLeave = []; db.slPayroll = []; db.slAdjustments = []; db.slAudit = [];
  const now = new Date(); const dow = (now.getDay() + 6) % 7; const mon = new Date(now.getTime() - dow * 86400000);
  const weekDates = Array.from({ length: 7 }, (_, i) => dayKey(mon.getTime() + i * 86400000));
  const pat = [['morning', 'morning', 'morning', 'morning', 'morning', 'evening', 'off'],
    ['morning', 'morning', 'evening', 'morning', 'evening', 'morning', 'off'],
    ['evening', 'evening', 'morning', 'evening', 'evening', 'split', 'off'],
    ['morning', 'split', 'morning', 'evening', 'morning', 'morning', 'off'],
    ['morning', 'morning', 'morning', 'morning', 'split', 'morning', 'off']];
  db.slEmployees.forEach((e, i) => weekDates.forEach(d => {
    const pr = db.slPresets.find(x => x.id === pat[i % pat.length][weekDates.indexOf(d)]);
    db.slShifts.push({ id: uid('sh_'), employeeId: e.id, date: d, preset: pr.id, label: null,
      start: pr.start, end: pr.end, breakMin: pr.breakMin, hours: calcShiftHours(pr.start, pr.end, pr.breakMin) });
  }));
  const mk = monthKey(); const todayD = +dayKey().slice(8);
  const AW = ['Present', 'Present', 'Present', 'Present', 'Late', 'Present', 'Early Leave', 'Present', 'On Leave', 'Present', 'Absent'];
  db.slEmployees.forEach((e, i) => { for (let d = 1; d < todayD; d++) {
    const date = `${mk}-${String(d).padStart(2, '0')}`; const st = AW[(i * 3 + d) % AW.length];
    const sh = db.slShifts.find(x => x.employeeId === e.id && x.date === date) || {};
    const [Sh, Sm] = (sh.start || '10:00').split(':').map(Number);
    let inM = Sh * 60 + Sm, outM = inM + 480, late = 0, early = 0;
    if (st === 'Late') { late = 22; inM += 22; } if (st === 'Early Leave') { early = 40; outM -= 40; }
    const t = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    db.slAttendance.push({ id: uid('al_'), employeeId: e.id, workDate: date, schedStart: sh.start || null, schedEnd: sh.end || null,
      clockIn: st === 'Present' || st === 'Late' || st === 'Early Leave' ? t(inM) : null,
      clockOut: st === 'Present' || st === 'Early Leave' ? t(outM) : null,
      breakMin: sh.breakMin || 0, status: st, minutesLate: late, minutesEarly: early, note: null, isManualEdit: false });
  } });
  const L = (emp, type, from, days, isPaid, reason, status) => db.slLeave.push({ id: uid('lv_'), employeeId: emp.id, leaveType: type,
    fromDate: from, toDate: from, days, isPaid, reason, status, decidedAt: status !== 'Pending' ? Date.now() : null });
  L(db.slEmployees[2], 'Paid Leave', `${mk}-${String(Math.min(todayD + 2, 28)).padStart(2, '0')}`, 2, true, 'Family event', 'Pending');
  L(db.slEmployees[1], 'Early Leave', dayKey(), 0.5, false, 'Doctor appointment', 'Pending');
  L(db.slEmployees[1], 'Paid Leave', `${mk}-08`, 1, true, 'Personal', 'Approved');
  L(db.slEmployees[4], 'Unpaid Leave', `${mk}-14`, 1, false, 'Village home', 'Approved');
  [1, 2, 3].forEach(back => {
    const [y, m] = mk.split('-').map(Number); const dt = new Date(y, m - 1 - back, 1);
    const per = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    db.slEmployees.forEach((e, i) => { const rec = { id: uid('pr_'), employeeId: e.id, period: per, basePay: e.baseRate, otHours: 0, status: 'Paid', paymentMethod: 'bank', paidAt: Date.now() - back * 30 * 86400000 };
      db.slPayroll.push(rec); db.slAdjustments.push({ id: uid('pa_'), payrollId: rec.id, category: i % 2 ? 'bonus' : 'tip', amount: 300 + i * 150, note: 'Performance', at: rec.paidAt });
      slRecalcPayroll(db, rec); });
  });
  const cur = { id: uid('pr_'), employeeId: db.slEmployees[0].id, period: mk, basePay: db.slEmployees[0].baseRate, otHours: 0, status: 'Paid', paymentMethod: 'cash', paidAt: Date.now() - 5 * 86400000 };
  db.slPayroll.push(cur);
  db.slAdjustments.push({ id: uid('pa_'), payrollId: cur.id, category: 'bonus', amount: 2000, note: 'Eid bonus', at: cur.paidAt });
  db.slAdjustments.push({ id: uid('pa_'), payrollId: cur.id, category: 'penalty', amount: 500, note: '2 days absent', at: cur.paidAt });
  slRecalcPayroll(db, cur);
  slEnsurePayroll(db, mk);
  slAudit(db, 'system', 'ShiftLoop staff module initialized');
}

/* ---------- migration (v2: subcategories / v3: staff) ---------- */
const SUBS = Object.fromEntries([...MENU, ...MENU_T].map(([cat, sub, name]) => [name, sub]));
const NEW_V2 = [
  ['Bangla', 'Biryani', 'Beef Tehari', 'বিফ তেহারি', 260, 'Bangla-style spiced tehari rice'],
  ['Indian', 'Biryani', 'Hyderabadi Chicken Biryani', 'হায়দ্রাবাদি চিকেন বিরিয়ানি', 380, 'Dum-cooked with saffron & mint'],
  ['Indian', 'Biryani', 'Awadhi Mutton Biryani', 'অবধি মাটন বিরিয়ানি', 540, 'Slow-cooked Lucknowi style'],
  ['Indian', 'Biryani', 'Vegetable Biryani', 'ভেজিটেবল বিরিয়ানি', 260, ''],
];
/* demo waiters for the waiter-suggestion demo (callName → suggestion text) */
const DEMO_WAITERS = [
  ['Wahid', 'Wahid Uddin'], ['Wasim', 'Wasim Akram'], ['Rahim', 'Rahim Miah'], ['Karim', 'Karim Hossain'],
  ['Sohel', 'Sohel Rana'], ['Ripa', 'Ripa Akter'], ['Nusrat', 'Nusrat Jahan'], ['Tanvir', 'Tanvir Ahmed'],
  ['Jubayer', 'Jubayer Alam'], ['Munna', 'Munna Mia'], ['Shakib', 'Shakib Hasan'], ['Asif', 'Asif Mahmud'],
  ['Rana', 'Rana Piyas'], ['Mehedi', 'Mehedi Hasan'], ['Sabbir', 'Sabbir Rahman'], ['Rafi', 'Rafi Ahmed'],
  ['Tuhin', 'Tuhin Das'], ['Nayeem', 'Nayeem Islam'], ['Faisal', 'Faisal Khan'], ['Imran', 'Imran Hossain'],
];
function migrateKotBatchNumbers(db) {
  (db.orders || []).forEach(o => {
    const sent = (o.items || []).filter(i => i.sentAt);
    const keyOf = i => i.batch || i.sentAt;
    const batches = [...new Set(sent.map(keyOf))].sort((a, b) => a - b);
    const numbers = new Map(), used = new Set();
    batches.forEach((batch, index) => {
      const existing = sent.find(i => keyOf(i) === batch && Number.isFinite(+i.batchNo) && +i.batchNo > 0);
      let no = existing ? Math.round(+existing.batchNo) : index + 1;
      while (used.has(no)) no++;
      used.add(no);
      numbers.set(batch, no);
    });
    sent.forEach(i => {
      if (!i.batch) i.batch = i.sentAt;
      i.batchNo = numbers.get(i.batch) || i.batchNo || 1;
    });
    o.sendSeq = Math.max(+o.sendSeq || 0, batches.length, ...numbers.values());
  });
}
/* Uncategorized is always the last category, in both lists, whatever was added or put back */
const uncLast = l => { const i = l.findIndex(c => String(c[0]).toLowerCase() === 'uncategorized'); if (i >= 0 && i < l.length - 1) l.push(l.splice(i, 1)[0]); return l; };
const ensureUnc = db => { [db.cats, db.expCats].forEach(l => { if (Array.isArray(l) && !l.some(c => String(c[0]).toLowerCase() === 'uncategorized')) l.push([UNCATEGORIZED, UNC_COLOR]); }); };
const DB_VERSION = 20;
function migrateMenu(db) {
  if (db.menuVer >= DB_VERSION) return;
  migrateTo14(db);
  /* v15 — deleted things are kept in the trash; nothing here removes data */
  db.trash = Array.isArray(db.trash) ? db.trash : [];
  /* v16 — people, roles, logins, devices and activity */
  roles.prepare(db);
  /* v17 — bookings, lounges and service charge; 0% service charge, so no bill changes by itself */
  ['bookings', 'lounges'].forEach(k => { if (!Array.isArray(db[k])) db[k] = []; });
  db.bk = { ...RL.BK, floors: {}, ...(db.bk || {}) };
  const s = db.settings; if (typeof s.svcRate !== 'number') s.svcRate = 0; if (typeof s.rentVat !== 'boolean') s.rentVat = true; if (!Number.isFinite(s.bkSeq)) s.bkSeq = 100;
  roles.addBookings(db);
  /* v18 — coupons, stored (2nd-hand) money, due expenses, notification intervals, per-method opening balances */
  db.coupons = Array.isArray(db.coupons) ? db.coupons : [];
  db.stored = Array.isArray(db.stored) ? db.stored : [];
  if (!s.notifs) s.notifs = { advDays: 2, advOn: true, dayAt: '09:00', dayOn: true, beforeVal: 2, beforeUnit: 'hours', beforeOn: true, extra: [], dueAt: '10:00', dueOn: true, sound: true };
  if (!s.openingByMethod) s.openingByMethod = { Cash: Math.round(+s.openingBalance || 0), bKash: 0, Nagad: 0, Card: 0, Bank: 0 };
  if (!s.icsToken) s.icsToken = uid('ics_').slice(4) + uid('').slice(0, 8);
  roles.addMoney(db);
  /* v19 — recurring costs become editable plans with a category and a stable id */
  db.recurring = Array.isArray(db.recurring) ? db.recurring : [];
  db.recurring.forEach(r => {
    if (!r.id) r.id = uid('rc_');
    if (!r.cat) r.cat = /rent/i.test(r.label || '') ? 'Rent' : /salar/i.test(r.label || '') ? 'Salary' : /pdb|electric|power|bill/i.test(r.label || '') ? 'Electricity' : 'Other';
    if (!Number.isFinite(r.dom)) r.dom = 1;
    if (!Number.isFinite(r.amount)) r.amount = 0;
  });
  if (typeof s.notifs.recOn !== 'boolean') s.notifs.recOn = true;
  /* v20 — KOT "Show money" toggle: prices print like the bill unless switched off */
  if (typeof s.kotMoney !== 'boolean') s.kotMoney = true;
  db.menuVer = DB_VERSION;
}
function migrateTo14(db) {
  if (db.menuVer >= 14) return;
  if (db.menuVer === 13) { ensureUnc(db); db.menuVer = 14; return; }
  if (db.menuVer === 12) { migrateKotBatchNumbers(db); db.menuVer = 13; ensureUnc(db); db.menuVer = 14; return; }
  if (db.menuVer == null || db.menuVer < 2) {
    db.menu.forEach(m => { if (!m.sub && SUBS[m.name]) m.sub = SUBS[m.name]; });
    NEW_V2.forEach(([cat, sub, name, bn, price, desc]) => {
      if (!db.menu.find(m => m.name === name)) db.menu.push({ id: uid('m_'), cat, sub, name, bn, price, desc: desc || '', opts: [], available: true });
    });
  }
  const oldStaff = (db.staff || []).map(o => ({ name: o.name, role: o.role, phone: o.phone, salary: o.salary, join: o.join }));
  slDefaults(db, oldStaff.length ? oldStaff : null);
  delete db.staff; delete db.staffLogs; delete db.salaries; delete db.schedule;
  /* v5 — takeaway / parcel channel */
  db.settings.tkPayFirst = db.settings.tkPayFirst === true;
  db.settings.tkParcelFee = Math.max(0, Math.round(+db.settings.tkParcelFee || 0));
  db.settings.tkLabel = String(db.settings.tkLabel || 'Takeaway').trim().slice(0, 20) || 'Takeaway';
  if (!Number.isFinite(db.settings.tkSeq)) db.settings.tkSeq = 400;
  db.menu.forEach(m => { if (m.parcelFee == null) m.parcelFee = 0; });
  db.orders.forEach(o => {
    o.orderType = o.tableId ? 'dine' : 'takeaway';
    if (o.takeaway && !o.token) o.token = 'T-' + (++db.settings.tkSeq);
    o.items.forEach(i => { if (i.pf == null) i.pf = 0; });
    if (o.paidEarly !== true) o.paidEarly = false;
  });
  /* v6 — takeaway tokens: T- prefix (was TK-), same continuous sequence */
  db.orders.forEach(o => { if (o.token && o.token.startsWith('TK-')) o.token = 'T-' + o.token.slice(3); });
  /* v7 — multiple waiters per order + table name snapshots (floors/table management) */
  db.orders.forEach(o => {
    if (!Array.isArray(o.waiters)) o.waiters = [];
    if (o.tableId && !o.tableName) { const t = db.tables.find(x => x.id === o.tableId); o.tableName = t ? t.name : null; }
    o.items.forEach(i => {
      if (i.station == null) { const m = db.menu.find(x => x.id === i.menuId); i.station = m ? (m.station || 'kitchen') : 'kitchen'; }
      if (!Array.isArray(i.components)) { const m = db.menu.find(x => x.id === i.menuId); i.components = m && m.components ? m.components.map(c => ({ name: c.name, station: c.station === 'barista' ? 'barista' : 'kitchen' })) : []; }
    });
  });
  /* v8 — stations (kitchen vs barista), combo components, KOT print toggle, staff call names */
  db.settings.kotPrint = db.settings.kotPrint !== false;
  db.menu.forEach(m => {
    m.station = ['kitchen', 'barista'].includes(m.station) ? m.station : (m.cat === 'Drinks' ? 'barista' : 'kitchen');
    if (!Array.isArray(m.components)) m.components = [];
    m.components = m.components.filter(c => c && c.name).map(c => ({ name: String(c.name).trim().slice(0, 40), station: c.station === 'barista' ? 'barista' : 'kitchen' }));
  });
  if (!db.menu.find(m => m.name === 'Indian Biryani Combo'))
    db.menu.push({ id: uid('m_'), cat: 'Bangla', sub: 'Combo', name: 'Indian Biryani Combo', bn: 'ইন্ডিয়ান বিরিয়ানি কম্বো', price: 850,
      desc: '1× Mutton Kacchi + 1× Chicken Kebab + 1× Sweet Lassi', opts: [], available: true, parcelFee: 0, station: 'kitchen',
      components: [{ name: 'Mutton Kacchi', station: 'kitchen' }, { name: 'Chicken Kebab', station: 'kitchen' }, { name: 'Sweet Lassi', station: 'barista' }] });
  (db.slEmployees || []).forEach(e => { if (!e.callName) e.callName = String(e.fullName || '').trim().split(' ')[0] || 'Staff'; });
  if (!db.slEmployees) db.slEmployees = [];
  DEMO_WAITERS.forEach(([call, full]) => {
    if (!db.slEmployees.find(e => e.callName === call))
      db.slEmployees.push({ id: uid('e_'), fullName: full, callName: call, roleTitle: 'Waiter', department: 'Service', payType: 'monthly',
        baseRate: 12000, hourlyRate: 58, phone: '', joinDate: dayKey(), paidLeaveAnnual: 12, sickLeaveAnnual: 6, status: 'active', demo: true });
  });
  /* v9 — KOT print mode (off | all | split) replaces the kotPrint bool; component quantities */
  db.settings.kotMode = ['off', 'all', 'split'].includes(db.settings.kotMode) ? db.settings.kotMode : (db.settings.kotPrint === false ? 'off' : 'split');
  delete db.settings.kotPrint;
  db.menu.forEach(m => { (m.components || []).forEach(cc => { cc.qty = Math.max(1, Math.min(99, Math.round(+cc.qty || 1))); }); });
  db.menuVer = 9;
  /* v10 — per-line batch & status for the kitchen/cafe boards (separate entities, batch tags) */
  (db.orders || []).forEach(o => {
    const kst = o.status === 'served' || o.status === 'paid' ? 'served' : (o.status === 'ready' || o.status === 'bill' ? 'cooked' : 'cooking');
    const cst = o.baristaServedAt ? 'served' : (o.baristaDoneAt ? 'cooked' : 'cooking');
    (o.items || []).forEach(i => {
      if (!i.sentAt) return;
      if (!i.batch) i.batch = i.sentAt;
      const hasK = (i.station || 'kitchen') !== 'barista' || (i.components || []).some(cc => (cc.station || 'kitchen') !== 'barista');
      const hasC = (i.station || 'kitchen') === 'barista' || (i.components || []).some(cc => (cc.station || 'kitchen') === 'barista');
      if (hasK && !i.kstatus) i.kstatus = kst;
      if (hasC && !i.cstatus) i.cstatus = cst;
    });
  });
  db.menuVer = 10;
  /* v11 — print styles (bill/kot: '1' thermal-mono | '2' previous design) + restaurant location/phone */
  db.settings.billStyle = db.settings.billStyle === '2' ? '2' : '1';
  db.settings.kotStyle = db.settings.kotStyle === '2' ? '2' : '1';
  if (typeof db.settings.addr !== 'string') db.settings.addr = '';
  if (typeof db.settings.phone !== 'string') db.settings.phone = '';
  db.menuVer = 11;
  /* v12 — Account page (B/F chain) + sales drill: opening balance + manual cash in/out entries */
  db.settings.openingBalance = Math.max(-1000000000, Math.min(1000000000, Math.round(+db.settings.openingBalance || 0)));
  db.cashEntries = Array.isArray(db.cashEntries) ? db.cashEntries : [];
  db.menuVer = 12;
  /* v13 — persistent global send-batch numbers keep cumulative KOT ticket labels stable; default kotSend to latest */
  db.settings.kotSend = db.settings.kotSend === 'full' ? 'full' : 'latest';
  migrateKotBatchNumbers(db);
  db.menuVer = 13;
  /* v14 — permanent "Uncategorized" fallback category in both lists */
  ensureUnc(db);
  db.menuVer = 14;
}

/* from sample data to a real restaurant. staff = also remove the example staff · menu = also the example menu and tables */
function goLive(db, { staff, menu } = {}) {
  db.orders = []; db.expenses = []; db.cashEntries = []; db.recurring = []; db.trash = []; db.bookings = []; db.settings.seq = 1000; db.settings.bkSeq = 100;
  if (staff) ['slEmployees', 'slShifts', 'slAttendance', 'slLeave', 'slPayroll', 'slAdjustments', 'slAudit'].forEach(k => { db[k] = []; });
  if (menu) { db.menu = []; db.tables = []; db.lounges = []; if (db.bk) db.bk.floors = {}; db.cats = [[UNCATEGORIZED, UNC_COLOR]]; db.settings.staff = []; }
  db.settings.live = true;
}
/* paid bills are never removed. Only the trash is emptied, 120 days after something was deleted */
const TRASH_DAYS = 120;
function prune(db) {
  const cutoff = Date.now() - TRASH_DAYS * 86400000;
  if (db.trash) db.trash = db.trash.filter(t => t.at >= cutoff);
  roles.prune(db);
}

/* ---------- trash: every delete goes through here, so it can be put back ---------- */
function toTrash(db, kind, name, amount, data) {
  db.trash.unshift({ id: uid('x_'), kind, name: String(name || '').slice(0, 120), amount: Math.round(+amount || 0), at: Date.now(), data });
}
const orderLabel = o => (o.takeaway ? (o.token || 'Takeaway') : (o.place === 'L' || o.place === 'F' ? '' : 'table ') + (o.tableName || '?')) + (o.no == null ? ' · B-' + o.bookNo : ' · #' + o.no);
const lineAmount = RL.lineOf;
const putBack = (list, row, at) => { list.splice(Number.isInteger(at) ? Math.min(at, list.length) : list.length, 0, row); };
/* returns null when restored, or the reason why it cannot be */
function restoreTrash(db, id) {
  const t = db.trash.find(x => x.id === id);
  if (!t) return 'This was already restored, or its 120 days are over';
  const d = t.data, has = (list, row) => list.some(x => x.id === row.id);
  const catOk = (type, row) => { if (!catHas(db, type, row.cat)) row.cat = UNCATEGORIZED; }; // its category is gone too
  if (t.kind === 'item') { catOk('menu', d.row); if (!has(db.menu, d.row)) putBack(db.menu, d.row, d.at); }
  else if (t.kind === 'expense') { catOk('expense', d.row); if (!has(db.expenses, d.row)) putBack(db.expenses, d.row, d.at); }
  else if (t.kind === 'cash') { if (!has(db.cashEntries, d.row)) putBack(db.cashEntries, d.row, d.at); }
  else if (t.kind === 'category') {
    const list = catList(db, d.type), rows = d.type === 'expense' ? db.expenses : db.menu;
    if (list.some(c => c[0].toLowerCase() === d.cat[0].toLowerCase())) return 'There is already a category named ' + d.cat[0];
    putBack(list, d.cat, d.at); uncLast(list);
    d.rows.forEach(({ row, at }) => { if (!has(rows, row)) putBack(rows, row, at); });
    d.moved.forEach(mid => { const row = rows.find(x => x.id === mid); if (row && row.cat === d.to) row.cat = d.cat[0]; }); // only what nobody re-filed since
  } else if (t.kind === 'table' || t.kind === 'floor') {
    const clash = d.rows.find(({ row }) => db.tables.some(x => x.name === row.name || x.id === row.id));
    if (clash) return 'There is already a table named ' + clash.row.name + '. Rename that one first';
    d.rows.forEach(({ row, at }) => putBack(db.tables, row, at));
  } else if (t.kind === 'order') {
    const o = d.row;
    if (has(db.orders, o)) return 'This order is already open';
    if (o.bookingId && o.status !== 'paid') return 'This order belongs to a booking. Put the booking back';
    if (o.tableId && o.status !== 'paid') {
      const tb = db.tables.find(x => x.id === o.tableId);
      if (!tb) return 'Table ' + (o.tableName || '') + ' no longer exists. Restore the table first';
      if (require('./bookings').busyOrder(db, o.tableId)) return 'Table ' + tb.name + ' has another order now. Close that one first';
      o.tableName = tb.name;
    }
    putBack(db.orders, o, d.at);
  } else if (t.kind === 'line') {
    const o = db.orders.find(x => x.id === d.orderId);
    if (!o) return 'Its order is no longer open. Restore the order first';
    if (o.status === 'paid' || o.paidEarly) return 'Bill #' + o.no + ' is already paid, so it cannot change';
    if (!has(o.items, d.row)) putBack(o.items, d.row, d.at);
    Object.assign(o, totals(o, db.settings));
  } else if (['booking', 'lounge', 'charge'].includes(t.kind)) { const why = require('./bookings').restore(db, t); if (why) return why; }
  else if (t.kind === 'coupon') { if (db.coupons.some(c => c.code === d.row.code && !c.deletedAt)) return 'There is already a coupon called ' + d.row.code; d.row.deletedAt = null; if (!has(db.coupons, d.row)) putBack(db.coupons, d.row, d.at); }
  else if (t.kind === 'stored') { if (!has(db.stored, d.row)) putBack(db.stored, d.row, d.at); }
  else if (t.kind === 'recurring') { if (!has(db.recurring, d.row)) putBack(db.recurring, d.row, d.at); }
  else if (t.kind === 'person') {
    if (!db.roles.some(r => r.id === d.row.role)) return 'The role of this person was deleted. Restore the role first';
    if (db.people.some(p => p.name.toLowerCase() === d.row.name.toLowerCase())) return 'There is already someone named ' + d.row.name;
    if (!has(db.people, d.row)) putBack(db.people, { ...d.row, on: false }, d.at);
  } else if (t.kind === 'role') {
    if (db.roles.some(r => r.name.toLowerCase() === d.row.name.toLowerCase())) return 'There is already a role named ' + d.row.name;
    putBack(db.roles, d.row, Math.max(1, d.at));
    d.moved.forEach(id => { const p = db.people.find(x => x.id === id); if (p && p.role === d.to) p.role = d.row.id; });
  } else return 'This cannot be restored';
  db.trash = db.trash.filter(x => x !== t);
  return null;
}

/* ---------- categories: menu + expenses share the same [name, color] list shape ---------- */
const catList = (db, type) => type === 'expense' ? db.expCats : db.cats;
/* moves a category in front of another one, or to the end (just above Uncategorized). false = one of them is gone */
function catMove(list, name, before) {
  const row = list.find(c => c[0] === name); if (!row || (before && !list.some(c => c[0] === before))) return false;
  if (before === name) return true;
  list.splice(list.indexOf(row), 1); list.splice(before ? list.findIndex(c => c[0] === before) : list.length, 0, row); uncLast(list); return true;
}
const catHas = (db, type, name) => catList(db, type).some(c => c[0] === name);
/* everything filed under one category — drives the delete warning */
function catUsage(db, type, name) {
  if (type === 'expense') {
    const rows = db.expenses.filter(e => e.cat === name).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0))
      .map(e => ({ id: e.id, name: e.details || '—', date: e.date, amount: e.amount }));
    return { type, name, count: rows.length, total: rows.reduce((s, r) => s + r.amount, 0), rows };
  }
  const rows = db.menu.filter(x => x.cat === name).map(x => ({ id: x.id, name: x.name, sub: x.sub || '', amount: x.price }));
  return { type, name, count: rows.length, total: 0, rows };
}

/* ---------- Account: brought-forward chain (B/F + sell - cost ± cash entries) ---------- */
function moneyFlows(db) {
  const sell = {}, cost = {}, inn = {}, out = {}, store = {}, back = {};
  const add = (o, d, v) => { o[d] = (o[d] || 0) + v; };
  takings(db).forEach(x => { add(sell, x.day, x.amount); });
  db.expenses.forEach(e => { const d = e.due ? e.paidOn : e.date; if (d && !e.fromStored) add(cost, d, e.amount || 0); }); // a due expense counts on the day it is paid; a stored receipt never touched the drawer
  (db.cashEntries || []).forEach(en => { const d = dayKey(en.when); add(en.dir === 'out' ? out : inn, d, en.amount); });
  (db.stored || []).forEach(st => { add(store, dayKey(st.at), st.amount); (st.returns || []).forEach(r => { if (r.kind === 'back') add(back, dayKey(r.at), r.amount); }); }); // a receipt was spent from the stored money, it does not come back to the drawer
  return { sell, cost, inn, out, store, back };
}
/* the five money pots: what each method holds right now. A receipt brought back from stored money is an expense,
   but it does not take money out of a pot again — it already left when the money was stored */
const METHODS = ['Cash', 'bKash', 'Nagad', 'Card', 'Bank'];
function pots(db) {
  const open = db.settings.openingByMethod || { Cash: +db.settings.openingBalance || 0 };
  const p = Object.fromEntries(METHODS.map(k => [k, { bf: Math.round(+open[k] || 0), inn: 0, exp: 0, ci: 0, co: 0, stored: 0 }]));
  const add = (k, f, v) => { if (!p[k]) p[k] = { bf: 0, inn: 0, exp: 0, ci: 0, co: 0, stored: 0 }; p[k][f] += v; };
  takings(db).forEach(x => add(x.method, 'inn', x.amount));
  db.expenses.forEach(e => { const d = e.due ? e.paidOn : e.date; if (d && !e.fromStored) add(e.paidBy || 'Cash', 'exp', e.amount || 0); });
  (db.cashEntries || []).forEach(en => add(en.paidBy || 'Cash', en.dir === 'out' ? 'co' : 'ci', en.amount));
  (db.stored || []).forEach(st => { add(st.method, 'stored', st.amount); (st.returns || []).forEach(r => { if (r.kind === 'back') add(st.method, 'stored', -r.amount); }); }); // only money given back returns to the pot; a receipt stays out as spending
  METHODS.forEach(k => { const x = p[k]; x.available = x.bf + x.inn - x.exp + x.ci - x.co - x.stored; });
  return p;
}
const storedLeft = st => st.amount - (st.returns || []).reduce((s, r) => s + r.amount, 0);
const storedView = st => ({ ...st, left: storedLeft(st) });
/* channel x method for a range: how the money was made */
function matrix(db, start, end) {
  const rows = { Table: {}, Takeaway: {}, Bookings: {} };
  takings(db).filter(x => x.day >= start && x.day <= end).forEach(x => {
    const ch = x.b ? 'Bookings' : x.o && x.o.bookingId ? 'Bookings' : x.o && x.o.takeaway ? 'Takeaway' : 'Table';
    rows[ch][x.method] = (rows[ch][x.method] || 0) + x.amount;
  });
  return rows;
}
const LBL = { month: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] };
function accRange(q) {
  if (q.range === 'day') { const d = /^\d{4}-\d{2}-\d{2}$/.test(q.date || '') ? q.date : dayKey(); return { start: d, end: d, label: new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) }; }
  if (q.range === 'month') { const mk = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : monthKey(); return { start: mk + '-01', end: mk + '-31', label: new Date(mk + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' }) }; }
  if (q.range === 'year') { const y = /^\d{4}$/.test(q.year || '') ? q.year : dayKey().slice(0, 4); return { start: y + '-01-01', end: y + '-12-31', label: y }; }
  const ok = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  let from = ok(q.from) ? q.from : dayKey(), to = ok(q.to) ? q.to : dayKey();
  if (from > to) [from, to] = [to, from];
  return { start: from, end: to, label: `${from} → ${to}` };
}
function account(db, q) {
  const { start, end, label } = accRange(q);
  const F = moneyFlows(db);
  const open = +db.settings.openingBalance || 0;
  const days = [...new Set([...Object.keys(F.sell), ...Object.keys(F.cost), ...Object.keys(F.inn), ...Object.keys(F.out), ...Object.keys(F.store), ...Object.keys(F.back)])].sort();
  let bf = open;
  for (const d of days) { if (d >= start) break; bf += (F.sell[d] || 0) - (F.cost[d] || 0) + (F.inn[d] || 0) - (F.out[d] || 0) - (F.store[d] || 0) + (F.back[d] || 0); }
  const inRange = days.filter(d => d >= start && d <= end);
  if (q.range === 'year') {
    /* one row per month: aggregate flows, running balance month to month */
    const months = [...new Set(inRange.map(d => d.slice(0, 7)))];
    const rows = months.map(mk => {
      const dd = inRange.filter(d => d.startsWith(mk));
      const sell = dd.reduce((s, d) => s + (F.sell[d] || 0), 0), cost = dd.reduce((s, d) => s + (F.cost[d] || 0), 0);
      const inn = dd.reduce((s, d) => s + (F.inn[d] || 0), 0), out = dd.reduce((s, d) => s + (F.out[d] || 0), 0);
      const store = dd.reduce((s, d) => s + (F.store[d] || 0), 0), back = dd.reduce((s, d) => s + (F.back[d] || 0), 0);
      const balance = bf + sell - cost + inn - out - store + back;
      const row = { day: mk + '-01', label: new Date(mk + '-02T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }), bf, sell, cost, inn, out, store, back, balance };
      bf = balance;
      return row;
    });
    return finishAccount(db, q, { start, end, label, bf, rows, entries: (db.cashEntries || []).filter(en => { const d = dayKey(en.when); return d >= start && d <= end; }).sort((a, b) => b.when - a.when) });
  }
  const rows = inRange.map(d => {
    const sell = F.sell[d] || 0, cost = F.cost[d] || 0, inn = F.inn[d] || 0, out = F.out[d] || 0, store = F.store[d] || 0, back = F.back[d] || 0;
    const balance = bf + sell - cost + inn - out - store + back;
    const label = q.range === 'year'
      ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' })
      : `${d.slice(8, 10)}/${d.slice(5, 7)}`;
    const row = { day: d, label, bf, sell, cost, inn, out, store, back, balance };
    bf = balance;
    return row;
  });
  return finishAccount(db, q, { start, end, label, bf, rows, entries: (db.cashEntries || []).filter(en => { const d = dayKey(en.when); return d >= start && d <= end; }).sort((a, b) => b.when - a.when) });
}
function finishAccount(db, q, { start, end, label, bf, rows, entries }) {
  const opening = rows.length ? rows[0].bf : bf;
  const closing = rows.length ? rows[rows.length - 1].balance : bf;
  const t = k => rows.reduce((s, r) => s + r[k], 0);
  const P = pots(db), inHand = METHODS.reduce((s, k) => s + P[k].available, 0);
  const stored = (db.stored || []).map(storedView).sort((a, b) => b.at - a.at);
  return { range: q.range || 'day', label, start, end, opening, rows, entries,
    pots: P, methods: METHODS, matrix: matrix(db, start, end), stored, storedTotal: stored.reduce((s, x) => s + x.left, 0), inHand,
    totals: { sell: t('sell'), cost: t('cost'), inn: t('inn'), out: t('out'), store: t('store'), back: t('back'), closing } };
}
/* ---------- Sales drill: cuisine -> item -> bills ---------- */
function salesRange(db, q) {
  const { start, end } = accRange(q);
  const paid = db.orders.filter(o => {
    const t = o.status === 'paid' ? o.paidAt : (o.paidEarly && o.status !== 'paid' ? o.earlyPayAt : null);
    if (!t) return false;
    const d = dayKey(t);
    return d >= start && d <= end;
  });
  const money = takings(db).filter(x => x.day >= start && x.day <= end), billCount = paid.length, amt = sum(money);
  const itemCount = paid.reduce((s, o) => s + o.items.reduce((a, i) => a + i.qty, 0), 0);
  return { paid, money, billCount, itemCount, amt };
}
/* one restaurant in the totals of an organisation (org.js): the same numbers as its own Sales and Account pages */
function figures(db, from, to) {
  const { paid, money, billCount, itemCount, amt } = salesRange(db, { from, to }), F = moneyFlows(db), days = {}, methods = {};
  const at = d => days[d] = days[d] || { sales: 0, orders: 0, exp: 0 };
  paid.forEach(o => { at(dayKey(o.status === 'paid' ? o.paidAt : o.earlyPayAt)).orders++; });
  money.forEach(x => { at(x.day).sales += x.amount; methods[x.method] = (methods[x.method] || 0) + x.amount; });
  Object.keys(F.cost).filter(d => d >= from && d <= to).forEach(d => { at(d).exp = F.cost[d]; });
  return { sales: amt, orders: billCount, items: itemCount, exp: Object.values(days).reduce((s, x) => s + x.exp, 0), days, methods, sold: sales(db, { from, to, level: 'item' }).rows };
}
function sales(db, q) {
  const { start, end, label } = accRange(q);
  const { paid, billCount, itemCount, amt } = salesRange(db, q);
  const level = ['cuisine', 'item', 'bills'].includes(q.level) ? q.level : 'cuisine';
  if (level === 'cuisine') {
    const by = {};
    paid.forEach(o => o.items.forEach(i => { const k = i.cat || 'Other'; by[k] = by[k] || { qty: 0, amt: 0 }; by[k].qty += i.qty; by[k].amt += (i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty; }));
    const rows = Object.entries(by).map(([cat, v]) => ({ cat, ...v })).sort((a, b) => b.amt - a.amt);
    const own = paid.filter(o => o.rentDue || o.extra); if (own.length) rows.push({ cat: 'Rent and extras', other: true, qty: own.length, amt: own.reduce((s, o) => s + (o.rentDue || 0) + (o.extra || 0), 0) });
    return { level, label, rows, totals: { billCount, itemCount, amt } };
  }
  if (level === 'item') {
    const by = {};
    paid.forEach(o => o.items.forEach(i => {
      const cat = i.cat || 'Other';
      if (q.cat && cat !== q.cat) return;
      const k = i.menuId || i.name;
      by[k] = by[k] || { menuId: i.menuId || null, name: i.name, cat, qty: 0, amt: 0, bills: 0 };
      by[k].qty += i.qty; by[k].amt += (i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty; by[k].bills++;
    }));
    const rows = Object.values(by).sort((a, b) => b.amt - a.amt);
    const catTot = rows.reduce((s, r) => { s.qty += r.qty; s.amt += r.amt; return s; }, { qty: 0, amt: 0 });
    return { level, label, cat: q.cat || null, rows, totals: { billCount, itemCount: catTot.qty, amt: catTot.amt } };
  }
  const rows = [];
  paid.forEach(o => o.items.forEach(i => {
    if (q.menuId ? i.menuId !== q.menuId : i.name !== q.name) return;
    rows.push({ id: o.id, no: o.no, token: o.token || null, takeaway: !!o.takeaway, tableName: o.tableName || null, when: o.paidAt || o.earlyPayAt, method: o.method || null, qty: i.qty, amt: (i.price + (i.sel || []).reduce((t, x) => t + x.d, 0)) * i.qty, total: o.total });
  }));
  rows.sort((a, b) => b.qty - a.qty || b.amt - a.amt);
  const name = rows.length ? (q.name || '') : '';
  return { level: 'bills', label, name, rows, totals: { qty: rows.reduce((s, r) => s + r.qty, 0), amt: rows.reduce((s, r) => s + r.amt, 0) } };
}
/* ---------- Discounts report: every discount given, by coupon, reference and person ---------- */
function discounts(db, q) {
  const { start, end, label } = accRange(q);
  const inR = t => { const d = dayKey(t); return d >= start && d <= end; };
  const rows = [];
  db.orders.forEach(o => {
    const t = o.status === 'paid' ? o.paidAt : o.paidEarly ? o.earlyPayAt : null;
    if (!t || !inR(t) || !(o.disc > 0)) return;
    rows.push({ id: o.id, no: o.bookingId ? 'B-' + o.bookNo : '#' + o.no, date: dayKey(t), channel: o.bookingId ? 'Booking' : o.takeaway ? 'Takeaway' : 'Table',
      kind: o.bookingId ? 'Booking food' : o.discCoupon ? 'Coupon' : 'Manual', coupon: o.discCoupon || '', ref: o.discRef || '', by: o.discBy || '', base: o.sub || 0, disc: o.disc });
  });
  (db.bookings || []).forEach(b => {
    const sd = b.spaceDisc; if (!sd || !sd.type) return;
    const o = db.orders.find(x => x.id === b.orderId) || b.kept;
    const t = o && (o.status === 'paid' ? o.paidAt : o.paidEarly ? o.earlyPayAt : null);
    if (!t || !inR(t) || !(o.sdisc > 0)) return;
    rows.push({ id: b.id, no: 'B-' + b.no, date: dayKey(t), channel: 'Booking', kind: 'Booking rent', coupon: sd.coupon || '', ref: sd.ref || '', by: sd.by || b.by || '', base: (o.rentDue || 0) + (o.extra || 0), disc: o.sdisc });
  });
  rows.sort((a, b) => b.date.localeCompare(a.date));
  /* why each discount was given: a coupon means a campaign; a written reference without a coupon
     means the customer knows the owner; neither is unattributed. The buckets never mix. */
  rows.forEach(r => { r.why = r.coupon ? 'camp' : r.ref ? 'ref' : 'plain'; });
  const group = k => { const m = {}; rows.forEach(r => { const key = r[k]; if (!key) return; (m[key] = m[key] || { uses: 0, amt: 0, camp: 0 }); m[key].uses++; m[key].amt += r.disc; if (r.coupon) m[key].camp += r.disc; }); return Object.entries(m).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amt - a.amt); };
  const bucket = r => r.coupon || (r.ref ? 'Knowing owner (no coupon)' : 'Unattributed');
  const cm = {}; rows.forEach(r => { const k = bucket(r); (cm[k] = cm[k] || { uses: 0, amt: 0 }); cm[k].uses++; cm[k].amt += r.disc; });
  const byCampaign = Object.entries(cm).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amt - a.amt);
  const total = rows.reduce((s, r) => s + r.disc, 0);
  const refs = [...new Set([...db.orders.map(o => o.discRef), ...(db.bookings || []).map(b => b.spaceDisc && b.spaceDisc.ref)].filter(Boolean))].sort();
  return { label, start, end, rows, total, bills: rows.length, couponTotal: rows.filter(r => r.coupon).reduce((s, r) => s + r.disc, 0), refTotal: rows.filter(r => r.ref).reduce((s, r) => s + r.disc, 0),
    campTotal: rows.filter(r => r.why === 'camp').reduce((s, r) => s + r.disc, 0), knowTotal: rows.filter(r => r.why === 'ref').reduce((s, r) => s + r.disc, 0), plainTotal: rows.filter(r => r.why === 'plain').reduce((s, r) => s + r.disc, 0),
    byCoupon: group('coupon'), byRef: group('ref'), byStaff: group('by'), byCampaign, refs };
}
/* ---------- coupon conditions, checked the same way on the server and the screen ---------- */
const CHANNELS = ['Table', 'Takeaway', 'Booking food', 'Booking rent'];
function couponCheck(db, code, { sub = 0, channel = 'Table', phone = '' } = {}, day = dayKey()) {
  const cp = (db.coupons || []).find(c => c.code === code && !c.deletedAt);
  if (!cp) return { error: 'No coupon called ' + code };
  if (!cp.on) return { error: code + ' is switched off' };
  if (cp.from && day < cp.from) return { error: code + ' starts on ' + cp.from };
  if (cp.until && day > cp.until) return { error: code + ' ended on ' + cp.until };
  if (!(cp.channels || {})[channel]) return { error: code + ' does not apply to ' + channel.toLowerCase() };
  if (cp.min && sub < cp.min) return { error: code + ' needs a bill of at least \u09f3' + cp.min.toLocaleString('en-IN') };
  const uses = db.orders.filter(o => o.discCoupon === code).length + (db.bookings || []).filter(b => b.spaceDisc && b.spaceDisc.coupon === code).length;
  if (cp.usesMax && uses >= cp.usesMax) return { error: code + ' has already been used ' + uses + ' times' };
  if (cp.perPhone && phone && db.orders.filter(o => o.discCoupon === code && o.customerPhone === phone).length >= cp.perPhone) return { error: code + ' was already used for this phone' };
  return { cp };
}
/* the next day a monthly recurring cost falls due, clamped to the length of the month */
function recDue(r, now = Date.now()) {
  const today = dayKey(now), mk = today.slice(0, 7), dom = Math.min(31, Math.max(1, Math.round(+r.dom || 1)));
  const clamp = m2 => { const d = new Date(Date.parse(m2 + '-01T12:00:00Z')); const len = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); return m2 + '-' + String(Math.min(dom, len)).padStart(2, '0'); };
  const thisDue = clamp(mk);
  return thisDue >= today ? thisDue : clamp(nextMonth(mk));
}
/* ---------- the bell: booking reminders and daily due-payment reminders ---------- */
function reminders(db, now = Date.now()) {
  const n = db.settings.notifs || {}, out = [], today = dayKey(now);
  const atTime = (d, hm) => Date.parse(d + 'T' + (hm || '09:00') + ':00+06:00');
  const addD = (d, k) => dayKey(Date.parse(d + 'T12:00:00Z') + k * 86400000);
  const fmtD = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Dhaka' });
  const clock = m => { const h = Math.floor(m / 60); return (h % 12 || 12) + ':' + String(m % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); };
  (db.bookings || []).forEach(b => {
    if (!['ok', 'hold', 'here'].includes(b.status) || b.d < addD(today, -1)) return;
    const start = Date.parse(b.d + 'T00:00:00+06:00') + b.from * 60000, end = Date.parse(b.d + 'T00:00:00+06:00') + b.to * 60000;
    const push = (id, at, title, sub) => { if (at <= now && now < end) out.push({ id: id + ':' + b.id, kind: 'booking', at, title, sub }); };
    const info = `${b.title} \u00b7 ${fmtD(b.d)} \u00b7 ${clock(b.from)} \u00b7 ${b.guests} guests`;
    if (n.advOn !== false) push('adv', atTime(addD(b.d, -(n.advDays || 2)), n.dayAt), `In ${n.advDays || 2} days \u00b7 ${b.name}`, info);
    if (n.dayOn !== false) push('day', atTime(b.d, n.dayAt), `Today \u00b7 ${b.name}`, info);
    if (n.beforeOn !== false) push('before', start - (n.beforeVal || 2) * (n.beforeUnit === 'minutes' ? 60000 : 3600000), `Starts soon \u00b7 ${b.name}`, info);
    (n.extra || []).forEach((x, i) => { if (x.on !== false) push('x' + i, start - (x.val || 1) * (x.unit === 'minutes' ? 60000 : x.unit === 'days' ? 86400000 : 3600000), `Reminder \u00b7 ${b.name}`, info); });
  });
  if (n.dueOn !== false) (db.expenses || []).filter(e => e.due && !e.paidOn).forEach(e => {
    const at = atTime(today, n.dueAt);
    if (at <= now) out.push({ id: 'due:' + e.id + ':' + today, kind: 'due', at, title: `${e.details || e.cat} \u09f3${e.amount.toLocaleString('en-IN')} \u2014 ${e.dueDate < today ? 'overdue' : e.dueDate === today ? 'due today' : 'due ' + fmtD(e.dueDate)}`, sub: 'Entered ' + fmtD(e.date) + ' \u00b7 reminds daily until paid' });
  });
  if (n.recOn !== false) (db.recurring || []).forEach(r => {
    const due = recDue(r, now), lead = n.advDays || 2;
    const at = atTime(addD(due, -lead), n.dayAt), end = Date.parse(due + 'T23:59:59+06:00');
    if (at <= now && now <= end) {
      const days = Math.round((Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000);
      out.push({ id: 'rec:' + r.id + ':' + due, kind: 'rec', at, title: `${days <= 0 ? 'Due today' : days === 1 ? 'Tomorrow' : 'In ' + days + ' days'} \u00b7 ${r.label} \u09f3${r.amount.toLocaleString('en-IN')}`, sub: `Recurring \u00b7 day ${r.dom} each month${r.cat ? ' \u00b7 ' + r.cat : ''}` });
    }
  });
  return out.sort((a, b) => b.at - a.at).slice(0, 60);
}
module.exports = { TZ, VERSION, dayKey, monthKey, dhakaTs, hm, rnd, pick, uid, nextMonth, CATS, EXP_CATS, UNCATEGORIZED, UNC_COLOR,
  pickSel, mkItem, totals, takings, besides, keptIn, mkOrder, saneOpts, validateSel, seed, summary, state, catList, catHas, catMove, uncLast, catUsage, prune, migrateMenu, DB_VERSION, TRASH_DAYS, goLive, toTrash, restoreTrash, orderLabel, lineAmount, account, sales, figures,
  calcShiftHours, calcPayroll, slRecalcPayroll, slEnsurePayroll, slAudit, SL_RULES_DEF,
  pots, METHODS, storedLeft, storedView, matrix, discounts, couponCheck, CHANNELS, reminders, recDue };
