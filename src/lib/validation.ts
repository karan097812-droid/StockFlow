import { parseAmount, parseQuantity } from "@/lib/money";

export type Errors = Record<string, string>;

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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Validate supplier payload. Returns field -> message (empty when valid). */
export function validateSupplier(input: any): Errors {
  const errors: Errors = {};
  const name = str(input?.name);
  if (!name) errors.name = "Supplier name is required.";
  else if (name.length > 120) errors.name = "Supplier name must be 120 characters or fewer.";

  const email = str(input?.email);
  if (email && !EMAIL_RE.test(email)) errors.email = "Enter a valid email address.";

  const phone = str(input?.phone);
  if (phone && !/^[+\d][\d\s()-]{5,20}$/.test(phone)) {
    errors.phone = "Enter a valid phone number.";
  }
  for (const key of ["contactPerson", "address", "notes"] as const) {
    const v = str(input?.[key]);
    if (v.length > 500) errors[key] = "Must be 500 characters or fewer.";
  }
  return errors;
}

/** Validate product payload. */
export function validateProduct(input: any): Errors {
  const errors: Errors = {};

  const name = str(input?.name);
  if (!name) errors.name = "Product name is required.";
  else if (name.length > 140) errors.name = "Product name must be 140 characters or fewer.";

  const sku = str(input?.sku);
  if (!sku) errors.sku = "SKU is required.";
  else if (sku.length > 60) errors.sku = "SKU must be 60 characters or fewer.";

  const unit = str(input?.unit);
  if (!unit) errors.unit = "Unit is required.";
  else if (!(UNITS as readonly string[]).includes(unit)) {
    errors.unit = "Choose a valid unit of measurement.";
  }

  if (input?.categoryId !== null && input?.categoryId !== undefined && input?.categoryId !== "") {
    if (!Number.isInteger(Number(input.categoryId))) errors.categoryId = "Invalid category.";
  }

  if (input?.supplierId !== null && input?.supplierId !== undefined && input?.supplierId !== "") {
    if (!Number.isInteger(Number(input.supplierId))) errors.supplierId = "Invalid supplier.";
  }

  for (const key of ["purchaseCost", "sellingPrice"] as const) {
    try {
      const v = parseAmount(input?.[key]);
      if (v < 0) errors[key] = "Price cannot be negative.";
    } catch (e) {
      errors[key] = (e as Error).message;
    }
  }

  try {
    const min = parseQuantity(input?.minimumStock ?? 0, { allowZero: true });
    if (min < 0) errors.minimumStock = "Minimum stock cannot be negative.";
  } catch {
    errors.minimumStock = "Minimum stock must be a whole number.";
  }

  const barcode = str(input?.barcode);
  if (barcode.length > 80) errors.barcode = "Barcode must be 80 characters or fewer.";

  const description = str(input?.description);
  if (description.length > 1000) errors.description = "Description is too long.";

  return errors;
}

export type PurchaseLineInput = {
  productId: unknown;
  quantity: unknown;
  unitCost: unknown;
};

/** Validate one purchase line. Returns error message or null. */
export function validatePurchaseLine(line: PurchaseLineInput): string | null {
  const productId = Number(line?.productId);
  if (!Number.isInteger(productId) || productId < 1) return "Choose a product.";

  let qty: number;
  try {
    qty = parseQuantity(line?.quantity);
  } catch (e) {
    return (e as Error).message;
  }
  if (qty <= 0) return "Quantity must be greater than zero.";

  let cost: number;
  try {
    cost = parseAmount(line?.unitCost);
  } catch (e) {
    return (e as Error).message;
  }
  if (cost < 0) return "Purchase cost cannot be negative.";
  return null;
}

export function validatePurchase(input: any): Errors {
  const errors: Errors = {};
  if (!isDate(input?.purchaseDate)) errors.purchaseDate = "Purchase date is required (YYYY-MM-DD).";

  const ref = str(input?.purchaseReference);
  if (ref.length > 60) errors.purchaseReference = "Reference must be 60 characters or fewer.";

  const status = str(input?.paymentStatus) || "unpaid";
  if (!(PAYMENT_STATUSES as readonly string[]).includes(status)) {
    errors.paymentStatus = "Invalid payment status.";
  }

  if (input?.supplierId !== null && input?.supplierId !== undefined && input?.supplierId !== "") {
    if (!Number.isInteger(Number(input.supplierId))) errors.supplierId = "Invalid supplier.";
  }

  const notes = str(input?.notes);
  if (notes.length > 1000) errors.notes = "Notes are too long.";

  const lines = input?.items;
  if (!Array.isArray(lines) || lines.length === 0) {
    errors.items = "Add at least one product line.";
    return errors;
  }
  if (lines.length > 100) {
    errors.items = "A purchase can contain at most 100 lines.";
    return errors;
  }
  const seen = new Set<number>();
  lines.forEach((line: PurchaseLineInput, i: number) => {
    const msg = validatePurchaseLine(line);
    if (msg) errors[`items.${i}`] = msg;
    const pid = Number(line?.productId);
    if (Number.isInteger(pid)) {
      if (seen.has(pid)) errors[`items.${i}`] = "Duplicate product in purchase.";
      seen.add(pid);
    }
  });
  return errors;
}

export type SaleLineInput = {
  productId: unknown;
  quantity: unknown;
  sellingPrice?: unknown;
};

export function validateSaleLine(line: SaleLineInput): string | null {
  const productId = Number(line?.productId);
  if (!Number.isInteger(productId) || productId < 1) return "Choose a product.";

  let qty: number;
  try {
    qty = parseQuantity(line?.quantity);
  } catch (e) {
    return (e as Error).message;
  }
  if (qty <= 0) return "Quantity must be greater than zero.";

  if (line?.sellingPrice !== undefined && line?.sellingPrice !== null && line.sellingPrice !== "") {
    let price: number;
    try {
      price = parseAmount(line.sellingPrice);
    } catch (e) {
      return (e as Error).message;
    }
    if (price < 0) return "Selling price cannot be negative.";
  }
  return null;
}

export function validateSale(input: any): Errors {
  const errors: Errors = {};
  if (!isDate(input?.saleDate)) errors.saleDate = "Sale date is required (YYYY-MM-DD).";

  const ref = str(input?.saleReference);
  if (ref.length > 60) errors.saleReference = "Reference must be 60 characters or fewer.";

  const customer = str(input?.customerName);
  if (customer.length > 120) errors.customerName = "Customer name is too long.";

  const notes = str(input?.notes);
  if (notes.length > 1000) errors.notes = "Notes are too long.";

  const lines = input?.items;
  if (!Array.isArray(lines) || lines.length === 0) {
    errors.items = "Add at least one product line.";
    return errors;
  }
  if (lines.length > 100) {
    errors.items = "A sale can contain at most 100 lines.";
    return errors;
  }
  const seen = new Set<number>();
  lines.forEach((line: SaleLineInput, i: number) => {
    const msg = validateSaleLine(line);
    if (msg) errors[`items.${i}`] = msg;
    const pid = Number(line?.productId);
    if (Number.isInteger(pid)) {
      if (seen.has(pid)) errors[`items.${i}`] = "Duplicate product in sale.";
      seen.add(pid);
    }
  });
  return errors;
}

export function validateAdjustment(input: any): Errors {
  const errors: Errors = {};
  const productId = Number(input?.productId);
  if (!Number.isInteger(productId) || productId < 1) errors.productId = "Choose a product.";

  if (!(ADJUSTMENT_REASONS as readonly string[]).includes(str(input?.reason))) {
    errors.reason = "Choose a reason for the adjustment.";
  }

  const qty = Number(input?.quantity);
  if (!Number.isInteger(qty) || qty === 0) {
    errors.quantity = "Enter a non-zero whole number (negative removes stock).";
  }

  const notes = str(input?.notes);
  if (notes.length > 500) errors.notes = "Notes are too long.";

  if (!notes && str(input?.reason) === "Other") {
    errors.notes = "Add a note explaining this adjustment.";
  }
  return errors;
}

export function hasErrors(errors: Errors): boolean {
  return Object.keys(errors).length > 0;
}
