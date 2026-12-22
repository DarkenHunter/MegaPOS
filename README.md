# Spice Route POS 🍛

A fast, offline-first POS + restaurant management system built for a multi-cuisine restaurant.
**Zero dependencies** — one Node.js file serves everything. Runs on any mini PC and works with no internet.

---

## Run it

```bash
cd pos-app
npm start          # or: node server.js
```

The server listens on **port 3000**. On the same Wi‑Fi network open:

- Waiter tablets / phones → `http://<mini-pc-ip>:3000` (e.g. `http://192.168.0.105:3000`)
- Admin panel → same address, then **Dashboard** tab (or `#/admin`)

Find the mini PC's IP in your router's device list (or run `ip addr`). Give it a **static IP** so tablets always find it.

## Screens

| Route | What it does |
|---|---|
| `#/tables` | Floor-by-floor table cards: free / cooking / ready / bill asked, live totals. Tap a free table → guests → order. **POS ⇄ Admin** toggle button sits on the left, next to the logo (black in POS mode, purple in admin mode). |
| `#/t/<order>` | Order screen: menu grid with Bangla names + descriptions, category chips (incl. **Turkish, Arabian, Bread, Salad**), quantities, cooking notes, add-ons after sending. Items with choices show an "◦ n options" badge — tapping opens a chooser (e.g. **Turkish rice / Naan / 50-50**) before adding. Chosen options appear as purple chips on the ticket and on the kitchen KOT. |
| `#/kitchen` | Kitchen board — KOTs appear the instant a waiter sends them (with the chosen options); Mark Ready / Served. Orange bar warns if any table has items not yet sent. |
| `#/orders`, `#/bills` | All open orders; today's paid bills by method. |
| `#/admin` | Dashboard: cash drawer, collection split (Cash / bKash·Bangla QR / Nagad / Card), sales by cuisine, top sellers, 30-day sales curve, expense gauge, net profit. |
| `#/admin/expenses` | Expense register: date, category, paid-by, receipt flag, month paging, profit strip. |
| `#/admin/menu` | Add/edit dishes (EN+BN names, price, description) and **option groups** — e.g. group "Side" with choices `Turkish Rice (Basmati)`, `Naan`, `50/50 Rice & Naan`; a choice can carry an extra price like `Large | +50`. Availability toggle for 86'd items. |
| `#/admin/settings` | Restaurant name, **VAT rate** (default 5%), demo-data controls. |

## Dish options (choices per dish)

Dishes can require the customer to pick an option before adding: the POS opens a chooser
(the **Add** button stays disabled until every group has a pick). Options can add to the
price (`Less Ice | +10` → billed ৳70 instead of ৳60). The server re-validates every choice
against the menu — wrong labels and forged price deltas are rejected. Seeded examples:
all platters ask **Side: Turkish Rice (Basmati) / Naan / 50/50 Rice & Naan**, and Regular
Naan asks **Plain / Butter**.

## Data & backup

- Everything lives in **`data/db.json`** (single file, atomic writes, Asia/Dhaka day boundaries).
- Back it up regularly: copy `data/db.json` to a USB drive or a second folder. The demo includes ~30 days of generated sales so the dashboard looks alive — when going live, open **Settings → Clear all data** (keeps menu & tables, wipes sample bills/expenses).
- Restore = stop server, put the backup file back, start server.

## Payments & VAT (Bangladesh)

- Bill shows **VAT 5%** by default (restaurant rate) — change the rate in Settings; 15% applies inside 3‑star+ hotels / with a licensed bar.
- Payment buttons are Cash / bKash / Nagad / Card. **Bangla QR** (one QR for all MFS + banks) can be printed and shown at the counter — it's scanned by the customer's app, so no POS integration is strictly required; mark the sale by method.
- **NBR EFD/SDC**: when you enlist with NBR (Genex installs the device free in Dhaka/Chattogram), the SDC connects to a POS like this one — the software provider cooperates in hooking up the print/API step. The bill structure here (serial no., date/time, items, subtotal, VAT rate & amount, total) is kept compatible with Mushak 6.3 expectations.

## Recommended hardware (Dec 2026 prices, startech/binary logic)

| Item | Pick | Price |
|---|---|---|
| Server (mini PC) | Intel N100, 16 GB RAM, 256–512 GB SSD | ৳25,000–30,500 |
| Wi‑Fi router | TP-Link Archer AX12 (Wi‑Fi 6) | ৳4,490 |
| Receipt/KOT printers ×2 | Rongta RP335 80 mm LAN thermal | ৳5,700–6,500 each |
| Cash drawer | Rongta RT-335 (RJ11) | ৳3,900 |
| Waiter tablets ×3 | Galaxy Tab A11 8.7″ / Teclast P30T | ৳17,000–18,000 each |
| Power backup | 650VA UPS (server+router) + mini-UPS (router) | ৳3,650–7,200 |

**≈ ৳82,000–95,000** for a 1-floor setup with 2–3 waiter tablets. Printer paper ~৳300–400/carton.

## Going live checklist

1. Mini PC + router on a UPS; printer and drawer to the counter PC.
2. `node server.js` on the mini PC; set its IP static.
3. Tablets: add the POS page to home screen (works like an app).
4. Settings → Clear all data → verify menu & prices → set VAT rate.
5. Print Bangla QR for the counter. Train: **send = kitchen starts cooking**.
6. Next steps (pluggable): ESC/POS receipt printing (Bangla via 1‑bit raster), KDS screens per station, Cloudflare Tunnel for remote dashboard access (free, needs a domain), EFD/SDC hookup.

## License

**All rights reserved.** Free for personal, educational and non-commercial use — **commercial use (running your business with it, hosting/reselling it) requires written permission** from the author. See [LICENSE](LICENSE). Commercial licensing: contact [DarkenHunter](https://github.com/DarkenHunter).

## Tech notes

- Node.js ≥ 18, no npm packages, no build step. Frontend is vanilla JS/CSS (Inter + Noto Sans Bengali).
- Polling keeps every tablet in sync (~3 s); order edits are optimistic and guarded server-side (sent items are immutable, busy tables reject double-booking).
