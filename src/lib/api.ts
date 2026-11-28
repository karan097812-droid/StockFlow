import { NextRequest, NextResponse } from "next/server";
import { ApiError, isApiError } from "@/lib/errors";

export { ApiError };

const MAX_BODY_BYTES = 1_000_000; // 1 MB is plenty for a local application

/** Successful JSON envelope: { ok: true, data } */
export function ok<T>(data: T, init?: { status?: number }): NextResponse {
  return NextResponse.json({ ok: true, data }, { status: init?.status ?? 200 });
}

/** Error JSON envelope: { ok: false, error, fields? } — never leaks tracebacks. */
export function fail(err: unknown): NextResponse {
  if (isApiError(err)) {
    return NextResponse.json(
      { ok: false, error: err.message, ...(err.fields ? { fields: err.fields } : {}) },
      { status: err.status },
    );
  }
  console.error("[stockflow] unhandled error:", err);
  return NextResponse.json(
    { ok: false, error: "An unexpected server error occurred." },
    { status: 500 },
  );
}

/** Wrap a route handler so every error becomes a consistent JSON response. */
export function handler<
  T extends (req: NextRequest, ctx: any) => Promise<NextResponse>,
>(fn: T): (req: NextRequest, ctx: any) => Promise<NextResponse> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      return fail(err);
    }
  };
}

/** Parse a JSON request body with a size limit and useful 400 errors. */
export async function readJson(req: NextRequest): Promise<any> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
    throw new ApiError(413, "Request body is too large.");
  }
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new ApiError(415, "Content-Type must be application/json.");
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    throw new ApiError(400, "Could not read request body.");
  }
  if (text.length > MAX_BODY_BYTES) {
    throw new ApiError(413, "Request body is too large.");
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not an object");
    }
    return parsed;
  } catch {
    throw new ApiError(400, "Request body must be a valid JSON object.");
  }
}

export type ListParams = {
  page: number;
  pageSize: number;
  offset: number;
  q: string;
  from: string | null;
  to: string | null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseListParams(sp: URLSearchParams, defaultPageSize = 25): ListParams {
  const page = Math.max(1, Math.floor(Number(sp.get("page") ?? "1")) || 1);
  const rawSize = Math.floor(Number(sp.get("pageSize") ?? String(defaultPageSize)));
  const pageSize = Math.min(100, Math.max(1, Number.isFinite(rawSize) ? rawSize : defaultPageSize));
  const q = (sp.get("q") ?? "").trim().slice(0, 120);
  const from = DATE_RE.test(sp.get("from") ?? "") ? sp.get("from") : null;
  const to = DATE_RE.test(sp.get("to") ?? "") ? sp.get("to") : null;
  return { page, pageSize, offset: (page - 1) * pageSize, q, from, to };
}

/** Read an integer query/route parameter. */
export function intParam(value: string | undefined, name = "id"): number {
  if (!value || !/^\d+$/.test(value)) throw new ApiError(400, `Invalid ${name}.`);
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new ApiError(400, `Invalid ${name}.`);
  return n;
}

/** Whitelisted sort helper — never interpolates raw user input into SQL. */
export function pickSort(
  sp: URLSearchParams,
  allowed: Record<string, string>,
  fallback: string,
): { column: string; direction: "asc" | "desc" } {
  const key = sp.get("sort") ?? fallback;
  const dir = sp.get("dir") === "desc" ? "desc" : "asc";
  const column = allowed[key] ?? allowed[fallback]!;
  return { column, direction: dir };
}

export function pageMeta(total: number, params: ListParams) {
  const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
  return {
    page: Math.min(params.page, totalPages),
    pageSize: params.pageSize,
    total,
    totalPages,
  };
}
