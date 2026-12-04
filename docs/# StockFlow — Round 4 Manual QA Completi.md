# StockFlow — Round 4 Manual QA Completion Report

**Project:** StockFlow Inventory Management System  
**Testing Phase:** Round 4 — Manual QA & Regression Testing  
**Date Completed:** November 30, 2026  
**Status:** COMPLETED — ALL MAJOR SECTIONS PASSED  
**Overall Result:** 11/11 sections passed

---

## 1. Executive Summary

Round 4 of manual Quality Assurance (QA) was conducted to verify the functionality, reliability, data integrity, usability, and cross-module consistency of the StockFlow Inventory Management System.

Testing was performed through the application's browser interface, covering all major modules and the complete inventory workflow.

A dashboard chart data-contract defect was identified during testing, investigated, fixed, and retested. After implementing the fix, both dashboard charts were verified to display correct data.

**Final outcome: All 11 major QA sections passed.**

---

## 2. Testing Scope

The following modules and system-level areas were tested:

1. Dashboard
2. Products
3. Categories
4. Suppliers
5. Purchases
6. Sales
7. Stock Adjustments
8. Stock Movement History
9. Reports & CSV Export
10. Settings
11. Final Regression Testing

---

## 3. Detailed Testing Results

### 3.1 Dashboard — PASS

- Dashboard loads successfully.
- KPI cards display appropriate values.
- Stock Received vs Issued chart renders correctly.
- Sales Revenue by Month chart renders correctly.
- Monthly stock received figures match incoming movements.
- Monthly stock issued figures match outgoing movements.
- Sales revenue matches actual recorded sales.
- Twelve-month timeline is correct.
- No browser errors observed.

### 3.2 Products — PASS

- Product creation works.
- Required field validation works.
- SKU uniqueness is enforced.
- Product editing and saving work.
- Search by product name and SKU works.
- Prices, costs, and decimal values are correct.
- Stock quantities are correct.
- Delete/archive functionality works where supported.
- Products appear correctly in other modules.

### 3.3 Categories — PASS

- Category creation works.
- Category editing works.
- Search and filtering work.
- Products can be assigned to categories.
- Category relationships display correctly.
- Duplicate/invalid category validation works.

### 3.4 Suppliers — PASS

- Supplier creation works.
- Required field validation works.
- Duplicate supplier validation works where implemented.
- Supplier editing works.
- Search by name and other available fields works.
- Contact information displays correctly.
- Delete/archive behavior works where supported.
- Suppliers appear correctly in Purchases.
- Supplier relationships remain intact after editing.

### 3.5 Purchases — PASS

- Purchases can be created using existing suppliers.
- Single-product and multiple-product purchases work.
- Quantities and unit costs are entered correctly.
- Decimal unit costs are supported.
- Subtotal and total calculations are correct.
- Purchase submission works.
- Stock increases correctly.
- Multiple products update correctly.
- Duplicate stock increases do not occur after refreshing or reopening.
- Stock Movement History records purchases correctly.
- Dashboard and reports reflect purchases.
- Validation for empty, invalid, zero, and negative values works.
- Duplicate submission protection works.
- Purchase details display correctly.
- Persistence after refresh is verified.
- Edit/delete/cancel behavior works where supported.

### 3.6 Sales — PASS

- Sales can be created using existing products.
- Single-product and multiple-product sales work.
- Quantities and decimal selling prices are handled correctly.
- Subtotal and total calculations are correct.
- Sales submission works.
- Invoice/reference numbers are generated correctly.
- Stock decreases correctly.
- Multiple product quantities are deducted correctly.
- Overselling/insufficient-stock validation works.
- Dashboard and reports update correctly.
- Movement History records negative sale quantities correctly.
- Product stock updates immediately.
- Validation for empty, zero, negative, and invalid prices works.
- Duplicate submission protection works.
- Decimal calculations do not introduce noticeable rounding errors.
- Sales persist after refresh.
- Sale records and details display correctly.
- Invoice/reference numbers remain unique.
- Delete/cancel behavior works where supported.

### 3.7 Stock Adjustments — PASS

- Positive adjustments work.
- Negative adjustments work.
- Correct products can be selected.
- Adjustment quantities and reasons can be entered.
- Adjustment submission works.
- Correct adjustment types are displayed.
- Stock increases and decreases correctly.
- Negative stock is prevented where required.
- Dashboard and reports reflect adjustments.
- Movement History records adjustments.
- Adjustments do not incorrectly affect sales revenue.
- Validation for zero, invalid, missing, and excessive quantities works.
- Duplicate submission protection works.
- Persistence and record details are verified.
- Edit/delete behavior works where supported.

### 3.8 Stock Movement History — PASS

- Purchase movements appear correctly.
- Sales movements appear correctly.
- Positive and negative adjustments appear correctly.
- Lost/damaged movements appear correctly.
- Product names and SKUs are correct.
- Movement types are labelled correctly.
- Quantity signs are correct.
- References and invoice numbers display correctly.
- Supplier information displays where applicable.
- Timestamps, costs, totals, notes and reasons are correct.
- No duplicate or missing movements were observed.
- Stock reconciliation works where expected.
- Product/SKU search works.
- Movement-type and date filters work.
- Reset filters works.
- Sorting and pagination work where supported.
- Related references work where supported.
- Persistence and empty-state behavior work.
- Long text remains usable.
- No browser errors observed.

### 3.9 Reports & CSV Export — PASS

- All report types open successfully.
- Report data matches recorded transactions.
- Summary totals are correct.
- Date filters and boundaries work.
- Empty date ranges display correctly.
- Product and supplier filtering work where supported.
- Columns and headers are correct.
- No missing or undefined values observed.
- Generated timestamps are correct.
- Reports persist and reload correctly.
- Purchase, revenue, profit/margin, valuation and movement calculations are correct where implemented.
- Report totals reconcile with source records.
- Decimal currency calculations are correct.
- CSV exports work for supported reports.
- Exported files open correctly in spreadsheet applications.
- CSV headers match the selected report.
- Exported data matches the displayed report.
- Filters are reflected in exports.
- Date and decimal formatting is correct.
- Empty reports export gracefully.
- Filenames are sensible.
- Special characters, commas and quotes are handled correctly.
- Switching report types does not retain incorrect data.
- Loading and large-report behavior are acceptable.
- No browser errors observed.

### 3.10 Settings — PASS

- Settings page loads successfully.
- Settings fields and sections display correctly.
- Valid changes can be saved.
- Feedback is displayed correctly.
- Invalid settings are rejected.
- Default/reset behavior works where supported.
- Settings persist after refresh.
- Settings persist after navigation.
- Settings persist after backend restart.
- Settings do not unexpectedly revert.
- Settings affect application behavior as expected.
- Currency and date/time formatting are consistent.
- No unexpected cross-module side effects observed.
- Duplicate saves are prevented or handled correctly.
- Loading/saving states work.
- UI layout and empty/default settings are handled correctly.
- No browser errors observed.

### 3.11 Final Regression — PASS

- Navigation through all application sections verified.
- No broken routes or unexpected redirects observed.
- No blank pages or layout failures observed.
- Browser console and API/network behavior checked.
- Loading indicators behave correctly.
- Back/forward navigation works where applicable.
- Core inventory workflow verified.
- Product stock agrees across relevant modules.
- Purchases, sales, adjustments and movements reconcile.
- Dashboard and Reports remain consistent.
- CSV exports match report data.
- Regression checks for previously fixed bugs passed.
- Backend restart and persistence smoke tests passed.
- Application data remains intact.

---

## 4. Defect Identified and Resolved

### Dashboard Charts — Data Contract Mismatch

**Severity:** Functional defect  
**Status:** FIXED AND RETESTED

#### Observed behavior

The Dashboard's Stock Received vs Issued and Sales Revenue by Month charts were blank despite transaction data being available in Reports.

#### Root cause

The backend API returned monthly fields named:

- `purchases`
- `sales`
- `profit`

The Dashboard chart components expected:

- `stockIn`
- `stockOut`
- `revenue`

The mismatch caused undefined values in the chart data and resulted in invalid numeric values (`NaN`). The API was returning HTTP 200, and no browser network or console errors were detected during the original investigation.

#### Fix implemented

- Corrected the Dashboard API aggregation/data contract.
- Added 12 monthly buckets covering the current month and previous 11 months.
- Aggregated positive and negative stock movements correctly.
- Aggregated persisted sales revenue by sale date.
- Kept chart data independent of the Dashboard summary date filter.
- Retained existing monthly fields for compatibility.
- Added regression tests for movement types, populated/empty months, date boundaries, filters and sales revenue.

#### Verification

- Backend accounting suite: 24 tests passed, as reported during debugging.
- Read-only aggregation against recorded database returned 12 rows with integer chart values.
- `git diff --check` passed.
- Backend was restarted.
- Dashboard was retested through the browser.
- Both charts rendered visibly.
- Received, issued and revenue figures matched actual records.
- Twelve-month timeline was correct.
- No browser errors were observed.

---

## 5. Overall QA Summary

| Section | Result |
|---|---|
| Dashboard | PASS |
| Products | PASS |
| Categories | PASS |
| Suppliers | PASS |
| Purchases | PASS |
| Sales | PASS |
| Stock Adjustments | PASS |
| Movement History | PASS |
| Reports & CSV Export | PASS |
| Settings | PASS |
| Final Regression | PASS |
| **Total** | **11/11 PASS** |

---

## 6. Conclusion

Round 4 Manual QA is officially completed.

All major StockFlow modules were manually verified through the browser. Functional behavior, validations, inventory integrity, transaction calculations, reporting, CSV export, persistence, and cross-module integration were tested.

The Dashboard chart defect identified during this phase was resolved and successfully retested.

Based on the completed manual testing and reported regression results, **StockFlow has passed Round 4 Manual QA and is ready to proceed to the next project phase**, subject to any remaining project requirements, deployment checks, documentation completion, and evaluation criteria.

**QA Status: COMPLETE — ALL MAJOR SECTIONS PASSED**

**Prepared for:** StockFlow Project Development & Evaluation Documentation  
**Testing phase:** Round 4 Manual QA  
**Completion date:** November 30, 2026
