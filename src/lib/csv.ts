import { NextResponse } from "next/server";

/**
 * CSV export helpers.
 * - RFC 4180 quoting (quotes, commas, newlines)
 * - UTF-8 with BOM so Excel opens Nepali/English text correctly
 * - Formula-injection protection for text cells
 */

const NEEDS_QUOTING = /[",\n\r]/;
const FORMULA_START = /^[=+\-@\t\r]/;
const PURE_NUMBER = /^-?\d+(\.\d+)?$/;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : String(value);

  // Do not let spreadsheet cells execute formulas from imported text.
  if (FORMULA_START.test(s) && !PURE_NUMBER.test(s)) {
    s = `'${s}`;
  }
  if (NEEDS_QUOTING.test(s)) {
    s = `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((row) => row.map(escapeCsvCell).join(",")).join("\r\n");
}

export function csvResponse(filename: string, rows: unknown[][]): NextResponse {
  const body = "\uFEFF" + toCsv(rows);
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      "Cache-Control": "no-store",
    },
  });
}

export function csvDate(d: Date | string): string {
  if (typeof d === "string") return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}
