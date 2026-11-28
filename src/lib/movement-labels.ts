"use client";

/** Human readable labels shared by the ledger, filters and reports. */
export const MOVEMENT_TYPES_LABELS: Record<string, string> = {
  PURCHASE: "Stock received (purchase)",
  SALE: "Sale",
  DAMAGE: "Damaged",
  LOSS: "Lost",
  INTERNAL_USE: "Internal use",
  RETURN_TO_SUPPLIER: "Return to supplier",
  STOCK_CORRECTION: "Stock correction",
  CUSTOMER_RETURN: "Customer return",
};

export const ADJUSTMENT_REASONS: readonly string[] = [
  "Damaged",
  "Lost",
  "Expired",
  "Internal use",
  "Stock count correction",
  "Return to supplier",
  "Other",
];
