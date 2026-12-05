# StockFlow Stage 3A — Inventory and Accounting Architecture Audit

**Review type:** Audit only
**Implementation status:** No application code or tests were changed. This report is the only file created for Stage 3A.

## 1. Executive summary

A dedicated `backend/inventory.py` is justified for the shared stock mutation and accounting arithmetic, provided it remains a small domain module rather than a new service/repository layer.

The strongest extraction boundary is:

- `add_movement`
- `weighted_average_cost`
- `safe_multiply`
- `safe_add`
- `MAX_SQLITE_INTEGER`

These functions/constants collectively protect quantity updates, movement creation, weighted cost, integer-paisa totals, and SQLite bounds. `add_movement` is called by product opening stock, purchases, sales, adjustments, and demo loading, so a single importable implementation is valuable.

Not every related item belongs in `inventory.py`:

- `money_minor_units`, `integer`, and `signed_integer` are HTTP input-parsing/validation helpers. They use the shared `bad()` response helper and are used by both catalog and transaction endpoints. If the route modules are later separated, move these to a shared validation location such as `api_helpers.py`, not into inventory mutation logic.
- `MAX_TRANSACTION_LINES` is an API transaction-payload limit used by purchase and sale requests, not an inventory/accounting invariant. It should stay with those routes or move with a future transactions router.

The current dependency graph can support this extraction without a cycle: `main.py` can import inventory functions, and `inventory.py` can import `bad` from `api_helpers.py`, SQLAlchemy types, and models. It must not import `main.py`.

The supplied baseline is 38 passing tests. I inspected the test source but did **not** run the suite during this audit; no test result is claimed here.

## 2. Audit scope and files inspected

Inspected:

- `backend/main.py`: application constants, numeric/request helpers, product opening stock, purchase and sale processing, adjustment logic, demo loading, and every reference to the candidate inventory functions/constants.
- `backend/api_helpers.py`: shared `bad()` error translation and current helper-module dependency boundary.
- `backend/database.py`: SQLAlchemy engine, session factory, and `get_db()` cleanup.
- `backend/models.py`: product, purchase, sale, line-item, and stock-movement columns and relationships.
- `backend/reporting.py`: to check whether the reporting module depends on the candidate inventory functions.
- `tests/test_backend_accounting.py`: fixtures, import dependencies, and assertions covering money, costs, stock updates, overflows, and rollback.
- Backend directory listing and repository-wide searches for candidate names and imports from `backend.main`.

`backend/transactions.py` does **not** currently exist. There are no direct imports of `add_movement`, `weighted_average_cost`, `safe_multiply`, `safe_add`, `money_minor_units`, `MAX_SQLITE_INTEGER`, or `MAX_TRANSACTION_LINES` from `backend.main` in the inspected backend/test code. The test module imports only `MAX_BODY_BYTES` and `app` from `backend.main`.

## 3. Current architecture and function locations

All candidate logic currently lives in `backend/main.py`:

| Symbol | Current location | Current responsibility |
|---|---|---|
| `MAX_TRANSACTION_LINES` | `backend/main.py:35` | Maximum purchase/sale request line count (100). |
| `MAX_SQLITE_INTEGER` | `backend/main.py:36` | Maximum signed SQLite integer magnitude used by input validation and inventory/accounting checks. |
| `integer` | `backend/main.py:143` | Parses non-negative integer input and enforces the SQLite bound. Used for quantities and IDs. |
| `signed_integer` | `backend/main.py:162` | Parses signed correction quantities and enforces the same bound. |
| `money_minor_units` | `backend/main.py:181` | Parses user-supplied amounts into integer paisa, with decimal precision and range validation. |
| `weighted_average_cost` | `backend/main.py:211` | Calculates the rounded weighted unit cost after purchase stock is added. |
| `safe_multiply` | `backend/main.py:219` | Checks multiplication results against the SQLite integer bound. |
| `safe_add` | `backend/main.py:226` | Checks addition results against the SQLite integer bound. |
| `add_movement` | `backend/main.py:564` | Applies a guarded stock quantity update and stages the corresponding movement row. |

Important callers:

- `create_product` (`backend/main.py:465`) converts product costs and, for opening quantity, calls `add_movement`.
- `create_purchase` (`backend/main.py:633`) enforces the line limit, parses unit cost, checks line/aggregate totals, calculates weighted average cost, and calls `add_movement`.
- `create_sale` (`backend/main.py:748`) enforces the line limit, parses optional selling price, checks revenue/cost/profit arithmetic, stores sale-time unit cost, and calls `add_movement`.
- `adjust_movement` (`backend/main.py:878`) normalizes adjustment quantity and calls `add_movement`.
- `load_demo` (`backend/main.py:985`) calls `add_movement` for each seeded opening balance.
- `update_product` (`backend/main.py:519`) also uses `money_minor_units` for product cost/price input.

No candidate inventory function is used by `backend/reporting.py`; reporting has its own date/CSV responsibilities and should not be coupled to inventory mutation helpers.

## 4. Dependency analysis

| Function/constant | Callers | Dependencies and effects | Extraction recommendation |
|---|---|---|---|
| `add_movement` | `create_product`, `create_purchase`, `create_sale`, `adjust_movement`, `load_demo` | Accepts a SQLAlchemy `Session` and `Product`; uses `update`, `StockMovement`, `datetime.utcnow`, `safe_multiply`, `MAX_SQLITE_INTEGER`, and `bad()`. It has database effects but no FastAPI app/global-state dependency. `bad()` raises the existing HTTP exception/envelope behavior. | Move to `inventory.py`; make it an internal package-level callable (no leading underscore) because multiple route modules need it. |
| `weighted_average_cost` | `create_purchase` | Pure integer calculation; no database, FastAPI, session, or application-state dependency. Returns 0 for a non-positive denominator; normal purchase calls add a positive quantity. | Move to `inventory.py`; import from purchase transaction code. |
| `safe_multiply` | `add_movement`, `create_purchase`, `create_sale` | Pure integer arithmetic until it detects an overflow; then calls `bad()` for the existing 400 response. Uses the shared SQLite bound. | Move to `inventory.py`; keep callable by both movement and transaction code. |
| `safe_add` | `create_purchase`, `create_sale` | Same checked-arithmetic/error dependency as `safe_multiply`; protects aggregates and line profit. | Move to `inventory.py`; keep callable by transaction code. |
| `MAX_SQLITE_INTEGER` | `integer`, `signed_integer`, `money_minor_units`, `safe_multiply`, `safe_add`, `add_movement` | Constant only; it is shared by API parsing and storage-bound checks. | Move once with the inventory bounds, then import into current `main.py` validators. Do not duplicate it. If the validators later move to `api_helpers.py`, relocate the constant to a neutral shared location in that same change rather than making `api_helpers.py` import `inventory.py` while inventory imports `api_helpers.bad`. |
| `money_minor_units` | `create_product`, `update_product`, `create_purchase`, `create_sale` | Uses `Decimal`, `InvalidOperation`, regex parsing, and `bad()`; has no ORM/session dependency. It validates user text/numbers, not stored inventory state. | Do not put in `inventory.py`. Keep it with request validation for this extraction; before splitting catalog/transaction routers, move it with other shared input validation to a module that does not import `main.py`. |
| `integer`, `signed_integer` | Product/category/supplier IDs, stock quantities, adjustments | API parsing and validation; calls `bad()` and reads `MAX_SQLITE_INTEGER`. Not database mutation functions. | Do not put in `inventory.py`. Keep with shared request validation; resolve the constant dependency as above. |
| `MAX_TRANSACTION_LINES` | `create_purchase`, `create_sale` | Request payload limit; no stock or monetary calculation. | Keep with the transaction endpoints; if those endpoints move to `transactions.py`, move the constant there. |

### Circular-import analysis

There is no current `transactions.py`. The safe extraction direction is:

```text
backend.main ──> backend.inventory
backend.inventory ──> backend.api_helpers.bad
backend.inventory ──> backend.models / SQLAlchemy
backend.models ──> backend.database.Base
```

`inventory.py` should not import `backend.main`, `reporting.py`, or a future router. It should receive the session and product as arguments, as `add_movement` already does. Future `transactions.py`, catalog, and demo route modules can import inventory helpers; inventory must not import those routers.

The only notable shared-constant issue is that `MAX_SQLITE_INTEGER` is also used by the current request validators. It must have one owner. A direct `main.py` → `inventory.py` import is acyclic for this extraction. If validation helpers are later moved into `api_helpers.py`, move the constant to a neutral helper location as part of that later step; otherwise a helper/inventory import cycle could be introduced.

## 5. Accounting invariants and current protection

### Integer-paisa representation

`money_minor_units` parses accepted decimal text with `Decimal`, rejects booleans, negative/non-finite values, and more than two decimal places, then returns an integer scaled to paisa. Product prices, purchase costs, sale values, item totals, and movement costs are stored in integer columns in `backend/models.py`.

Coverage includes:

- `test_decimal_prices_preserve_exact_minor_units_through_purchase_sale_and_exports` (`tests/test_backend_accounting.py:951`): product prices, weighted cost, sale totals, and CSV monetary formatting.
- `test_amounts_over_two_decimal_places_are_rejected_without_partial_transactions` (`:1009`): invalid precision is rejected and no partial purchase/sale rows or stock changes remain.

### Weighted average purchase cost

`create_purchase` captures prior quantity/cost and calls `weighted_average_cost` with the added quantity and unit cost before applying the purchase movement. The formula uses integer arithmetic and rounds to the nearest integer paisa with ties upward for non-negative valid purchase inputs. The updated average is stored on `Product`; purchase item unit cost remains separately stored.

`test_purchase_sale_and_signed_adjustment` (`:69`) verifies an average of 150 paisa after equal quantities at 100 and 200 paisa. The decimal test (`:951`) verifies a weighted result of 1144 paisa. No direct test of the half-paisa rounding boundary was found.

### Frozen cost of goods sold

`create_sale` reads `product.average_cost` into `unit_cost`, stores it in `SaleItem.unit_cost_at_sale`, computes line cost/profit from that snapshot, and creates the stock-out movement at that cost. `SaleItem.unit_cost_at_sale` is a persisted integer column in `backend/models.py:110`; the sale detail response returns `unitCostAtSale` in `backend/main.py:826`.

Current tests verify expected sale cost/profit during sale creation, but a repository-wide search found no assertion that creates a later purchase (changing `Product.average_cost`) and then re-reads the earlier sale to prove its item cost remains unchanged. That is a useful focused regression test before extraction.

### SQLite integer overflow

`MAX_SQLITE_INTEGER` is `9_223_372_036_854_775_807`. `integer`, `signed_integer`, and `money_minor_units` reject values beyond the bound. `safe_multiply` and `safe_add` check arithmetic results; `add_movement` checks the resulting stock quantity and uses `safe_multiply` for movement cost.

Coverage includes:

- `test_purchase_multiplication_overflow_rolls_back` (`:767`)
- `test_opening_stock_movement_overflow_rolls_back` (`:799`)
- `test_sale_multiplication_overflow_rolls_back` (`:821`)
- `test_purchase_aggregation_overflow_rolls_back` (`:854`)
- `test_sale_aggregation_overflow_rolls_back` (`:885`)
- `test_sale_profit_remains_exact_without_overflow` (`:916`)

These test endpoint-level failure/rollback paths. No direct test of the exact accepted `money_minor_units` maximum and the next-paisa rejection was found.

### Stock bounds, conditional update, and movement consistency

`add_movement` computes `after = before + quantity_change`, rejects negative stock and quantities over the SQLite limit, and executes an update conditioned on both product ID and the previously read quantity. If the update affects anything other than one row, it rolls back and raises a 409 concurrency error. It stages a `StockMovement` with the same before/after/change values and checked movement cost. The endpoint caller commits the transaction.

Sale input separately rejects quantities greater than current stock; `add_movement` remains the shared final guard. Existing tests cover overselling, adjustment overdraw, opening stock, sale, and adjustment state/rollback:

- `test_failed_sale_and_adjustment_leave_stock_unchanged` (`:235`)
- `test_adjustment_direction_signed_and_return_handling` (`:341`)
- `test_explicit_signed_correction_takes_precedence_over_direction` (`:452`)
- `test_positive_stock_correction_is_additive` (`:290`)

No test was found that deliberately changes stock between loading the ORM product and invoking the conditional update to exercise the `rowcount != 1` conflict branch.

### Transaction atomicity

Purchase and sale handlers stage parent and line rows, stock updates, and movements in one SQLAlchemy session, then commit once after all lines. Their loop/commit sections catch exceptions, call `db.rollback()`, and re-raise. `adjust_movement` has the same rollback-and-reraise pattern. Product opening stock and demo seed data also commit only after their stock movements have been staged; the request dependency closes the session in `finally`, which rolls back an uncommitted transaction on failure.

The overflow aggregation tests prove that a later-line failure leaves no partial purchase/sale, line rows, or corresponding stock changes. The exception handlers are not swallowed-error fallbacks; they perform cleanup and re-raise.

## 6. Proposed minimal `backend/inventory.py`

### Proposed responsibilities

`inventory.py` should own the shared stock update primitive and arithmetic that directly protect inventory/accounting writes:

```text
MAX_SQLITE_INTEGER
weighted_average_cost(...)
safe_multiply(...)
safe_add(...)
add_movement(...)
```

Do not include `MAX_TRANSACTION_LINES`, API text/integer parsers, `money_minor_units`, movement-list filtering, purchase/sale route handlers, demo manifest logic, or report serialization. The line limit belongs with transaction request handling. Input parsing belongs with request validation. Movement list and adjustment request interpretation belong with route logic; only the final stock mutation belongs in inventory.

### Required imports

At minimum, `inventory.py` would need:

- `datetime` for `updated_at`.
- `Session` from SQLAlchemy ORM and `update` from SQLAlchemy.
- `Product` and `StockMovement` from `backend.models`.
- `bad` from `backend.api_helpers` to preserve current HTTP error status/message behavior.
- `Any` if retaining the current `values: dict[str, Any]` annotation.

It does not need `FastAPI`, a router, `Depends`, the global engine, a session factory, settings, or application state. Its current error behavior is nevertheless coupled to the shared HTTP exception helper; decoupling that behavior would be a separate design change and is not required for extraction.

### Import usage

For the first extraction, current `main.py` route functions can continue to live in place and import:

```python
from .inventory import (
    MAX_SQLITE_INTEGER,
    add_movement,
    safe_add,
    safe_multiply,
    weighted_average_cost,
)
```

`money_minor_units`, `integer`, and `signed_integer` can then continue using the imported bound without moving into the inventory module. Product creation, transaction handlers, adjustments, and demo loading keep calling the same `add_movement` symbol. Do not leave duplicate definitions in `main.py`.

If a later stage extracts route modules, those modules should import inventory functions directly. A future validation extraction should move `MAX_SQLITE_INTEGER` to a shared neutral helper in the same step rather than making `api_helpers.py` import `inventory.py` while inventory imports `api_helpers.bad`.

### Public/internal visibility

These are package-internal APIs, not external public application contracts. `add_movement` must be importable across route modules. `safe_add`, `safe_multiply`, and `weighted_average_cost` must also remain importable if route modules call them directly. Do not rename them merely to indicate privacy during the move; Python underscore visibility does not add useful protection here.

### Is a separate accounting module needed?

No. The listed arithmetic is small and tightly coupled to stock movement and purchase/sale invariants. A separate `accounting.py`, repository layer, service factory, or wrapper around `add_movement` would add indirection without a demonstrated benefit. Keep request parsing in the existing shared helper area and expose a single inventory module for the data mutation invariant.

## 7. Test coverage, gaps, and extraction risks

### Existing tests found

The test module imports only `MAX_BODY_BYTES` and `app` from `backend.main` (`tests/test_backend_accounting.py:12`); it does not import the candidate inventory helpers or constants from `main.py`. This makes helper movement feasible without breaking current test imports, provided `backend.main:app` and `MAX_BODY_BYTES` remain available.

Relevant integration tests found:

- Purchase, sale, average-cost and adjustment behavior: `test_purchase_sale_and_signed_adjustment` (`:69`).
- Duplicate purchase lines: `test_duplicate_purchase_line_is_rejected` (`:117`).
- Failed sale/adjustment does not change stock: `test_failed_sale_and_adjustment_leave_stock_unchanged` (`:235`).
- Correction direction and return mapping: `test_positive_stock_correction_is_additive` (`:290`), `test_adjustment_direction_signed_and_return_handling` (`:341`), `test_explicit_signed_correction_takes_precedence_over_direction` (`:452`).
- Opening, purchase, sale, and aggregate overflow/rollback: tests at `:767`, `:799`, `:821`, `:854`, and `:885`.
- Exact large sale totals: `test_sale_profit_remains_exact_without_overflow` (`:916`).
- Decimal precision and CSV values: `test_decimal_prices_preserve_exact_minor_units_through_purchase_sale_and_exports` (`:951`).
- Invalid precision and no partial transaction: `test_amounts_over_two_decimal_places_are_rejected_without_partial_transactions` (`:1009`).
- Request line cap: `test_purchase_and_sale_api_enforce_frontend_transaction_line_limit` (`:1536`).
- Demo loading uses `add_movement`; the demo tests at `:522–760` cover load/reset and the Stage 2E catalog guard.

### Smallest useful additional tests

Before or with extraction, add focused cases for the currently unverified seams:

1. **Conditional-update conflict:** two sessions load the same product; one changes and commits its quantity; invoking the stale movement attempt must return 409, add no movement, and preserve the winning quantity.
2. **Frozen COGS:** sell at a known average cost, make a later purchase that changes the product average, then retrieve the old sale and verify `unitCostAtSale`, line cost, and profit remain unchanged.
3. **Weighted-average rounding boundary:** a purchase producing an exact half-paisa weighted average confirms the existing ties-up result.
4. **Monetary input maximum (optional but useful):** test the largest accepted paisa amount and the next paisa rejected by `money_minor_units`.

The existing integration tests already exercise arithmetic overflow and rollback paths; do not duplicate them as trivial direct-helper tests unless a refactor exposes a specific uncovered branch.

### Risks

- **Import cycle:** importing helpers from `main.py` inside `inventory.py` would create a cycle as soon as `main.py` imports the new module. Use `api_helpers`, `models`, and SQLAlchemy directly.
- **Transaction boundary drift:** moving a helper must not introduce internal commits, sessions, or transaction contexts. Callers own the current commit/rollback boundaries.
- **Stale ORM state/concurrency:** preserve the conditional quantity update, `rowcount` check, rollback, and 409. Do not replace it with an unconditional ORM assignment.
- **Rounding/precision drift:** preserve the integer weighted-average formula and `Decimal`-based request parsing. Do not convert stored values to floating point.
- **Exception contract drift:** `bad()` produces the existing HTTP status and API envelope. Replacing it with raw `ValueError` or another exception would alter behavior.
- **Constant ownership:** there must be exactly one `MAX_SQLITE_INTEGER`; `MAX_TRANSACTION_LINES` must not be reclassified as a stock bound.
- **Test import compatibility:** keep `backend.main:app` and `MAX_BODY_BYTES` available; existing tests rely on these names.
- **Call-site omission:** all five `add_movement` callers must import the same function; leaving a duplicate implementation in `main.py` would defeat the invariant centralization.

## 8. Recommended extraction sequence

Each numbered item should be a separate commit boundary. Keep behavioral fixes separate from this structural work.

1. **Add only the missing invariant tests.**
   - Add stale-update conflict, frozen-COGS-after-replenishment, and half-paisa rounding tests; optionally add the monetary bound test.
   - Verify with a focused command such as `python -m pytest tests\test_backend_accounting.py -q -k "movement or weighted or cost or decimal or overflow"`.
   - Commit tests independently. If a test reveals a behavior defect, stop and handle it as a separate approved behavior fix rather than changing behavior during extraction.
   - Rollback: revert only the test commit if the assertions prove incorrect; do not weaken existing tests.

2. **Create `backend/inventory.py` and move the shared constant/functions without changing implementation.**
   - Move `MAX_SQLITE_INTEGER`, `weighted_average_cost`, `safe_multiply`, `safe_add`, and `add_movement`.
   - Update imports in `main.py`; keep all route functions, API shapes, validation, and commits in place.
   - Verify with the focused accounting command above, plus an import check for `backend.main:app` and `MAX_BODY_BYTES`.
   - Commit the extraction separately from tests.
   - Rollback: revert this extraction commit while retaining the preceding tests.

3. **Run full verification and inspect imports/diff.**
   - Run `python -m pytest -q`.
   - Verify `backend.main:app` imports, dependency overrides using `get_db` still work, and candidate definitions exist only once.
   - Inspect all five `add_movement` call sites and the complete diff; run `git diff --check`.
   - Commit only after the full suite and review pass. If not, revert the extraction commit, not tests or unrelated work.

No `transactions.py` extraction is included in Stage 3A. If transaction routes are considered later, that should be a separate approved stage after the inventory module is stable.

## 9. Responsibilities recommended to remain outside `inventory.py`

- FastAPI app creation, middleware, startup, error handlers, and route registration remain in `main.py`.
- `MAX_TRANSACTION_LINES` remains with purchase/sale request handling.
- `money_minor_units`, `integer`, `signed_integer`, and text/date validation remain input-boundary helpers; `money_minor_units` should not become an inventory persistence function.
- Purchase and sale endpoint orchestration, HTTP parameters, response envelopes, and caller-owned commits/rollbacks remain in their route modules.
- Adjustment reason/direction parsing and movement-history search/filter/pagination remain route concerns.
- Demo manifest and reset behavior remain with the demo lifecycle; only its use of `add_movement` changes to an import.
- Models, schema, integer storage, relationships, and migrations remain unchanged.
- Reporting remains in `backend/reporting.py`.

## 10. Git diff summary and audit confirmation

No application code or test files were changed, and no tests were run for this audit. The proposed inventory boundary is supported by shared callers and existing integration coverage, but the missing concurrency and post-sale replenishment tests should be added before extraction.

The only file created is:

- `docs/REFACTOR_STAGE_3A_INVENTORY_ARCHITECTURE_AUDIT.md`

No commit or push was performed.
