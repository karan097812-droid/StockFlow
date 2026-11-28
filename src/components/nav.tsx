"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiGet } from "@/lib/client";

type NavItem = {
  href: string;
  label: string;
  icon: React.ReactNode;
};

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" {...stroke}>
      {children}
    </svg>
  );
}

const ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Dashboard",
    icon: (
      <Icon>
        <rect x="3" y="3" width="7.5" height="7.5" />
        <rect x="13.5" y="3" width="7.5" height="7.5" />
        <rect x="3" y="13.5" width="7.5" height="7.5" />
        <rect x="13.5" y="13.5" width="7.5" height="7.5" />
      </Icon>
    ),
  },
  {
    href: "/products",
    label: "Products",
    icon: (
      <Icon>
        <path d="M20.5 7.5 12 3 3.5 7.5 12 12l8.5-4.5Z" />
        <path d="M3.5 12 12 16.5 20.5 12" />
        <path d="M3.5 16.5 12 21l8.5-4.5" />
      </Icon>
    ),
  },
  {
    href: "/purchases",
    label: "Purchases",
    icon: (
      <Icon>
        <path d="M3 7h13v10H3z" />
        <path d="M16 10h3.2L21 12.6V17h-5" />
        <circle cx="7" cy="18.5" r="1.6" />
        <circle cx="17.5" cy="18.5" r="1.6" />
      </Icon>
    ),
  },
  {
    href: "/sales",
    label: "Sales",
    icon: (
      <Icon>
        <path d="M5 4h14l-1.2 11.5H6.2L5 4Z" />
        <path d="M9 20a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z" />
        <path d="M16 20a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z" />
        <path d="M12 7v6M9.5 9.5h5" />
      </Icon>
    ),
  },
  {
    href: "/movements",
    label: "Stock movements",
    icon: (
      <Icon>
        <path d="M4 6h10M4 12h16M4 18h7" />
        <path d="M17 3.5 20.5 6 17 8.5" />
        <path d="M14 15.5 17.5 18 14 20.5" />
      </Icon>
    ),
  },
  {
    href: "/suppliers",
    label: "Suppliers",
    icon: (
      <Icon>
        <path d="M3 20V9.5L12 4l9 5.5V20" />
        <path d="M9 20v-5.5h6V20" />
        <path d="M3 20h18" />
      </Icon>
    ),
  },
  {
    href: "/reports",
    label: "Reports",
    icon: (
      <Icon>
        <path d="M5 3.5h9.5L19 8v12.5H5z" />
        <path d="M14 3.5V8h5" />
        <path d="M8.5 16.5v-3M12 16.5v-6M15.5 16.5v-4.5" />
      </Icon>
    ),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: (
      <Icon>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 14.5a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.55-1.1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.56V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.24.63.84 1.05 1.51 1.05H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1.45Z" />
      </Icon>
    ),
  },
];

/** Hand-drawn StockFlow mark: three stacked ledger bars with a flow notch. */
function Mark() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="6" fill="#1c6b50" />
      <rect x="6" y="8" width="14" height="3.4" rx="1.7" fill="#ffffff" opacity="0.92" />
      <rect x="6" y="14.3" width="20" height="3.4" rx="1.7" fill="#ffffff" opacity="0.7" />
      <rect x="6" y="20.6" width="10" height="3.4" rx="1.7" fill="#ffffff" opacity="0.5" />
      <path
        d="M20.5 20.6h5.2M23.1 18.2l2.6 2.4-2.6 2.4"
        fill="none"
        stroke="#a8dcc6"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Nav() {
  const pathname = usePathname();
  const [shopName, setShopName] = useState("StockFlow");

  useEffect(() => {
    apiGet<Record<string, string>>("/api/settings")
      .then((d) => setShopName(d.shop_name || "StockFlow"))
      .catch(() => undefined);
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <aside className="sidebar">
      <div className="brand">
        <Mark />
        <div>
          <div className="brand-name">StockFlow</div>
          <div className="brand-sub">Inventory control</div>
        </div>
      </div>

      <nav className="nav-list" aria-label="Main navigation">
        <div className="nav-group-label">Operations</div>
        {ITEMS.slice(0, 6).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-link ${isActive(item.href) ? "active" : ""}`}
          >
            {item.icon}
            {item.label}
          </Link>
        ))}
        <div className="nav-group-label">Analysis</div>
        {ITEMS.slice(6).map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`nav-link ${isActive(item.href) ? "active" : ""}`}
          >
            {item.icon}
            {item.label}
          </Link>
        ))}
      </nav>

      <div className="sidebar-foot">
        <div>
          <span className="dot" />
          Local database connected
        </div>
        <div style={{ marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {shopName}
        </div>
      </div>
    </aside>
  );
}
