"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { apiGet } from "@/lib/client";
import { formatMoney, formatMoneyShort, DEFAULT_CURRENCY } from "@/lib/money";

type Settings = { shop_name: string; currency: string };

const CurrencyContext = createContext<Settings>({
  shop_name: "StockFlow",
  currency: DEFAULT_CURRENCY,
});

export function useCurrency() {
  return useContext(CurrencyContext);
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>({
    shop_name: "StockFlow",
    currency: DEFAULT_CURRENCY,
  });

  useEffect(() => {
    let cancelled = false;
    apiGet<Record<string, string>>("/api/settings")
      .then((data) => {
        if (cancelled) return;
        setSettings({
          shop_name: data.shop_name || "StockFlow",
          currency: data.currency_symbol || data.currency || DEFAULT_CURRENCY,
        });
      })
      .catch(() => {
        /* keep defaults — the app still works without settings */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <CurrencyContext.Provider value={settings}>
      {children}
    </CurrencyContext.Provider>
  );
}

/** Money formatted with the configured currency symbol (Rs. 1,25,000.50). */
export function Money({
  paisa,
  className = "",
  short = false,
}: {
  paisa: number;
  className?: string;
  short?: boolean;
}) {
  const { currency } = useCurrency();
  const text = short ? formatMoneyShort(paisa, currency) : formatMoney(paisa, currency);
  return <span className={`num ${className}`}>{text}</span>;
}
