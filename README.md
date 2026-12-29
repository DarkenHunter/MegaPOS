# MegaPOS 🖥️ 🍛

A fast, offline-first POS + restaurant management system for multi-cuisine restaurants.
Two deployment modes, same app:

| Mode | Where | Storage | Needs internet? |
|---|---|---|---|
| **Cloud** (Vercel) | `https://your-app.vercel.app` — reachable from anywhere | Vercel Postgres (Neon) | Yes |
| **Local** (mini PC) | `http://<mini-pc-ip>:3000` on restaurant Wi-Fi | `data/db.json` file | **No** |
| **Both** (main computer) | At the restaurant from its own computer, and online from anywhere | The file, sent to Postgres all the time | Once in 5 days |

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

## Sign in

1. **First time:** open MegaPOS on the computer it runs on (`http://localhost:3000`). It asks for the owner's name, phone or email, and a password. From another device it asks for a setup code instead, so nobody on the Wi-Fi can take over a new restaurant.
2. **People:** *Settings → People and devices → Add person*. Owners and managers normally use a password; floor staff use a 4-digit PIN.
3. **Tablets:** sign in on the tablet as the owner or a manager who may manage people, open *Settings → People and devices*, choose **Connect this device** and sign out. After that the tablet shows the names of the people with a PIN. PINs do not work on any other device.
4. **Roles:** *Settings → Roles*. Owner, Manager, Cashier, Waiter and Kitchen are ready to use; all except Owner can be changed or deleted, and you can add your own from 37 permissions.
5. **Who did what:** *Settings → Activity*. Orders and sign-ins are listed for 7 days, everything else for 120 days.

**Owner forgot the password:** run this in the `pos-app` folder, then choose *Forgot password? → I have a setup code* on the sign-in page. The code works once, for 24 hours.

```bash
node manage.js owner-code                    # on the restaurant's own computer
node manage.js owner-code choros-gulshan     # cloud: DATABASE_URL must be set
```

Someone who types a wrong PIN or password 5 times has to wait 30 seconds, then longer after each new wrong try. A new PIN from the owner ends the wait.

## Deploy it online (Vercel)

1. Push this repo to GitHub (already at [DarkenHunter/MegaPOS](https://github.com/DarkenHunter/MegaPOS)).
2. On [vercel.com](https://vercel.com) → **Add New → Project → Import** the repo → **Deploy** (framework: Other, no build command — it just works).
3. **Connect the database** (required): Project → **Storage → Create Database → Postgres (Neon)** → Connect. Vercel sets `DATABASE_URL` automatically → **redeploy** once.
4. **Turn off Deployment Protection** (important): Project → **Settings → Deployment Protection → Vercel Authentication: Disabled**. Otherwise every tablet gets redirected to a Vercel login page instead of the POS.
5. **New restaurant only:** add the environment variable `MEGAPOS_SETUP=1` and redeploy, open your production domain once (it creates the sample data), then remove the variable. Without it, an empty database gives an error on purpose: a wrong `DATABASE_URL` must never look like a fresh restaurant. When you are ready to open, use **Settings → Start with real data**.
6. **Set up the owner (also once after updating from a version without sign-in):** add the environment variable `MEGAPOS_OWNER_CODE` with a secret of at least 12 letters and digits, redeploy, open your address and type it as the setup code. Then remove the variable. Until there is an owner, nobody can open the restaurant.

How it works on Vercel: `public/` is served by the CDN (app shell + assets), and `api/[...path].js` is a catch-all serverless function handling every `/api/*` route. Without a connected database the API returns a clear 503 telling you to connect one (serverless hosting can't store files). Any Postgres works — Neon, Supabase, Railway — just set `DATABASE_URL`.

**Recommended:** set the function region to **Singapore (sin1)** in *Settings → Functions* for the lowest latency from Bangladesh.

### Several restaurants in one database

One deployment serves them all. Each restaurant has its own address, `https://your-app.vercel.app/r/choros-gulshan`, with its own people. The first restaurant in the database is also at the plain address. Add restaurants in the MegaPOS console below, or with:

```bash
# DATABASE_URL must be set
node manage.js add-restaurant "Choros Gulshan"          # prints its id
node manage.js owner-code choros-gulshan                # one-time code for its owner
node manage.js add-organisation "Uttara Food Court" foodcourt    # or: branches
node manage.js link choros-gulshan uttara-food-court
node manage.js org-owner uttara-food-court "Salma" 01711000000     # an owner, with a link to choose a password
node manage.js list
node manage.js history choros-gulshan                   # what changed, newest first
```

Postgres itself keeps restaurants apart (row-level security with the restricted role `megapos_app`), so a mistake in the app cannot show one restaurant's records to another. Each restaurant has its own people, so a sign-in for one address does not work at another.

A restaurant can also have an address of its own: a separate deployment with the same `DATABASE_URL` and `MEGAPOS_RESTAURANT=choros-gulshan`. That address serves only this restaurant: no `/r/`, no `/o/`, and no console.

### A main computer: working without internet

A restaurant that uses MegaPOS online can have one **main computer** (Windows) at the counter. Orders, bills and payments then happen on that computer and on the tablets connected to it, with or without internet. Everything is sent online by itself (see *The free version* for how often).

1. Online, as the owner: **Settings → Internet → Connect a computer**. Download the installer on the computer at the counter and open it. It downloads Node, MegaPOS and all records into the user's own folder (`%LOCALAPPDATA%\MegaPOS`), and starts by itself with Windows. Windows asks once for permission, so tablets on the same network can connect. When another program uses number 3000, MegaPOS takes the next free one.
   One installer for every restaurant: `/api/sync/setup.bat` without a code. It asks for the code. Running it again repairs MegaPOS. *Start menu → MegaPOS → Remove MegaPOS* asks twice and keeps the records in Documents.
2. On the tablets, open the address shown in **Settings → Internet** on the main computer, or scan the code there.
3. A computer that already runs MegaPOS connects with the same code in its own **Settings → Internet**. You choose which records to keep; both sides are backed up first.

- **Online** you see everything, and can change the menu, prices, expenses, staff, people and settings. New orders and payments are switched off there, so two places cannot give the same bill number. If the same field is changed in both places, the later change is used and the other one is written in *Activity*.
- **No internet:** a reminder every evening, a warning after 3 days, and after 5 days no new orders until it connects. Open bills can still be paid. MegaPOS can give a code by phone for 3 more days (console → restaurant → *Main computer*), or one *Emergency unlock* code for everybody during a nationwide shutdown.
- **Updates** install at night, right after the computer is switched on before work begins, or with *Update now*. If a new version does not start, the old version and the records from just before come back.
- **Another computer:** make a new code and use it there. The old computer stops taking new orders. Let it connect first, so everything on it has been sent.
- To try it on one PC: `MEGAPOS_DATA_DIR=/some/folder PORT=3001 MEGAPOS_TEST_CLOCK=1 node server.js`. The last variable shows a bar with *Internet off*, *Evening*, *Day 3* and *Day 5*. Never set it in a real restaurant.

### The free version: day and night

Neon's free plan keeps the database awake for 400 hours a month and sends 5 GB. MegaPOS is built to stay inside that:

- **Marks of the clock.** All main computers send at the same minutes (:00, :10, :20…), so one wake-up serves every restaurant. MegaPOS counts the hours and sends less often when they run low.
- **Night.** From 2:00 to 8:00 nobody calls, unless a restaurant is still selling. Main computers may stay on.
- **When somebody looks.** While a restaurant is open on a screen online, its main computer sends every minute. *Send now* works at any time.
- **Pages rest.** A page online that nobody touches for 5 minutes pauses. A touch wakes it. Without a main computer, pages only rest at night when no order is open.
- **Little traffic.** Unchanged screens cost about 100 bytes, a sale about 2 KB, and a server that starts reads a compressed copy.

A restaurant without a main computer keeps the database awake as long as it is open. On the free plan every restaurant should have one.

*Console → Database* shows the hours, the space and the last copy, and switches between **Free** and **Paid**. After you upgrade in Neon choose *Paid*: everything is then sent at once. `MEGAPOS_NEON=free` or `paid` on the server decides instead of the button.

**In Neon:** set the size of the compute to 0.25 at most, or the hours run out sooner. **In Vercel:** the free plan is for personal, non-commercial use. Move to Pro before a restaurant pays you.

### A copy outside the database

- **By hand:** *Console → Database → Download a copy*, or `node manage.js copy-to <folder>`. One file holds every restaurant, organisation and payment, also sign-in secrets: keep it private. The older backups of each restaurant are not in it.
- **At night by itself:** make a bucket at Cloudflare R2 (or another store that understands S3) and set `MEGAPOS_COPY_URL=https://<account>.r2.cloudflarestorage.com/<bucket>`, `MEGAPOS_COPY_KEY`, `MEGAPOS_COPY_SECRET` and `CRON_SECRET` (any long secret) in Vercel. It keeps one file for each day of the month and one for each month. On the free plan it is made less often when there are many records.
- **Putting it back:** `node manage.js copy-back <file>`, with `DATABASE_URL` of an empty database. Main computers notice that the database is older than they are and send what is missing. Changes made online since the copy are lost.

### An own address for a restaurant

First get a domain, for example `megapos.com.bd`. Add the domain and `*.` in Vercel, then add to `redirects` in `vercel.json`:

```json
{ "source": "/", "has": [{ "type": "host", "value": "(?<rid>[a-z0-9-]+)\\.megapos\\.com\\.bd" }], "destination": "https://megapos.com.bd/r/:rid", "permanent": false }
```

`choros.megapos.com.bd` then opens `/r/choros`. A `*.` address needs the name servers of Vercel.

### The MegaPOS console (for the MegaPOS team)

Open `/console` on the address without `MEGAPOS_RESTAURANT`. There you add restaurants, open any of them, write down payments, switch features on and off, put back a changed setting, and restore backups.

1. **First person:** run `node manage.js team-code` (with `DATABASE_URL` set) and type the code at `/console`. Without a command line: set the environment variable `MEGAPOS_TEAM_CODE` to a secret of at least 12 letters and digits, redeploy, type it, then remove the variable. It stops working once there is an admin.
2. **Phone:** signing in always needs a 6-digit code from an authenticator app such as Google Authenticator, because this console opens every restaurant.
3. **More people:** *Team → Add person*. Support cannot touch payments, dates, features for everyone, the team, or delete a restaurant.
4. **Lost the phone or password:** another admin makes a new code in *Team*, or use `node manage.js team-code` again with the same email.

- **Inside a restaurant** a yellow bar says so on every screen. A backup is made before your first change, and the restaurant sees your changes in *Settings → Activity → MegaPOS support*.
- **Subscription:** when the last paid day is over, the owner is reminded for 7 days. After that new orders stop; open bills, viewing and downloads keep working. Restaurants with no end date, such as those from before the console, never stop.
- **Deleting a restaurant** (open it, then *Delete restaurant*; admins only, and you type its name) closes it but keeps its data; *Restore restaurant* brings it back.

### Organisations: branches and food courts

Add one in the console under *Organisations*, with its first owner, and add restaurants to it. The owner gets a link, chooses a password, and signs in at `/o/<id>`.

| | Branches of one owner | Food court |
|---|---|---|
| Sees at first | Everything | Sales, expenses and menu |
| Seeing more | *Restaurants and access*: works at once | The owner of the stall is asked first |
| Opening a restaurant | Yes | Only if the stall owner allows *Can edit* |

- **Stall owners decide** in *Settings → Organisation*. They can take back any part at any time, also sales. MegaPOS cannot answer for them. With a main computer they do this online.
- **People:** the owner adds people, such as an accountant, and chooses what they see and for which restaurants. Nobody can give more than they have. Only MegaPOS adds or removes owners.
- **Numbers** are read live from each restaurant and are the same as on its own Sales and Account pages. If something is missing (not shared, a main computer that missed its time to send, a restaurant that cannot be read), the page and the download say so.
- **Bills** are shown without the names and phone numbers of customers.
- **Working inside a restaurant:** a purple bar says where you came from. A backup is made before the first change, and the restaurant sees the changes in *Settings → Activity → Organisation*.

**Updating from the older single-restaurant version:** nothing to do. The first request moves the data into the new tables and compares every record before finishing. The old table `megapos_state` is left as it was. Changes made after the move are only in the new tables.

Notes: every order, bill, menu item, expense and setting is its own row; changes to one restaurant wait in line, other restaurants are not affected (safe with multiple tablets). Tablets poll every ~2 s on a main computer; online every 6 to 30 s, depending on the plan of the database. Paid bills are never deleted automatically.

## Screens

| Route | What it does |
|---|---|
| `#/tables` | Floor-by-floor table cards: free / cooking / ready / bill asked, live totals. Tap a free table → guests → order. **POS ⇄ Admin** toggle (top-left). |
| `#/t/<order>` | Menu grid with **category › subcategory** filtering (Bangla › Biryani, Turkish › Grill, …), Bangla names + descriptions, quantities, cooking notes, add-ons after sending. Items with choices show "◦ n options" — a chooser (e.g. **Turkish rice / Naan / 50-50**) opens before adding. Choices appear as chips on the ticket and kitchen KOT. Bottom row: **Send to kitchen · Bill · Print**. Bill opens a **review popup** where any item can be removed before payment and a **discount** applied (% or flat ৳ — VAT recalculates on the discounted amount); Print emits a **58 mm POS receipt** (pre-bill or paid; shows Subtotal → Discount → TOTAL → Customer paid → Returned when applicable — set your browser print dialog to the 58 mm thermal printer, margins None). **Cash** payments open a change-calculator popup: enter what the customer handed over → see Return amount → confirm auto-prints the final receipt. |
| `#/kitchen` | Kitchen board — KOTs the instant a waiter sends them; Mark Ready / Served. Orange bar if any table has items not yet sent. |
| `#/bookings`, `#/b/<booking>` | Book a table, several tables, a **lounge** (a room without tables) or a **whole floor**. Day plan, month and list. A booking opens the same order screen as a table: food, kitchen tickets, bill, plus rent, other charges and advances. |
| `#/orders`, `#/bills` | Open orders; today's paid bills by method. |
| `#/admin` | Dashboard: cash drawer, Cash / bKash·Bangla QR / Nagad / Card split, sales by cuisine, top sellers, 30-day sales curve, expense gauge, net profit. |
| `#/admin/expenses` | Expense register: categories (food stock, salary, rent, electricity, gas, operations…), receipt flag, month paging, profit strip. |
| `#/admin/staff` | **ShiftLoop staff system** — 6 sub-tabs: **Dashboard** (bento: team card, payroll plan bars, attendance arc gauge, payout trend charts, today's arrival/departure with clock-in/out), **Schedule** (Mon–Sun roster grid, editable Morning/Evening/Split presets, custom & overnight shifts with breaks, copy last week, weekly-hours cap warning, labor cost estimate), **Attendance** (clock-in/out with auto **Late**/**Early Leave** flagging & auto-penalties, manual punch fix with mandatory audit note), **Leave** (paid/sick/unpaid/early-exit requests with approval flow updating balances & payroll), **Payroll** (monthly sheet: base, OT ×1.5, bonus, tips, penalties, advances, unpaid-absence deduction, printable payslip, batch pay, CSV export), **Staff** (directory cards, add/edit/deactivate). Rules (grace, caps, penalties, multipliers) editable in Settings ⚙. |
| `#/admin/menu` | Dishes (EN+BN, price, description, **subcategory** with autocomplete) + **option groups** with optional price deltas (`Large | +50`). Availability toggle. |
| `#/admin/people`, `#/admin/roles`, `#/admin/activity`, `#/admin/recovery`, `#/admin/internet` | People and devices, roles, who did what, deleted things and backups, and the main computer. Each person only sees the pages of their role. |
| `#/admin/bookset` | Lounges and their rent, which floors can be booked, **Lock booked tables / floors** (both off at first), lunch and dinner times. |
| `#/admin/settings` | Restaurant name, **VAT rate** (default 5%), **service charge** (default 0%), demo-data controls, storage badge. **Menu and expense categories:** hold one and drag it to change the order (or arrow keys on the dots). The order screen, the Menu page and the lists follow it; Uncategorized always stays last. |

## Dish options (choices per dish)

Dishes can require a choice before adding — the **Add** button stays disabled until every
group has a pick. Options can add to the price (`Less Ice | +10` → billed ৳70 not ৳60).
The server re-validates every choice — wrong labels and forged deltas are rejected.
Seeded examples: platters ask **Side: Turkish Rice (Basmati) / Naan / 50/50 Rice & Naan**;
Regular Naan asks **Plain / Butter**.

## Bookings

- Every booking has an order from the start. It waits: no bill number, not on the kitchen board, but the kitchen sees it under **Coming from bookings**.
- **Food goes to the kitchen** when someone presses Send, or by itself 45 minutes before the guests come (a switch on each booking). For that MegaPOS must be open on one screen; only one screen sends it.
- **On the day**: **Guests are here** opens the table, lounge or floor. A lounge shows on the Tables page only on the day it is booked, until the bill is paid.
- **Locks are off at first**: a booking is only shown, other guests can still sit there. A lounge is never given twice. With a lock on, nobody else can sit there from 30 minutes, 1 hour, 2 hours or the whole day before.
- **Advance** counts as money received on the day it is paid, and comes off the last bill. Cancelling asks how much is given back; what is kept stays income.
- **Rent and other charges** are on the bill, never on a kitchen ticket. A lounge or floor can be free from an amount of food. A booking ends at midnight at the latest.
- One switch in the MegaPOS console (feature **Bookings**) turns it off for a restaurant.

## Data & backup

- **Local mode:** everything is in the `data` folder: `db.json` (now), `db.prev.json` (the copy before the last change) and `backups/`. Set `MEGAPOS_DATA_DIR` to use another folder.
- **Cloud mode:** everything is in your Postgres database and survives redeploys.
- **Backups:** made on the first change of every day, and before an update, a restore, or starting with real data. Daily copies are kept for 30 days, then one a week for 120 days. Download one to a USB drive now and then: **Settings → Recovery**.
- **Deleted by mistake?** Every delete asks a second time. Deleted items, orders, expenses, cash entries, categories, tables and floors stay in **Settings → Recovery** for 120 days.
- **Power cut or damaged file:** MegaPOS keeps the damaged file as `db.damaged-….json` and continues from the newest good copy. If no copy can be read it stops with a message; it never replaces your records with sample data.
- **Going live:** sample data (~30 days of sales) is generated on the first run. **Settings → Start with real data** removes the sample sales and keeps the menu, tables and settings. After that, the sample data tools are switched off for good.

## Payments & VAT (Bangladesh)

- Bill shows **VAT 5%** by default (restaurant rate) — change in Settings; 15% inside 3‑star+ hotels / with a licensed bar. **At 0% there is no VAT line on the bill.**
- **Service charge**: a percentage in Settings, 0% at first, and then not on the bill either. It is counted on the food after a discount, for tables and bookings, not for takeaway. VAT is counted on the food and the service charge. Open bills follow a change at once; paid bills never change.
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
- Same API handler for local and serverless: `api.js` → `store.js` picks the file (`store.js`) or Postgres (`store-pg.js`) automatically (`DATABASE_URL`).
- Sent items are immutable, busy tables reject double-booking, deletes need the `X-Confirm: 1` header (428 without it), a paid bill cannot be paid or changed again (409), and every mutation runs in a transaction (row-locked on Postgres, serialized on file).
- Popups close on the **second** press outside (`public/popup.js`, shared by the restaurant app, the console and organisations). Give a new popup `onclick="if(twice(event))close()"` on its `.ovl`.
- `public/rules.js` counts bills and decides when a place is taken, for the server and the screens alike. `bookings.js` is the server of bookings, `public/bookings.js` its pages.
- `access.js` holds the sign-in and one rule for every request; a request without a rule is refused. `roles.js` lists the permissions. The screens only hide what the server would refuse. Passwords and PINs are stored as `scrypt` hashes, sign-ins as SHA-256 of a random key in an `HttpOnly` cookie, and downloads never contain them.
- `team.js` is the console's server and `plan.js` the rules for subscriptions and features. Its tables are closed to `megapos_app`, so no restaurant can read them. A new feature gets a line in `plan.js` with `first: 'off'`, and nobody sees it until you switch it on in the console.
- `org.js` is the server of organisations (`/api/o/<id>`). It reads restaurants one by one, each inside its own row-level security, and checks sharing on every request, also for a restaurant that is already open. What can be shared is listed in `roles.js` (`SHARE`).
- `sync.js` runs on the main computer and `sync-cloud.js` online; `rows.js` splits the records into rows and merges two versions of one. The computer sends its changed rows with the version it last saw; a row that changed online meanwhile is refused, comes down, is merged and sent again. Its place is kept in `link.json`, `sync.json` and `offline.json` next to `db.json`.
- `bundle.js` packs the program for main computers and makes the installer; `start.js` runs it there and handles updates. A new file the main computer needs must be added to the list in `bundle.js`, and to `includeFiles` in `vercel.json`.
- Tests: `node test_v04.js` (main computer, needs `embedded-postgres`), `node test_v03.js` (sign-in and every permission), `node test_v05.js` (the console, needs `embedded-postgres`) and `node test_v06.js` (organisations, needs `embedded-postgres`) start their own server with temporary data. The others need the test sign-in: `node -r ./test_login.js test_v02.js`. `node -r ./test_login.js test_v02_cloud.js` starts a private temporary Postgres and checks that restaurants stay apart (once: `npm install --no-save embedded-postgres`). The other `test_*.js` files change data, so run them only against a copy. They need Playwright.
