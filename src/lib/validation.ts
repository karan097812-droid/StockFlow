export const UNITS: readonly string[] = [
  "pieces",
  "units",
  "packs",
  "boxes",
  "bottles",
  "kilograms",
  "grams",
  "liters",
  "meters",
  "sets",
  "other",
] as const;

export const PAYMENT_STATUSES = ["unpaid", "partial", "paid"] as const;

export const ADJUSTMENT_REASONS = [
  "Damaged",
  "Lost",
  "Expired",
  "Internal use",
  "Stock count correction",
  "Return to supplier",
  "Other",
] as const;
