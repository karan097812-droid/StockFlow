# StockFlow Stage 3C — Inventory Accounting Extraction

## Purpose and scope

Moved the shared inventory/accounting primitives out of `backend/main.py` into
`backend/inventory.py`, following the approved Stage 3A boundary. Updated the
Stage 3B regression-test imports to use the new canonical module.

The five extracted symbols are:

- `MAX_SQLITE_INTEGER`
- `weighted_average_cost`
- `safe_multiply`
- `safe_add`
- `add_movement`

No business logic was intentionally changed. The definitions in the new module
were compared with their pre-extraction definitions from `HEAD:backend/main.py`;
their Python ASTs matched exactly.

## Dependency relationships

`backend/main.py` imports all five symbols from `backend.inventory`. The
remaining integer and money parsing functions continue to use the imported
`MAX_SQLITE_INTEGER`; route implementations continue to call the extracted
helpers without changing their call sites.

`backend/inventory.py` imports only:

- `datetime` and `Any` from the standard library.
- SQLAlchemy `Session` and `update`.
- `bad` from `backend.api_helpers`.
- `Product` and `StockMovement` from `backend.models`.

The inventory module does not import `backend.main`, create sessions, or commit
transactions. `add_movement` retains the conditional update, rollback, and
HTTP 409 conflict handling. The calling routes retain transaction ownership.

The Stage 3B tests now import `add_movement` and `weighted_average_cost` from
`backend.inventory`; the `app` and `MAX_BODY_BYTES` test imports remain from
`backend.main`.

## Files changed

- `backend/inventory.py` — new module containing the five moved definitions.
- `backend/main.py` — imports the extracted symbols and removes their former
  definitions; removes the now-unused SQLAlchemy `update` import.
- `tests/test_backend_accounting.py` — updates the two regression-helper
  imports.
- `docs/REFACTOR_STAGE_3C_INVENTORY_EXTRACTION.md` — this report.

The pre-existing untracked
`docs/REFACTOR_STAGE_3A_INVENTORY_ARCHITECTURE_AUDIT.md` was not modified.
The Stage 3B report was not modified.

## Architecture and invariant checks

- Repository-wide search found exactly one definition for each extracted
  symbol, all in `backend/inventory.py`.
- AST comparison against the original `backend/main.py` definitions found no
  implementation differences.
- `backend.inventory` imported successfully.
- `from backend.main import app` succeeded; `MAX_BODY_BYTES` also remained
  available from `backend.main`.
- The app exposed 29 unique API method/path registrations, with no duplicates.
  Dashboard, reports, catalog, purchase, sale, movement, adjustment, and demo
  routes were present.
- The conditional update still compares both product ID and the previously
  observed quantity; no commit was added to `add_movement`.
- No models, schema, API contracts, frontend files, or dependencies changed.

## Verification results

### Focused accounting tests

Command:

```text
python -m pytest tests\test_backend_accounting.py -q
```

Result:

```text
41 passed, 974 warnings in 5.91s
```

### Full backend suite

Command:

```text
python -m pytest -q
```

Result:

```text
41 passed, 974 warnings in 5.63s
```

Both runs include the Stage 3B tests for stale stock updates, frozen COGS, and
half-paisa weighted-average rounding.

### Frontend checks

- `npm run lint` — passed (exit code 0).
- `npm run typecheck` — passed (exit code 0).
- `npm run build` — passed. Next.js 16.4.6 compiled, type validation completed,
  and all 9 static pages were generated.

### Diff validation

- `git diff --check` — passed (exit code 0).
- The new report's whitespace was also checked separately because it is
  untracked and therefore is not included in `git diff --check`.
- Final worktree inspection found no generated or unrelated tracked changes.

## Warnings and limitations

Pytest reported 974 warnings in both backend runs. The warning summary includes
deprecations for `datetime.utcnow()`, FastAPI `on_event` registration, and
Starlette's `BlockingPortal` alias. These were not changed as part of this
extraction.

The Next.js production build rewrote `next-env.d.ts` references from
`.next/dev/types` to `.next/types`. This build-generated change was restored to
the original tracked content; the final diff contains no `next-env.d.ts`
change.

The route check verifies application registration and import compatibility;
no separate Uvicorn process was launched. No manual frontend QA was performed;
the requested lint, typecheck, and production build completed successfully.

## Diff summary and completion

The tracked diff modifies `backend/main.py` and
`tests/test_backend_accounting.py`. The extraction adds `backend/inventory.py`
and this report. The main-module change removes the five original definitions,
imports them from `backend.inventory`, and drops the now-unused `update` import.
The test diff changes only the two helper import locations.

No business logic was intentionally changed. No commit or push was performed.
