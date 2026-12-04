"use client";

import { useMemo, useState } from "react";
import { Money } from "@/components/currency";
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  Input,
  LoadingRows,
  Select,
  movementLabel,
} from "@/components/ui";

const MOVEMENT_TYPES = new Set([
  "PURCHASE",
  "SALE",
  "DAMAGE",
  "LOSS",
  "INTERNAL_USE",
  "RETURN_TO_SUPPLIER",
  "STOCK_CORRECTION",
  "CUSTOMER_RETURN",
]);
import { qs } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { formatNumber } from "@/lib/money";

type Column = { key: string; label: string; money?: boolean; number?: boolean };
type Row = Record<string, string | number | null>;

type ReportResponse = {
  type: string;
  title: string;
  columns: Column[];
  totals: Record<string, number> | null;
  totalLabels: Column[] | null;
  rows: Row[];
  summary: Record<string, number> | null;
  product: { name: string; sku: string; currentQuantity: number; averageCost: number; inventoryValue: number; unit: string } | null;
  range: { from: string | null; to: string | null };
  generatedAt: string;
};

const REPORT_TYPES: { id: string; label: string; description: string }[] = [
  { id: "inventory", label: "Inventory", description: "Stock, cost and value of every active product" },
  { id: "stock-in", label: "Stock-in", description: "Everything received, with supplier and cost" },
  { id: "stock-out", label: "Stock-out", description: "Every quantity that left the shelf" },
  { id: "sales", label: "Sales", description: "Revenue, cost of goods sold and gross profit" },
  { id: "purchases", label: "Purchases", description: "Purchase documents and totals by supplier" },
  { id: "low-stock", label: "Low stock", description: "Products at or below minimum with suggestions" },
  { id: "product-movement", label: "Product movement", description: "Full history for one product" },
  { id: "profit", label: "Profit analysis", description: "Revenue minus cost of goods sold" },
];

type Category = { id: number; name: string };
type Supplier = { id: number; name: string };
type Product = { id: number; name: string; sku: string };

export default function ReportsPage() {
  const [type, setType] = useState("inventory");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [productId, setProductId] = useState("");
  const [movementType, setMovementType] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);

  const categories = useApi<{ items: Category[] }>("/api/categories");
  const suppliers = useApi<{ items: Supplier[] }>("/api/suppliers?pageSize=100&status=all");
  const products = useApi<{ items: Product[] }>("/api/products?pageSize=200&status=active");

  const filters = useMemo(
    () => ({ from, to, q, categoryId, supplierId, productId, movementType }),
    [from, to, q, categoryId, supplierId, productId, movementType],
  );

  const path = useMemo(() => `/api/reports${qs({ type, ...filters })}`, [type, filters]);
  const { data, error, loading, reload } = useApi<ReportResponse>(path);

  const exportHref = `/api/reports${qs({ type, ...filters, format: "csv" })}`;
  const active = REPORT_TYPES.find((r) => r.id === type)!;
  const showDates = type !== "inventory" && type !== "low-stock";

  function clearFilters() {
    setFrom("");
    setTo("");
    setQ("");
    setCategoryId("");
    setSupplierId("");
    setProductId("");
    setMovementType("");
  }

  async function downloadCSV() {
    setExportError(null);
    try {
      const res = await fetch(exportHref, { headers: { Accept: "text/csv" } });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string" ? body.error : `Export failed (HTTP ${res.status}).`,
        );
      }
      if (!res.headers.get("content-type")?.includes("text/csv")) {
        const body = await res.json().catch(() => null);
        throw new Error(
          typeof body?.error === "string" ? body.error : "The server returned an invalid CSV response.",
        );
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `stockflow-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed.");
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Reports</h1>
          <div className="page-sub">
            Eight operational reports calculated from live records. Filter by date, category, supplier
            or product, then export exactly what is on screen to CSV.
          </div>
        </div>
        <div className="head-actions">
          <Button onClick={downloadCSV}>
            Export CSV
          </Button>
          <Button variant="primary" onClick={reload} disabled={loading}>
            Run report
          </Button>
        </div>
      </div>

      {exportError && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="error" onClose={() => setExportError(null)}>
            {exportError}
          </Banner>
        </div>
      )}

      <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
        {/* Report rail */}
        <nav
          className="panel"
          style={{ width: 246, flex: "0 0 auto", position: "sticky", top: 14 }}
          aria-label="Report types"
        >
          <div className="panel-head">
            <span className="section-title">Report</span>
          </div>
          <div>
            {REPORT_TYPES.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setType(r.id)}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "9px 13px",
                  border: "none",
                  borderBottom: "1px solid var(--color-line)",
                  background: type === r.id ? "var(--color-forest-tint)" : "transparent",
                  cursor: "pointer",
                  font: "inherit",
                  borderLeft: type === r.id ? "3px solid var(--color-forest)" : "3px solid transparent",
                }}
              >
                <div style={{ fontSize: 13, fontWeight: type === r.id ? 650 : 550 }}>{r.label}</div>
                <div className="tiny muted">{r.description}</div>
              </button>
            ))}
          </div>
        </nav>

        {/* Report body */}
        <div style={{ flex: "1 1 640px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="filters">
            {showDates && (
              <>
                <label className="tiny muted">From</label>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 145 }} />
                <label className="tiny muted">To</label>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 145 }} />
              </>
            )}
            {type !== "profit" && type !== "product-movement" && (
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search…"
                aria-label="Search report"
              />
            )}
            {["inventory", "stock-in", "stock-out", "low-stock"].includes(type) && (
              <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category">
                <option value="">All categories</option>
                {(categories.data?.items ?? []).map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
            {["inventory", "stock-in", "purchases", "low-stock"].includes(type) && (
              <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label="Supplier">
                <option value="">All suppliers</option>
                {(suppliers.data?.items ?? []).map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            {type === "product-movement" && (
              <Select value={productId} onChange={(e) => setProductId(e.target.value)} aria-label="Product">
                <option value="">— Choose product —</option>
                {(products.data?.items ?? []).map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
            {type === "stock-out" && (
              <Select value={movementType} onChange={(e) => setMovementType(e.target.value)} aria-label="Movement type">
                <option value="">All movement types</option>
                <option value="SALE">Sale</option>
                <option value="DAMAGE">Damaged</option>
                <option value="LOSS">Lost</option>
                <option value="INTERNAL_USE">Internal use</option>
                <option value="RETURN_TO_SUPPLIER">Return to supplier</option>
                <option value="STOCK_CORRECTION">Stock correction</option>
              </Select>
            )}
            <div className="spacer" />
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              Clear filters
            </Button>
            <Button size="sm" onClick={downloadCSV}>
              Download CSV
            </Button>
          </div>

          <div className="panel">
            <div className="panel-head">
              <span className="section-title">{data?.title ?? active.label}</span>
              <span className="tiny muted">
                {loading
                  ? "Running…"
                  : data
                    ? `${formatNumber(data.rows.length)} rows · generated ${new Date(data.generatedAt).toLocaleString("en-GB")}`
                    : ""}
              </span>
            </div>

            {type === "profit" && data?.summary && (
              <div className="strip" style={{ border: "none", borderBottom: "1px solid var(--color-line)" }}>
                <div className="strip-cell">
                  <div className="strip-label">Sales revenue</div>
                  <div className="strip-value">
                    <Money paisa={data.summary.revenue ?? 0} />
                  </div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Cost of goods sold</div>
                  <div className="strip-value">
                    <Money paisa={data.summary.cogs ?? 0} />
                  </div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Estimated gross profit</div>
                  <div className="strip-value" style={{ color: (data.summary.profit ?? 0) >= 0 ? "#2c6f4d" : "#9a332c" }}>
                    <Money paisa={data.summary.profit ?? 0} />
                  </div>
                  <div className="strip-note">
                    Margin{" "}
                    {data.summary.revenue
                      ? `${Math.round(((data.summary.profit ?? 0) / data.summary.revenue) * 100)}%`
                      : "—"}
                  </div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Sales / units</div>
                  <div className="strip-value">{formatNumber(data.summary.salesCount ?? 0)}</div>
                  <div className="strip-note">{formatNumber(data.summary.units ?? 0)} units sold</div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Purchase cost in range</div>
                  <div className="strip-value">
                    <Money paisa={data.summary.purchaseCost ?? 0} />
                  </div>
                  <div className="strip-note">{formatNumber(data.summary.purchaseCount ?? 0)} purchases</div>
                </div>
              </div>
            )}

            {type === "profit" && (
              <div style={{ padding: "10px 13px", borderBottom: "1px solid var(--color-line)" }}>
                <div className="banner banner-warn">
                  <div>
                    <strong>Estimated gross profit</strong> = sales revenue − cost of goods sold. It does
                    not include rent, salaries, utilities, transport, tax or any other operating cost, so
                    it is not the shop&apos;s net profit.
                  </div>
                </div>
              </div>
            )}

            {type === "product-movement" && data?.product && (
              <div className="strip" style={{ border: "none", borderBottom: "1px solid var(--color-line)" }}>
                <div className="strip-cell">
                  <div className="strip-label">Product</div>
                  <div className="strip-value" style={{ fontSize: 15 }}>
                    {data.product.name}
                  </div>
                  <div className="strip-note mono">{data.product.sku}</div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Current stock</div>
                  <div className="strip-value">
                    {formatNumber(data.product.currentQuantity)}{" "}
                    <span style={{ fontSize: 12, fontWeight: 500 }}>{data.product.unit}</span>
                  </div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Average cost</div>
                  <div className="strip-value">
                    <Money paisa={data.product.averageCost} />
                  </div>
                </div>
                <div className="strip-cell">
                  <div className="strip-label">Inventory value</div>
                  <div className="strip-value">
                    <Money paisa={data.product.inventoryValue} />
                  </div>
                </div>
              </div>
            )}

            {error ? (
              <ErrorState message={error} onRetry={reload} />
            ) : type === "product-movement" && !productId ? (
              <EmptyState
                title="Choose a product"
                description="Select a product in the filter bar above to see its complete movement history."
              />
            ) : data && data.rows.length === 0 && !loading ? (
              <EmptyState
                image="/images/reports-desk.jpg"
                title="No rows for these filters"
                description="Nothing matches the selected date range and filters. Widen the range or clear the filters and run the report again."
                action={
                  <div className="row" style={{ justifyContent: "center" }}>
                    <Button onClick={clearFilters}>Clear filters</Button>
                  </div>
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      {(data?.columns ?? []).map((c) => (
                        <th key={c.key} className={c.money || c.number ? "num" : undefined}>
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <LoadingRows rows={10} cols={Math.max(3, data?.columns.length ?? 3)} />
                    ) : (
                      (data?.rows ?? []).map((row, index) => (
                        <tr key={String(row.id ?? index)}>
                          {(data?.columns ?? []).map((c) => (
                            <td key={c.key} className={c.money || c.number ? "num" : undefined}>
                              <Cell value={row[c.key]} money={c.money} />
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                  {!loading && data?.totals && data.totalLabels && data.rows.length > 0 && (
                    <tfoot>
                      <tr>
                        {data.columns.map((c, i) => {
                          const totalCol = data.totalLabels!.find((t) => t.key === c.key);
                          if (i === 0) {
                            return (
                              <td key={c.key}>
                                Total ({formatNumber(data.rows.length)} rows)
                              </td>
                            );
                          }
                          if (!totalCol) return <td key={c.key} />;
                          const value = data.totals?.[totalCol.key] ?? 0;
                          return (
                            <td key={c.key} className="num">
                              {totalCol.money ? <Money paisa={value} /> : formatNumber(value)}
                            </td>
                          );
                        })}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Cell({ value, money }: { value: string | number | null; money?: boolean }) {
  if (value === null || value === undefined || value === "") return <span className="muted">—</span>;
  if (money && typeof value === "number") return <Money paisa={value} />;
  if (typeof value === "number") return <>{formatNumber(value)}</>;
  if (value === "out" || value === "low" || value === "in") {
    const label = value === "out" ? "Out of stock" : value === "low" ? "Low stock" : "In stock";
    const cls = value === "out" ? "pill-out" : value === "low" ? "pill-low" : "pill-in";
    return <span className={`pill ${cls}`}>{label}</span>;
  }
  if (value === "unpaid" || value === "paid" || value === "partial") {
    return <span className="tag">{value}</span>;
  }
  if (MOVEMENT_TYPES.has(value)) {
    return <span className="small">{movementLabel(value)}</span>;
  }
  return <>{value}</>;
}
