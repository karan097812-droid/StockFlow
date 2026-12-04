"use client";

/**
 * Small fetch layer used by every page.
 * Responses use one envelope: { ok: true, data } | { ok: false, error, fields? }
 */

export class RequestError extends Error {
  status: number;
  fields?: Record<string, string>;

  constructor(message: string, status: number, fields?: Record<string, string>) {
    super(message);
    this.name = "RequestError";
    this.status = status;
    this.fields = fields;
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new RequestError(
      typeof body?.error === "string" ? body.error : `Request failed (HTTP ${res.status}).`,
      res.status,
      body?.fields,
    );
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || body.ok !== true || !("data" in body)) {
    throw new RequestError(
      typeof body?.error === "string" ? body.error : `The server returned an invalid response (HTTP ${res.status}).`,
      res.status,
      body?.fields,
    );
  }
  return body.data as T;
}

export function apiGet<T>(path: string): Promise<T> {
  return fetch(path, { headers: { Accept: "application/json" } }).then(parse<T>);
}

export function apiSend<T>(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  payload?: unknown,
): Promise<T> {
  return fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }).then(parse<T>);
}

/** Build a query string, skipping empty values. */
export function qs(params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export type Meta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type ListResponse<T> = { items: T[]; meta: Meta };
