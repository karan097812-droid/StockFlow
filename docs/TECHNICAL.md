# StockFlow — Technical Documentation

This document describes how StockFlow actually works. Every statement here matches the code in
`src/`.

---

## 1. Application workflow

1. The browser renders a page (`src/app/<page>/page.tsx`, a client component).
2. The page requests JSON from a route handler under `src/app/api/**/route.ts`.
3. The route handler parses and validates the request (`src/lib/validation.ts`,
   `src/lib/api.ts`) and returns one of two envelopes:
   - success: `{ "ok": true, "data": … }` with HTTP 200/201
   - failure: `{ "ok": false, "error": "…", "fields": { … } }` with HTTP 400/404/409/413/415/500
4. Business rules live in `src/lib/services/*`. Anything that changes stock goes through
   `src/lib/inventory.ts`.
5. Drizzle executes parameterised SQL against PostgreSQL. Multi-record operations run inside one
   `db.transaction(...)` — success commits everything, any failure rolls everything back.

Errors are never returned as stack traces: unexpected exceptions are logged server-side and replaced
with a generic message (`fail()` in `src/lib/api.ts`).

## 2. Database relationships

```
categories 1 ──── * products * ──── 1 suppliers
                              │
              ┌───────────────┼────────────────┐
              │               │                │
        purchases 1 ── * purchase_items   sales 1 ── * sale_items
              │                                │
              └──────────► stock_movements ◄───┘
                     (reference_type / reference_id)
```

- `products.current_quantity` — the live quantity on the shelf.
- `products.average_cost` — weighted average cost per unit, in paisa.
- `stock_movements` — append-only ledger. `quantity_change` is signed; `quantity_before` and
  `quantity_after` make each row self-verifying (`before + change = after`).
- `purchase_items.line_total = quantity × unit_cost` (integer paisa).
- `sale_items` stores `unit_cost_at_sale`, `line_revenue`, `line_cost`, `line_profit` so history is
  frozen even if the product's price or average cost changes later.

## 3. Stock movement logic (the single writer)

`applyMovement(tx, input)` in `src/lib/inventory.ts` is the only function that changes stock:

```
1. SELECT … FROM products WHERE id = $1 FOR UPDATE          ← row lock
2. reject if the product is archived and stock is coming in
3. after = before + change;  reject if after < 0            ← never negative
4. if change > 0:  average_cost = WAC(before, average_cost, change, unit_cost)
   if change < 0:  unit_cost    = average_cost             ← issue at WAC (COGS)
5. UPDATE products SET current_quantity = after, average_cost = …
      WHERE id = $1 AND current_quantity = before            ← optimistic guard
   (0 rows updated → another request changed it → HTTP 409, transaction rolls back)
6. INSERT INTO stock_movements (…, quantity_before, quantity_after, unit_cost, total_cost, …)
7. return { product, movementId, unitCost, quantityBefore, quantityAfter }
```

Movement types: `PURCHASE`, `SALE`, `DAMAGE`, `LOSS`, `INTERNAL_USE`, `RETURN_TO_SUPPLIER`,
`STOCK_CORRECTION`, `CUSTOMER_RETURN`.

Because steps 1–6 happen inside the caller's transaction, a failure at any point restores both the
quantity and the ledger — there is no state where stock changed without a movement, or a movement
exists without the stock change.

## 4. Purchase workflow

`createPurchase(input)` in `src/lib/services/purchases.ts`:

1. Validate: date, payment status, at least one line, quantity > 0, cost ≥ 0, no duplicate product in
   the document, supplier exists and is active, product exists and is active.
2. Reject a duplicate `purchase_reference` with **HTTP 409** (unless the field is empty, in which case
   a reference such as `PO-20260612-7F3A` is generated and uniqueness re-checked).
3. `db.transaction`:
   - INSERT `purchases` (total 0 for now)
   - for each line: INSERT `purchase_items`, then `applyMovement(…, PURCHASE, +qty, unitCost)`
     with `updatePurchaseCost: true`
   - UPDATE `purchases.total_cost` with the integer sum of the lines
4. Return the saved document with its lines.

## 5. Sales workflow

`createSale(input)` in `src/lib/services/sales.ts`:

1. Validate: date, lines, quantity > 0, price ≥ 0, no duplicate product.
2. Load every referenced product once; reject archived products; default a missing price to the
   product's current selling price; compare requested quantity with `current_quantity` per product.
3. Reject a duplicate `sale_reference` with **HTTP 409**.
4. `db.transaction`:
   - INSERT `sales`
   - for each line: `applyMovement(…, SALE, −qty)` → the movement returns the **unit cost used**
     (the weighted average cost at that instant)
   - INSERT `sale_items` with `unit_cost_at_sale`, `line_revenue`, `line_cost`, `line_profit`
   - UPDATE `sales.total_revenue / total_cost / gross_profit`

A sale can therefore never exceed stock: the check happens before writing, the row lock re-checks it
concurrently, and a negative result aborts the whole transaction.

## 6. Weighted average costing

```
new average cost = (old quantity × old average cost + received quantity × received unit cost)
                 ÷ (old quantity + received quantity)
```

Implemented with integer arithmetic only (`weightedAverage()` in `src/lib/money.ts`, rounded half-up
via `(2·numerator + denominator) / (2·denominator)`), so no floating-point drift can enter a monetary
value.

Worked example (the documented case, in paisa):

| Step | Quantity | Value | Average cost |
| --- | --- | --- | --- |
| Opening | 10 | 10 × 10 000 = 100 000 | 10 000 (Rs. 100) |
| Purchase 10 @ Rs. 150 | 20 | 100 000 + 150 000 = 250 000 | **12 500 (Rs. 125)** |
| Sale of 5 | 15 | 15 × 12 500 = 187 500 | 12 500 (unchanged) |

- The sale records `unit_cost_at_sale = 12 500`, so `line_cost = 62 500` and COGS is exact.
- Purchases update `products.average_cost`; sales never change it.
- `products.purchase_cost` only stores the most recent purchase price for reference — it is **not**
  used for valuation.

## 7. Inventory valuation and gross profit

```
inventory value = Σ (current_quantity × average_cost)          for active products
sales revenue   = Σ sales.total_revenue                        in range
cost of goods   = Σ sales.total_cost                           in range
estimated gross profit = sales revenue − cost of goods sold
```

`estimated gross profit` deliberately excludes rent, salaries, utilities, transport, tax and every
other operating cost. The Reports page states this next to the number.

## 8. Adjustment workflow

`createAdjustment(input)` in `src/lib/services/adjustments.ts`:

1. Require a product, a whole non-zero quantity and one of the seven reasons
   (`Damaged, Lost, Expired, Internal use, Stock count correction, Return to supplier, Other`).
   The reason `Other` also requires a note.
2. Removal reasons are normalised to a negative change (`Lost` with `+2` becomes `−2`).
3. Reject an adjustment that would make stock negative — before asking for confirmation.
4. Ask for confirmation when the change is ≥ 25 units or more than half the current stock
   (`confirmed: true` must be sent in a second request).
5. Write the ledger row through `applyMovement` with the matching movement type.

## 9. API reference

| Method | Endpoint | Notes |
| --- | --- | --- |
| GET/POST | `/api/products` | filters: `q,status,stock,categoryId,supplierId,sort,dir,page,pageSize` |
| GET/PUT/PATCH | `/api/products/:id` | PATCH `{ active }` archives/restores |
| GET/POST | `/api/categories` | |
| PUT/DELETE | `/api/categories/:id` | DELETE detaches products (they become uncategorised) |
| GET/POST | `/api/suppliers` | `q`, `status`, pagination |
| GET/PUT/PATCH | `/api/:suppliers/:id` | GET returns profile + purchase history + products |
| GET/POST | `/api/purchases` | POST creates the document and the stock movements |
| GET | `/api/purchases/:id` | document with lines |
| GET/POST | `/api/sales` | `?view=stock` returns live stock for the sale form |
| GET | `/api/sales/:id` | document with lines |
| GET | `/api/movements` | filters: `q,type,productId,from,to,sort,dir,page` |
| POST | `/api/movements/adjust` | stock adjustment |
| GET | `/api/dashboard` | `from`,`to` |
| GET | `/api/reports` | `type,format=csv,from,to,q,categoryId,supplierId,productId,movementType` |
| GET/PUT | `/api/settings` | shop name, currency, address, phone |
| POST/DELETE | `/api/demo` | create / reset the optional demo dataset |

Security posture for a local application: parameterised SQL everywhere (no string-built queries),
whitelisted sort columns via `sql.raw`, JSON bodies only (`Content-Type` enforced, 1 MB limit),
malformed identifiers → 400, unknown report type → 400, no secrets in the repository, and CSV export
that prefixes `'` to any cell that would otherwise be interpreted as a spreadsheet formula.

## 10. CSV export

`src/lib/csv.ts`:

- RFC 4180 quoting: cells containing `"`, `,`, CR or LF are quoted and inner quotes doubled.
- Formula injection protection: a leading `=`, `+`, `-`, `@` or tab in a **text** cell is prefixed
  with `'`; pure numeric cells (including negative numbers) are left untouched.
- Output is UTF-8 **with BOM** so Excel opens English and Nepali text correctly.
- Rows are exactly the filtered rows the user sees on screen, with the report's own headers.

## 11. Testing

| Suite | File | Covers |
| --- | --- | --- |
| Unit | `tests/unit.test.ts` | money parsing/formatting, WAC maths, stock status rules, CSV quoting/injection, all validators |
| Integration | `tests/integration.test.ts` | route handlers + services against `stockflow_test` |

Both suites run with `npx vitest run`. `tests/setup.ts` forces `DATABASE_URL` to the disposable
`stockflow_test` database, so the application database is never touched by tests.

The integration suite follows the acceptance scenario end to end and additionally covers: duplicate
SKU → 409, malformed JSON → 400, wrong content type → 415, malformed id → 400, missing product → 404,
purchase rollback on invalid lines, duplicate purchase reference → 409, archived-product rejection,
oversell rejection, price/cost preservation after product edits, adjustment confirmation, negative
stock rejection, ledger filters and pagination, all eight reports, dashboard/report consistency,
CSV output, settings validation and the demo-data lifecycle.
