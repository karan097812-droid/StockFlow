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
  MovementTag,
  Pagination,
  SearchBox,
  Select,
  SortTh,
  StockPill,
  Textarea,
  cx,
} from "@/components/ui";
import { qs, RequestError, type ListResponse, type Meta } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { amountToInput, formatNumber } from "@/lib/money";
import { UNITS } from "@/lib/validation";

type Product = {
  id: number;
  sku: string;
  name: string;
  barcode: string | null;
  unit: string;
  description: string | null;
  purchaseCost: number;
  sellingPrice: number;
  currentQuantity: number;
  averageCost: number;
  minimumStock: number;
  active: boolean;
  categoryId: number | null;
  supplierId: number | null;
  categoryName: string;
  supplierName: string | null;
  inventoryValue: number;
  status: "in" | "low" | "out";
  createdAt: string;
  updatedAt: string;
};

type Category = { id: number; name: string; productCount: number };
type Supplier = { id: number; name: string; active: boolean };

type Detail = {
  product: Product;
  movements: {
    id: number;
    movementType: string;
    quantityChange: number;
    quantityBefore: number;
    quantityAfter: number;
    reference: string | null;
    notes: string | null;
    createdAt: string;
  }[];
};

const EMPTY_FORM = {
  name: "",
  sku: "",
  barcode: "",
  unit: "pieces",
  description: "",
  purchaseCost: "",
  sellingPrice: "",
  minimumStock: "0",
  openingQuantity: "",
  categoryId: "",
  supplierId: "",
};

export default function ProductsPage() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("active");
  const [stock, setStock] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sort, setSort] = useState("name");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

  const path = useMemo(
    () =>
      `/api/products${qs({
        q,
        status,
        stock,
        categoryId,
        sort,
        dir,
        page,
        pageSize: 20,
      })}`,
    [q, status, stock, categoryId, sort, dir, page],
  );

  const { data, error, loading, reload } = useApi<ListResponse<Product>>(path);
  const categories = useApi<{ items: Category[] }>("/api/categories");
  const suppliers = useApi<{ items: Supplier[] }>("/api/suppliers?pageSize=100&status=active");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const [detailId, setDetailId] = useState<number | null>(null);
  const [archiving, setArchiving] = useState<Product | null>(null);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (product: Product) => {
    setEditing(product);
    setForm({
      name: product.name,
      sku: product.sku,
      barcode: product.barcode ?? "",
      unit: product.unit,
      description: product.description ?? "",
      purchaseCost: amountToInput(product.purchaseCost),
      sellingPrice: amountToInput(product.sellingPrice),
      minimumStock: String(product.minimumStock),
      openingQuantity: "",
      categoryId: product.categoryId ? String(product.categoryId) : "",
      supplierId: product.supplierId ? String(product.supplierId) : "",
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
      const payload: Record<string, unknown> = {
        name: form.name,
        sku: form.sku,
        barcode: form.barcode,
        unit: form.unit,
        description: form.description,
        purchaseCost: form.purchaseCost,
        sellingPrice: form.sellingPrice,
        minimumStock: form.minimumStock,
        categoryId: form.categoryId || null,
        supplierId: form.supplierId || null,
      };
      if (!editing) payload.openingQuantity = form.openingQuantity || "0";

      if (editing) {
        await import("@/lib/client").then((m) => m.apiSend("PUT", `/api/products/${editing.id}`, payload));
      } else {
        await import("@/lib/client").then((m) => m.apiSend("POST", "/api/products", payload));
      }
      setFormOpen(false);
      reload();
      categories.reload();
    } catch (err) {
      if (err instanceof RequestError) {
        setFormError(err.message);
        setFieldErrors(err.fields ?? {});
      } else {
        setFormError("Could not save the product.");
      }
    } finally {
      setSaving(false);
    }
  }, [editing, form, reload, categories]);

  const toggleArchive = useCallback(async () => {
    if (!archiving) return;
    setArchiveBusy(true);
    setActionError(null);
    try {
      const { apiSend } = await import("@/lib/client");
      await apiSend("PATCH", `/api/products/${archiving.id}`, { active: !archiving.active });
      setArchiving(null);
      reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not update the product.");
      setArchiving(null);
    } finally {
      setArchiveBusy(false);
    }
  }, [archiving, reload]);

  const onSort = (column: string) => {
    if (sort === column) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(column);
      setDir(column === "name" ? "asc" : "desc");
    }
    setPage(1);
  };

  const meta: Meta = data?.meta ?? { page: 1, pageSize: 20, total: 0, totalPages: 1 };
  const items = data?.items ?? [];
  const detail = useApi<Detail>(detailId ? `/api/products/${detailId}` : null);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Products</h1>
          <div className="page-sub">
            The catalogue: pricing, minimum stock levels and current quantities. Stock changes only
            through purchases, sales and adjustments.
          </div>
        </div>
        <div className="head-actions">
          <Button variant="primary" onClick={openCreate}>
            + New product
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
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, SKU, barcode…" />
        <Select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }} aria-label="Category filter">
          <option value="">All categories</option>
          {(categories.data?.items ?? []).map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select value={stock} onChange={(e) => { setStock(e.target.value); setPage(1); }} aria-label="Stock status filter">
          <option value="">Any stock status</option>
          <option value="in">In stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Active status filter">
          <option value="active">Active only</option>
          <option value="archived">Archived only</option>
          <option value="all">Active and archived</option>
        </Select>
        <div className="spacer" />
        <span className="tiny muted">
          {loading ? "Loading…" : `${formatNumber(meta.total)} products`}
        </span>
      </div>

      <div className="panel">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : items.length === 0 && !loading ? (
          <EmptyState
            image="/images/empty-ledger.jpg"
            title={q || stock || categoryId ? "No products match these filters" : "No products yet"}
            description={
              q || stock || categoryId
                ? "Try clearing the search box or choosing a different category or stock status."
                : "Create your first product with its SKU, pricing and minimum stock level. Opening stock can be recorded at creation."
            }
            action={
              <div className="row" style={{ justifyContent: "center" }}>
                <Button variant="primary" onClick={openCreate}>
                  + New product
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
                    <SortTh label="Product" column="name" active={sort} dir={dir} onSort={(c) => { onSort(c); }} />
                    <SortTh label="SKU" column="sku" active={sort} dir={dir} onSort={onSort} />
                    <SortTh label="Category" column="category" active={sort} dir={dir} onSort={onSort} />
                    <SortTh label="Stock" column="stock" active={sort} dir={dir} onSort={onSort} numeric />
                    <th>Status</th>
                    <SortTh label="Avg cost" column="cost" active={sort} dir={dir} onSort={onSort} numeric />
                    <SortTh label="Price" column="price" active={sort} dir={dir} onSort={onSort} numeric />
                    <th className="num">Value</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <LoadingRows rows={8} cols={9} />
                  ) : (
                    items.map((p) => (
                      <tr key={p.id} className="is-clickable" onClick={() => setDetailId(p.id)}>
                        <td>
                          <div className="cell-primary">{p.name}</div>
                          <div className="cell-sub">
                            {p.supplierName ? p.supplierName : "No supplier"}
                            {!p.active && <span className="tag" style={{ marginLeft: 6 }}>Archived</span>}
                          </div>
                        </td>
                        <td className="mono">{p.sku}</td>
                        <td className="small">{p.categoryName}</td>
                        <td className="num">
                          <span style={{ fontWeight: 600 }}>{formatNumber(p.currentQuantity)}</span>{" "}
                          <span className="cell-sub">{p.unit}</span>
                        </td>
                        <td>
                          <StockPill status={p.status} />
                        </td>
                        <td className="num">
                          <Money paisa={p.averageCost} />
                        </td>
                        <td className="num">
                          <Money paisa={p.sellingPrice} />
                        </td>
                        <td className="num">
                          <Money paisa={p.inventoryValue} />
                        </td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions">
                            <Button size="sm" onClick={() => openEdit(p)}>
                              Edit
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setArchiving(p)}>
                              {p.active ? "Archive" : "Restore"}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination meta={meta} onChange={setPage} label="products" />
          </>
        )}
      </div>

      {formOpen && (
        <Dialog
          title={editing ? "Edit product" : "New product"}
          subtitle={editing ? `Editing ${editing.sku}` : "SKU must be unique across the catalogue"}
          onClose={() => setFormOpen(false)}
          wide
          footer={
            <>
              <Button onClick={() => setFormOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button variant="primary" onClick={save} loading={saving}>
                {editing ? "Save changes" : "Create product"}
              </Button>
            </>
          }
        >
          <div className="stack">
            {formError && <Banner kind="error">{formError}</Banner>}
            <div className="form-grid">
              <Field label="Product name" required error={fieldErrors.name}>
                <Input
                  value={form.name}
                  invalid={Boolean(fieldErrors.name)}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Ball Pen (Blue) — 10 pack"
                  autoFocus
                />
              </Field>
              <Field label="SKU" required error={fieldErrors.sku} hint="Used on reports and searches">
                <Input
                  value={form.sku}
                  invalid={Boolean(fieldErrors.sku)}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  placeholder="STN-001"
                  className="mono"
                />
              </Field>
              <Field label="Category" error={fieldErrors.categoryId}>
                <Select
                  value={form.categoryId}
                  onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                >
                  <option value="">Uncategorised</option>
                  {(categories.data?.items ?? []).map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Unit of measurement" required error={fieldErrors.unit}>
                <Select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u[0].toUpperCase() + u.slice(1)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Barcode" error={fieldErrors.barcode}>
                <Input
                  value={form.barcode}
                  invalid={Boolean(fieldErrors.barcode)}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  placeholder="Optional"
                />
              </Field>
              <Field label="Preferred supplier" error={fieldErrors.supplierId}>
                <Select
                  value={form.supplierId}
                  onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                >
                  <option value="">No supplier</option>
                  {(suppliers.data?.items ?? []).map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Purchase cost (Rs.)" error={fieldErrors.purchaseCost}>
                <Input
                  value={form.purchaseCost}
                  invalid={Boolean(fieldErrors.purchaseCost)}
                  onChange={(e) => setForm({ ...form, purchaseCost: e.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Field label="Selling price (Rs.)" required error={fieldErrors.sellingPrice}>
                <Input
                  value={form.sellingPrice}
                  invalid={Boolean(fieldErrors.sellingPrice)}
                  onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
                  inputMode="decimal"
                  placeholder="0.00"
                />
              </Field>
              <Field
                label="Minimum stock"
                error={fieldErrors.minimumStock}
                hint="At or below this level the product shows as low stock"
              >
                <Input
                  value={form.minimumStock}
                  invalid={Boolean(fieldErrors.minimumStock)}
                  onChange={(e) => setForm({ ...form, minimumStock: e.target.value })}
                  inputMode="numeric"
                />
              </Field>
              {!editing && (
                <Field
                  label="Opening quantity"
                  error={fieldErrors.openingQuantity}
                  hint="Recorded as an opening stock correction"
                >
                  <Input
                    value={form.openingQuantity}
                    onChange={(e) => setForm({ ...form, openingQuantity: e.target.value })}
                    inputMode="numeric"
                    placeholder="0"
                  />
                </Field>
              )}
              <Field label="Description" className="span-2" error={fieldErrors.description}>
                <Textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Optional notes about the product"
                />
              </Field>
            </div>
          </div>
        </Dialog>
      )}

      {detailId !== null && detail.data && (
        <Dialog
          title={detail.data.product.name}
          subtitle={`${detail.data.product.sku} · created ${new Date(detail.data.product.createdAt).toLocaleDateString("en-GB")}`}
          onClose={() => setDetailId(null)}
          wide
          footer={
            <>
              <Button onClick={() => setDetailId(null)}>Close</Button>
              <Button
                variant="primary"
                onClick={() => {
                  const p = detail.data!.product;
                  setDetailId(null);
                  openEdit(p);
                }}
              >
                Edit product
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="strip">
              <div className="strip-cell">
                <div className="strip-label">Current stock</div>
                <div className="strip-value">{formatNumber(detail.data.product.currentQuantity)}</div>
                <div className="strip-note">{detail.data.product.unit}</div>
              </div>
              <div className="strip-cell">
                <div className="strip-label">Average cost</div>
                <div className="strip-value">
                  <Money paisa={detail.data.product.averageCost} />
                </div>
                <div className="strip-note">Weighted average</div>
              </div>
              <div className="strip-cell">
                <div className="strip-label">Selling price</div>
                <div className="strip-value">
                  <Money paisa={detail.data.product.sellingPrice} />
                </div>
                <div className="strip-note">Last purchase cost recorded</div>
              </div>
              <div className="strip-cell">
                <div className="strip-label">Stock value</div>
                <div className="strip-value">
                  <Money paisa={detail.data.product.inventoryValue} />
                </div>
                <div className="strip-note">
                  Minimum {formatNumber(detail.data.product.minimumStock)}
                </div>
              </div>
            </div>

            <dl className="kv">
              <dt>Status</dt>
              <dd>
                <StockPill status={detail.data.product.status} />
              </dd>
              <dt>Category</dt>
              <dd>{detail.data.product.categoryName}</dd>
              <dt>Supplier</dt>
              <dd>{detail.data.product.supplierName ?? "—"}</dd>
              <dt>Barcode</dt>
              <dd className="mono">{detail.data.product.barcode ?? "—"}</dd>
              <dt>Description</dt>
              <dd>{detail.data.product.description || "—"}</dd>
              <dt>Last updated</dt>
              <dd>{new Date(detail.data.product.updatedAt).toLocaleString("en-GB")}</dd>
            </dl>

            <div>
              <div className="section-title" style={{ marginBottom: 8 }}>
                Recent movements
              </div>
              <div className="table-wrap" style={{ border: "1px solid var(--color-line)" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Type</th>
                      <th className="num">Change</th>
                      <th className="num">After</th>
                      <th>Reference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.movements.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="small muted" style={{ textAlign: "center", padding: 18 }}>
                          No movements recorded yet.
                        </td>
                      </tr>
                    ) : (
                      detail.data.movements.map((m) => (
                        <tr key={m.id}>
                          <td className="small">{new Date(m.createdAt).toLocaleString("en-GB")}</td>
                          <td>
                            <MovementTag type={m.movementType} />
                          </td>
                          <td className={cx("num", m.quantityChange > 0 ? "text-ok" : "text-danger")} style={{ fontWeight: 600 }}>
                            {m.quantityChange > 0 ? "+" : ""}
                            {formatNumber(m.quantityChange)}
                          </td>
                          <td className="num">{formatNumber(m.quantityAfter)}</td>
                          <td className="small">{m.reference ?? "—"}</td>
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
        title={archiving?.active ? "Archive product" : "Restore product"}
        danger={Boolean(archiving?.active)}
        busy={archiveBusy}
        confirmLabel={archiving?.active ? "Archive" : "Restore"}
        message={
          archiving?.active ? (
            <>
              Archive <strong>{archiving.name}</strong>? It will be hidden from new purchases and
              sales. Its history and stock records are kept.
            </>
          ) : (
            <>
              Restore <strong>{archiving?.name}</strong> so it can be purchased and sold again?
            </>
          )
        }
        onConfirm={toggleArchive}
        onCancel={() => setArchiving(null)}
      />
    </div>
  );
}
