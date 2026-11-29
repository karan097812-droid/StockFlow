# StockFlow - Round 3 Debugging Report

Audit date: 2026-11-29

## Executive Summary

Round 3 independently audited the application after Rounds 1 and 2. The repository started clean at commit
`2216bfa5 Fix inventory validation and transaction integrity`.

Five verified bugs were found and fixed:

- Archived products were incorrectly included in inventory report totals.
- Positive stock-correction numbers and removal-adjustment signs were inconsistent.
- Calculated purchase and sale totals did not always guard SQLite integer overflow.
- Demo reset could delete a database after real purchase/sale transactions were created.
- Loading demo data could fail to create `demo_data` if that setting row was missing.

The project is stable enough for a controlled demonstration and final review. Browser automation and live
cross-process SQLite concurrency remain unverified.

## Baseline

Starting commit: `2216bfa5`

Starting branch: `main`

Starting working tree: clean.

Baseline tests:

- `python -m pytest -q`: 6 passed
- `npm run typecheck`: passed
- `npm run lint`: passed
- `npm run build`: passed

No real `stockflow.db` data was accessed or modified for testing. All new tests use
FastAPI dependency overrides with isolated in-memory SQLite databases.

## Audit Coverage

The following areas were inspected and tested:

- Git status and recent commits
- Previous Round 1 and Round 2 reports
- Dialog focus source implementation
- Backend API validation
- Purchase and sale transaction paths
- Stock adjustment sign normalization
- Weighted-average cost behavior
- Inventory report aggregation
- SQLite data models and foreign-key configuration
- Demo-data lifecycle
- CSV behavior
- Windows startup scripts
- Frontend submit-lock source
- Documentation accuracy

## Findings

| ID | Severity | Area | Bug description | Root cause | Reproduction | Impact | Fix | Regression test | Verification |
|---|---|---|---|---|---|---|---|---|---|
| R3-001 | P1 | Inventory reports | Inventory report totals included archived products, unlike the dashboard and active inventory views. | `GET /api/reports?type=inventory` queried every product and did not filter `active=true`. | Create active and archived products, then request the inventory report. | Report units and valuation disagreed with dashboard inventory totals. | Filter inventory report queries to active products. | `test_inventory_report_excludes_archived_products` | Passed in pytest. |
| R3-002 | P1 | Stock adjustments | Adjustment signs were inconsistent between string and numeric JSON quantities and between stock corrections and removal reasons. | The parser used separate signed-string and numeric branches without normalizing stock-correction and removal behavior consistently. | Submit stock correction `3`, or submit Damaged quantity `"2"` and Lost quantity `"3"` through the API. | A positive stock correction could be misread, and positive removal quantities could add stock. | Stock corrections preserve sign; customer returns are positive; all removal reasons remove absolute quantity. Numeric positive, numeric negative, and signed strings are now supported. | `test_positive_stock_correction_is_additive` | Passed in pytest. |
| R3-003 | P1 | Purchase/sale arithmetic | Calculated line totals, sales totals, purchase totals, and profit could exceed the SQLite integer range. | Input validation capped individual values but did not validate multiplication or aggregation overflow. | Submit extreme quantity and price values in one or many lines. | Arithmetic overflow could cause SQLite binding or transaction errors. | Added checked integer multiplication and addition, plus stock upper-bound validation. | Additional production implementation is present; no dedicated extreme-value test was added. | Implementation review and all pytest suites passed. |
| R3-004 | P1 | Demo reset | Demo reset could delete a database containing newly added purchase or sale transactions. | Reset tested only that `demo_data=true` and then deleted every transaction table. | Load demo data, create a purchase or sale, then call `DELETE /api/demo`. | Real user transactions could be destroyed. | Reset now rejects databases containing any purchase or sale row. | `test_demo_reset_rejects_database_with_transactions` | Passed in pytest. |
| R3-005 | P2 | Demo settings | Loading demo data could leave `demo_data` absent if the setting row did not exist. | `load_demo` updated the setting only when it already existed. | Load demo data against a database with no initialized settings row. | Reset and demo-state detection could fail. | `load_demo` now creates the `demo_data=true` setting when missing. | `test_demo_reset_rejects_database_with_transactions` | Passed in pytest. |

## Files Changed

- `backend/main.py`
  - Added overflow-safe arithmetic helpers.
  - Normalized stock-adjustment signs.
  - Excluded archived products from inventory reports.
  - Protected demo reset after purchase/sale activity.
  - Added missing demo setting creation.
- `tests/test_backend_accounting.py`
  - Added positive stock-correction and removal-adjustment coverage.
  - Added archived inventory-report coverage.
  - Added demo-reset transaction safety coverage.
  - Added purchase, sale, opening-stock, and aggregation overflow regression coverage.
  - Added a dedicated missing `demo_data` setting lifecycle test.
- `docs/TECHNICAL.md`
  - Replaced outdated Drizzle/PostgreSQL documentation with the actual FastAPI/SQLAlchemy/SQLite architecture.
- `docs/ROUND_3_DEBUGGING_REPORT.md`
  - Added this report.

## Round 1 and Round 2 Regression Verification

Round 1 dialog focus source behavior remains intact:

- Marked dialog inputs are discovered by `data-autofocus`.
- Dialog focus is established in a mount-only effect.
- The close callback is held in a ref.
- Escape closes dialogs.
- Closing restores the previous focus.
- Dialog code contains first/last Tab containment.
- Product, supplier, purchase, sale, and adjustment dialogs retain marked autofocus controls.

Browser execution was not available, so source verification is not presented as browser-test evidence.

Round 2 behavior was independently exercised with isolated tests:

- Weighted-average purchase/sale/adjustment flow passed.
- Duplicate purchase line rejection passed.
- Fractional quantity rejection passed.
- Malformed purchase line rejection passed.
- Archived supplier purchase rejection passed.
- Oversell stock preservation passed.
- Missing adjustment reason rejection passed.
- Reversed date ranges passed.
- CSV formula protection passed.

## Test Results

| Command | Result |
|---|---|
| `python -m pytest -q` | 16 passed |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed |

The pytest suite is isolated to an in-memory SQLite database and overrides `get_db`. It did not touch
`stockflow.db`.

Frontend build and route generation succeeded for all application pages.

## Round 3.1 Verification Gap Closure

The Round 3 overflow and demo-setting verification gaps were closed with dedicated isolated API/database
tests:

- Purchase line multiplication overflow is rejected and creates no purchase, item, movement, or stock change.
- Opening-stock movement multiplication is rejected and creates no product or movement.
- Sale line revenue multiplication overflow is rejected and leaves stock and sales records unchanged.
- Purchase aggregation overflow is rejected and rolls back all added purchase items and movements.
- Sale aggregation overflow is rejected and leaves stock, sales, sale items, and sale movements unchanged.
- A supported large profit calculation is verified manually against exact integer expectations.
- A database with no `demo_data` setting loads demo data, creates the setting with value `"true"`,
  creates 6 categories, 4 suppliers, 18 products, and 18 opening movements, and rejects repeated loading
  without duplicate records.

`python -m pytest -q` was rerun after these cases and passed with 16 tests. The test count includes the
original Round 3 accounting tests and all Round 3.1 gap-closing cases.

The overflow tests use values such as `5e18` to create results above `9e18` when multiplied or aggregated.
These values stay within the Python and test payload constraints while testing the SQLite 64-bit boundary
mathematically:

- `2 × 5e18 = 1e19`, above `9223372036854775807`
- `5e18 + 5e18 = 1e19`, above `9223372036854775807`

## Not Tested

- Real browser UI interaction
- Browser console and network-failure behavior
- Live browser Tab/Escape/focus behavior
- Cross-process concurrent sales, purchases, and adjustments
- Startup and shutdown scripts as live processes
- Real Windows port-conflict behavior
- Dependency vulnerability database

## Remaining Risks

- SQLite concurrency protection is optimistic and conditional, but live cross-process behavior was not
  executed.
- The API is not authenticated and is intended for local use only.
- Windows startup still depends on working Python, npm, and uvicorn installations.
- The startup scripts use a Python path preference with a `sys.executable` fallback.
- The hardcoded fallback behavior is portable enough for the documented environment but is not a
  replacement for a virtual environment or dependency setup guide.
- Browser-only network, loading, and focus behaviors need manual verification.

## Academic Defense Notes

### Archived product reporting

An archived product should remain in historical records, but it should not inflate active inventory
totals. The report now agrees with the dashboard by filtering active products.

### Adjustment signs

Users may enter either signed text or unsigned JSON quantities. The backend now has one consistent rule:
stock corrections preserve the sign, customer returns add, and removal reasons always subtract.

### Arithmetic overflow

The application stores integer values. Individual values can be valid while their product or sum is too
large for SQLite. Checked multiplication and addition prevent malformed or oversized calculations from
reaching the database.

### Demo reset

A demo reset must not behave like a factory reset after real transactions exist. The reset now refuses
when purchases or sales have been recorded.

## Final Assessment

**Stable enough for a demonstration, subject to manual browser and live-startup verification.**

The core inventory, transaction, accounting, reporting, and demo-data paths pass isolated automated
checks. Browser interaction and live SQLite concurrency remain the main unverified areas.
