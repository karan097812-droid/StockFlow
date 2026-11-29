"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Money } from "@/components/currency";
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingRows,
  MovementTag,
  Pagination,
  SearchBox,
  Select,
  SortTh,
  Textarea,
} from "@/components/ui";
import { qs, RequestError, apiSend, type ListResponse, type Meta } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { formatNumber } from "@/lib/money";
import { ADJUSTMENT_REASONS, MOVEMENT_TYPES_LABELS } from "@/lib/movement-labels";

type Movement = {
  id: number;
  productId: number;
  productName: string;
  sku: string;
  unit: string;
  movementType: string;
  quantityChange: number;
  quantityBefore: number;
  quantityAfter: number;
  unitCost: number;
  totalCost: number;
  referenceType: string | null;
  reference: string | null;
  notes: string | null;
  createdAt: string;
};

type ProductOption = { id: number; name: string; sku: string; unit: string; currentQuantity: number };

type MovementsResponse = ListResponse<Movement> & { types: string[] };

export default function MovementsPage() {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [productId, setProductId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState("date");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const products = useApi<{ items: ProductOption[] }>("/api/products?pageSize=200&status=active");

  const path = useMemo(
    () => `/api/movements${qs({ q, type, productId, from, to, sort, dir, page, pageSize: 25 })}`,
    [q, type, productId, from, to, sort, dir, page],
  );
  const { data, error: loadError, loading, reload } = useApi<MovementsResponse>(path);

  const meta: Meta = data?.meta ?? { page: 1, pageSize: 25, total: 0, totalPages: 1 };
  const items = data?.items ?? [];
  const exportHref = `/api/reports?type=movements&format=csv${qs({ q, from, to, type, productId })}`;

  const onSort = (column: string) => {
    if (sort === column) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(column);
      setDir(column === "product" || column === "type" || column === "reference" ? "asc" : "desc");
    }
    setPage(1);
  };

  const onAdjusted = useCallback(
    (message: string) => {
      setAdjustOpen(false);
      setNotice(message);
      setError(null);
      reload();
      products.reload();
    },
    [reload, products],
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Stock movements</h1>
          <div className="page-sub">
            The inventory ledger. Every purchase, sale, adjustment and correction writes one row here —
            history is never edited, corrections are added as new movements.
          </div>
        </div>
        <div className="head-actions">
          <Button variant="primary" onClick={() => setAdjustOpen(true)}>
            Adjust stock
          </Button>
        </div>
      </div>

      {notice && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="ok" onClose={() => setNotice(null)}>
            {notice}
          </Banner>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="error" onClose={() => setError(null)}>
            {error}
          </Banner>
        </div>
      )}

      <div className="filters">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search product, reference…" />
        <Select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label="Movement type">
          <option value="">All movement types</option>
          {(data?.types ?? []).map((t) => (
            <option key={t} value={t}>
              {MOVEMENT_TYPES_LABELS[t] ?? t}
            </option>
          ))}
        </Select>
        <Select value={productId} onChange={(e) => { setProductId(e.target.value); setPage(1); }} aria-label="Product filter">
          <option value="">All products</option>
          {(products.data?.items ?? []).map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name}
            </option>
          ))}
        </Select>
        <label className="tiny muted">From</label>
        <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} style={{ width: 145 }} />
        <label className="tiny muted">To</label>
        <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} style={{ width: 145 }} />
        <div className="spacer" />
        <a className="btn btn-sm" href={exportHref}>
          Export CSV
        </a>
      </div>

      <div className="panel">
        {loadError ? (
          <ErrorState message={loadError} onRetry={reload} />
        ) : items.length === 0 && !loading ? (
          <EmptyState
            title="No movements match these filters"
            description="Stock movements are created automatically when you receive stock, record a sale or adjust inventory. Clear the filters to see the full ledger."
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Button onClick={() => { setQ(""); setType(""); setProductId(""); setFrom(""); setTo(""); }}>
                  Clear filters
                </Button>
              </div>
            }
          />
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <SortTh label="Date & time" column="date" active={sort} dir={dir} onSort={onSort} />
                    <SortTh label="Product" column="product" active={sort} dir={dir} onSort={onSort} />
                    <SortTh label="Type" column="type" active={sort} dir={dir} onSort={onSort} />
                    <SortTh label="Change" column="quantity" active={sort} dir={dir} onSort={onSort} numeric />
                    <th className="num">Before → after</th>
                    <th className="num">Unit cost</th>
                    <th className="num">Total cost</th>
                    <SortTh label="Reference" column="reference" active={sort} dir={dir} onSort={onSort} />
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <LoadingRows rows={10} cols={9} />
                  ) : (
                    items.map((m) => (
                      <tr key={m.id}>
                        <td className="small" style={{ whiteSpace: "nowrap" }}>
                          {new Date(m.createdAt).toLocaleString("en-GB", {
                            day: "2-digit",
                            month: "short",
                            year: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td>
                          <div className="cell-primary">{m.productName}</div>
                          <div className="cell-sub mono">{m.sku}</div>
                        </td>
                        <td>
                          <MovementTag type={m.movementType} />
                        </td>
                        <td
                          className="num"
                          style={{
                            fontWeight: 650,
                            color: m.quantityChange > 0 ? "#2c6f4d" : "#9a332c",
                          }}
                        >
                          {m.quantityChange > 0 ? "+" : ""}
                          {formatNumber(m.quantityChange)}
                        </td>
                        <td className="num small muted">
                          {formatNumber(m.quantityBefore)} → {formatNumber(m.quantityAfter)}
                        </td>
                        <td className="num">
                          <Money paisa={m.unitCost} />
                        </td>
                        <td className="num">
                          <Money paisa={m.totalCost} />
                        </td>
                        <td className="mono small">{m.reference ?? "—"}</td>
                        <td className="small muted" style={{ maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {m.notes ?? ""}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onChange={setPage} label="movements" />
          </>
        )}
      </div>

      {adjustOpen && (
        <AdjustDialog
          products={products.data?.items ?? []}
          onClose={() => setAdjustOpen(false)}
          onDone={onAdjusted}
          onError={setError}
        />
      )}
    </div>
  );
}

function AdjustDialog({
  products,
  onClose,
  onDone,
  onError,
}: {
  products: ProductOption[];
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<{ payload: Record<string, unknown>; message: string } | null>(null);
  const submitLock = useRef(false);

  const selected = products.find((p) => String(p.id) === productId) ?? null;

  const send = useCallback(
    async (payload: Record<string, unknown>) => {
      if (submitLock.current) return;
      submitLock.current = true;
      setSaving(true);
      setFormError(null);
      setErrors({});
      try {
        const result = await apiSend<{ product: { name: string }; quantityAfter: number }>(
          "POST",
          "/api/movements/adjust",
          payload,
        );
        onDone(
          `Adjustment saved for ${result.product.name} — new quantity ${formatNumber(result.quantityAfter)}.`,
        );
      } catch (err) {
        if (err instanceof RequestError) {
          if (err.fields?.confirmed) {
            setPending({ payload, message: err.message });
          } else {
            setFormError(err.message);
            setErrors(err.fields ?? {});
          }
        } else {
          setFormError("Could not save the adjustment.");
        }
      } finally {
        setSaving(false);
        submitLock.current = false;
      }
    },
    [onDone],
  );

  const submit = useCallback(async () => {
    const payload = {
      productId: productId ? Number(productId) : null,
      quantity,
      reason,
      notes,
    };
    await send(payload);
  }, [productId, quantity, reason, notes, send]);

  return (
    <>
      <Dialog
        title="Adjust stock"
        subtitle="Use this when the physical count differs from the system quantity"
        onClose={onClose}
        footer={
          <>
            <Button onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={submit} loading={saving}>
              Record adjustment
            </Button>
          </>
        }
      >
        <div className="stack">
          {formError && <Banner kind="error">{formError}</Banner>}
          <div className="form-grid">
            <Field label="Product" required error={errors.productId} className="span-2">
              <Select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                invalid={Boolean(errors.productId)}
                autoFocus
              >
                <option value="">— Choose product —</option>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name} · {p.sku}
                  </option>
                ))}
              </Select>
            </Field>

            <Field
              label="Quantity change"
              required
              error={errors.quantity}
              hint="Negative removes stock, positive adds it"
            >
              <Input
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                inputMode="numeric"
                placeholder="-3"
                invalid={Boolean(errors.quantity)}
                className="num"
              />
            </Field>

            <Field label="Reason" required error={errors.reason}>
              <Select value={reason} onChange={(e) => setReason(e.target.value)} invalid={Boolean(errors.reason)}>
                <option value="">— Choose reason —</option>
                {ADJUSTMENT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Notes" className="span-2" error={errors.notes}>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional detail about the adjustment"
              />
            </Field>
          </div>

          <div className="panel" style={{ background: "#faf9f6" }}>
            <div className="panel-body small">
              {selected ? (
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span>
                    Current stock:{" "}
                    <strong>
                      {formatNumber(selected.currentQuantity)} {selected.unit}
                    </strong>
                  </span>
                  <span className="muted mono">{selected.sku}</span>
                </div>
              ) : (
                <span className="muted">Select a product to see its current quantity.</span>
              )}
            </div>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pending)}
        title="Confirm large adjustment"
        confirmLabel="Yes, record it"
        busy={saving}
        message={pending?.message ?? ""}
        onConfirm={async () => {
          if (!pending) return;
          const payload = { ...pending.payload, confirmed: true };
          setPending(null);
          await send(payload);
        }}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
