"use client";

import { formatNumber } from "@/lib/money";

/**
 * Lightweight charts built from plain HTML/CSS — no chart library, no CDN,
 * no internet connection required.
 */

type PairDatum = { label: string; a: number; b: number };

/** Grouped vertical bars: two series per period (e.g. stock in vs stock out). */
export function TrendBars({
  data,
  aLabel,
  bLabel,
  format = formatNumber,
  height = 168,
}: {
  data: PairDatum[];
  aLabel: string;
  bLabel: string;
  format?: (n: number) => string;
  height?: number;
}) {
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));

  return (
    <div>
      <div style={{ height, display: "flex", alignItems: "flex-end", gap: 6 }}>
        {data.map((d) => (
          <div
            key={d.label}
            style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "flex-end", height: "100%" }}
          >
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "center", gap: 2, height: "100%" }}>
              <div
                title={`${aLabel}: ${format(d.a)}`}
                style={{
                  width: "44%",
                  height: `${(d.a / max) * 100}%`,
                  background: "#14503c",
                  borderRadius: "2px 2px 0 0",
                  minHeight: d.a > 0 ? 2 : 0,
                }}
              />
              <div
                title={`${bLabel}: ${format(d.b)}`}
                style={{
                  width: "44%",
                  height: `${(d.b / max) * 100}%`,
                  background: "#c6d4cc",
                  borderRadius: "2px 2px 0 0",
                  minHeight: d.b > 0 ? 2 : 0,
                }}
              />
            </div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, borderTop: "1px solid #e4e2da", marginTop: 0 }}>
        {data.map((d) => (
          <div
            key={d.label}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 10,
              color: "#868b87",
              textAlign: "center",
              paddingTop: 4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={d.label}
          >
            {d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Single-series vertical bars (revenue per month). */
export function ValueBars({
  data,
  format = formatNumber,
  height = 168,
  color = "#14503c",
}: {
  data: { label: string; value: number }[];
  format?: (n: number) => string;
  height?: number;
  color?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <div>
      <div style={{ height, display: "flex", alignItems: "flex-end", gap: 6 }}>
        {data.map((d) => (
          <div key={d.label} style={{ flex: 1, minWidth: 0, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
            <div
              title={`${d.label}: ${format(d.value)}`}
              style={{
                width: "100%",
                height: `${(d.value / max) * 100}%`,
                background: color,
                borderRadius: "2px 2px 0 0",
                minHeight: d.value > 0 ? 2 : 0,
              }}
            />
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, borderTop: "1px solid #e4e2da" }}>
        {data.map((d) => (
          <div
            key={d.label}
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 10,
              color: "#868b87",
              textAlign: "center",
              paddingTop: 4,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={d.label}
          >
            {d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Horizontal ranked bars (category share, top products). */
export function BarList({
  items,
  format = formatNumber,
  emptyText = "Nothing to show yet.",
}: {
  items: { label: string; value: number; sub?: string }[];
  format?: (n: number) => string;
  emptyText?: string;
}) {
  if (items.length === 0) {
    return <div className="small muted">{emptyText}</div>;
  }
  const max = Math.max(1, ...items.map((i) => i.value));

  return (
    <div>
      {items.map((item) => (
        <div className="bar-row" key={item.label}>
          <div style={{ minWidth: 0 }}>
            <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 550 }}>
              {item.label}
            </div>
            {item.sub && <div className="tiny muted">{item.sub}</div>}
          </div>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.max(2, (item.value / max) * 100)}%` }} />
          </div>
          <div className="num small" style={{ fontWeight: 600 }}>
            {format(item.value)}
          </div>
        </div>
      ))}
    </div>
  );
}
