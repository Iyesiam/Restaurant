# Servia

Restaurant ordering across several branches: customers order **at the table** (by scanning the table's QR code), **for pick-up**, or **for delivery**, from their phone, with or without an account, and follow their order from a private link. Each branch's staff work their own orders; head office runs the menu, the branches and the staff.

- **[backend/](backend/)**: the API (Node, Express, MySQL).
- **[frontend/](frontend/)**: the website (Next.js). Made for phones first, so it feels like an app there (full screen, a floating tab bar, sheets that rise from the bottom, can be added to the home screen), and for every other screen too.
- **[legacy/](legacy/)**: the old FoodX PHP version, kept for reference. This repository merges it with the old `Restaurant-menu` and `bookmenu` repositories.

Built on the same foundation as RoadAlert, HelpDesk and DoDs: the same structure, roles, audit log, migrations and theme.

| Part | Status |
|---|---|
| Accounts and access (RBAC) | Done: the first sign-up is the super admin; super admin > head office (admins) > branch staff > customers; custom roles held to their level |
| Branches | Done: opening hours (several openings a day, past midnight), how customers can order at each (table, pick-up, delivery), delivery area, fee and minimum, preparation time, pausing orders for a while, tables with QR codes (a new code retires a copied one) |
| Menu | Done: categories, dishes with photos, options (size, extras…) with their limits and prices; each branch can leave a dish off, charge its own price, or mark it sold out |
| Ordering | Done (API): prices worked out on the server from the branch's menu; at the table by QR code, pick-up now or later, delivery within the area; checks for opening hours, pauses, sold-out dishes and options; the private link to follow it, cancel before it is accepted, and write to the branch; find it again by reference and phone |
| Currencies | Done (API): the menu and orders are in RWF; head office keeps exchange rates (1 USD = 1,450 RWF) and chooses which currencies customers can switch to, to see prices in theirs (as the INDIArts gallery does) |
| Staff orders | Done (API): each branch's board, most urgent first; forward along the order's way (accepted, preparing, ready, on the way, served/collected/delivered) or cancelled with a reason; riders of the branch; payment at the counter or on delivery; notes or replies |
| Ordering website | Done: choosing a branch (open, busy or closed, and when it opens), a branch's menu (banner, pick-up or delivery, search, category tiles, popular dishes, dish cards), choosing a dish's options in a sheet, the cart (beside the menu on wide screens, a sheet on phones), checkout (now or a later time when open, delivery to a pin on the map, details filled in for signed-in customers), the orders placed from this phone; prices in the customer's currency |
| Following an order | Done: the order's private page (`/o/…`): where it is now in words and when it should be ready, its steps with their times, updating by itself; the table, the counter or the delivery address with the rider; what was ordered and how it is paid; messages with the branch; cancel before it is accepted; share the link; order again. Lost the link: find it again by reference and phone (`/track`) |
| Staff console | Done: the orders board (counts for today, new orders in columns with a sound and a count in the menu, one tap for each step, pausing new orders in a rush, every order searchable and exported to a spreadsheet); each order's page (its steps, skip ahead, cancel with a reason the customer reads, payment taken or refunded, the rider, notes for staff or replies to the customer); the kitchen screen (big tickets, oldest first, full screen); deliveries on a map beside their list; tables with their QR codes, printed four to a page. Head office picks a branch or sees them all; branch staff see their own |
| Menu and branch pages | Done: the menu (dishes with search, filters, sorting and a spreadsheet export; one form for a dish with its photo, tags and choices; categories with their icons; each dish's page with how every branch serves it); a branch's menu (`/branch-menu`: staff mark what has run out; head office also leaves a dish off a branch or sets the branch's own price); branches (list, one form with a pin on the map, ways to order, delivery area and fee, opening hours and a photo; each branch's page with its hours and map); exchange rates with a price check. Everything has activate, deactivate, delete and restore, each confirmed first |
| Statistics | Done: sales and orders over a period (today, 7, 30 or 90 days, this month, or chosen dates), for every branch or one, and every way of ordering or one: sales, orders, average order, cancellations, dishes sold, time to accept and to prepare, ready on time; sales day by day, the busiest days and hours, ways of ordering, best-selling dishes and categories, each branch, why orders were cancelled. The same as an Excel workbook (a sheet per breakdown and every order) and a PDF report. Head office's home shows the last 7 days |
| Landing page | Done: the front door at `/`, one screen on a computer (nothing to scroll). How many branches are taking orders now, the ways to order (at the table, pick-up, delivery from the lowest fee), and buttons to order or find an order. A big round plate turns through the dishes that have photos (drawn scenes of the ways to order until the restaurant uploads some), with each dish's name, price and an Order button. Along the bottom, "Popular right now": featured dishes first, then the best sellers of the last 30 days. Prices are shown in the customer's currency. Tapping a dish opens it on the menu of a branch that serves it and is open (`/b/<branch>?dish=<id>`). The data comes from `GET /public/highlights` |
| Still to come | With the owner's accounts: MoMo and Airtel Money payments, SMS |

## How an order goes

1. A **customer** scans their table's QR code, or picks a branch and how they want their order (pick-up now or later, or delivery to a place on the map). No account is needed; with one, their orders stay together and their name and phone fill in by themselves.
2. They choose dishes and options; the server works out every price from that branch's menu. They get a reference (`SV7K3M9Q`) and a private link to follow the order.
3. The **branch's staff** accept it, prepare it, mark it ready, and serve it, hand it over, or send it with a rider. The customer sees each step. Until the branch accepts it, the customer can cancel it.
4. Payment is taken at the counter, or by the rider on delivery, and marked on the order. Head office can refund.

## Backend

Node.js 22, Express, MySQL 8+.

```bash
cd backend
npm install
cp .env.example .env     # set DB_* for your MySQL
npm run dev              # http://localhost:5100
```

There is no setup step. When the server starts it creates the database if needed, applies any new migrations (`migrations/*.sql`, once each, in order), and syncs the roles and permissions defined in `src/config/permissions.js`. Then sign up: the first account becomes the super admin, who adds the branches, the menu and the staff.

- `npm test`: the integration tests. They use their own database (`servia_test`), created and emptied by the tests, so your data is never touched.
- `npm run migrate`: apply migrations without starting the server.

### Settings (`backend/.env`)

`.env` holds secrets and is never committed; `.env.example` lists every setting.

| Setting | What it is |
|---|---|
| `NODE_ENV` | `development` or `production` (production makes cookies HTTPS-only) |
| `PORT` | Port the API listens on (default 5100) |
| `FRONTEND_ORIGIN` | The website's address; cookies are only accepted from here (default `http://localhost:3040`) |
| `DB_HOST`, `DB_PORT` | MySQL server address and port |
| `DB_USER`, `DB_PASSWORD` | MySQL login |
| `DB_NAME` | Database name (default `servia`); created if missing |
| `SESSION_TTL_HOURS` | How long a sign-in lasts (default 12) |
| `SESSION_REMEMBER_DAYS` | How long with "Keep me signed in" (default 30) |
| `COOKIE_SAMESITE` | `lax` unless the website and API are on different sites |
| `AUTH_RATE_LIMIT` | Sign-in and sign-up attempts per IP address every 15 minutes (default 20) |
| `ORDER_RATE_LIMIT` | Orders (and lost-link lookups) one IP address may place per hour (default 20) |
| `CONVERSATION_RATE_LIMIT` | Messages one IP address may send from its orders' pages per hour (default 30) |
| `STORAGE_DIR` | Where photos of dishes and branches are kept, relative to `backend/` (default `storage`). **Back this folder up** with the database |
| `MAX_UPLOAD_MB` | Largest photo, in megabytes (default 8) |
| `UPLOAD_RATE_LIMIT` | Photos one IP address may upload per hour (default 60) |
| `LOCAL_UTC_OFFSET` | Local time for opening hours and statistics, e.g. `+02:00` (Rwanda, the default) |
| `TRUST_PROXY` | `loopback` when the website's `/api` proxy runs on the same machine; the number of proxies in front when hosted |

## Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev              # http://localhost:3040
```

The browser only talks to the website: `/api/*` is forwarded to the backend, so the session cookie stays first-party. `API_URL` (in `.env.local`) says where the backend runs, and the map settings are in `.env.example`. Checks: `npm run typecheck` and `npm run lint`.

| Who | Pages |
|---|---|
| Anyone, no account | The branches (`/order`), a branch's menu (`/b/…`), a table's QR code (`/t/…`), checkout, the orders placed from this phone (`/orders`), an order's page (`/o/…`), finding an order again (`/track`) |
| Everyone signed in | Home, My profile, Settings (light or dark mode, accent colour) |
| Branch staff | Orders (`/board`), Kitchen, Deliveries, Tables (QR codes to print), Branch menu (marking dishes sold out): their branch only |
| Head office | The same for any branch or all of them, plus Statistics (`/statistics`, with Excel and PDF), Menu (`/menu`), Branches (`/branches`), Exchange rates, a branch's own prices and dishes, Users, Roles, Permissions, Audit log |

## Roles and permissions

Defined in code (`backend/src/config/permissions.js`) and synced at every start; the UI can assign them to roles but never invent new ones. Every role has a level, and each level only manages the ones below it:

- **Super admin**: the first account. Holds everything, makes head office accounts, and is invisible to everyone else.
- **Admin (head office)**: every branch, the menu and prices, staff, every order (including cancelling and refunds), statistics, audit log.
- **Staff**: works at one branch: its orders, marking dishes sold out, pausing orders in a rush, looking up customers. Custom roles (kitchen, cashier, rider) can be made from these permissions.
- **Customer**: optional; signs up to keep their orders together. Their own orders only. Anyone can order without an account.

A custom role can only hold permissions of its level, and nobody can hand out access they do not have themselves.
