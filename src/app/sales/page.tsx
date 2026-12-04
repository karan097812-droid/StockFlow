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

type SaleRow = {
  id: number;
  saleReference: string;
  saleDate: string;
  customerName: string | null;
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  notes: string | null;
  itemCount: number;
};

type SaleDetail = SaleRow & {
  items: {
    id: number;
    productId: number;
    productName: string;
    sku: string;
    unit: string;
    quantity: number;
    sellingPrice: number;
    unitCostAtSale: number;
    lineRevenue: number;
    lineCost: number;
    lineProfit: number;
  }[];
};

type StockItem = {
  id: number;
  name: string;
  sku: string;
  unit: string;
  sellingPrice: number;
  averageCost: number;
  currentQuantity: number;
  supplierName: string | null;
};

type Line = { productId: string; quantity: string; sellingPrice: string };

const emptyLine = (): Line => ({ productId: "", quantity: "1", sellingPrice: "" });

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function SalesPage() {
  const [tab, setTab] = useState<"history" | "new">("history");

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Sales</h1>
          <div className="page-sub">
            Record goods leaving the shop. Each sale reduces stock, freezes the cost at the time of
            sale and calculates revenue, cost of goods sold and estimated gross profit.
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
            New sale
          </button>
        </div>
      </div>

      {tab === "history" ? (
        <History onNew={() => setTab("new")} />
      ) : (
        <NewSale onDone={() => setTab("history")} />
      )}
    </div>
  );
}

function History({ onNew }: { onNew: () => void }) {
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<number | null>(null);

  const path = useMemo(() => `/api/sales${qs({ q, from, to, page, pageSize: 20 })}`, [q, from, to, page]);
  const { data, error, loading, reload } = useApi<ListResponse<SaleRow>>(path);

  const meta: Meta = data?.meta ?? { page: 1, pageSize: 20, total: 0, totalPages: 1 };
  const items = data?.items ?? [];
  const detail = useApi<SaleDetail>(detailId ? `/api/sales/${detailId}` : null);
  const exportHref = `/api/reports?type=sales&format=csv${qs({ q, from, to })}`;

  const totals = items.reduce(
    (acc, s) => ({
      revenue: acc.revenue + s.totalRevenue,
      cost: acc.cost + s.totalCost,
      profit: acc.profit + s.grossProfit,
    }),
    { revenue: 0, cost: 0, profit: 0 },
  );

  return (
    <div className="stack">
      <div className="filters">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search reference, customer…" />
        <label className="tiny muted">From</label>
        <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} style={{ width: 145 }} />
        <label className="tiny muted">To</label>
        <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} style={{ width: 145 }} />
        <div className="spacer" />
        <span className="tiny muted">
          {loading
            ? "Loading…"
            : `Revenue ${formatNumber(Math.round(totals.revenue / 100))} · profit ${formatNumber(Math.round(totals.profit / 100))} (page)`}
        </span>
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
            title={q || from || to ? "No sales match these filters" : "No sales recorded yet"}
            description="Record a sale to reduce stock, calculate cost of goods sold and see estimated gross profit on the dashboard and reports."
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Button variant="primary" onClick={onNew}>
                  Record first sale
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
                    <th>Customer</th>
                    <th className="num">Lines</th>
                    <th className="num">Revenue</th>
                    <th className="num">Cost of goods</th>
                    <th className="num">Est. gross profit</th>
                    <th style={{ textAlign: "right" }}>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <LoadingRows rows={8} cols={8} />
                  ) : (
                    items.map((s) => (
                      <tr key={s.id} className="is-clickable" onClick={() => setDetailId(s.id)}>
                        <td>{s.saleDate}</td>
                        <td className="mono">{s.saleReference}</td>
                        <td>{s.customerName ?? "Walk-in"}</td>
                        <td className="num">{formatNumber(s.itemCount)}</td>
                        <td className="num" style={{ fontWeight: 600 }}>
                          <Money paisa={s.totalRevenue} />
                        </td>
                        <td className="num muted">
                          <Money paisa={s.totalCost} />
                        </td>
                        <td className="num" style={{ color: s.grossProfit >= 0 ? "#2c6f4d" : "#9a332c", fontWeight: 600 }}>
                          <Money paisa={s.grossProfit} />
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <Button size="sm" onClick={() => setDetailId(s.id)}>
                            View
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onChange={setPage} label="sales" />
          </>
        )}
      </div>

      {detailId !== null && detail.data && (
        <Dialog
          title={`Sale ${detail.data.saleReference}`}
          subtitle={`${detail.data.saleDate} · ${detail.data.customerName ?? "Walk-in customer"}`}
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
                    <th className="num">Sale price</th>
                    <th className="num">Unit cost</th>
                    <th className="num">Line revenue</th>
                    <th className="num">Line profit</th>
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
                        <Money paisa={i.sellingPrice} />
                      </td>
                      <td className="num muted">
                        <Money paisa={i.unitCostAtSale} />
                      </td>
                      <td className="num">
                        <Money paisa={i.lineRevenue} />
                      </td>
                      <td className="num">
                        <Money paisa={i.lineProfit} />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4} className="num">
                      Total
                    </td>
                    <td className="num">
                      <Money paisa={detail.data.totalRevenue} />
                    </td>
                    <td className="num">
                      <Money paisa={detail.data.grossProfit} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <dl className="kv">
              <dt>Revenue</dt>
              <dd>
                <Money paisa={detail.data.totalRevenue} />
              </dd>
              <dt>Cost of goods sold</dt>
              <dd>
                <Money paisa={detail.data.totalCost} />
              </dd>
              <dt>Estimated gross profit</dt>
              <dd>
                <Money paisa={detail.data.grossProfit} />
              </dd>
              <dt>Notes</dt>
              <dd>{detail.data.notes || "—"}</dd>
            </dl>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function NewSale({ onDone }: { onDone: () => void }) {
  const products = useApi<{ items: StockItem[] }>("/api/sales?view=stock");

  const [saleDate, setSaleDate] = useState(today);
  const [reference, setReference] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submitLock = useRef(false);

  const options = useMemo(() => products.data?.items ?? [], [products.data]);
  const byId = useMemo(() => new Map(options.map((p) => [String(p.id), p])), [options]);

  const updateLine = (index: number, patch: Partial<Line>) =>
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const lineRevenue = (l: Line) => {
    try {
      const total = parseQuantity(l.quantity, { allowZero: true }) * parseAmount(l.sellingPrice);
      return Number.isSafeInteger(total) ? total : 0;
    } catch {
      return 0;
    }
  };

  const totals = lines.reduce((sum, l) => sum + lineRevenue(l), 0);

  const requestedByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      if (!l.productId) continue;
      map.set(l.productId, (map.get(l.productId) ?? 0) + (Number(l.quantity) || 0));
    }
    return map;
  }, [lines]);

  const submit = useCallback(async () => {
    if (submitLock.current) return;
    submitLock.current = true;
    setSaving(true);
    setFormError(null);
    setErrors({});
    try {
      const payload = {
        saleDate,
        reference,
        customerName,
        notes,
        items: lines
          .filter((l) => l.productId)
          .map((l) => ({
            productId: Number(l.productId),
            quantity: l.quantity,
            sellingPrice: l.sellingPrice,
          })),
      };
      await apiSend("POST", "/api/sales", payload);
      setLines([emptyLine()]);
      setReference("");
      setCustomerName("");
      setNotes("");
      onDone();
    } catch (err) {
      if (err instanceof RequestError) {
        setFormError(err.message);
        setErrors(err.fields ?? {});
      } else {
        setFormError("Could not save the sale.");
      }
    } finally {
      setSaving(false);
      submitLock.current = false;
    }
  }, [saleDate, reference, customerName, notes, lines, onDone]);

  return (
    <div className="stack">
      <div className="panel">
        <div className="panel-head">
          <span className="section-title">Sale details</span>
          <span className="tiny muted">Available stock is shown for every product</span>
        </div>
        <div className="panel-body">
          {formError && <div style={{ marginBottom: 12 }}><Banner kind="error">{formError}</Banner></div>}
          <div className="form-grid-3">
            <Field label="Sale date" required error={errors.saleDate}>
              <Input
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
                invalid={Boolean(errors.saleDate)}
                autoFocus
              />
            </Field>
            <Field label="Reference" error={errors.saleReference} hint="Leave empty to generate one">
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="SL-20260612-4K2P"
                className="mono"
              />
            </Field>
            <Field label="Customer" error={errors.customerName}>
              <Input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Walk-in customer"
              />
            </Field>
            <Field label="Notes" className="span-2" error={errors.notes}>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
            </Field>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <span className="section-title">Items sold</span>
          <Button
            size="sm"
            onClick={() => setLines((p) => [...p, emptyLine()])}
            disabled={lines.length >= 100}
          >
            + Add line
          </Button>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: "34%" }}>Product</th>
                <th className="num">Available</th>
                <th className="num" style={{ width: 120 }}>
                  Quantity
                </th>
                <th className="num" style={{ width: 150 }}>
                  Sale price (Rs.)
                </th>
                <th className="num">Subtotal</th>
                <th style={{ width: 70 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => {
                const product = byId.get(line.productId);
                const requested = requestedByProduct.get(line.productId) ?? 0;
                const overStock = Boolean(product && requested > product.currentQuantity);
                return (
                  <tr key={index}>
                    <td>
                      <Select
                        value={line.productId}
                        invalid={Boolean(errors[`items.${index}`]) || overStock}
                        onChange={(e) => {
                          const id = e.target.value;
                          const p = byId.get(id);
                          updateLine(index, {
                            productId: id,
                            sellingPrice: p ? amountToInput(p.sellingPrice) : line.sellingPrice,
                          });
                        }}
                      >
                        <option value="">— Choose product —</option>
                        {options.map((p) => (
                          <option key={p.id} value={String(p.id)} disabled={p.currentQuantity <= 0}>
                            {p.name}
                            {p.currentQuantity <= 0 ? " (out of stock)" : ""}
                          </option>
                        ))}
                      </Select>
                      {(errors[`items.${index}`] || overStock) && (
                        <div className="field-error">
                          {errors[`items.${index}`] ??
                            `Only ${formatNumber(product?.currentQuantity ?? 0)} in stock — reduce the quantity.`}
                        </div>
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
                        value={line.sellingPrice}
                        placeholder="0.00"
                        onChange={(e) => updateLine(index, { sellingPrice: e.target.value })}
                        aria-label={`Sale price line ${index + 1}`}
                      />
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      <Money paisa={lineRevenue(line)} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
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
                  Total revenue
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
            {errors.items ? (
              <span className="field-error">{errors.items}</span>
            ) : (
              "A sale can never exceed available stock; the server checks again before saving. Maximum 100 lines."
            )}
          </span>
          <div className="pager-buttons">
            <Button onClick={() => { setLines([emptyLine()]); setErrors({}); setFormError(null); }}>
              Clear lines
            </Button>
            <Button variant="primary" onClick={submit} loading={saving}>
              Confirm sale
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
