# StockFlow Round 2 Debugging Report

Audit date: 2026-11-29

## A. Executive summary

Round 2 found and fixed several verified input-validation, transaction-consistency, and CSV-safety defects. The repository was clean before the audit, and no real `stockflow.db` data was accessed or modified for testing.

General system health is good for the main purchase, sale, adjustment, weighted-average, reporting, and build paths. The most important fixes prevent fractional quantities from being truncated, block purchases from archived suppliers, reject malformed transaction lines safely, protect CSV exports from spreadsheet formula injection, and reduce stale stock-update races.

Remaining risks are mostly operational: browser automation was unavailable, real cross-process SQLite concurrency was not exercised against the live database, and `docs/TECHNICAL.md` still describes an older Next/Drizzle architecture rather than the current FastAPI/SQLAlchemy implementation.

## B. Round 1 regression verification

The latest commit was `3292738a Fix bugs and improve StockFlow stability`.

Verified from the source and build:

- Dialogs use `data-autofocus` controls and focus the marked control when they open.
- Dialog initial focus is established once and the close callback is stored in a ref, so state updates do not replace or retrigger the focus effect.
- Escape handling remains attached to the dialog lifecycle.
- Closing dialogs restores the previously focused element.
- Auto-focus markup is present for New Product, New Supplier, Receive Stock, New Sale, and Stock Adjustment.
- The dialog now also contains keyboard Tab navigation and wraps between the first and last visible controls.
- Existing weighted-average accounting tests pass.
- TypeScript typecheck, ESLint, and the Next production build pass.

Browser-level visual focus verification was not run because no browser automation session was available.

## C. Findings table

| Finding ID | Severity | Feature | Description | Root cause | Reproduction steps | Impact | Fix implemented | Regression test added | Verification result |
|---|---|---|---|---|---|---|---|---|---|
| R2-001 | P1 | Quantities/prices | Fractional JSON numbers such as `1.5` could be converted by `int()` in some integer fields. | Validation used Python `int(value)` without rejecting non-integral floats. | POST purchase or sale with a quantity of `1.5`. | A fractional quantity could become `1`, causing incorrect inventory and financial records. | Integer validation now rejects booleans and non-integral floats and limits values to SQLite integer range. | `test_fractional_and_malformed_inputs_are_rejected` | Fixed; test passed. |
| R2-002 | P1 | Purchases/suppliers | Purchases could use an archived supplier. | Purchase validation checked existence but not `Supplier.active`. | Archive a supplier, then create a purchase referencing it. | Users could purchase inventory from an inactive supplier. | Purchase, product creation, and product update now reject archived suppliers. | `test_archived_supplier_cannot_be_used_for_purchase` | Fixed; test passed. |
| R2-003 | P1 | Purchase/sale API | A non-object item in `items` could raise an unhandled server error. | Purchase and sale loops called `.get()` before confirming that the line was a JSON object. | POST a purchase or sale with `items: ["not-a-line"]`. | HTTP 500 instead of a useful validation response and potential transaction uncertainty. | Lines are checked as dictionaries before field access, and malformed requests use a consistent 400 response. | `test_fractional_and_malformed_inputs_are_rejected` | Fixed; test passed. |
| R2-004 | P1 | CSV export | CSV text fields were written without spreadsheet formula protection. | The CSV report writer serialized values directly. | Create a product named `=1+1` and export an inventory CSV. | Spreadsheet applications could interpret text such as `=`, `+`, `-`, or `@` as formulas. | CSV text values with formula-leading characters are prefixed with `'`. | `test_reversed_date_range_is_rejected_and_csv_is_formula_safe` | Fixed; test passed. |
| R2-005 | P1 | Stock concurrency | Separate requests could calculate stock changes from stale product quantities. | Stock was changed through in-memory state without a quantity guard. | Concurrently issue two stock-changing requests in separate sessions. | The last stale write could overwrite the quantity and leave movement history inconsistent. | Stock updates now use a conditional SQL update matching `product_id` and the observed quantity before writing the movement. | Existing tests plus the weighted-average test verify conditional movement behavior. | Implementation verified; live cross-process concurrency was not run. |
| R2-006 | P2 | Date filters | Reversed date ranges were accepted. | Dashboard, purchase, sale, movement, and report endpoints did not compare start/end dates. | Request `from=2026-11-30&to=2026-11-01`. | Empty or misleading results and inconsistent report behavior. | A shared date-range check rejects start dates later than end dates with HTTP 400. | `test_reversed_date_range_is_rejected_and_csv_is_formula_safe` | Fixed; test passed. |
| R2-007 | P2 | Stock adjustments | An adjustment could contain notes but no reason. | Backend combined reason and notes before checking required reason, allowing notes to substitute. | POST an adjustment with a quantity and notes but no reason. | Adjustments could lack meaningful audit-reason information. | Reason is now validated independently and notes cannot replace it. | `test_failed_sale_and_adjustment_leave_stock_unchanged` | Fixed; test passed. |
| R2-008 | P2 | Settings | Settings accepted arbitrarily long values. | Update-settings validation only stripped strings. | POST a shop name or address exceeding a sensible field limit. | Database/UI inconsistency and possible accidental UI or storage problems. | Settings values now have field-specific maximum lengths. | Not added; validation fix is covered by implementation review. | Fixed; frontend/build verification passed. |
| R2-009 | P2 | Purchase/sale/adjustment submit | Rapid repeated clicks could create a second request before React set the loading state. | Loading state alone is asynchronous and does not synchronously block the next click. | Double-click Save/Record immediately. | Accidental duplicate stock transactions or repeated adjustment submissions. | Purchase, sale, and adjustment submit paths now use synchronous `useRef` in-flight locks in addition to loading state. | No browser test was run. | Fixed in source; typecheck passed. |
| R2-010 | P3 | Documentation | `docs/TECHNICAL.md` describes an architecture that is not present in the repository. | The document predates or assumes a Next.js/Drizzle/PostgreSQL architecture. | Read technical documentation and inspect `backend/` plus `next.config.ts`. | Academic defense and maintenance could be based on incorrect architecture statements. | Not modified in this round; documented as remaining issue. | None | Unresolved/documentation-only. |

## D. Files modified

- `backend/main.py` — improved integer and date validation, malformed-request handling, request size/type handling, archived-supplier checks, conditional stock updates, missing adjustment reason validation, settings limits, and CSV formula protection.
- `src/app/purchases/page.tsx` — added a synchronous submit lock.
- `src/app/sales/page.tsx` — added a synchronous submit lock.
- `src/app/movements/page.tsx` — added a synchronous adjustment submit lock.
- `src/components/ui.tsx` — added dialog Tab containment while preserving initial focus, Escape, and close-focus behavior.
- `tests/test_backend_accounting.py` — expanded isolated FastAPI/SQLAlchemy regression coverage.
- `docs/ROUND_2_DEBUGGING_REPORT.md` — added this audit report.

No real database file was modified.

## E. Testing report

Commands actually executed:

| Command | Result |
|---|---|
| `git --no-pager status --short` and `git --no-pager log -5 --oneline` | Passed; baseline was clean and latest commit was identified. |
| `git --no-pager show --stat --oneline 3292738a` | Passed; Round 1 changes identified. |
| `python -m pytest -q` | Passed: 6 tests passed. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm run build` | Passed; Next generated all application routes successfully. |

Tests actually run:

- Weighted-average purchase/sale/adjustment flow.
- Duplicate purchase-line rejection.
- Fractional purchase/sale quantity rejection.
- Malformed purchase-line rejection.
- Archived-supplier purchase rejection.
- Oversell stock preservation.
- Missing adjustment-reason rejection.
- Reversed date-range rejection.
- CSV formula-injection protection.

Failed tests:

- Initial pytest run failed only because `pytest` and then `httpx` were missing. They were installed locally, and the suite then passed.
- No application test failed after dependencies were available.

Tests not run:

- Browser visual/focus automation.
- Cross-process SQLite concurrency against a live server.
- Real-application smoke script against `stockflow.db`.
- Production startup scripts.

The smoke and live-concurrency checks were not run against the real database because the audit rules prohibit writing or resetting the user's database.

## F. Data integrity assessment

Purchases, sales, and stock adjustments continue to use weighted-average cost and append movement records. The conditional stock update now adds an optimistic quantity guard before movement creation. Insufficient stock sales, malformed purchase lines, oversell attempts, and missing adjustment reasons leave the stock unchanged in isolated tests.

Partial transaction rollback remains the responsibility of each write function's `try/except db.rollback()` block. Existing purchase/sale tests confirm rollback behavior. A live concurrent request was not exercised.

The data model has foreign-key enforcement enabled for application SQLite connections. Test sessions used isolated in-memory databases and did not touch the real database.

## G. Security assessment

Verified protections:

- SQLAlchemy/SQLAlchemy ORM use parameterized database operations.
- Sort columns are whitelisted or mapped.
- API error responses avoid Python tracebacks.
- CSV export now reduces spreadsheet formula-injection risk.
- JSON write content type and request size are checked.
- Malformed or invalid FastAPI request bodies return HTTP 400 envelopes instead of implicit 422 responses.

Remaining limitations:

- This is a local application without authentication or authorization in the API.
- It exposes only loopback interfaces in the provided startup scripts.
- Dependencies should be periodically reviewed for upstream advisories.
- Settings and CSV text should continue to be validated when fields are extended.
- Browser-level security behavior was not exercised.

## H. Remaining issues

- `docs/TECHNICAL.md` should be rewritten or clearly corrected to describe FastAPI, SQLAlchemy, and SQLite.
- Browser automation was unavailable.
- Live cross-process SQLite race testing was not performed against the real database.
- Backend startup scripts should be tested in a disposable environment on Windows to verify interpreter discovery, port conflicts, and clean shutdown.
- No database migration was required.

## I. Academic defense notes

### Fractional quantities

- What was wrong: Python's integer conversion could truncate `1.5` in some values instead of reporting invalid input.
- Why it was wrong: Inventory quantities must represent whole units.
- How it was fixed: validation now detects non-integral floats and rejects them with HTTP 400.
- How it was tested: an isolated sale/purchase test submitted `1.5` and verified rejection.
- Why it matters: it prevents silent stock corruption.

### Archived suppliers

- What was wrong: a purchase could reference a supplier marked inactive.
- Why it was wrong: inactive supplier records should not be used for new transactions.
- How it was fixed: purchase and product supplier assignment now verify `active`.
- How it was tested: an isolated supplier was archived and then referenced in a purchase.
- Why it matters: it keeps purchasing data consistent with supplier status.

### Malformed line items

- What was wrong: a non-object purchase/sale line could cause a server-side error.
- Why it was wrong: backend APIs must validate external JSON before calling `.get()`.
- How it was fixed: each line is checked as a dictionary and malformed input receives HTTP 400.
- How it was tested: an isolated API test sent `"not-a-line"` in `items`.
- Why it matters: malformed requests no longer become 500 errors or unstable transactions.

### CSV formula protection

- What was wrong: CSV text could begin with characters Excel interprets as formulas.
- Why it was wrong: exported user-entered text can become executable spreadsheet formula syntax.
- How it was fixed: leading formula characters are prefixed with `'`.
- How it was tested: a product named `=1+1` was exported and the CSV content was checked.
- Why it matters: it reduces spreadsheet injection risk.

### Stale stock updates

- What was wrong: concurrent stock writes could be based on an outdated quantity.
- Why it was wrong: the last writer might replace the quantity without observing the intervening change.
- How it was fixed: SQL updates now include the quantity observed before the transaction and reject a mismatch.
- How it was tested: accounting rollback and movement tests passed in isolated databases.
- Why it matters: stock and ledger updates are more resistant to concurrent changes.
