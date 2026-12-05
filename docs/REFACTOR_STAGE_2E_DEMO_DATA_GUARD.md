# StockFlow Stage 2E — Demo Data Guard Fix

## Original defect and root cause

`POST /api/demo` previously rejected loading only when `Product` rows existed. It did not check `Category` or `Supplier` rows before inserting six fixed categories, four suppliers, and eighteen products.

This allowed two unwanted outcomes:

- A pre-existing category named `Stationery` passed the guard, then collided with the unique category name during the first flush and produced an HTTP 500.
- A pre-existing supplier passed the guard and was retained while the demo suppliers were added, merging demo records into a non-empty catalog.

An existing product already caused the endpoint to return HTTP 409. Existing settings did not block loading and must continue not to block it.

## Intended guard behavior

Demo loading is permitted only if `Product`, `Category`, and `Supplier` are all empty. If any contains a row, the endpoint returns HTTP 409 using the existing error envelope and message:

```json
{
  "ok": false,
  "error": "Demo data can only be loaded into an empty database."
}
```

Settings are not part of this guard. Existing application settings remain intact when demo data is loaded into an otherwise empty catalog.

## Files changed

- `backend/main.py`
- `tests/test_backend_accounting.py`
- `docs/REFACTOR_STAGE_2E_DEMO_DATA_GUARD.md` (this report)

No models, schema, manifest/reset logic, or unrelated endpoints were changed.

## Implementation details

`load_demo` now checks for an existing row in each catalog table with a short-circuiting `any()` over `Product`, `Category`, and `Supplier`. The check selects only each model’s primary-key column and stops once a populated collection is found.

The existing error message and `bad(..., 409)` handling are preserved. The check does not query `Setting`, so settings alone do not reject loading. The seed data insertion sequence and its single final commit are unchanged.

## Regression tests and assertions

Tests use the existing `make_client()` fixture, which creates an isolated in-memory SQLite database.

- Existing `test_demo_load_creates_missing_setting_and_does_not_duplicate_on_repeat` remains unchanged and verifies that a genuinely empty catalog loads six categories, four suppliers, eighteen products, and eighteen movements.
- New parametrized `test_demo_load_rejects_nonempty_catalog_without_changes` covers a pre-existing category, supplier, and product separately. Each case verifies:
  - HTTP 409 and the exact existing error envelope/message.
  - An unchanged database snapshot across categories, suppliers, products, purchases, purchase items, sales, sale items, movements, and settings.
- New `test_demo_load_allows_existing_application_settings` seeds existing shop-name and phone settings, verifies loading succeeds with the original success envelope, verifies those values remain unchanged, and checks the expected demo catalog and movement counts.

## Verification results

1. Targeted command: `python -m pytest tests\test_backend_accounting.py -q -k demo`
   - **10 passed, 28 deselected**
2. Full backend command: `python -m pytest -q`
   - **38 passed**
3. `git diff --check`
   - **Passed**

The targeted run reported 775 warnings and the full run reported 987 warnings. They are deprecation warnings from the existing Starlette/FastAPI stack and existing `datetime.utcnow()` usage; no test failures occurred.

## Transaction and rollback safety

The new guard executes before any seed rows are added. Therefore rejected requests make no writes, as verified by the all-table database snapshots in the parametrized test.

For allowed requests, the existing behavior remains: seed rows and the manifest are written in the request-scoped SQLAlchemy transaction, and `load_demo` commits once at the end. Exceptions before commit propagate; `get_db()` closes the session in `finally`, causing any uncommitted transaction to be rolled back. No explicit rollback code or seed/reset behavior was changed.

## Remaining limitations

- This change intentionally checks catalog presence only; settings do not block loading, as required.
- The seed process, manifest format, and reset safeguards were not refactored.
- Frontend lint, typecheck, and build were not run because no frontend code or API contract changed.

## Git diff summary

- `backend/main.py`: replaced the product-only count guard with a short-circuiting existence check across products, categories, and suppliers.
- `tests/test_backend_accounting.py`: added three parametrized rejection cases and one settings-only success test; existing demo tests were retained.
- `docs/REFACTOR_STAGE_2E_DEMO_DATA_GUARD.md`: this report added.

No commit or push was performed.
