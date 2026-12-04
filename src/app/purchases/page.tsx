"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Money } from "@/components/currency";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingRows,
  Pagination,
  SearchBox,
  Select,
  Textarea,
} from "@/components/ui";
import { qs, RequestError, apiSend, type ListResponse, type Meta } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { amountToInput, formatNumber, parseAmount, parseQuantity } from "@/lib/money";
import { PAYMENT_STATUSES } from "@/lib/validation";

type PurchaseRow = {
  id: number;
  purchaseReference: string;
  purchaseDate: string;
  totalCost: number;
  paymentStatus: string;
  notes: string | null;
  supplierName: string;
  itemCount: number;
};

type PurchaseDetail = PurchaseRow & {
  supplierId: number | null;
  items: {
    id: number;
    productId: number;
    productName: string;
    sku: string;
    unit: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
  }[];
};

type ProductOption = {
  id: number;
  name: string;
  sku: string;
  unit: string;
  purchaseCost: number;
  currentQuantity: number;
  averageCost: number;
};

type Supplier = { id: number; name: string; active: boolean };

type Line = { productId: string; quantity: string; unitCost: string };

const emptyLine = (): Line => ({ productId: "", quantity: "1", unitCost: "" });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function PurchasesPage() {
  const [tab, setTab] = useState<"history" | "new">("history");

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Purchases</h1>
          <div className="page-sub">
            Record goods received from suppliers. Each confirmed purchase increases stock, recalculates
            the weighted average cost and writes a movement to the ledger.
          </div>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className={`tab ${tab === "history" ? "is-active" : ""}`}
            onClick={() => setTab("history")}
          >
            History
          </button>
          <button
            type="button"
            className={`tab ${tab === "new" ? "is-active" : ""}`}
            onClick={() => setTab("new")}
          >
            Receive stock
          </button>
        </div>
      </div>

      {tab === "history" ? (
        <History onNew={() => setTab("new")} />
      ) : (
        <NewPurchase onDone={() => setTab("history")} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ history */

function History({ onNew }: { onNew: () => void }) {
  const [q, setQ] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);

  const suppliers = useApi<{ items: Supplier[] }>("/api/suppliers?pageSize=100&status=all");

  const path = useMemo(
    () => `/api/purchases${qs({ q, supplierId, from, to, page, pageSize: 20 })}`,
    [q, supplierId, from, to, page],
  );
  const { data, error, loading, reload } = useApi<ListResponse<PurchaseRow>>(path);

  const meta: Meta = data?.meta ?? { page: 1, pageSize: 20, total: 0, totalPages: 1 };
  const items = data?.items ?? [];
  const detail = useApi<PurchaseDetail>(detailId ? `/api/purchases/${detailId}` : null);

  const exportHref = `/api/reports?type=purchases&format=csv${qs({ q, supplierId, from, to })}`;

  return (
    <div className="stack">
      <div className="filters">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search reference, supplier…" />
        <Select
          value={supplierId}
          onChange={(e) => { setSupplierId(e.target.value); setPage(1); }}
          aria-label="Supplier filter"
        >
          <option value="">All suppliers</option>
          {(suppliers.data?.items ?? []).map((s) => (
            <option key={s.id} value={String(s.id)}>
              {s.name}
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
        <Button size="sm" onClick={reload} disabled={loading}>
          Refresh
        </Button>
      </div>

      <div className="panel">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : items.length === 0 && !loading ? (
          <EmptyState
            title={q || from || to || supplierId ? "No purchases match these filters" : "No purchases recorded"}
            description="When goods arrive from a supplier, record them here. Stock quantities and weighted average costs update automatically."
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Button variant="primary" onClick={onNew}>
                  Receive stock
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
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Supplier</th>
                    <th className="num">Lines</th>
                    <th className="num">Total cost</th>
                    <th>Payment</th>
                    <th style={{ textAlign: "right" }}>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <LoadingRows rows={8} cols={7} />
                  ) : (
                    items.map((p) => (
                      <tr key={p.id} className="is-clickable" onClick={() => setDetailId(p.id)}>
                        <td>{p.purchaseDate}</td>
                        <td className="mono">{p.purchaseReference}</td>
                        <td>{p.supplierName}</td>
                        <td className="num">{formatNumber(p.itemCount)}</td>
                        <td className="num" style={{ fontWeight: 600 }}>
                          <Money paisa={p.totalCost} />
                        </td>
                        <td>
                          <span className="tag">{p.paymentStatus}</span>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <Button size="sm" onClick={() => setDetailId(p.id)}>
                            View
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onChange={setPage} label="purchases" />
          </>
        )}
      </div>

      {detailId !== null && detail.data && (
        <Dialog
          title={`Purchase ${detail.data.purchaseReference}`}
          subtitle={`${detail.data.purchaseDate} · ${detail.data.supplierName ?? "No supplier"}`}
          onClose={() => setDetailId(null)}
          wide
          footer={<Button variant="primary" onClick={() => setDetailId(null)}>Close</Button>}
        >
          <div className="stack">
            <div className="table-wrap" style={{ border: "1px solid var(--color-line)" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Qty</th>
                    <th className="num">Unit cost</th>
                    <th className="num">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.items.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <div className="cell-primary">{i.productName}</div>
                        <div className="cell-sub mono">{i.sku}</div>
                      </td>
                      <td className="num">
                        {formatNumber(i.quantity)} {i.unit}
                      </td>
                      <td className="num">
                        <Money paisa={i.unitCost} />
                      </td>
                      <td className="num">
                        <Money paisa={i.lineTotal} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} className="num">
                      Total purchase cost
                    </td>
                    <td className="num">
                      <Money paisa={detail.data.totalCost} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <dl className="kv">
              <dt>Payment status</dt>
              <dd>{detail.data.paymentStatus}</dd>
              <dt>Notes</dt>
              <dd>{detail.data.notes || "—"}</dd>
            </dl>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- new purchase */

function NewPurchase({ onDone }: { onDone: () => void }) {
  const products = useApi<{ items: ProductOption[] }>("/api/products?pageSize=100&status=active");
  const suppliers = useApi<{ items: Supplier[] }>("/api/suppliers?pageSize=100&status=active");

  const [supplierId, setSupplierId] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(today);
  const [reference, setReference] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("unpaid");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<{ reference: string; total: number } | null>(null);
  const submitLock = useRef(false);

  const options = useMemo(() => products.data?.items ?? [], [products.data]);
  const stockById = useMemo(() => new Map(options.map((p) => [String(p.id), p])), [options]);

  const updateLine = (index: number, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  };

  const lineTotal = (l: Line) => {
    try {
      const total = parseQuantity(l.quantity, { allowZero: true }) * parseAmount(l.unitCost);
      return Number.isSafeInteger(total) ? total : 0;
    } catch {
      return 0;
    }
  };
  const totals = lines.reduce((sum, line) => sum + lineTotal(line), 0);

  const addLine = () => setLines((prev) => [...prev, emptyLine()]);
  const removeLine = (index: number) => setLines((prev) => prev.filter((_, i) => i !== index));

  const submit = useCallback(async () => {
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = {
        supplierId: supplierId ? Number(supplierId) : null,
        purchaseDate,
        reference,
        paymentStatus,
        notes,
        items: lines
          .filter((l) => l.productId)
          .map((l) => ({
            productId: Number(l.productId),
            quantity: l.quantity,
            unitCost: l.unitCost,
          })),
      };
      const created = await apiSend<{ purchaseReference: string; totalCost: number }>(
        "POST",
        "/api/purchases",
        payload,
      );
      setSuccess({ reference: created.purchaseReference, total: created.totalCost });
      setLines([emptyLine()]);
      setReference("");
      setNotes("");
      onDone();
    } catch (err) {
      if (err instanceof RequestError) {
        setFormError(err.message);
        setErrors(err.fields ?? {});
      } else {
        setFormError("Could not save the purchase.");
      }
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  }, [supplierId, purchaseDate, reference, paymentStatus, notes, lines, onDone]);

  return (
    <div className="stack">
      {success && (
        <Banner kind="ok" onClose={() => setSuccess(null)}>
          Purchase <strong>{success.reference}</strong> saved — stock increased and the weighted
          average cost was recalculated.
        </Banner>
      )}

      <div className="panel">
        <div className="panel-head">
          <span className="section-title">Purchase details</span>
          <span className="tiny muted">All amounts in Nepali Rupees</span>
        </div>
        <div className="panel-body">
          {formError && <div style={{ marginBottom: 12 }}><Banner kind="error">{formError}</Banner></div>}
          <div className="form-grid-3">
            <Field label="Supplier" error={errors.supplierId}>
              <Select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                invalid={Boolean(errors.supplierId)}
                autoFocus
              >
                <option value="">— No supplier —</option>
                {(suppliers.data?.items ?? []).map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Purchase date" required error={errors.purchaseDate}>
              <Input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                invalid={Boolean(errors.purchaseDate)}
              />
            </Field>
            <Field label="Invoice / reference" error={errors.purchaseReference} hint="Leave empty to generate one">
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="PO-20260612-7F3A"
                className="mono"
              />
            </Field>
            <Field label="Payment status" error={errors.paymentStatus}>
              <Select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
                {PAYMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s[0].toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Notes" className="span-2" error={errors.notes}>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
            </Field>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <span className="section-title">Products received</span>
          <Button size="sm" onClick={addLine} disabled={lines.length >= 100}>
            + Add line
          </Button>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: "38%" }}>Product</th>
                <th className="num">In stock</th>
                <th className="num" style={{ width: 130 }}>
                  Quantity
                </th>
                <th className="num" style={{ width: 150 }}>
                  Unit cost (Rs.)
                </th>
                <th className="num">Line total</th>
                <th style={{ width: 70 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = stockById.get(line.productId);
                return (
                  <tr key={index}>
                    <td>
                      <Select
                        value={line.productId}
                        invalid={Boolean(errors[`items.${index}`])}
                        onChange={(e) => {
                          const id = e.target.value;
                          const p = stockById.get(id);
                          updateLine(index, {
                            productId: id,
                            unitCost: p ? amountToInput(p.purchaseCost) : line.unitCost,
                          });
                        }}
                      >
                        <option value="">— Choose product —</option>
                        {options.map((p) => (
                          <option key={p.id} value={String(p.id)}>
                            {p.name} · {p.sku}
                          </option>
                        ))}
                      </Select>
                      {errors[`items.${index}`] && (
                        <div className="field-error">{errors[`items.${index}`]}</div>
                      )}
                    </td>
                    <td className="num small muted">
                      {product ? `${formatNumber(product.currentQuantity)} ${product.unit}` : "—"}
                    </td>
                    <td>
                      <Input
                        className="num"
                        inputMode="numeric"
                        value={line.quantity}
                        onChange={(e) => updateLine(index, { quantity: e.target.value })}
                        aria-label={`Quantity line ${index + 1}`}
                      />
                    </td>
                    <td>
                      <Input
                        className="num"
                        inputMode="decimal"
                        value={line.unitCost}
                        placeholder="0.00"
                        onChange={(e) => updateLine(index, { unitCost: e.target.value })}
                        aria-label={`Unit cost line ${index + 1}`}
                      />
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      <Money paisa={lineTotal(line)} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => removeLine(index)}
                          disabled={lines.length === 1}
                          aria-label={`Remove line ${index + 1}`}
                        >
                          Remove
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="num">
                  Purchase total
                </td>
                <td className="num" style={{ fontSize: 15 }}>
                  <Money paisa={totals} />
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="pager">
          <span className="small muted">
            {errors.items ? <span className="field-error">{errors.items}</span>             : "Quantities must be greater than zero; costs cannot be negative. Maximum 100 lines."}
          </span>
          <div className="pager-buttons">
            <Button onClick={() => { setLines([emptyLine()]); setErrors({}); setFormError(null); }}>
              Clear lines
            </Button>
            <Button variant="primary" onClick={submit} loading={saving}>
              Confirm purchase
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
