"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Money } from "@/components/currency";
import { formatNumber } from "@/lib/money";
import type { Meta } from "@/lib/client";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/* --------------------------------------------------------------- buttons */

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "danger" | "ghost";
  size?: "md" | "sm";
  loading?: boolean;
};

export function Button({
  variant = "default",
  size = "md",
  loading = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cx(
        "btn",
        variant === "primary" && "btn-primary",
        variant === "danger" && "btn-danger",
        variant === "ghost" && "btn-ghost",
        size === "sm" && "btn-sm",
        className,
      )}
      disabled={disabled || loading}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" className="animate-spin">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ----------------------------------------------------------------- forms */

export function Field({
  label,
  required,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="label">
        {label}
        {required && (
          <span className="req" aria-label="required">
            *
          </span>
        )}
      </label>
      {children}
      {error ? <div className="field-error">{error}</div> : null}
      {!error && hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  );
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean };

export function Input({ invalid, className, autoFocus, ...rest }: InputProps) {
  return (
    <input
      className={cx("input", className)}
      aria-invalid={invalid ? "true" : undefined}
      autoFocus={autoFocus}
      data-autofocus={autoFocus ? "true" : undefined}
      {...rest}
    />
  );
}

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean };

export function Select({ invalid, className, children, autoFocus, ...rest }: SelectProps) {
  return (
    <select
      className={cx("select", className)}
      aria-invalid={invalid ? "true" : undefined}
      autoFocus={autoFocus}
      data-autofocus={autoFocus ? "true" : undefined}
      {...rest}
    >
      {children}
    </select>
  );
}

type TextAreaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean };

export function Textarea({ invalid, className, autoFocus, ...rest }: TextAreaProps) {
  return (
    <textarea
      className={cx("textarea", className)}
      aria-invalid={invalid ? "true" : undefined}
      autoFocus={autoFocus}
      data-autofocus={autoFocus ? "true" : undefined}
      {...rest}
    />
  );
}

/** Debounced search input — the parent receives one value every 300 ms. */
export function SearchBox({
  value,
  onChange,
  placeholder = "Search…",
  width,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  width?: number;
}) {
  const [draftState, setDraftState] = useState({ value, draft: value });
  if (draftState.value !== value) {
    setDraftState({ value, draft: value });
  }
  const draft = draftState.value === value ? draftState.draft : value;
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => onChangeRef.current(draft), 300);
    return () => window.clearTimeout(timer);
  }, [draft, value]);

  return (
    <Input
      type="search"
      value={draft}
      placeholder={placeholder}
      aria-label={placeholder}
      style={width ? { width } : undefined}
      onChange={(e) => setDraftState({ value, draft: e.target.value })}
    />
  );
}

/* ------------------------------------------------------------- indicators */

export function StockPill({ status }: { status: string }) {
  const cls = status === "out" ? "pill-out" : status === "low" ? "pill-low" : "pill-in";
  const label = status === "out" ? "Out of stock" : status === "low" ? "Low stock" : "In stock";
  return <span className={cx("pill", cls)}>{label}</span>;
}

const MOVEMENT_LABELS: Record<string, string> = {
  PURCHASE: "Stock received",
  SALE: "Sale",
  DAMAGE: "Damaged",
  LOSS: "Lost",
  INTERNAL_USE: "Internal use",
  RETURN_TO_SUPPLIER: "Return to supplier",
  STOCK_CORRECTION: "Stock correction",
  CUSTOMER_RETURN: "Customer return",
};

const MOVEMENT_KIND: Record<string, "in" | "out" | "neutral"> = {
  PURCHASE: "in",
  CUSTOMER_RETURN: "in",
  SALE: "out",
  DAMAGE: "out",
  LOSS: "out",
  INTERNAL_USE: "out",
  RETURN_TO_SUPPLIER: "out",
  STOCK_CORRECTION: "neutral",
};

export function movementLabel(type: string) {
  return MOVEMENT_LABELS[type] ?? type;
}

export function MovementTag({ type }: { type: string }) {
  const kind = MOVEMENT_KIND[type] ?? "neutral";
  const cls = kind === "in" ? "tag-in" : kind === "out" ? "tag-out" : "";
  return <span className={cx("tag", cls)}>{movementLabel(type)}</span>;
}

export function QtyChange({ value, unit }: { value: number; unit?: string }) {
  const positive = value > 0;
  return (
    <span className={cx("num", positive ? "text-ok" : "text-danger")} style={{ fontWeight: 600 }}>
      {positive ? "+" : ""}
      {formatNumber(value)}
      {unit ? ` ${unit}` : ""}
    </span>
  );
}

/* --------------------------------------------------------------- banners */

export function Banner({
  kind = "error",
  children,
  onClose,
}: {
  kind?: "error" | "ok" | "warn";
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className={cx("banner", kind === "error" ? "banner-error" : kind === "ok" ? "banner-ok" : "banner-warn")} role={kind === "error" ? "alert" : "status"}>
      <div style={{ flex: 1 }}>{children}</div>
      {onClose && (
        <button type="button" className="link" onClick={onClose} aria-label="Dismiss">
          Dismiss
        </button>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- dialogs */

export function Dialog({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const initialFocus = Array.from(
      ref.current?.querySelectorAll<HTMLElement>('[data-autofocus]:not(:disabled):not([type="hidden"])') ?? [],
    ).find((element) => element.getClientRects().length > 0);
    (initialFocus ?? ref.current)?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      if (e.key === "Tab" && ref.current) {
        const focusable = Array.from(
          ref.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.getClientRects().length > 0);
        if (focusable.length === 0) {
          e.preventDefault();
          ref.current.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus?.();
    };
  }, []);

  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cx("dialog", wide && "dialog-wide")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={ref}
      >
        <div className="dialog-head">
          <div>
            <div className="dialog-title" id={titleId}>
              {title}
            </div>
            {subtitle && <div className="tiny muted">{subtitle}</div>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close dialog">
            Esc ✕
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="small">{message}</div>
    </Dialog>
  );
}

/* ------------------------------------------------------------ pagination */

export function Pagination({
  meta,
  onChange,
  label = "records",
}: {
  meta: Meta;
  onChange: (page: number) => void;
  label?: string;
}) {
  const start = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.page * meta.pageSize, meta.total);

  return (
    <div className="pager">
      <span>
        {meta.total === 0
          ? `No ${label}`
          : `${formatNumber(start)}–${formatNumber(end)} of ${formatNumber(meta.total)} ${label}`}
      </span>
      <div className="pager-buttons">
        <Button size="sm" disabled={meta.page <= 1} onClick={() => onChange(meta.page - 1)}>
          ← Previous
        </Button>
        <span className="small" style={{ alignSelf: "center" }}>
          Page {meta.page} / {meta.totalPages}
        </span>
        <Button size="sm" disabled={meta.page >= meta.totalPages} onClick={() => onChange(meta.page + 1)}>
          Next →
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ table parts */

export function SortTh({
  label,
  column,
  active,
  dir,
  onSort,
  numeric,
}: {
  label: string;
  column: string;
  active: string;
  dir: "asc" | "desc";
  onSort: (column: string) => void;
  numeric?: boolean;
}) {
  const isActive = active === column;
  return (
    <th
      className={cx("th-sort", numeric && "num")}
      onClick={() => onSort(column)}
      aria-sort={isActive ? (dir === "asc" ? "ascending" : "descending") : undefined}
    >
      {label}
      {isActive ? (dir === "asc" ? " ▲" : " ▼") : ""}
    </th>
  );
}

export function EmptyState({
  title,
  description,
  action,
  image,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  image?: string;
}) {
  return (
    <div className="empty">
      {image && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="empty-art" />
      )}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function LoadingRows({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          <td colSpan={cols} style={{ padding: "10px 12px" }}>
            <div
              style={{
                height: 12,
                borderRadius: 3,
                background: "linear-gradient(90deg,#f1efe8,#f7f6f2,#f1efe8)",
              }}
            />
          </td>
        </tr>
      ))}
    </>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="empty">
      <h3>Could not load this view</h3>
      <p>{message}</p>
      {onRetry && (
        <Button variant="primary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export { Money };
