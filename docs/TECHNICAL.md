# StockFlow - Technical Documentation

## 1. Architecture

- Frontend: Next.js 16 and React 19 in `src/`
- Backend: Python FastAPI in `backend/main.py`
- ORM: SQLAlchemy 2 in `backend/models.py`
- Database: SQLite at `stockflow.db` in the repository root
- Development API: Next.js proxies `/api/:path*` to `http://127.0.0.1:8000`

The browser sends JSON requests to Next.js. FastAPI validates and processes requests and returns:

- Success: `{ "ok": true, "data": ... }`
- Failure: `{ "ok": false, "error": "...", "fields": { ... } }`

## 2. Database tables

The SQLAlchemy models define:

- `categories`
- `suppliers`
- `products`
- `purchases`
- `purchase_items`
- `sales`
- `sale_items`
- `stock_movements`
- `settings`

Important relationships:

- A product belongs to zero or one category and supplier.
- A purchase belongs to zero or one supplier and contains purchase items.
- A sale contains sale items.
- A stock movement belongs to one product.
- Purchase and sale items use restricted product foreign keys.

Foreign keys are enabled on application SQLite connections with `PRAGMA foreign_keys=ON`.

## 3. Money and quantities

Stored monetary values and prices are integer amounts in the application's currency unit, as represented
by the frontend money helpers. No floating-point money arithmetic is used for inventory calculations.

Quantities and prices must be whole numbers. Fractional JSON numbers and booleans are rejected for
quantity and price fields. The weighted-average formula is:

```text
new average = ((before quantity * before average) +
               (received quantity * received cost)) /
              (before quantity + received quantity)
```

The result is rounded to an integer using the existing integer formula in `backend/main.py`.

## 4. Inventory movements

`add_movement()` is the central stock-changing helper. It:

1. Calculates the quantity after the operation.
2. Rejects negative resulting stock.
3. Conditionally updates the product where `current_quantity` still equals the observed quantity.
4. Creates a `StockMovement` row containing before/after quantities.

Purchases use positive movement quantities. Sales use negative movement quantities. Adjustments select
a movement type and signed quantity. Sale and purchase write paths catch exceptions and roll back their
SQLAlchemy sessions.

Movement types are:

- `PURCHASE`
- `SALE`
- `DAMAGE`
- `LOSS`
- `INTERNAL_USE`
- `RETURN_TO_SUPPLIER`
- `STOCK_CORRECTION`
- `CUSTOMER_RETURN`

## 5. Purchase workflow

1. Validate the purchase date, payment status, supplier, reference, and lines.
2. Reject duplicate product lines.
3. Validate product existence and active status.
4. Create the purchase and item rows.
5. Update weighted average cost and purchase cost for each received product.
6. Add a purchase movement.
7. Commit all changes together.

## 6. Sale workflow

1. Validate the sale date, reference, customer, and lines.
2. Reject duplicate product lines.
3. Validate product existence, active status, and available stock.
4. Freeze the average cost for COGS at sale time.
5. Create the sale and item rows.
6. Deduct stock and add a sale movement.
7. Commit all changes together.

The sale stores revenue, unit cost, line cost, and gross profit on its sale items so later price or
average-cost edits do not rewrite historical records.

## 7. Adjustment workflow

Adjustment quantities are signed or normalized according to the selected reason:

- `Stock count correction` preserves a positive or negative sign.
- `Customer return` is always positive.
- Damaged, lost, expired, internal use, and return-to-supplier adjustments remove stock.

The backend rejects missing reasons, invalid products, zero quantities, excessive values, and negative
resulting stock.

## 8. Reporting

The dashboard and reports aggregate:

- Active product inventory quantity and valuation
- Purchases in a date range
- Sales in a date range
- COGS and gross profit
- Recent stock movements
- Low-stock products

The inventory report includes only active products. Historical movement, purchase, and sale reports
remain available for date filters and audit purposes.

## 9. CSV exports

CSV responses use UTF-8 with a BOM. Text values that begin with spreadsheet formula characters such as
`=`, `+`, `-`, or `@` are prefixed with a single quote to reduce formula-injection risk.

## 10. Startup

Development:

```powershell
npm run dev
```

This runs `scripts/run-dev.py`, which starts FastAPI on port 8000 and Next.js on port 3000.

Production:

```powershell
npm run start
```

This runs `scripts/run-production.py`.

The startup scripts prefer the configured Python 3.12 path and fall back to `sys.executable`. Next.js
and npm must be available on `PATH`.

## 11. Testing

The isolated pytest suite creates an in-memory SQLite database and overrides FastAPI's database
dependency. It does not use the real `stockflow.db`.

Available repository checks:

- `python -m pytest -q`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
