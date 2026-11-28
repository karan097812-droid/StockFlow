"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Money } from "@/components/currency";
import { TrendBars, ValueBars, BarList } from "@/components/charts";
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  LoadingRows,
  MovementTag,
  StockPill,
} from "@/components/ui";
import { qs } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { formatNumber } from "@/lib/money";

type Dashboard = {
  range: { from: string; to: string };
  summary: {
    activeProducts: number;
    productCount: number;
    totalUnits: number;
    inventoryValue: number;
    outOfStock: number;
    lowStock: number;
    purchaseCost: number;
    purchaseCount: number;
    salesRevenue: number;
    salesCount: number;
    cogs: number;
    grossProfit: number;
  };
  monthly: {
    month: string;
    stockIn: number;
    stockOut: number;
    revenue: number;
    profit: number;
    purchaseCost: number;
  }[];
  categories: { category: string; value: number; units: number; products: number }[];
  topSellers: { id: number; name: string; sku: string; unit: string; quantity: number; revenue: number; profit: number }[];
  replenishment: {
    id: number;
    name: string;
    sku: string;
    unit: string;
    currentQuantity: number;
    minimumStock: number;
    suggested: number;
    supplierName: string | null;
  }[];
  recent: {
    id: number;
    movementType: string;
    quantityChange: number;
    quantityBefore: number;
    quantityAfter: number;
    reference: string | null;
    notes: string | null;
    createdAt: string;
    productName: string;
    sku: string;
    unit: string;
  }[];
  isEmpty: boolean;
};

function monthStart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function monthEnd(): string {
  const d = new Date();
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

function shortMonth(key: string): string {
  const [y, m] = key.split("-");
  const date = new Date(Number(y), Number(m) - 1, 1);
  const label = date.toLocaleString("en-US", { month: "short" });
  return m === "01" ? `${label} ’${y.slice(2)}` : label;
}

function dateTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function DashboardPage() {
  // Dates are applied after mount so the server-rendered HTML and the first
  // client render always agree (no hydration mismatch when the day changes).
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [applied, setApplied] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    setFrom(monthStart());
    setTo(monthEnd());
  }, []);

  const path = useMemo(
    () => (applied ? `/api/dashboard${qs(applied)}` : "/api/dashboard"),
    [applied],
  );
  const { data, error, loading, reload } = useApi<Dashboard>(path);

  const [demoState, setDemoState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  });

  async function loadDemo() {
    setDemoState({ busy: true, error: null });
    try {
      const { apiSend } = await import("@/lib/client");
      await apiSend("POST", "/api/demo");
      reload();
      setDemoState({ busy: false, error: null });
    } catch (err) {
      setDemoState({
        busy: false,
        error: err instanceof Error ? err.message : "Could not load demo data.",
      });
    }
  }

  if (error) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1 className="page-title">Dashboard</h1>
            <div className="page-sub">Business overview calculated from live records.</div>
          </div>
        </div>
        <div className="panel">
          <ErrorState message={error} onRetry={reload} />
        </div>
      </div>
    );
  }

  const s = data?.summary;
  const monthly = data?.monthly ?? [];
  const monthLabels = monthly.map((m) => shortMonth(m.month));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <div className="page-sub">
            {data
              ? `Stock, purchases and sales for ${data.range.from} → ${data.range.to}.`
              : "Stock, purchases and sales for the selected period."}{" "}
            Every figure below is calculated from the database.
          </div>
        </div>
        <div className="head-actions">
          <label className="label" style={{ marginBottom: 0 }} htmlFor="dash-from">
            From
          </label>
          <input
            id="dash-from"
            className="input"
            type="date"
            style={{ width: 150 }}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <label className="label" style={{ marginBottom: 0 }} htmlFor="dash-to">
            To
          </label>
          <input
            id="dash-to"
            className="input"
            type="date"
            style={{ width: 150 }}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <Button
            size="sm"
            onClick={() => from && to && setApplied({ from, to })}
            disabled={loading || !from || !to}
          >
            Apply range
          </Button>
          <Link href="/purchases" className="btn btn-sm">
            Receive stock
          </Link>
          <Link href="/sales" className="btn btn-primary btn-sm">
            New sale
          </Link>
        </div>
      </div>

      {demoState.error && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="error" onClose={() => setDemoState({ busy: false, error: null })}>
            {demoState.error}
          </Banner>
        </div>
      )}

      {data?.isEmpty ? (
        <div className="panel">
          <EmptyState
            image="/images/empty-ledger.jpg"
            title="No products yet"
            description="StockFlow starts empty. Add your first product to begin recording purchases and sales, or load clearly labelled demo data to explore every screen."
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Link href="/products" className="btn btn-primary">
                  Add first product
                </Link>
                <Button onClick={loadDemo} loading={demoState.busy}>
                  Load demo data
                </Button>
              </div>
            }
          />
        </div>
      ) : (
        <div className="stack">
          <div className="strip">
            <div className="strip-cell">
              <div className="strip-label">Active products</div>
              <div className="strip-value">{loading ? "—" : formatNumber(s?.activeProducts ?? 0)}</div>
              <div className="strip-note">{formatNumber(s?.productCount ?? 0)} in catalogue</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Units in stock</div>
              <div className="strip-value">{loading ? "—" : formatNumber(s?.totalUnits ?? 0)}</div>
              <div className="strip-note">Across all products</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Inventory value</div>
              <div className="strip-value">
                {loading ? "—" : <Money paisa={s?.inventoryValue ?? 0} />}
              </div>
              <div className="strip-note">Weighted average cost</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Purchase cost</div>
              <div className="strip-value">
                {loading ? "—" : <Money paisa={s?.purchaseCost ?? 0} />}
              </div>
              <div className="strip-note">{formatNumber(s?.purchaseCount ?? 0)} purchase(s) in range</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Sales revenue</div>
              <div className="strip-value">
                {loading ? "—" : <Money paisa={s?.salesRevenue ?? 0} />}
              </div>
              <div className="strip-note">{formatNumber(s?.salesCount ?? 0)} sale(s) in range</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Low stock</div>
              <div className={`strip-value ${(s?.lowStock ?? 0) > 0 ? "is-warn" : ""}`}>
                {loading ? "—" : formatNumber(s?.lowStock ?? 0)}
              </div>
              <div className="strip-note">At or below minimum</div>
            </div>
            <div className="strip-cell">
              <div className="strip-label">Out of stock</div>
              <div className={`strip-value ${(s?.outOfStock ?? 0) > 0 ? "is-danger" : ""}`}>
                {loading ? "—" : formatNumber(s?.outOfStock ?? 0)}
              </div>
              <div className="strip-note">Needs attention</div>
            </div>
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Stock received vs issued</span>
                <span className="chart-legend">
                  <span>
                    <span className="legend-swatch" style={{ background: "#14503c" }} />
                    Received
                  </span>
                  <span>
                    <span className="legend-swatch" style={{ background: "#c6d4cc" }} />
                    Issued
                  </span>
                </span>
              </div>
              <div className="panel-body">
                {loading ? (
                  <div className="small muted">Loading chart…</div>
                ) : (
                  <TrendBars
                    data={monthly.map((m, i) => ({ label: monthLabels[i], a: m.stockIn, b: m.stockOut }))}
                    aLabel="Received"
                    bLabel="Issued"
                  />
                )}
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Sales revenue by month</span>
                <span className="tiny muted">Last 12 months · all recorded sales</span>
              </div>
              <div className="panel-body">
                {loading ? (
                  <div className="small muted">Loading chart…</div>
                ) : (
                  <ValueBars
                    data={monthly.map((m, i) => ({ label: monthLabels[i], value: m.revenue }))}
                    format={(n) => formatMoneyShortLocal(n)}
                  />
                )}
              </div>
            </section>
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Inventory value by category</span>
                <span className="tiny muted">{formatNumber(data?.categories.length ?? 0)} categories</span>
              </div>
              <div className="panel-body">
                <BarList
                  items={(data?.categories ?? []).map((c) => ({
                    label: c.category,
                    value: c.value,
                    sub: `${formatNumber(c.products)} products · ${formatNumber(c.units)} units`,
                  }))}
                  format={(n) => formatMoneyShortLocal(n)}
                  emptyText="No categorised stock yet."
                />
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Top selling products</span>
                <span className="tiny muted">By quantity, last 12 months</span>
              </div>
              <div className="panel-body-flush">
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th className="num">Qty</th>
                        <th className="num">Revenue</th>
                        <th className="num">Profit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading ? (
                        <LoadingRows rows={4} cols={4} />
                      ) : (data?.topSellers ?? []).length === 0 ? (
                        <tr>
                          <td colSpan={4} className="small muted" style={{ textAlign: "center", padding: 22 }}>
                            No sales recorded yet.
                          </td>
                        </tr>
                      ) : (
                        (data?.topSellers ?? []).map((p) => (
                          <tr key={p.id}>
                            <td>
                              <div className="cell-primary">{p.name}</div>
                              <div className="cell-sub mono">{p.sku}</div>
                            </td>
                            <td className="num">{formatNumber(p.quantity)}</td>
                            <td className="num">
                              <Money paisa={p.revenue} />
                            </td>
                            <td className="num">
                              <Money paisa={p.profit} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Replenishment required</span>
                <Link href="/reports" className="tiny">
                  Low-stock report
                </Link>
              </div>
              <div className="panel-body-flush">
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th className="num">Stock</th>
                        <th className="num">Minimum</th>
                        <th className="num">Suggested</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading ? (
                        <LoadingRows rows={4} cols={5} />
                      ) : (data?.replenishment ?? []).length === 0 ? (
                        <tr>
                          <td colSpan={5} className="small muted" style={{ textAlign: "center", padding: 22 }}>
                            Every product is above its minimum stock level.
                          </td>
                        </tr>
                      ) : (
                        (data?.replenishment ?? []).map((p) => (
                          <tr key={p.id}>
                            <td>
                              <div className="cell-primary">{p.name}</div>
                              <div className="cell-sub">
                                {p.supplierName ?? "No supplier"} · <span className="mono">{p.sku}</span>
                              </div>
                            </td>
                            <td className="num">
                              {formatNumber(p.currentQuantity)} {p.unit}
                            </td>
                            <td className="num">{formatNumber(p.minimumStock)}</td>
                            <td className="num" style={{ fontWeight: 650 }}>
                              {formatNumber(p.suggested)}
                            </td>
                            <td>
                              <StockPill status={p.currentQuantity <= 0 ? "out" : "low"} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <span className="section-title">Recent activity</span>
                <Link href="/movements" className="tiny">
                  Full ledger
                </Link>
              </div>
              <div className="panel-body-flush">
                {loading ? (
                  <div className="panel-body small muted">Loading activity…</div>
                ) : (data?.recent ?? []).length === 0 ? (
                  <div className="panel-body small muted">
                    No stock movements yet. Record a purchase or a sale to see activity here.
                  </div>
                ) : (
                  <div className="activity">
                    {(data?.recent ?? []).map((m) => {
                      const incoming = m.quantityChange > 0;
                      return (
                        <div className="activity-item" key={m.id}>
                          <span className={`activity-icon ${incoming ? "in" : "out"}`}>
                            {incoming ? "+" : "−"}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 560 }}>
                              {m.productName}{" "}
                              <span className="small muted">
                                {incoming ? "+" : ""}
                                {formatNumber(m.quantityChange)} {m.unit}
                              </span>
                            </div>
                            <div className="tiny muted">
                              <MovementTag type={m.movementType} />
                              {m.reference ? <> · {m.reference}</> : null}
                              {m.notes ? <> · {m.notes}</> : null}
                            </div>
                          </div>
                          <div className="tiny muted" style={{ whiteSpace: "nowrap" }}>
                            {dateTime(m.createdAt)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function formatMoneyShortLocal(paisa: number): string {
  const abs = Math.abs(Math.round(paisa));
  const grouped = new Intl.NumberFormat("en-IN").format(Math.floor(abs / 100));
  return `Rs. ${grouped}`;
}
