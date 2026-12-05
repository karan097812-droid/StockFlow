# StockFlow Stage 3D — Backend Architecture Reassessment

## 1. Executive summary

At the audit baseline, `backend/main.py` is 1,001 lines and still contains
application composition, shared request parsing, and most non-reporting API
routes. Reporting and inventory/accounting primitives now have separate
modules. The imports inspected are acyclic, and the current application entry
point remains `backend.main:app`.

Further extraction is reasonable, but line count alone is not a reason to
split the module. The safest next route boundary is the **demo-data lifecycle**:
`load_demo`, `demo_data_manifest`, and `reset_demo` form one small, stateful
feature with existing load/reset tests and no dependency on the request-parsing
helpers that currently remain in `main.py`. They can move together into
`backend/demo.py` without importing `main.py`.

One separate, verified request-handling defect should be prioritized before
that structural work: an extremely large `page` value on `GET /api/products`
reaches SQLite as an oversized `OFFSET` and returns HTTP 500. Do not mix that
behavior fix into an extraction.

The larger catalog, transaction, and movement route groups are plausible
future modules, but they currently depend on `text`, `integer`,
`signed_integer`, and/or `money_minor_units` in `main.py`. They should not
import those helpers from `main.py` once `main.py` imports their routers. A
shared validation boundary is therefore a prerequisite to those route
extractions.

## 2. Baseline commit and working-tree status

- **Branch:** `refactor/engineering-quality`
- **HEAD:** `8ea52aa08a1aed02561dd60bb650b7d67cf783c4`
- **HEAD subject:** `Extract inventory accounting primitives`
- **Working tree at audit start:** clean; `git status --short --untracked-files=all`
  produced no entries.
- **Recent relevant history:** `214b1056` added the accounting regression
  tests; `85e4254f` documented the inventory architecture plan; earlier commits
  addressed the demo guard, movement query, and reporting extraction.

The sizes below are from the clean baseline, not estimates from an earlier
audit: `backend/main.py` has **1,001 lines** (48,361 bytes), and
`tests/test_backend_accounting.py` has 1,703 lines.

## 3. Files and evidence inspected

Inspected the requested prior reports:

- `docs/REFACTOR_STAGE_2C_BACKEND_ARCHITECTURE_AUDIT.md`
- `docs/REFACTOR_STAGE_2D_MOVEMENT_QUERY_FIX.md`
- `docs/REFACTOR_STAGE_2E_DEMO_DATA_GUARD.md`
- `docs/REFACTOR_STAGE_3A_INVENTORY_ARCHITECTURE_AUDIT.md`
- `docs/REFACTOR_STAGE_3B_ACCOUNTING_REGRESSION_TESTS.md`
- `docs/REFACTOR_STAGE_3C_INVENTORY_EXTRACTION.md`

Inspected the current backend modules:

- `backend/main.py`
- `backend/inventory.py`
- `backend/reporting.py`
- `backend/api_helpers.py`
- `backend/models.py`
- `backend/database.py`
- `backend/__init__.py`

Inspected all Python test files under `tests/`; the only test file is
`tests/test_backend_accounting.py`. Also searched backend, tests, scripts, and
documentation for imports, helper references, stock writes, constraints,
pagination, and the earlier findings. `scripts/run-dev.py` and
`scripts/run-production.py` both invoke `uvicorn backend.main:app`.

No pytest suite was run for this audit. A focused isolated-database
reproduction was run for oversized product pagination, described in
Section 9.

## 4. Current backend modules and dependency structure

| Module | Current responsibility | Approximate size |
|---|---|---:|
| `backend/main.py` | FastAPI app, middleware, exception handlers, startup, health, request parsing, and catalog/transaction/movement/settings/demo endpoints | 1,001 lines |
| `backend/inventory.py` | `MAX_SQLITE_INTEGER`, checked arithmetic, weighted-average cost, and guarded stock mutation | 75 lines |
| `backend/reporting.py` | Dashboard, nine report types, JSON/CSV output, report metadata, and CSV formula protection | 536 lines |
| `backend/api_helpers.py` | `ok`, `bad`, date parsing/range validation, and datetime formatting | 37 lines |
| `backend/models.py` | SQLAlchemy entities, integer monetary/quantity fields, relationships, and foreign keys | 141 lines |
| `backend/database.py` | SQLite engine, foreign-key pragma, declarative base, session factory, and `get_db` cleanup | 36 lines |

Current import direction:

```text
backend.main ──> api_helpers, database, inventory, models, reporting
backend.reporting ──> api_helpers, database, models
backend.inventory ──> api_helpers, models, SQLAlchemy
backend.models ──> database.Base
```

No inspected module imports `backend.main` from a new domain module. The
dependencies are acyclic. `main.py` directly imports all route groups other
than reporting; reporting is registered through `reporting_router`.

`backend.api_helpers` does not currently contain `text`, `integer`,
`signed_integer`, or `money_minor_units`; those request-boundary functions
remain in `main.py`. `MAX_SQLITE_INTEGER` is now defined only in
`inventory.py` and is imported by `main.py` for those parsers.

## 5. Remaining responsibilities in `backend/main.py`

Line ranges refer to the audit baseline.

| Area and approximate lines | Functions/routes | Models and helpers | Transaction ownership and coupling |
|---|---|---|---|
| Application composition, 1–139 and 218–238 | `RequestBodyLimitMiddleware`, `http_exception_handler`, `request_validation_handler`, `validate_request_size`, `initialize_database`, `health` (`GET /api/health`) | FastAPI, `MAX_BODY_BYTES`, `Base`, `engine`, `get_db`, `Setting`, response helpers | Startup creates tables and may commit default settings. Health is read-only. App setup and compatibility belong here. |
| Shared request parsing, 140–216 | `text`, `integer`, `signed_integer`, `money_minor_units` | `bad`; imported `MAX_SQLITE_INTEGER`; `Decimal`, regex | No session or transaction ownership. Used across catalog, purchases, sales, and adjustment routes. This is the main dependency that blocks those route groups from importing a router without a cycle. |
| Categories, 240–295 | `list_categories`, `create_category`, `update_category`, `delete_category` (`/api/categories`) | `Category`, `Product`, `func`, `text`, `bad`, `ok`, `dt` | Write handlers commit. Category deletion clears product category IDs before deleting. Closely related to catalog models. |
| Suppliers, 297–394 | `list_suppliers`, `create_supplier`, `get_supplier`, `update_supplier`, `patch_supplier` (`/api/suppliers`) | `Supplier`, `Purchase`, `Product`, `text`, `bad`, `ok`, `dt` | Write handlers commit. List/detail responses traverse supplier relationships. Cohesive with catalog, though related histories can be unbounded. |
| Products, 396–547 | `product_item`, `list_products`, `create_product`, `get_product`, `update_product`, `patch_product` (`/api/products`) | `Product`, `Category`, `Supplier`, `StockMovement`, request parsers, `inventory.add_movement` | Write handlers commit. Product creation initializes opening stock through the inventory module. This is catalog logic with a real inventory dependency. |
| Purchases, 549–658 | `list_purchases`, `create_purchase`, `get_purchase` (`/api/purchases`) | `Purchase`, `PurchaseItem`, `Product`, `Supplier`, parsers, inventory arithmetic and `add_movement` | `create_purchase` flushes the header, processes all lines, commits once, and rolls back/re-raises failures. It owns the transaction boundary. |
| Sales, 659–776 | `sales_endpoint` (`GET /api/sales`, including `view=stock`), `create_sale`, `get_sale` | `Sale`, `SaleItem`, `Product`, `Supplier`, parsers, inventory arithmetic and `add_movement` | `create_sale` stages line/sale totals and stock movements, commits once, and rolls back/re-raises failures. It owns the transaction boundary. |
| Movement history and adjustment, 777–903 | `list_movements` (`GET /api/movements`), `adjust_movement` (`POST /api/movements/adjust`), `MOVEMENT_TYPES` | `StockMovement`, `Product`, `datetime`, date helpers, request parsers, `inventory.add_movement` | Listing is read-only. Adjustment owns commit and rollback. The two routes share movement semantics but have distinct query versus stock-change responsibilities. |
| Settings, 904–927 | `get_settings`, `update_settings` (`/api/settings`) | `Setting`, `bad`, `ok` | Update commits. Small independent key/value feature. |
| Demo lifecycle, 928–1001 | `load_demo` (`POST /api/demo`), `demo_data_manifest`, `reset_demo` (`DELETE /api/demo`) | `Category`, `Supplier`, `Product`, `StockMovement`, purchase/sale models, `Setting`, `select`, `json`, `inventory.add_movement`, `bad`, `ok` | Load and reset each own one final commit. The manifest is read-only. These three functions share the load/verify/reset lifecycle. |

The `MAX_TRANSACTION_LINES` constant remains with purchase/sale request
handling. `MAX_BODY_BYTES`, application composition, and router registration
remain app-level concerns.

## 6. Evaluation of candidate boundaries

### A. Catalog module

**Assessment:** Cohesive and likely useful, but not the safest immediate
extraction.

Categories, suppliers, products, and `product_item` share catalog entities,
CRUD conventions, and response serialization. Product creation calls
`inventory.add_movement` for opening stock, so a catalog router can depend
directly on inventory without merging the domains.

The blocker is request parsing: these handlers call `text`, `integer`, and
`money_minor_units` from `main.py`. A `catalog.py` imported by `main.py` cannot
safely import those functions back from `main.py`. First establish a shared
validation module/boundary. The category/product/supplier operations should
remain one catalog module initially rather than being split into three small
routers.

No dedicated category CRUD or supplier list/detail CRUD tests were found.
Before extraction, add focused contract tests for category creation/update/
delete and product FK behavior, supplier CRUD/detail, and product/supplier
pagination. Preserve the existing archived-supplier purchase test and
opening-stock accounting tests.

### B. Transaction module

**Assessment:** Purchases and sales fit one `transactions.py` router, but
extraction risk is highest.

`create_purchase` and `create_sale` share line validation patterns, duplicate
product rejection, header/line persistence, checked totals, movement writes,
and caller-owned atomic commit/rollback. Their domain rules are not
interchangeable: purchases change weighted average cost and add stock; sales
freeze cost at sale time and remove stock. Keep them as separate endpoint
functions. There is no evidence for a generic transaction service or shared
transaction framework.

The module would depend on the shared request parsers, `MAX_TRANSACTION_LINES`,
`inventory.py`, database dependencies, and purchase/sale/product/supplier
models. The parsers must first stop living in `main.py`. Existing rollback,
overflow, duplicate-line, decimal-price, line-limit, stale-update, and frozen
COGS tests provide meaningful protection. Reference uniqueness under
concurrency remains a separate unverified risk.

### C. Movement and adjustment module

**Assessment:** A `movements.py` router is cohesive after request validation
has a non-`main.py` home.

`list_movements`, `adjust_movement`, and `MOVEMENT_TYPES` form the natural
boundary. The list route owns filtering, date bounds, sorting, and pagination;
adjustment owns reason/direction interpretation and caller-side commit/
rollback; both use the same movement model, and adjustment calls
`inventory.add_movement`.

Do not move `add_movement` again or duplicate stock mutation logic. This router
needs `integer`, `signed_integer`, and `text` from a shared validation
boundary, plus `api_helpers`, `inventory`, `database`, and models. Existing
tests cover search plus product sorting, filters/pagination, unknown movement
types, date upper-bound inclusion, direction semantics, stale updates, and
rollback.

### D. Demo-data module

**Assessment:** Best immediate route extraction candidate; modest benefit, low
dependency risk.

Move `load_demo`, `demo_data_manifest`, and `reset_demo` together to
`backend/demo.py`, with an `APIRouter` for the existing POST and DELETE paths.
Do not separate the manifest from the reset guard that consumes it.

Required imports are direct: `APIRouter`, `Session`, `select`, JSON support,
`api_helpers.bad`/`ok`, `database.get_db`, `inventory.add_movement`, and the
models. The module needs no request parser from `main.py`. Its dependency
direction is acyclic, and the existing dependency override continues to work
because the router uses the same `get_db` callable.

Existing tests cover successful empty-catalog loading, settings-only loading,
the catalog guard with no partial writes, and guarded demo reset. Preserve
those tests unchanged and verify POST/DELETE route registration and envelopes.
This is not recommended merely to reduce 73 lines; the justification is the
cohesive load/manifest/verify/reset lifecycle.

### E. Application composition

**Assessment:** Keep the composition boundary in `main.py`.

`FastAPI` app creation, middleware, exception handlers, startup, router
registration, `backend.main:app`, and `MAX_BODY_BYTES` should remain available
there. The development and production scripts import `backend.main:app`;
the test module imports `app` and `MAX_BODY_BYTES` from `backend.main`.
`initialize_database` also creates tables and default settings. `health` is
small and may remain beside composition. Avoid a new app factory or a
composition module without a deployment/testing need.

## 7. Dependency and circular-import analysis

The current dependency shape is simple and acyclic. The key constraint for
future route modules is that they must not import `text`, `integer`,
`signed_integer`, or `money_minor_units` from `main.py`.

For the recommended demo extraction:

```text
backend.main ──> backend.demo ──> api_helpers
       │                  ├────> database
       │                  ├────> inventory ──> api_helpers / models
       │                  └────> models
       └──> app includes demo.router
```

`backend.demo` must not import `backend.main`. It can import the same
`get_db` object used by other routers, so existing dependency overrides remain
applicable.

For later catalog, transaction, or movement router extraction, first move the
four parsing helpers out of `main.py`. A direct import back from the new router
to `main.py` creates a circular-import risk because `main.py` must import and
register that router.

One low-indirection option consistent with the earlier Stage 2C plan is to
move `text`, `integer`, `signed_integer`, `money_minor_units`, and the single
`MAX_SQLITE_INTEGER` definition into `api_helpers.py`. `inventory.py` already
depends on `api_helpers.bad`; it could import the constant from that module,
while `api_helpers.py` would not import inventory. This relocates the constant
from its current `inventory.py` owner, so it must be done as one deliberate
single-owner change, not by defining a copy. An alternative is a dedicated
`api_validation.py` that imports the bound from inventory, but that adds a
module; no need for both approaches.

## 8. Accounting and API safety review

These are source/test findings; tests were not re-executed in this audit.

| Invariant | Current protection | Existing tests/evidence |
|---|---|---|
| Integer-paisa money | `money_minor_units` uses `Decimal` and returns integer minor units; model money columns are `Integer`. | `test_decimal_prices_preserve_exact_minor_units_through_purchase_sale_and_exports`; `test_amounts_over_two_decimal_places_are_rejected_without_partial_transactions`. |
| Weighted-average cost and rounding | `inventory.weighted_average_cost` retains integer arithmetic and half-up behavior; purchase handling updates product average after receiving stock. | `test_purchase_sale_and_signed_adjustment`; `test_weighted_average_cost_rounds_exact_half_paisa_up`. |
| Frozen sale-time COGS | `create_sale` persists `Product.average_cost` in `SaleItem.unit_cost_at_sale`; later product averages do not rewrite that column. | `test_sale_cost_of_goods_sold_stays_frozen_after_later_purchase`; model field in `backend/models.py` (`SaleItem`, lines 103–116). |
| Nonnegative stock and conditional updates | `inventory.add_movement` checks the resulting quantity and issues an update conditioned on product ID and the observed quantity; rowcount mismatch rolls back and raises HTTP 409. | `test_add_movement_rejects_stale_quantity_update`; sale and adjustment failure tests. |
| Integer overflow | `MAX_SQLITE_INTEGER`, `safe_add`, and `safe_multiply` protect API parsing and accounting writes. | Purchase/sale/opening-stock overflow tests and exact large-profit test. |
| Atomic purchase/sale/adjustment | Route handlers own one session, commit after all writes, roll back and re-raise on loop/commit failures. `add_movement` does not commit. | `test_purchase_aggregation_overflow_rolls_back`, `test_sale_aggregation_overflow_rolls_back`, and `test_failed_sale_and_adjustment_leave_stock_unchanged`. |
| Movement history | Normal stock changes stage a new `StockMovement` in `add_movement`; no ordinary movement update/delete endpoint was found. Guarded demo reset deletes demo movements while deleting the verified demo dataset. | Movement and reset tests; source search found the centralized insert in `inventory.py`. This is application behavior, not a database-enforced append-only constraint. |
| CSV formula protection | `reporting.safe_csv_value` prefixes potentially dangerous string values; numeric money fields are serialized as numeric `Decimal` values. | `test_reversed_date_range_is_rejected_and_csv_is_formula_safe`; report JSON/CSV consistency tests. |
| API envelopes/statuses | `ok` produces the standard success envelope; `bad` raises `HTTPException`, translated by `http_exception_handler`. Existing route paths and methods remain registered in `main.py` plus the reporting router. | API tests assert envelopes and statuses for representative validation, conflict, movement, demo, and report cases. |

The ORM models use integer types and foreign keys but define no
`CheckConstraint` enforcing nonnegative product stock or consistency between a
product's stock and its movement history. The inspected application write
paths centralize stock changes through `add_movement`; direct SQL or future
code bypassing it would not receive those application checks. This is a
potential integrity risk, not a defect observed on current routes. Schema
changes are out of scope.

## 9. Deferred technical debt reassessment

| Finding | Current classification | Evidence and assessment |
|---|---|---|
| Stage 2C movement search plus `sort=product` duplicate join | **Fixed since earlier audit** | `list_movements` joins on search and only adds the sort join when `q` is empty (`backend/main.py:797–807`). `test_movement_list_product_sort_with_search_and_without_matches` covers the combined case and empty results. |
| Stage 2C demo guard ignored category/supplier rows | **Fixed since earlier audit** | `load_demo` checks products, categories, and suppliers before writes (`backend/main.py:929–930`). Parametrized `test_demo_load_rejects_nonempty_catalog_without_changes` and settings-only success test cover the intended behavior. |
| Supplier list/detail unbounded relationship loading | **Still present; performance risk, not a reproduced outage** | `list_suppliers` traverses `s.purchases` and `s.products` for each paginated supplier (`backend/main.py:297–321`). `get_supplier` sorts complete `supplier.purchases` and `supplier.products` collections before slicing to 50 (`:343–359`). Model relationships use default lazy loading (`backend/models.py:31–33`, `57–58`, `69–70`). No query-count or large-history test was found. |
| Oversized product pagination | **Verified defect** | `list_products` clamps `page` only to a minimum and caps `pageSize`, then binds `(page - 1) * pageSize` as SQLite `OFFSET` (`backend/main.py:411–441`). With an isolated in-memory SQLite database and `GET /api/products?page=<10^100>`, `TestClient(..., raise_server_exceptions=False)` returned **HTTP 500, `Internal Server Error`**. Direct route invocation surfaced `OverflowError: Python int too large to convert to SQLite INTEGER`. The other paginated list routes use the same unbounded-page pattern (`main.py:308–310`, `564–566`, `680–682`, `799–807`); those endpoints were not separately reproduced. |
| Dashboard date boundaries | **Current behavior verified; timezone policy remains a question** | Dashboard summary defaults to `date.today()` (`backend/reporting.py:188–191`), while its 12-month chart uses `datetime.now(timezone.utc)` and a half-open `[start, next_month)` movement/date window (`:226–286`). `docs/TECHNICAL.md` documents the chart as UTC and independent of the dashboard filter. `test_dashboard_chart_series_uses_movements_and_sale_revenue_for_last_12_months` checks month start/end and adjacent records; `test_movement_date_filters_include_final_microsecond_of_end_date` checks inclusive daily movement/report filtering. No boundary defect was found. Summary date and chart month can use different calendar dates near a UTC/local-midnight boundary; intended business timezone is not explicitly established. |
| Supplier email validation | **Verified API behavior; requirement unresolved** | `create_supplier` and `update_supplier` call `text(..., max_length=120)` but do not validate email syntax (`backend/main.py:324–341`, `362–378`). The UI uses `type="email"` (`src/app/suppliers/page.tsx:301–306`), but direct API requests are not protected by that browser check. No backend email-validation test or explicit rule was found. Whether this is a defect depends on the API's data-quality requirement. |
| Purchase/sale reference uniqueness race | **Potential concurrency/error-translation risk; not reproduced** | Routes perform an existence query before inserting (`backend/main.py:594–606`, `701–709`), while `Purchase.purchase_reference` and `Sale.sale_reference` have database uniqueness (`backend/models.py:60–64`, `88–92`). Parent `flush()` occurs outside the multi-line rollback `try` block. The constraint prevents duplicate committed values, but a concurrent losing insert could raise an `IntegrityError` that is not translated to the normal 409 envelope. No concurrent-reference test or reproduction was run. |
| Database-enforced stock invariants | **Still application-enforced** | No stock/movement `CheckConstraint` was found in `backend/models.py`. `inventory.add_movement` is the current guarded writer. This is not a route defect; schema protection would be a separate migration/compatibility decision. |
| Deprecation warnings | **Still present** | Current source uses `datetime.utcnow()` in `main.py`/`inventory.py` and model defaults, and `@app.on_event("startup")` in `main.py:217–230`. The Stage 3C report records 974 pytest warnings, including `datetime.utcnow`, FastAPI `on_event`, and Starlette `BlockingPortal` deprecations. This audit did not rerun tests, so 974 is historical, not a new result. |

## 10. Ranked recommendation

### Priority 1 — Separate behavior-fix stage for oversized pagination

The reproduced product-list 500 should receive a narrow fix before or
independently of structural work. Decide whether excessive page numbers should
be rejected or safely treated as an empty/out-of-range page, then add API tests
for products and the other routes with the same unbounded offset pattern.
Preserve normal pagination, response metadata, and page-size behavior. Keep
this behavior change out of a route extraction.

### Best next extraction — demo lifecycle router

After that separate issue is addressed, the next extraction should move
`load_demo`, `demo_data_manifest`, and `reset_demo` together into
`backend/demo.py`.

- **Why this boundary:** these functions implement one load/manifest/verify/
  reset lifecycle; they share demo settings and manifest data and have existing
  regression coverage.
- **Routes/functions:** `POST /api/demo` (`load_demo`), internal
  `demo_data_manifest`, and `DELETE /api/demo` (`reset_demo`).
- **Keep in `main.py`:** app creation, middleware, exception handlers, startup,
  health, `MAX_BODY_BYTES`, and router registration.
- **Dependency direction:** `main.py -> demo.router`; `demo.py -> api_helpers,
  database, inventory, models`. No import from `main.py`.
- **Required tests:** preserve the existing empty-database load, existing
  settings-only load, nonempty catalog/no-partial-write parameterization, and
  all reset-guard tests. Add a route-registration/import check and verify the
  same dependency override, response envelopes, and commit/reset behavior.
- **Main risks:** moving the demo manifest helper incorrectly, changing the
  exact reset-delete order, losing the existing `get_db` override identity, or
  changing the single-commit transaction boundaries.
- **Stage size:** one small extraction stage. Do not combine it with catalog,
  transaction, validation, or pagination behavior changes.

This is a justified but modest extraction; it should not be undertaken solely
to reduce the line count.

### Later candidates

1. Establish a shared home for `text`, `integer`, `signed_integer`, and
   `money_minor_units` before extracting catalog, transaction, or movement
   routers. If placed in `api_helpers.py`, move the sole
   `MAX_SQLITE_INTEGER` definition there in the same step so inventory can
   depend on it without a cycle.
2. Extract categories, suppliers, products, and `product_item` together as
   `catalog.py`, after adding the missing CRUD/pagination coverage.
3. Consider purchase and sale routes together in `transactions.py` only after
   validation has a non-`main.py` import path. Keep calculations and handlers
   distinct; do not introduce a generic transaction framework.
4. Consider `list_movements`, `adjust_movement`, and `MOVEMENT_TYPES` in
   `movements.py` after shared validation is available. Preserve the Stage 2D
   single-join behavior and the adjustment tests.

## 11. Risks and limitations

- The oversized-pagination finding was reproduced through the product API
  using an isolated in-memory SQLite database; equivalent failures on the
  other four paginated endpoints were inferred from matching code, not
  individually reproduced.
- No pytest suite, lint, typecheck, frontend build, concurrency stress test,
  or performance/query-count test was run during this audit.
- Prior Stage 3C test/build results are cited only as historical evidence from
  that report.
- Supplier relationship materialization and email format behavior are
  verified source observations; their severity depends on expected data scale
  and API requirements.
- The extraction recommendations do not imply any API, schema, accounting, or
  date behavior change.

## 12. Files changed and audit confirmation

Only the requested new report was created:

- `docs/REFACTOR_STAGE_3D_BACKEND_ARCHITECTURE_REASSESSMENT.md`

No application code, tests, configuration, dependencies, or existing
documentation were modified. No commit or push was performed.
