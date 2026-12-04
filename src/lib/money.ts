/**
 * Money and quantity helpers.
 *
 * All monetary values in StockFlow are integers in the minor unit ("paisa"):
 *   Rs. 125.50  ->  12550
 * Integer arithmetic keeps totals exact. Floating point is never used for
 * authoritative financial calculations.
 */

export const DEFAULT_CURRENCY = "Rs.";

const AMOUNT_RE = /^(-?)(\d*)(?:\.(\d{1,2}))?$/;

/**
 * Parse a user supplied amount ("1,250.50", "Rs. 1250", 1250) into paisa.
 * Throws a plain Error with a human readable message when invalid.
 */
export function parseAmount(value: unknown): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Amount must be a finite number");
    value = String(value);
  }
  if (typeof value !== "string") throw new Error("Amount is required");

  const raw = value.trim().replace(/,/g, "").replace(/rs\.?/i, "").trim();
  if (raw === "") throw new Error("Amount is required");

  const m = raw.match(AMOUNT_RE);
  if (!m) throw new Error("Amount must be a number, e.g. 1250 or 1250.50");

  const [, sign, whole, frac] = m;
  if (!whole && !frac) throw new Error("Amount must be a number, e.g. 1250 or 1250.50");

  const rupees = Number(whole || "0");
  const paisa = Number((frac || "").padEnd(2, "0") || "0");
  const total = rupees * 100 + paisa;
  if (!Number.isSafeInteger(total)) throw new Error("Amount is too large");
  return sign === "-" ? -total : total;
}

/** Parse a whole quantity. Throws when not a non-negative integer. */
export function parseQuantity(value: unknown, { allowZero = false } = {}): number {
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("Quantity must be a whole number");
    return value;
  }
  if (typeof value !== "string") throw new Error("Quantity is required");
  const raw = value.trim();
  if (!/^-?\d+$/.test(raw)) throw new Error("Quantity must be a whole number");
  const n = parseInt(raw, 10);
  if (n < 0 || (!allowZero && n === 0)) {
    throw new Error(allowZero ? "Quantity cannot be negative" : "Quantity must be greater than zero");
  }
  return n;
}

/** Format paisa as "Rs. 1,00,000.50" (Nepali/Indian lakh-crore grouping). */
export function formatMoney(paisa: number, currency = DEFAULT_CURRENCY): string {
  const negative = paisa < 0;
  const abs = Math.abs(Math.round(paisa));
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = new Intl.NumberFormat("en-IN").format(whole);
  return `${negative ? "-" : ""}${currency} ${grouped}.${String(cents).padStart(2, "0")}`;
}

/** Money without decimals, for compact summaries: "Rs. 1,00,000". */
export function formatMoneyShort(paisa: number, currency = DEFAULT_CURRENCY): string {
  const negative = paisa < 0;
  const abs = Math.abs(Math.round(paisa));
  const grouped = new Intl.NumberFormat("en-IN").format(Math.floor(abs / 100));
  return `${negative ? "-" : ""}${currency} ${grouped}`;
}

/** Paisa -> editable text value: 12550 -> "125.50". */
export function amountToInput(paisa: number): string {
  const negative = paisa < 0;
  const abs = Math.abs(Math.round(paisa));
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${negative ? "-" : ""}${whole}.${String(cents).padStart(2, "0")}`;
}

/** Grouped integer, e.g. 1250 -> "1,250". */
export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-IN").format(Math.round(n));
}

/**
 * Weighted average cost after receiving stock.
 *   newAvg = (beforeQty * beforeCost + inQty * inCost) / (beforeQty + inQty)
 * Rounded half-up using integer arithmetic only.
 */
export function weightedAverage(
  beforeQty: number,
  beforeCost: number,
  inQty: number,
  inCost: number,
): number {
  const denominator = beforeQty + inQty;
  if (denominator <= 0) return 0;
  const numerator = beforeQty * beforeCost + inQty * inCost;
  if (numerator <= 0) return 0;
  return Math.floor((numerator * 2 + denominator) / (denominator * 2));
}
