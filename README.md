# MegaPOS 🖥️ 🍛

A fast, offline-first POS + restaurant management system for multi-cuisine restaurants.
Two deployment modes, same app:

| Mode | Where | Storage | Needs internet? |
|---|---|---|---|
| **Cloud** (Vercel) | `https://your-app.vercel.app` — reachable from anywhere | Vercel Postgres (Neon) | Yes |
| **Local** (mini PC) | `http://<mini-pc-ip>:3000` on restaurant Wi-Fi | `data/db.json` file | **No** |

---

## Run it locally (mini PC / offline)

```bash
npm install        # once (installs the pg driver; not used in local mode)
npm start          # or: node server.js
```

Server listens on **port 3000**. On the same Wi‑Fi network:

- Waiter tablets / phones → `http://<mini-pc-ip>:3000`
- Admin panel → the **POS ⇄ Admin** toggle (top-left, next to the logo) or `#/admin`

Give the mini PC a **static IP** in your router so tablets always find it. Local mode needs **zero configuration** — data is written atomically to `data/db.json`.

## Deploy it online (Vercel)

1. Push this repo to GitHub (already at [DarkenHunter/MegaPOS](https://github.com/DarkenHunter/MegaPOS)).
2. On [vercel.com](https://vercel.com) → **Add New → Project → Import** the repo → **Deploy** (framework: Other, no build command — it just works).
3. **Connect the database** (required): Project → **Storage → Create Database → Postgres (Neon)** → Connect. Vercel sets `DATABASE_URL` automatically → **redeploy** once.
4. **Turn off Deployment Protection** (important): Project → **Settings → Deployment Protection → Vercel Authentication: Disabled**. Otherwise every tablet gets redirected to a Vercel login page instead of the POS.
5. Open your production domain (shown on the project page) — it seeds demo data on first load. **Settings → Clear all data** when going live.

How it works on Vercel: `public/` is served by the CDN (app shell + assets), and `api/[...path].js` is a catch-all serverless function handling every `/api/*` route. Without a connected database the API returns a clear 503 telling you to connect one (serverless hosting can't store files). Any Postgres works — Neon, Supabase, Railway — just set `DATABASE_URL`.

**Recommended:** set the function region to **Singapore (sin1)** in *Settings → Functions* for the lowest latency from Bangladesh.

Notes: data is stored as a single gzip-compressed JSON blob with row-locked transactions (safe with multiple tablets). Tablets poll every ~6 s on cloud (~2 s local). Paid bills older than 60 days are pruned automatically — export/backup via a Postgres dump if you want history forever.

## Screens

| Route | What it does |
|---|---|
| `#/tables` | Floor-by-floor table cards: free / cooking / ready / bill asked, live totals. Tap a free table → guests → order. **POS ⇄ Admin** toggle (top-left). |
| `#/t/<order>` | Menu grid with **category › subcategory** filtering (Bangla › Biryani, Turkish › Grill, …), Bangla names + descriptions, quantities, cooking notes, add-ons after sending. Items with choices show "◦ n options" — a chooser (e.g. **Turkish rice / Naan / 50-50**) opens before adding. Choices appear as chips on the ticket and kitchen KOT. Bottom row: **Send to kitchen · Bill · Print**. Bill opens a **review popup** where any item can be removed before payment and a **discount** applied (% or flat ৳ — VAT recalculates on the discounted amount); Print emits a **58 mm POS receipt** (pre-bill or paid; shows Subtotal → Discount → TOTAL → Customer paid → Returned when applicable — set your browser print dialog to the 58 mm thermal printer, margins None). **Cash** payments open a change-calculator popup: enter what the customer handed over → see Return amount → confirm auto-prints the final receipt. |
| `#/kitchen` | Kitchen board — KOTs the instant a waiter sends them; Mark Ready / Served. Orange bar if any table has items not yet sent. |
| `#/orders`, `#/bills` | Open orders; today's paid bills by method. |
| `#/admin` | Dashboard: cash drawer, Cash / bKash·Bangla QR / Nagad / Card split, sales by cuisine, top sellers, 30-day sales curve, expense gauge, net profit. |
| `#/admin/expenses` | Expense register: categories (food stock, salary, rent, electricity, gas, operations…), receipt flag, month paging, profit strip. |
| `#/admin/staff` | **ShiftLoop staff system** — 6 sub-tabs: **Dashboard** (bento: team card, payroll plan bars, attendance arc gauge, payout trend charts, today's arrival/departure with clock-in/out), **Schedule** (Mon–Sun roster grid, editable Morning/Evening/Split presets, custom & overnight shifts with breaks, copy last week, weekly-hours cap warning, labor cost estimate), **Attendance** (clock-in/out with auto **Late**/**Early Leave** flagging & auto-penalties, manual punch fix with mandatory audit note), **Leave** (paid/sick/unpaid/early-exit requests with approval flow updating balances & payroll), **Payroll** (monthly sheet: base, OT ×1.5, bonus, tips, penalties, advances, unpaid-absence deduction, printable payslip, batch pay, CSV export), **Staff** (directory cards, add/edit/deactivate). Rules (grace, caps, penalties, multipliers) editable in Settings ⚙. |
| `#/admin/menu` | Dishes (EN+BN, price, description, **subcategory** with autocomplete) + **option groups** with optional price deltas (`Large | +50`). Availability toggle. |
| `#/admin/settings` | Restaurant name, **VAT rate** (default 5%), demo-data controls, storage badge. |

## Dish options (choices per dish)

Dishes can require a choice before adding — the **Add** button stays disabled until every
group has a pick. Options can add to the price (`Less Ice | +10` → billed ৳70 not ৳60).
The server re-validates every choice — wrong labels and forged deltas are rejected.
Seeded examples: platters ask **Side: Turkish Rice (Basmati) / Naan / 50/50 Rice & Naan**;
Regular Naan asks **Plain / Butter**.

## Data & backup

- **Local mode:** everything in `data/db.json` — copy that file to a USB drive to back up; put it back to restore.
- **Cloud mode:** everything in your Postgres database — survives redeploys. Back up with any Postgres tool.
- Demo data (~30 days of sales) is generated on first run so the dashboard looks alive. Going live: **Settings → Clear all data** (menu & tables stay, bills/expenses reset).

## Payments & VAT (Bangladesh)

- Bill shows **VAT 5%** by default (restaurant rate) — change in Settings; 15% inside 3‑star+ hotels / with a licensed bar.
- Cash / bKash / Nagad / Card buttons at payment. **Bangla QR** (one QR for all MFS + banks, mandatory since Jul 2026) can be printed for the counter — customers scan it, no integration needed; mark the sale by method.
- **NBR EFD/SDC**: when you enlist with NBR, the SDC connects to a POS like this one. The bill structure (serial, date/time, items, subtotal, VAT rate & amount, total) is kept Mushak 6.3-friendly.

## Hardware (Dec 2026 prices)

| Item | Pick | Price |
|---|---|---|
| Mini PC (local mode server) | Intel N100, 16 GB RAM | ৳25,000–30,500 |
| Wi‑Fi 6 router | TP-Link Archer AX12 | ৳4,490 |
| Receipt/KOT printers ×2 | Rongta RP335 80 mm LAN | ৳5,700–6,500 each |
| Cash drawer | Rongta RT-335 (RJ11) | ৳3,900 |
| Waiter tablets ×3 | Galaxy Tab A11 / Teclast P30T | ৳17,000–18,000 each |
| UPS | 650VA for server+router | ৳3,650–7,200 |

Cloud mode skips the mini PC entirely — any browser/tablet with internet works.

## License

**All rights reserved.** Free for personal, educational and non-commercial use — **commercial use (running your business with it, hosting/reselling it) requires written permission** from the author. See [LICENSE](LICENSE). Commercial licensing: contact [DarkenHunter](https://github.com/DarkenHunter).

## Tech notes

- Node.js ≥ 18. One runtime dependency (`pg`, used only in cloud mode). No build step; frontend is vanilla JS/CSS (Inter + Noto Sans Bengali).
- Same API handler for local and serverless: `api.js` → `store.js` picks file or Postgres storage automatically (`DATABASE_URL`).
- Sent items are immutable, busy tables reject double-booking, and every mutation runs in a transaction (row-locked on Postgres, serialized on file).
