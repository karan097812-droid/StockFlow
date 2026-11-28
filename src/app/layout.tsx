import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "StockFlow — Business Inventory, Purchase and Sales Management System",
  description:
    "StockFlow is a locally running inventory and business operations application for small and medium-sized shops: products, purchases, sales, stock movements and reports.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
