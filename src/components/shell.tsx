"use client";

import type { ReactNode } from "react";
import { CurrencyProvider } from "@/components/currency";
import { Nav } from "@/components/nav";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <CurrencyProvider>
      <div className="app">
        <Nav />
        <div className="main">{children}</div>
      </div>
    </CurrencyProvider>
  );
}
