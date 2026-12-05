# StockFlow Stage 2C — Remaining Backend Architecture Audit

**Review type:** Audit only  
**Scope:** Remaining responsibilities in `backend/main.py` after the reporting extraction  
**Implementation status:** No application code or tests were changed. This report is the only file created for this audit.

## 1. Executive summary

The reporting extraction has established a useful first boundary: `backend/reporting.py` owns the dashboard and report endpoints, and `backend/api_helpers.py` owns shared response/date helpers. The remaining `backend/main.py` is still a 1,059-line mixture of application setup, request validation, catalog CRUD, purchase/sale accounting, stock movement handling, settings, and demo-data lifecycle.

Further modularization is justified, but a small number of cohesive modules is preferable to a service/repository stack. The clearest target boundaries are:

1. **Catalog routes** — categories, suppliers, products, and product serialization.
2. **Inventory/transaction behavior** — purchases, sales, adjustments, movement history, and the shared stock mutation invariant.
3. **Demo-data lifecycle** — optionally extracted after the first two boundaries; keep loading, manifest generation, and reset together.

Two defects were reproduced against isolated SQLite databases:

- Searching movement history while sorting by product issues a second join to `products` and raises SQLite `OperationalError: ambiguous column name: products.sku`.
- Loading demo data into a database with an existing `Stationery` category but no products passes the “empty database” check, then fails with HTTP 500 on the category uniqueness constraint. The transaction rolls back, but the response is an unhandled server error rather than a useful conflict response.

No evidence was found of a current defect in the core purchase/sale accounting path. Existing code checks quantity and integer bounds, uses a conditional stock update to detect concurrent quantity changes, and rolls back multi-line purchase/sale/adjustment failures. Existing tests cover important rounding, overflow, rollback, and adjustment cases. Those invariants should remain together and receive the same regression coverage during any extraction.

## 2. Scope inspected

Inspected:

- `backend/main.py`: application setup, middleware, error handlers, shared validation/accounting helpers, and remaining endpoint implementations.
- `backend/api_helpers.py`: shared response, date-validation, and datetime-formatting helpers.
- `backend/reporting.py`: reporting router imports and route boundary, to verify the current dependency direction after Stage 2B.
- `backend/database.py`: SQLite engine, session factory, foreign-key pragma, and `get_db`.
- `backend/models.py`: ORM entities, foreign keys, relationships, and monetary/inventory columns.
- `tests/test_backend_accounting.py`: fixtures and tests covering transactions, adjustments, reports, overflow, and demo behavior.
- Backend/test/docs directory listings, to check the current module and test layout.

Two isolated, in-memory SQLite reproductions were run for the findings in sections 5.1 and 5.2. The complete pytest suite was **not** run as part of this audit. Automated-test coverage below describes tests found in the repository; it is not a claim that the full suite was executed during this audit.

## 3. Current backend architecture

### Application composition

`backend/main.py` creates the FastAPI `app`, registers `reporting_router`, installs request-size and content-type middleware, defines exception handlers, and owns the startup callback. It also still defines the majority of non-report routes directly.

`backend/database.py` creates the SQLite engine and `SessionLocal`. `get_db()` yields one SQLAlchemy session and closes it in `finally`. Endpoint handlers receive that session through `Depends(get_db)`. Tests replace the same `get_db` dependency with an in-memory SQLite session.

`backend/models.py` owns the SQLAlchemy schema. The model layer is not coupled to FastAPI routes. The principal relationships are:

- `Category.products`; `Product.category`
- `Supplier.products` and `Supplier.purchases`; corresponding `Product.supplier` and `Purchase.supplier`
- `Purchase.items` / `PurchaseItem.purchase`, with each item referencing a product
- `Sale.items` / `SaleItem.sale`, with each item referencing a product
- `Product.movements` / `StockMovement.product`

Purchase and sale line rows cascade with their parent transaction; product references from transaction lines and stock movements use `RESTRICT`. Category and supplier references on products use `SET NULL`. Monetary amounts and quantities are stored as integer columns. No database `CheckConstraint` is declared for non-negative stock, movement consistency, or monetary bounds; application-level helpers enforce these rules for application writes.

### Existing module dependency direction

Current dependencies are acyclic:

```text
backend.main
  ├── backend.api_helpers
  ├── backend.database
  ├── backend.models
  └── backend.reporting
        ├── backend.api_helpers
        ├── backend.database
        └── backend.models

backend.models ──> backend.database.Base
```

`backend.reporting` does not import `backend.main`. Preserve this property for any new router module. Router modules should import `get_db`, models, and shared helpers from their defining modules rather than importing application objects or helpers from `main.py`.

## 4. Endpoint and function inventory

The following inventory covers the remaining endpoint groups and shared functions in `backend/main.py`. Line references are to the current source.

| Area | Endpoints/functions | Main responsibilities and notable dependencies |
|---|---|---|
| Application setup | `RequestBodyLimitMiddleware`, `http_exception_handler`, `request_validation_handler`, `validate_request_size`, `initialize_database`, `health` (`GET /api/health`) | App-wide body/content checks, response envelope translation, table creation/default settings, database health query. Uses FastAPI, `Base`, `engine`, `get_db`, and `Setting`. |
| Shared validation/accounting | `text`, `integer`, `signed_integer`, `money_minor_units`, `weighted_average_cost`, `safe_multiply`, `safe_add` | Request parsing and integer-paisa/overflow rules. `bad()` raises `HTTPException`; integer limits use `MAX_SQLITE_INTEGER`. Weighted average and checked arithmetic are used by transaction logic. |
| Categories | `list_categories` (`GET /api/categories`), `create_category` (`POST`), `update_category` (`PUT /api/categories/{category_id}`), `delete_category` (`DELETE /api/categories/{category_id}`) | Category uniqueness checks, active-product summary, and nulling `Product.category_id` before category deletion. Uses `Category`, `Product`, and `func.lower`. |
| Suppliers | `list_suppliers` (`GET /api/suppliers`), `create_supplier` (`POST`), `get_supplier` (`GET /api/suppliers/{supplier_id}`), `update_supplier` (`PUT`), `patch_supplier` (`PATCH`) | Supplier search/pagination, summary and detail serialization, duplicate-name check, and archive toggle. Uses `Supplier`, `Purchase`, `Product`, and relationships. |
| Products | `product_item`, `list_products` (`GET /api/products`), `create_product` (`POST`), `get_product` (`GET /api/products/{product_id}`), `update_product` (`PUT`), `patch_product` (`PATCH`) | Product serialization, filtering/sorting/pagination, metadata validation, category/supplier checks, archival, and opening-stock creation. Uses `Product`, `Category`, `Supplier`, and `StockMovement`. |
| Stock mutation core | `add_movement` | Checks non-negative/maximum stock, calculates movement cost with checked multiplication, conditionally updates stock using the prior quantity as a compare condition, and adds a `StockMovement`. Called by product opening stock, purchases, sales, adjustments, and demo loading. |
| Purchases | `list_purchases` (`GET /api/purchases`), `create_purchase` (`POST`), `get_purchase` (`GET /api/purchases/{purchase_id}`) | Purchase filtering/pagination, header and line creation, duplicate-line rejection, total calculation, weighted-average-cost update, and movement creation. Uses `Purchase`, `PurchaseItem`, `Product`, and `Supplier`. |
| Sales | `sales_endpoint` (`GET /api/sales`, also `view=stock`), `create_sale` (`POST`), `get_sale` (`GET /api/sales/{sale_id}`) | Sales listing and stock selector, availability checks, selling-price override, frozen unit cost at sale, revenue/cost/profit aggregation, and stock-out movement creation. Uses `Sale`, `SaleItem`, `Product`, and supplier relationships for the stock selector. |
| Movement history and adjustment | `list_movements` (`GET /api/movements`), `adjust_movement` (`POST /api/movements/adjust`) | Movement filtering, date boundaries, search/sort/pagination, adjustment reason/type/direction rules, and stock mutation through `add_movement`. |
| Settings | `get_settings` (`GET /api/settings`), `update_settings` (`PUT /api/settings`) | Key/value settings read and allowlisted updates, including the `currency` request alias for `currency_symbol`. Uses `Setting`. |
| Demo data | `load_demo` (`POST /api/demo`), `demo_data_manifest`, `reset_demo` (`DELETE /api/demo`) | Seed data creation through the stock-movement path, deterministic manifest creation, and guarded deletion of unchanged demo records. Uses `Category`, `Supplier`, `Product`, `StockMovement`, transaction models, and `Setting`. |
| Previously extracted reporting | `dashboard`, `reports`, CSV helpers and metadata in `backend/reporting.py` | Dashboard aggregation and report JSON/CSV generation; not part of the remaining `main.py` extraction proposal. |

## 5. Findings by severity

### Critical

None identified in the inspected scope.

### High

None identified in the inspected scope.

### Medium

#### M1 — Movement search combined with product sorting fails

**Classification:** Verified defect  
**Evidence:** `backend/main.py`, `list_movements`, lines 850–863. When `q` is non-empty, the query joins `Product` at line 852. When `sort == "product"`, it joins `Product` again at lines 861–862 without an alias or checking whether the join already exists.

**Reproduction:** An isolated SQLite database with a product and opening movement was queried with `GET /api/movements?q=AUDIT-MOVE&sort=product`. The request raised `OperationalError: ambiguous column name: products.sku`. The exception is not translated by the `HTTPException` handler, so a deployed request receives a server error.

**Why it matters:** Search and product-name sorting are individually supported query parameters and can reasonably be used together. The failure makes that combination unusable.

**Improvement:** Ensure the query joins `Product` at most once, regardless of search and sort options. Keep current filters, sort order, pagination, and response fields unchanged.

**Regression risk/tests:** Low if implemented as a query-construction correction. Add a test combining `q` and `sort=product`, with at least one result and an empty-result case. Retain `test_movement_list_rejects_unknown_movement_type_instead_of_ignoring_filter`.

#### M2 — Demo “empty database” guard does not check seeded categories

**Classification:** Verified defect / ambiguous precondition  
**Evidence:** `backend/main.py`, `load_demo`, lines 985–990. The guard checks only `Product` count, then inserts six fixed category names, including `Stationery`; `Category.name` is unique in `backend/models.py` (`Category`, line 12).

**Reproduction:** An isolated database containing a `Stationery` category and no products passed the initial guard. `POST /api/demo` then failed with HTTP 500 when the category flush hit the unique constraint. The transaction rolled back; the pre-existing category remained and no products or suppliers were added.

**Why it matters:** A database that is not empty can receive a success-shaped precondition check and then an unhandled integrity error. The endpoint message promises a 409 for a non-empty database, but the current guard does not define emptiness across the tables it seeds.

**Improvement:** Decide and document the intended precondition before changing behavior. If demo loading is limited to a truly empty catalog, check the relevant seeded tables before writing and return a clear 409. If loading over existing catalog data is intended, define a collision-safe/idempotent seeding policy instead. Do not silently overwrite existing records.

**Regression risk/tests:** Medium because the meaning of “empty” affects accepted requests. Add tests for pre-existing category, supplier, and settings rows with no products; verify a useful conflict response and no partial writes. Preserve `test_demo_load_creates_missing_setting_and_does_not_duplicate_on_repeat` and the existing reset-guard tests.

### Low

#### L1 — Supplier summaries and details materialize unbounded relationships

**Classification:** Maintainability/performance risk; not a demonstrated production failure  
**Evidence:** `list_suppliers` reads `s.purchases` twice and `s.products` at `backend/main.py` lines 332–334. `get_supplier` sorts the complete `supplier.purchases` and `supplier.products` collections before slicing to 50 at lines 367–369. The ORM relationships in `backend/models.py` use default lazy loading, and the list route has no eager-loading or aggregate query.

**Why it matters:** The supplier list is paginated, but its per-row totals can still load every related purchase and product. The detail endpoint returns at most 50 entries but first materializes and sorts all related rows. Query count and memory use can therefore grow with historical data and suppliers on the page.

**Improvement:** Defer optimization until measured or until data volume requires it. If changed, preserve totals and sort semantics using database-side counts/sums and ordered, limited detail queries; add query-count or bounded-query tests to prevent N+1 and unbounded-load regressions.

#### L2 — `main.py` still combines unrelated endpoint domains

**Classification:** Maintainability concern, not a correctness defect  
**Evidence:** `backend/main.py` contains app setup and middleware, validation/accounting helpers, catalog CRUD, purchase/sale workflows, movement handling, settings, and demo lifecycle (inventory above). The route functions perform HTTP parameter handling, ORM work, business calculations, and response serialization in the same module.

**Why it matters:** The code is harder to navigate and changes to a domain are mixed with unrelated route concerns. Shared invariants are not obvious from file boundaries. This does not mean every long function should be shortened or rewritten.

**Improvement:** Extract cohesive route groups and the shared stock mutation invariant, retaining current route functions and behavior. Avoid repositories, generic CRUD frameworks, and a broad service layer: the current use case does not justify them.

#### L3 — Unique-reference prechecks can race with database constraints

**Classification:** Theoretical concurrency/error-translation risk; not reproduced  
**Evidence:** `create_purchase` and `create_sale` check references before inserting, while `Purchase.purchase_reference` and `Sale.sale_reference` are unique in `backend/models.py`. Their parent-row `db.flush()` occurs before the explicit `try` blocks (`backend/main.py`, around lines 662 and 765).

**Why it matters:** Concurrent requests can both pass the application-level existence check; the unique constraint remains the final integrity guard, but a losing flush may surface as an unhandled 500 rather than the normal duplicate-reference 409. The request-scoped session is closed by `get_db`, so this does not establish a partial-commit defect.

**Improvement:** Do not add concurrency machinery pre-emptively. If concurrent clients are in scope, translate the specific unique-reference conflict to 409 and test it using two sessions or a deterministic database-level conflict. Keep broad exception handling from swallowing unrelated database failures.

### Informational

#### I1 — Inventory invariants are enforced in the application, not database checks

`add_movement` prevents negative stock, checks the SQLite integer ceiling, and guards its update with the previous quantity. `safe_add`, `safe_multiply`, and `money_minor_units` protect monetary calculations. The ORM schema has integer fields and foreign keys but no `CheckConstraint` tying movement quantity fields to stock state. The inspected application paths centralize stock mutations through `add_movement`; no alternate application writer was found.

This is not evidence of an application-path defect. Direct SQL or a future writer that bypasses these helpers could violate the same invariants. Do not alter the schema as part of a module extraction; any database constraints would require separate compatibility and migration review.

#### I2 — Existing exception handling for transaction failures is not swallowed

`create_purchase`, `create_sale`, and `adjust_movement` catch exceptions to roll back and immediately re-raise. This is appropriate transaction cleanup, not error suppression. Other simple CRUD handlers rely on the request dependency’s session close for cleanup when a commit fails. No broad catch returning a success-shaped response was found in the inspected routes.

## 6. Shared dependency map

### Shared request helpers

`backend/api_helpers.py` currently provides `ok`, `bad`, `iso_date`, `validate_date_range`, and `dt`. `main.py` imports all five; `reporting.py` imports the same helpers. `text`, `integer`, `signed_integer`, and `money_minor_units` remain in `main.py` and are shared across catalog, transaction, adjustment, and settings-adjacent validation. These helpers raise through `bad`, so moving route modules without first giving them a non-`main.py` import path would create a circular-import risk.

### Shared accounting and inventory helpers

- `weighted_average_cost` is used when purchases increase stock.
- `safe_multiply` protects purchase line totals, sale revenue/cost, and movement totals.
- `safe_add` protects aggregated purchase/sale totals and line profit.
- `add_movement` is the central stock mutation used by opening stock, purchases, sales, adjustments, and demo seed data.
- `MAX_SQLITE_INTEGER` is shared by quantity, money, and stock calculations; `MAX_TRANSACTION_LINES` bounds both purchase and sale line arrays.

These are not route-only details: their placement must make them importable by every calling domain without importing `main.py`.

### Database and model dependencies

All routes receive a `Session` through `Depends(get_db)`, except startup, which directly obtains a session from the generator. `get_db` closes the session in `finally`; an uncommitted SQLAlchemy transaction is rolled back when the session is closed. Purchase/sale/adjustment paths also explicitly roll back their multi-step work on exceptions.

The `reporting.py` extraction already demonstrates the desired direction: a router imports helpers, `get_db`, and models, while `main.py` imports/registers the router. Future route modules should follow that pattern.

## 7. Transaction and accounting dependency map

1. **Product opening stock:** `create_product` validates and flushes a product, then calls `add_movement` for opening quantity. Opening movement overflow is covered by `test_opening_stock_movement_overflow_rolls_back`.
2. **Purchase:** `create_purchase` creates a parent row and line rows, calculates `quantity × unit_cost`, applies a weighted average to `Product.average_cost`, updates stock and writes a movement, and commits the purchase total. The loop/commit has explicit rollback. The model stores purchase item unit cost and line total as integer values.
3. **Sale:** `create_sale` validates available stock, snapshots `Product.average_cost` into `SaleItem.unit_cost_at_sale`, calculates integer-paisa revenue/cost/profit, creates a negative movement, and commits totals. This keeps cost of goods sold stable after later purchases change average cost.
4. **Adjustment:** `adjust_movement` resolves movement type and signed/directional quantity, then calls `add_movement`; failure rolls back. Stock correction, customer return, supplier return, damage/loss, and internal-use behavior are intentionally not interchangeable.
5. **Movement consistency:** `add_movement` checks the resulting quantity, conditionally updates `Product` only when the stored quantity still equals the loaded “before” quantity, and writes the corresponding movement. A rowcount mismatch rolls back and raises 409.
6. **Demo seed:** `load_demo` uses the same movement mechanism for each opening stock record and commits only at the end. `reset_demo` compares a manifest before deleting, refuses reset after transactions or user-added changes, and deletes related records in dependency order.

The strongest protection against regressions is keeping the calculation and movement path single-sourced. Do not duplicate stock update logic in a new product or transaction router.

## 8. Existing automated-test coverage

Tests are concentrated in `tests/test_backend_accounting.py`. The suite covers:

- Purchase/sale/adjustment accounting and stock: `test_purchase_sale_and_signed_adjustment` (line 68), `test_failed_sale_and_adjustment_leave_stock_unchanged` (234), and `test_duplicate_purchase_line_is_rejected` (116).
- Signed corrections and return semantics: `test_positive_stock_correction_is_additive` (289), `test_adjustment_direction_signed_and_return_handling` (340), and `test_explicit_signed_correction_takes_precedence_over_direction` (451).
- Overflow and rollback: `test_purchase_multiplication_overflow_rolls_back` (686), `test_opening_stock_movement_overflow_rolls_back` (718), `test_sale_multiplication_overflow_rolls_back` (740), `test_purchase_aggregation_overflow_rolls_back` (773), and `test_sale_aggregation_overflow_rolls_back` (804).
- Integer-paisa and frozen-cost outcomes: `test_decimal_prices_preserve_exact_minor_units_through_purchase_sale_and_exports` (870) and `test_sale_profit_remains_exact_without_overflow` (835).
- Request validation and line limit: `test_fractional_and_malformed_inputs_are_rejected` (173), `test_amounts_over_two_decimal_places_are_rejected_without_partial_transactions` (928), and `test_purchase_and_sale_api_enforce_frontend_transaction_line_limit` (1337).
- Supplier archive, demo lifecycle, report behavior, and movement filtering: `test_archived_supplier_cannot_be_used_for_purchase` (208), demo tests at lines 521–686, report tests at 978 and 1134, dashboard test at 1158, date-boundary test at 1279, and `test_movement_list_rejects_unknown_movement_type_instead_of_ignoring_filter` (1326).

No category CRUD test, settings update test, supplier CRUD/detail/pagination test, or movement `q` + `sort=product` combination test was found. The demo-load test exercises a fresh empty database and repeat-load rejection, but not a database with pre-existing categories/suppliers and no products. Test coverage for the two reproduced defects should be added before or with any fixes.

## 9. Recommended architecture and trade-offs

### Recommended target

```text
backend/
  main.py             FastAPI app, middleware, exception handlers, startup, health, router registration
  api_helpers.py      response/date helpers plus shared request validation
  reporting.py        existing dashboard/report router; leave unchanged
  catalog.py          categories, suppliers, products, and product_item serialization
  transactions.py     purchase, sale, movement-history, and adjustment routers
  inventory.py        shared add_movement and checked inventory/accounting primitives
  demo.py             optional later extraction for load/manifest/reset as one lifecycle
  database.py         engine and get_db; leave unchanged
  models.py           ORM schema; leave unchanged
```

`inventory.py` is justified only because one stock mutation function currently protects several independent routes and is shared by catalog opening stock, transactions, and demo loading. It should remain a small domain module, not become a generic service framework. An alternative is to keep `add_movement` in `transactions.py`; that is fewer files but makes catalog and demo modules depend on a transaction-route module. Prefer the small `inventory.py` boundary if all three route groups are extracted.

### Proposed extraction details

#### A. `catalog.py`

- **Move:** `list_categories`, `create_category`, `update_category`, `delete_category`, `list_suppliers`, `create_supplier`, `get_supplier`, `update_supplier`, `patch_supplier`, `product_item`, `list_products`, `create_product`, `get_product`, `update_product`, `patch_product`.
- **Isolates:** Catalog CRUD and its response serialization.
- **Dependencies:** `APIRouter`, `Depends`, `Query`, `Session`, `get_db`, models, `api_helpers`, and `inventory.add_movement` for opening stock.
- **Remain in `main.py`:** App setup and router inclusion only (plus temporarily retained demo routes if `demo.py` is deferred).
- **Trade-off:** One additional router gives useful domain navigation; do not further split categories, suppliers, and products into separate files yet. They share catalog relationships and are moderate in size.
- **Regression tests:** Existing product/accounting and supplier-archive tests; add focused category CRUD/delete-null tests and supplier/product pagination/filter tests. Verify serialized response shapes are unchanged.

#### B. `inventory.py` and `transactions.py`

- **Move to `inventory.py`:** `add_movement`, `weighted_average_cost`, `safe_multiply`, and `safe_add`; move the relevant integer limit constant only if needed to avoid duplication. Keep each helper’s current behavior.
- **Move to `transactions.py`:** `list_purchases`, `create_purchase`, `get_purchase`, `sales_endpoint`, `create_sale`, `get_sale`, `list_movements`, and `adjust_movement`; keep purchase, sale, and adjustment flows distinct functions.
- **Dependencies:** `transactions.py` imports shared validation from `api_helpers`, stock arithmetic from `inventory`, and database/models. `catalog.py` and `demo.py` import `add_movement` from `inventory`. `inventory.py` must not import route modules or `main.py`.
- **Remain in `main.py`:** Middleware, exception translation, startup, `/api/health`, and router registration.
- **Trade-off:** This is the highest regression-risk extraction because it moves accounting and stock invariants. Keep arithmetic with the mutation helper; do not introduce repositories, dataclasses, or generic transaction wrappers solely to reduce route length.
- **Regression tests:** Run the full existing backend suite. Specifically retain the purchase/sale/adjustment rollback, weighted-average, decimal-price, frozen-cost, overflow, negative-stock, line-limit, and movement-boundary cases. Add the movement search+product-sort regression.

#### C. Shared validation in `api_helpers.py`

- **Move:** `text`, `integer`, `signed_integer`, and `money_minor_units`, plus any shared limits required by the moved code. Keep `ok`, `bad`, date parsing/range validation, and `dt` as-is.
- **Isolates:** HTTP-boundary normalization and validation needed by multiple router modules.
- **Dependencies:** Standard library plus FastAPI response/exception types; do not import models or `main.py`.
- **Trade-off:** `api_helpers.py` will contain more than response/date helpers, but these functions are shared boundary utilities. If its responsibility becomes unclear after extraction, split only then; avoid adding modules speculatively.
- **Regression tests:** All malformed/fractional input, decimal precision, maximum integer, reversed-date, and API error-envelope tests. Verify the same HTTP status and field-error shapes.

#### D. Demo-data lifecycle

- **Move together if extracted:** `load_demo`, `demo_data_manifest`, and `reset_demo` to `demo.py`.
- **Dependencies:** `APIRouter`, database/models, shared response/input helpers as needed, and `inventory.add_movement`.
- **Remain together:** Manifest generation and reset checks should not be separated from the routes that consume them.
- **Trade-off:** A dedicated module improves isolation of a guarded, stateful feature, but it is only a few functions. It is reasonable to defer until the primary catalog and transaction routers are extracted; do not fold demo logic into purchase/sale routes.
- **Regression tests:** Existing demo reset/load suite plus new pre-existing-catalog conflict and no-partial-write tests.

## 10. Prioritized implementation plan

1. **Fix and test the movement query defect.** Make the product join conditional/single-use; cover search plus product sort and preserve movement response, ordering, and pagination.
2. **Resolve the demo-load precondition with human approval.** Decide whether any category/supplier/settings data makes the database non-empty or whether seeding should tolerate it. Then return a deliberate client response and test no partial writes.
3. **Extract shared validation and inventory primitives.** Give router modules imports that do not depend on `main.py`; keep behavior byte-for-byte or equivalently tested. No schema change.
4. **Extract transaction/movement routes.** Move one logical group at a time; run focused accounting tests after each group, then the full backend suite.
5. **Extract catalog routes.** Move serializers with their routes and add missing CRUD/pagination coverage.
6. **Decide on `demo.py` after the first extractions.** Keep it cohesive if extracted; otherwise leave the compact demo workflow together until there is a concrete maintenance benefit.
7. **Final verification for any approved implementation:** full pytest, import/route registration checks, dependency override tests, startup smoke test on isolated SQLite, and Git diff review. Frontend tests are not required for backend-only moves unless an API contract changes.

## 11. Responsibilities deliberately recommended to remain unchanged

- **`backend/models.py` and database schema:** No model or migration change is justified by this audit. Preserve foreign keys, relationship cascades, and integer-paisa fields.
- **Purchase, sale, and adjustment calculations:** Do not rework formulas while moving functions. Preserve weighted-average rounding, sale-time cost snapshots, stock movement creation, and overflow checks.
- **`add_movement` as the single stock mutation path:** Do not duplicate the optimistic quantity check or movement construction.
- **Reporting extraction:** Keep dashboard and reporting endpoints in `backend/reporting.py`; do not merge them back into `main.py` or split the module further without measured need.
- **API response envelopes and route contracts:** Keep route paths, methods, request parameters, JSON shapes, status codes, and pagination behavior stable except for an explicitly approved fix to the two defects.
- **Repository/service patterns:** Do not introduce repositories, generic CRUD abstractions, or broad domain-service layers for this application.

## 12. Questions requiring human approval

1. For `POST /api/demo`, should “empty database” mean no products only, or no existing categories/suppliers as well? The current fixed category seeds conflict with existing category names.
2. Should the two verified defects be fixed before the structural extraction, with their API behavior documented and tested?
3. Is extracting the demo workflow into `demo.py` in scope, or should it remain in `main.py` during the first modularization pass?
4. Is `backend.main:app` the only supported Python import contract, or must any external scripts that import route/helper functions directly from `backend.main` continue to work?

## Audit conclusion

The codebase has a sound application-level foundation for stock integrity and transaction rollback, but two independently reproduced request failures should be addressed. Further modularization is worthwhile when it follows the actual dependency seams: shared validation, one stock mutation mechanism, catalog routes, and transaction/movement routes. No application changes were made; implementation should wait for approval of the demo-load behavior and extraction scope.
