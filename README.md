# StockFlow

**StockFlow — Business Inventory, Purchase and Sales Management System**

StockFlow is a locally running inventory and business operations application for small and medium-sized
shops: stationery shops, electronics stores, clothing shops, mini-marts and small wholesalers. It keeps
one central record of products, stock received from suppliers, stock sold to customers, stock
adjustments and the resulting inventory value — and it turns those records into a dashboard and eight
operational reports.

---

## 1. Problem statement

Small businesses usually keep stock records in notebooks, spreadsheets or disconnected files. That
creates recurring problems:

- Nobody knows the exact quantity currently on the shelf.
- Stock received from a supplier is forgotten and never entered.
- Products sold or issued disappear from the record.
- Inventory cost is wrong because it is calculated in the head, not in a formula.
- Shortages are discovered only when a customer asks for the product.
- Historical movements cannot be found when something is missing.
- Purchase expenses and monthly reports have to be rebuilt by hand every month.

StockFlow solves this with one central inventory record: every quantity change is written once, in one
place, and every number on the dashboard and in the reports comes from those records.

## 2. Objectives

1. Record products, categories and suppliers in a single catalogue.
2. Record purchases (stock in) and sales (stock out) with full validation.
3. Keep stock quantities correct using database transactions — never negative, never half-updated.
4. Value inventory with the **Weighted Average Cost (WAC)** method and preserve historical costs.
5. Keep an authoritative stock movement ledger for every change.
6. Show a dashboard and reports that agree with each other and with the raw records.
7. Export any filtered report to CSV.
8. Run entirely locally with no internet connection, no paid APIs and no cloud services.

## 3. Technology stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js 16 (App Router, React 19, TypeScript) |
| API | Python 3.12+, FastAPI, Pydantic |
| Database | SQLite with SQLAlchemy ORM (`stockflow.db`) |
| Money | Integer minor units (paisa) — no floating point in financial totals |
| Styling | Hand-written CSS design system (`src/app/globals.css`) + Tailwind tokens |
| Charts | Plain HTML/CSS bars — no chart library, no CDN |
| Tests | Vitest (unit + integration against a disposable database) |

> **Architecture.** The existing Next.js interface is preserved. All data access and authoritative
> business calculations now run in the FastAPI backend. Next.js proxies `/api/*` requests to FastAPI
> and never connects directly to SQLite.

## 4. System architecture

```
Browser (React client pages, fetch)
        │  JSON  { ok: true, data } | { ok: false, error, fields? }
        ▼
Next.js proxy  next.config.ts                 ← forwards API requests
        │
        ▼
FastAPI services  backend/main.py             ← validation, status codes, CSV, reports
        │
        ▼
SQLAlchemy ORM  →  SQLite (stockflow.db)
```

Project layout:

```
StockFlow/
├── src/
│   ├── app/                    # pages + API route handlers
│   │   ├── page.tsx            # Dashboard
│   │   ├── products/           # Product catalogue
│   │   ├── purchases/          # Purchase history + receiving workflow
│   │   ├── sales/              # Sale history + sale workflow
│   │   ├── movements/          # Stock ledger + adjustments
│   │   ├── suppliers/          # Supplier directory
│   │   ├── reports/            # Eight reports with CSV export
│   │   ├── settings/           # Shop settings, categories, demo data
│   │   └── api/                # JSON endpoints
│   ├── components/             # shell, navigation, UI primitives, charts
│   ├── lib/
│   │   ├── money.ts            # paisa parsing, formatting, WAC maths
│   │   ├── validation.ts       # server-side input validation
│   │   ├── inventory.ts        # atomic stock movement engine
│   │   ├── csv.ts              # CSV + formula-injection protection
│   │   └── services/           # purchases, sales, adjustments, dashboard, reports, settings, seed
│   └── db/                     # Drizzle schema + client
├── tests/                      # vitest suites (unit + integration)
├── docs/TECHNICAL.md           # technical documentation
└── README.md
```

## 5. Database overview

| Table | Purpose |
| --- | --- |
| `categories` | Product categories |
| `suppliers` | Supplier directory (archivable) |
| `products` | Catalogue: SKU, price, **current quantity**, **average cost**, minimum stock, active flag |
| `purchases` / `purchase_items` | Purchase documents and their lines |
| `sales` / `sale_items` | Sale documents, with revenue, cost and profit frozen per line |
| `stock_movements` | Authoritative ledger: type, signed change, quantity before/after, unit cost, reference |
| `settings` | Shop name, currency, demo-data flag |

Key rules enforced by the schema:

- `products.sku` is `UNIQUE` (duplicate SKUs are rejected by the API too).
- `purchases.purchase_reference` and `sales.sale_reference` are `UNIQUE`.
- Foreign keys with `restrict` on movement/document lines so history cannot be orphaned.
- Indexes on every frequently filtered column (dates, product, type, category, supplier, name).
- **All money columns are integers in paisa.** Rs. 125.50 is stored as `12550`.

## 6. Installation

Requirements: Node.js 20+ and Python 3.11+.

```bash
# 1. install dependencies
npm install
python -m pip install -r requirements.txt

# 2. run the FastAPI backend and Next.js frontend
npm run dev
```

Production:

```bash
npm run build
npm start -- -H 127.0.0.1
```

Then open **http://127.0.0.1:3000**.

The application never binds to a public interface by default and makes no outbound network calls.

## 7. Using each module

### Dashboard
Shows live totals (active products, units in stock, inventory value, purchase cost, sales revenue,
low-stock and out-of-stock counts), a 12-month stock received vs issued chart, monthly revenue, value
by category, top sellers, products needing replenishment and the most recent movements. Changing the
date range and pressing **Apply range** re-queries the database.

### Products
Create, edit, search, filter (category / stock status / active-archived) and sort the catalogue.
**Archive** hides a product from new documents while keeping all history. Opening quantity can be
recorded at creation and is written to the ledger as an opening stock correction.

### Purchases (stock receiving)
Choose supplier, date, optional invoice reference (one is generated otherwise), payment status and one
or more product lines with quantity and unit cost. Line totals and the purchase total update live.
Confirming saves the purchase, increases stock, recalculates each product's weighted average cost and
writes one ledger row per line — all inside a single transaction.

### Sales
Choose date, customer and product lines. Available stock is displayed per product and validated in
the browser and again on the server. Confirming decreases stock, freezes the cost of goods sold at the
weighted average cost of that moment, and stores revenue, cost and gross profit on the sale.

### Stock movements
The complete ledger with search, product/type/date filters, sorting and pagination. **Adjust stock**
records damaged, lost, expired, internal-use, supplier-return and count-correction adjustments with a
mandatory reason; large adjustments require explicit confirmation and stock can never go negative.

### Suppliers
Directory with contact details, purchase totals, per-supplier purchase history and the products they
supply. Archive/restore is non-destructive.

### Reports
Eight reports: Inventory, Stock-in, Stock-out, Sales, Purchases, Low stock, Product movement and
Profit analysis. Each supports date/category/supplier/product filters, shows summary totals and
exports exactly the filtered rows to CSV (UTF-8 with BOM, RFC 4180 quoting, formula-injection
protection).

### Settings
Shop name, currency symbol, address and phone; category management; and the optional demo dataset.

## 8. Demo mode

Demo data is **never** inserted automatically. It is created only from *Settings → Demo data → Load
demo data*, and only when the product table is empty — so it can never overwrite real records. All
demo rows are marked (`DEMO DATA` in notes, `demo_data = true` in settings).

The demo dataset contains 6 categories, 4 suppliers, 18 products, an opening stock purchase, 7
restock purchases at different costs (so weighted average costing is visible), 25 sales spread over
the last five months and 4 adjustments — including low-stock and out-of-stock products, so the
charts and reports have realistic content.

**Reset demo data** deletes the demo dataset and only runs on databases created by demo mode.

## 9. Running the tests

```bash
# make sure the disposable test database exists and has the schema
psql postgresql://postgres:postgres@127.0.0.1:5432/postgres \
  -c "CREATE DATABASE stockflow_test;"
npx drizzle-kit push --dialect postgresql --schema ./src/db/schema.ts \
  --url postgresql://postgres:postgres@127.0.0.1:5432/stockflow_test --force

# run every test
npx vitest run
```

Tests point `DATABASE_URL` at `stockflow_test` (`tests/setup.ts`) and **never** touch the application
database. The integration suite walks the full acceptance workflow: category → supplier → product →
purchase → second purchase at a different cost → weighted average check → sale → revenue/COGS/profit
check → oversell rejection → damage adjustment → negative-stock rejection → all eight reports →
dashboard consistency → CSV export → demo data lifecycle.

## 10. Limitations

- Quantities are whole units (no fractional kilograms/litres).
- One currency, no currency conversion; monetary values are stored as integer paisa.
- No multi-user authentication — it is a single-trust local application.
- No automatic backups, barcode scanning hardware support or printed invoices.
- Reports are read-only snapshots; corrections are made with new movements, never by editing history.
- Cost of goods sold uses weighted average cost at the moment of sale; it does not model FIFO/LIFO.

## 11. Future improvements

- Customer directory with credit/sales history (mirroring the supplier module).
- Purchase return and customer return documents.
- Stock count sheets with variance printing.
- Scheduled database backups to a local file.
- Role-based access (owner / shop assistant) for shared computers.

## 12. Project documentation

- `README.md` — this file: overview, setup, usage, testing, limitations.
- `docs/TECHNICAL.md` — workflows, database relationships, costing maths, API reference.
