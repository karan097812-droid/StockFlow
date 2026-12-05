# StockFlow Stage 2D — Movement Search and Sorting Fix

## Original defect and root cause

`GET /api/movements` supports text search through `q` and product-name ordering through `sort=product`. In `backend/main.py`, `list_movements` joined `Product` to apply the search predicate and then joined the same table again for product sorting. SQLite rejected the resulting query with:

```text
OperationalError: ambiguous column name: products.sku
```

The failure was reproduced before the change against an isolated SQLite database containing a product movement.

## Files changed

- `backend/main.py`
- `tests/test_backend_accounting.py`
- `docs/REFACTOR_STAGE_2D_MOVEMENT_QUERY_FIX.md` (this report)

No database models, schema, unrelated endpoints, or architectural boundaries were changed.

## Implementation correction

In `list_movements`, the product-sort join now runs only when `sort == "product"` **and** `q` is empty. A non-empty `q` already joins `Product`, so it is reused for sorting rather than adding a duplicate join. When no search is supplied, the existing product-sort join remains.

Search predicates, movement filters, date bounds, count calculation, sort direction and tie-break, pagination, and response construction are otherwise unchanged.

## Regression tests added

All tests use the existing `make_client()` fixture, which creates an isolated in-memory SQLite database.

- `test_movement_list_product_sort_with_search_and_without_matches`
  - Exercises non-empty search with product sorting and verifies ascending product-name order.
  - Exercises product sorting without search.
  - Exercises a search with no matching products and verifies an empty item list and zero total.
- `test_movement_list_filters_and_paginates_product_sorted_rows`
  - Combines `productId`, movement `type`, inclusive `from`/`to` dates, product sorting, and page/page-size.
  - Verifies the response metadata and selected page row.
- Existing `test_movement_list_rejects_unknown_movement_type_instead_of_ignoring_filter` remains unchanged and is included in targeted validation.

## Verification results

- Targeted command: `python -m pytest tests\test_backend_accounting.py -q -k movement`
  - **6 passed, 28 deselected**
  - Included the new tests, existing unknown-type rejection, movement date-boundary coverage, and opening-stock movement overflow coverage.
- Full backend command: `python -m pytest -q`
  - **34 passed**
- `git diff --check`: passed.

Both pytest runs emitted existing dependency/runtime deprecation warnings; there were no test failures.

## API response shape

The route path, HTTP method, request parameters, error behavior for unknown movement types, response envelope, `items` fields, and `meta` fields were not changed. The correction only prevents a duplicate SQL join.

## Remaining limitations

- Search is still implemented with the existing joined `Product` query; no query optimization or eager-loading changes were made.
- The test suite continues to report existing deprecation warnings unrelated to this change.
- Frontend lint, typecheck, and build were not run because this is a backend query-only correction.

## Git diff summary

- `backend/main.py`: one conditional changed so the product join is added only when search has not already joined it.
- `tests/test_backend_accounting.py`: two regression tests added (118 lines).
- `docs/REFACTOR_STAGE_2D_MOVEMENT_QUERY_FIX.md`: this report added.

No commit or push was performed.
