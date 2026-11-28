"use client";

import { useCallback, useMemo, useState } from "react";
import { Money } from "@/components/currency";
import {
  Banner,
  Button,
  ConfirmDialog,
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
import { formatNumber } from "@/lib/money";

type Supplier = {
  id: number;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  active: boolean;
  purchaseCount: number;
  purchaseTotal: number;
  productCount: number;
};

type SupplierDetail = {
  supplier: Supplier;
  purchases: {
    id: number;
    purchase_reference: string;
    purchase_date: string;
    total_cost: number;
    payment_status: string;
    items: number;
  }[];
  products: { id: number; name: string; sku: string; currentQuantity: number }[];
};

const EMPTY = {
  name: "",
  contactPerson: "",
  phone: "",
  email: "",
  address: "",
  notes: "",
};

export default function SuppliersPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);

  const path = useMemo(
    () => `/api/suppliers${qs({ q, status, page, pageSize: 20 })}`,
    [q, status, page],
  );
  const { data, error, loading, reload } = useApi<ListResponse<Supplier>>(path);

  const meta: Meta = data?.meta ?? { page: 1, pageSize: 20, total: 0, totalPages: 1 };
  const items = data?.items ?? [];

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [archiving, setArchiving] = useState<Supplier | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const detail = useApi<SupplierDetail>(detailId ? `/api/suppliers/${detailId}` : null);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY);
    setFieldErrors({});
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setForm({
      name: s.name,
      contactPerson: s.contactPerson ?? "",
      phone: s.phone ?? "",
      email: s.email ?? "",
      address: s.address ?? "",
      notes: s.notes ?? "",
    });
    setFieldErrors({});
    setFormError(null);
    setFormOpen(true);
  };

  const save = useCallback(async () => {
    setSaving(true);
    setFormError(null);
    setFieldErrors({});
    try {
      if (editing) await apiSend("PUT", `/api/suppliers/${editing.id}`, form);
      else await apiSend("POST", "/api/suppliers", form);
      setFormOpen(false);
      reload();
    } catch (err) {
      if (err instanceof RequestError) {
        setFormError(err.message);
        setFieldErrors(err.fields ?? {});
      } else {
        setFormError("Could not save the supplier.");
      }
    } finally {
      setSaving(false);
    }
  }, [editing, form, reload]);

  const toggleArchive = useCallback(async () => {
    if (!archiving) return;
    setArchiveBusy(true);
    setActionError(null);
    try {
      await apiSend("PATCH", `/api/suppliers/${archiving.id}`, { active: !archiving.active });
      setArchiving(null);
      reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update the supplier.");
      setArchiving(null);
    } finally {
      setArchiveBusy(false);
    }
  }, [archiving, reload]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Suppliers</h1>
          <div className="page-sub">
            The supplier directory. Suppliers are optional on a purchase, but recording them gives you
            per-supplier purchase history and contact details for reordering.
          </div>
        </div>
        <div className="head-actions">
          <Button variant="primary" onClick={openCreate}>
            + New supplier
          </Button>
        </div>
      </div>

      {actionError && (
        <div style={{ marginBottom: 14 }}>
          <Banner kind="error" onClose={() => setActionError(null)}>
            {actionError}
          </Banner>
        </div>
      )}

      <div className="filters">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, contact, phone…" />
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status filter">
          <option value="active">Active only</option>
          <option value="archived">Archived only</option>
          <option value="all">Active and archived</option>
        </Select>
        <div className="spacer" />
        <span className="tiny muted">{loading ? "Loading…" : `${formatNumber(meta.total)} suppliers`}</span>
      </div>

      <div className="panel">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : items.length === 0 && !loading ? (
          <EmptyState
            title={q ? "No suppliers match this search" : "No suppliers yet"}
            description="Add the businesses you buy from so purchases can be linked to a supplier and reordering becomes easier."
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Button variant="primary" onClick={openCreate}>
                  + New supplier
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
                    <th>Supplier</th>
                    <th>Contact person</th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th className="num">Products</th>
                    <th className="num">Purchases</th>
                    <th className="num">Total purchased</th>
                    <th>Status</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <LoadingRows rows={8} cols={9} />
                  ) : (
                    items.map((s) => (
                      <tr key={s.id} className="is-clickable" onClick={() => setDetailId(s.id)}>
                        <td>
                          <div className="cell-primary">{s.name}</div>
                          <div className="cell-sub">{s.address || "No address"}</div>
                        </td>
                        <td className="small">{s.contactPerson ?? "—"}</td>
                        <td className="mono small">{s.phone ?? "—"}</td>
                        <td className="small">{s.email ?? "—"}</td>
                        <td className="num">{formatNumber(s.productCount)}</td>
                        <td className="num">{formatNumber(s.purchaseCount)}</td>
                        <td className="num" style={{ fontWeight: 600 }}>
                          <Money paisa={s.purchaseTotal} />
                        </td>
                        <td>
                          <span className={`pill ${s.active ? "pill-in" : "pill-neutral"}`}>
                            {s.active ? "Active" : "Archived"}
                          </span>
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions">
                            <Button size="sm" onClick={() => openEdit(s)}>
                              Edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setArchiving(s)}>
                              {s.active ? "Archive" : "Restore"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onChange={setPage} label="suppliers" />
          </>
        )}
      </div>

      {formOpen && (
        <Dialog
          title={editing ? "Edit supplier" : "New supplier"}
          onClose={() => setFormOpen(false)}
          footer={
            <>
              <Button onClick={() => setFormOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button variant="primary" onClick={save} loading={saving}>
                {editing ? "Save changes" : "Create supplier"}
              </Button>
            </>
          }
        >
          <div className="stack">
            {formError && <Banner kind="error">{formError}</Banner>}
            <div className="form-grid">
              <Field label="Business name" required error={fieldErrors.name} className="span-2">
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  invalid={Boolean(fieldErrors.name)}
                  autoFocus
                  placeholder="e.g. Shrestha Distributors"
                />
              </Field>
              <Field label="Contact person" error={fieldErrors.contactPerson}>
                <Input
                  value={form.contactPerson}
                  onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                />
              </Field>
              <Field label="Phone" error={fieldErrors.phone}>
                <Input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+977-98…"
                  invalid={Boolean(fieldErrors.phone)}
                />
              </Field>
              <Field label="Email" error={fieldErrors.email}>
                <Input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  invalid={Boolean(fieldErrors.email)}
                />
              </Field>
              <Field label="Address" error={fieldErrors.address}>
                <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </Field>
              <Field label="Notes" className="span-2" error={fieldErrors.notes}>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Credit terms, delivery days, minimum order…"
                />
              </Field>
            </div>
          </div>
        </Dialog>
      )}

      {detailId !== null && detail.data && (
        <Dialog
          title={detail.data.supplier.name}
          subtitle={
            detail.data.supplier.contactPerson
              ? `Contact: ${detail.data.supplier.contactPerson}`
              : "Supplier profile"
          }
          onClose={() => setDetailId(null)}
          wide
          footer={
            <>
              <Button onClick={() => setDetailId(null)}>Close</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const s = detail.data!.supplier;
                  setDetailId(null);
                  openEdit(s);
                }}
              >
                Edit supplier
              </Button>
            </>
          }
        >
          <div className="stack">
            <dl className="kv">
              <dt>Phone</dt>
              <dd className="mono">{detail.data.supplier.phone ?? "—"}</dd>
              <dt>Email</dt>
              <dd>{detail.data.supplier.email ?? "—"}</dd>
              <dt>Address</dt>
              <dd>{detail.data.supplier.address ?? "—"}</dd>
              <dt>Notes</dt>
              <dd>{detail.data.supplier.notes || "—"}</dd>
              <dt>Status</dt>
              <dd>{detail.data.supplier.active ? "Active" : "Archived"}</dd>
            </dl>

            <div>
              <div className="section-title" style={{ marginBottom: 8 }}>
                Purchase history ({formatNumber(detail.data.purchases.length)} shown)
              </div>
              <div className="table-wrap" style={{ border: "1px solid var(--color-line)" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Reference</th>
                      <th className="num">Lines</th>
                      <th className="num">Total</th>
                      <th>Payment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.purchases.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="small muted" style={{ textAlign: "center", padding: 18 }}>
                          No purchases recorded from this supplier yet.
                        </td>
                      </tr>
                    ) : (
                      detail.data.purchases.map((p) => (
                        <tr key={p.id}>
                          <td>{p.purchase_date}</td>
                          <td className="mono">{p.purchase_reference}</td>
                          <td className="num">{formatNumber(p.items)}</td>
                          <td className="num">
                            <Money paisa={p.total_cost} />
                          </td>
                          <td className="small">{p.payment_status}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="section-title" style={{ marginBottom: 8 }}>
                Products supplied ({formatNumber(detail.data.products.length)})
              </div>
              <div className="table-wrap" style={{ border: "1px solid var(--color-line)" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th className="num">Current stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.products.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="small muted" style={{ textAlign: "center", padding: 18 }}>
                          No products are linked to this supplier.
                        </td>
                      </tr>
                    ) : (
                      detail.data.products.map((p) => (
                        <tr key={p.id}>
                          <td>{p.name}</td>
                          <td className="mono">{p.sku}</td>
                          <td className="num">{formatNumber(p.currentQuantity)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </Dialog>
      )}

      <ConfirmDialog
        open={Boolean(archiving)}
        title={archiving?.active ? "Archive supplier" : "Restore supplier"}
        danger={Boolean(archiving?.active)}
        busy={archiveBusy}
        confirmLabel={archiving?.active ? "Archive" : "Restore"}
        message={
          archiving?.active ? (
            <>
              Archive <strong>{archiving.name}</strong>? It will no longer be offered on new
              purchases. Existing purchase history is kept.
            </>
          ) : (
            <>
              Restore <strong>{archiving?.name}</strong> so it can be used on new purchases?
            </>
          )
        }
        onConfirm={toggleArchive}
        onCancel={() => setArchiving(null)}
      />
    </div>
  );
}
