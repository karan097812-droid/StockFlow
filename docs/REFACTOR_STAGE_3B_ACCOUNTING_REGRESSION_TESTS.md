# StockFlow Stage 3B — Accounting Invariant Regression Tests

## Summary

Added three focused regression tests for existing accounting behavior in
`tests/test_backend_accounting.py`. The tests cover stale conditional stock
updates, frozen cost of goods sold, and half-paisa weighted-average rounding.
No production code, models, schema, frontend code, or dependencies were changed.

## Invariants tested

### Conditional stock-update conflict

The existing in-memory test helper uses SQLite `StaticPool`, which reuses one
DBAPI connection. That setup is not suitable for proving a stale read across
independent sessions. The new `test_add_movement_rejects_stale_quantity_update`
uses a temporary file-backed SQLite database with the normal connection pool.

The test:

1. Seeds a product with quantity 10.
2. Loads that original quantity in one session and loads the product in a
   separate winning session.
3. Asserts the sessions and their underlying DBAPI connections are distinct,
   and that the engine is not using `StaticPool`.
4. Applies and commits a winning movement from 10 to 15.
5. Attempts a stale movement based on the original quantity and verifies the
   existing `HTTPException` has status 409.
6. Reads the database using a verification session and confirms quantity is
   still 15 and the only movement is the committed winner's movement
   (quantity change 5, before 10, after 15).

The sessions and engine are closed/disposed in `finally` blocks. The temporary
database is scoped to pytest's `tmp_path`.

### Frozen cost of goods sold

`test_sale_cost_of_goods_sold_stays_frozen_after_later_purchase` uses the
existing isolated API test fixture. It creates stock with an average cost of
200 paisa, sells two units at 500 paisa each, and records the sale's
`unitCostAtSale`, `lineCost`, `lineProfit`, `totalCost`, and `grossProfit`.
After purchasing ten units at 800 paisa, the product's current weighted
average cost is verified as 533 paisa. The test retrieves the original sale
again and asserts all five recorded sale values are unchanged.

This proves the historical sale response uses its persisted sale-time costs,
not the product's later average cost.

### Half-paisa weighted-average rounding

`test_weighted_average_cost_rounds_exact_half_paisa_up` uses quantities of one
unit at 100 and 101 paisa. The exact weighted average is 201 / 2 = 100.5 paisa,
and the test asserts the existing implementation returns 101. The remainder
assertion in the test confirms the input is an exact half-paisa case rather
than an integer result.

## Why these tests were missing

Review of the pre-change accounting tests found coverage for ordinary weighted
averages, sales and costs, and rollback/overflow paths, but no test that:

- Reads stock in one session, commits a competing stock change in another, and
  exercises the stale conditional-update conflict branch.
- Re-reads a completed sale after a later purchase has changed the product's
  weighted average cost.
- Supplies an exact half-paisa weighted average and asserts the rounding
  direction.

The existing in-memory `StaticPool` fixture is useful for API tests but does
not demonstrate independent SQLite connections, so the concurrency case uses
its own file-backed database.

## Verification results

Focused regression command:

```text
python -m pytest tests\test_backend_accounting.py -q -k "add_movement_rejects_stale_quantity_update or weighted_average_cost_rounds_exact_half_paisa_up or sale_cost_of_goods_sold_stays_frozen_after_later_purchase"
```

Result:

```text
3 passed, 38 deselected, 21 warnings in 2.30s
```

Full backend suite:

```text
python -m pytest -q
```

Result:

```text
41 passed, 974 warnings in 5.57s
```

Whitespace validation:

```text
git diff --check
```

Result: passed (exit code 0). The warnings are deprecations, including the
existing `datetime.utcnow()` usage and FastAPI `on_event` registration, plus
the Starlette `BlockingPortal` alias. No test failures occurred.

## Implementation discrepancy or limitation

No discrepancy with the audited rounding or HTTP 409 behavior was observed.
The concurrency regression invokes the existing `add_movement` helper directly
to deterministically exercise its conditional update; the test does not
simulate two concurrent HTTP requests. It verifies separate sessions,
separate DBAPI connections, the committed winning update, the conflict
response, and persisted database state.

## Files changed and diff summary

Stage 3B changes:

- `tests/test_backend_accounting.py` — added three tests and their required
  imports; tracked diff is 126 insertions and 1 replacement.
- `docs/REFACTOR_STAGE_3B_ACCOUNTING_REGRESSION_TESTS.md` — this report.

The pre-existing untracked
`docs/REFACTOR_STAGE_3A_INVENTORY_ARCHITECTURE_AUDIT.md` was present before
Stage 3B and was not modified.

Production code was not changed. No commit or push was performed.
