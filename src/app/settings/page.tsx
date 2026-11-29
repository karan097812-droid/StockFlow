"use client";

import { useCallback, useState } from "react";
import {
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  ErrorState,
  Field,
  Input,
  LoadingRows,
  Textarea,
} from "@/components/ui";
import { Money } from "@/components/currency";
import { RequestError, apiSend } from "@/lib/client";
import { useApi } from "@/lib/useApi";
import { formatNumber } from "@/lib/money";

type Settings = Record<string, string>;
type Category = { id: number; name: string; description: string | null; productCount: number; inventoryValue: number };

export default function SettingsPage() {
  const settings = useApi<Settings>("/api/settings");
  const categories = useApi<{ items: Category[] }>("/api/categories");

  const [form, setForm] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const values = form ?? settings.data ?? null;

  const save = useCallback(async () => {
    if (!values) return;
    setSaving(true);
    setErrors({});
    setFormError(null);
    setSaved(false);
    try {
      const updated = await apiSend<Settings>("PUT", "/api/settings", {
        shop_name: values.shop_name,
        currency_symbol: values.currency_symbol ?? values.currency,
        address: values.address,
        phone: values.phone,
      });
      settings.reload();
      setForm(updated);
      setSaved(true);
    } catch (err) {
      if (err instanceof RequestError) {
        setFormError(err.message);
        setErrors(err.fields ?? {});
      } else {
        setFormError("Could not save settings.");
      }
    } finally {
      setSaving(false);
    }
  }, [values, settings]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <div className="page-sub">
            Shop details, categories and the optional demo dataset. All data stays in the local
            database — nothing is sent anywhere.
          </div>
        </div>
      </div>

      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <span className="section-title">Shop details</span>
            {saved && <span className="tiny" style={{ color: "#2c6f4d" }}>Saved</span>}
          </div>
          <div className="panel-body">
            {settings.error ? (
              <ErrorState message={settings.error} onRetry={settings.reload} />
            ) : !values ? (
              <div className="small muted">Loading settings…</div>
            ) : (
              <div className="stack">
                {formError && <Banner kind="error">{formError}</Banner>}
                <div className="form-grid">
                  <Field label="Shop name" required error={errors.shop_name}>
                    <Input
                      value={values.shop_name ?? ""}
                      onChange={(e) => setForm({ ...values, shop_name: e.target.value })}
                      invalid={Boolean(errors.shop_name)}
                    />
                  </Field>
                  <Field
                    label="Currency symbol"
                    required
                    error={errors.currency}
                    hint="Used across the app, e.g. Rs."
                  >
                    <Input
                      value={values.currency_symbol ?? values.currency ?? ""}
                      onChange={(e) => setForm({ ...values, currency_symbol: e.target.value })}
                      invalid={Boolean(errors.currency)}
                      style={{ maxWidth: 140 }}
                    />
                  </Field>
                  <Field label="Address" error={errors.address}>
                    <Input
                      value={values.address ?? ""}
                      onChange={(e) => setForm({ ...values, address: e.target.value })}
                    />
                  </Field>
                  <Field label="Phone" error={errors.phone}>
                    <Input
                      value={values.phone ?? ""}
                      onChange={(e) => setForm({ ...values, phone: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="row" style={{ justifyContent: "flex-end" }}>
                  <Button
                    variant="primary"
                    onClick={save}
                    loading={saving}
                    disabled={!form}
                  >
                    Save settings
                  </Button>
                </div>
              </div>
            )}
          </div>
        </section>

        <CategoriesPanel
          categories={categories.data?.items ?? []}
          loading={categories.loading}
          error={categories.error}
          onChanged={categories.reload}
        />

        <DemoPanel onChanged={() => { settings.reload(); categories.reload(); }} />
      </div>
    </div>
  );
}

function CategoriesPanel({
  categories,
  loading,
  error,
  onChanged,
}: {
  categories: Category[];
  loading: boolean;
  error: string | null;
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState<Category | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  async function addCategory() {
    setBusy(true);
    setMessage(null);
    try {
      await apiSend("POST", "/api/categories", { name, description });
      setName("");
      setDescription("");
      setMessage({ kind: "ok", text: `Category “${name.trim()}” created.` });
      onChanged();
    } catch (err) {
      setMessage({
        kind: "error",
        text: err instanceof RequestError ? err.message : "Could not create the category.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveCategory() {
    if (!editing) return;
    setBusy(true);
    setMessage(null);
    try {
      await apiSend("PUT", `/api/categories/${editing.id}`, {
        name: editName,
        description: editDescription,
      });
      setEditing(null);
      setMessage({ kind: "ok", text: "Category updated." });
      onChanged();
    } catch (err) {
      setMessage({
        kind: "error",
        text: err instanceof RequestError ? err.message : "Could not update the category.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function removeCategory() {
    if (!deleting) return;
    setDeleteBusy(true);
    setMessage(null);
    try {
      await apiSend("DELETE", `/api/categories/${deleting.id}`);
      setDeleting(null);
      setMessage({ kind: "ok", text: "Category deleted. Its products are now uncategorised." });
      onChanged();
    } catch (err) {
      setMessage({
        kind: "error",
        text: err instanceof RequestError ? err.message : "Could not delete the category.",
      });
      setDeleting(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="section-title">Categories</span>
        <span className="tiny muted">{formatNumber(categories.length)} total</span>
      </div>
      <div className="panel-body stack">
        {message && (
          <Banner kind={message.kind === "ok" ? "ok" : "error"} onClose={() => setMessage(null)}>
            {message.text}
          </Banner>
        )}
        {error && <Banner kind="error">{error}</Banner>}

        <div className="form-grid-3" style={{ alignItems: "end" }}>
          <Field label="New category name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Stationery" />
          </Field>
          <Field label="Description">
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional"
            />
          </Field>
          <div>
            <Button variant="primary" onClick={addCategory} loading={busy} disabled={!name.trim()}>
              Add category
            </Button>
          </div>
        </div>

        <div className="table-wrap" style={{ border: "1px solid var(--color-line)" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Description</th>
                <th className="num">Products</th>
                <th className="num">Stock value</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <LoadingRows rows={4} cols={5} />
              ) : categories.length === 0 ? (
                <tr>
                  <td colSpan={5} className="small muted" style={{ textAlign: "center", padding: 20 }}>
                    No categories yet — add one above.
                  </td>
                </tr>
              ) : (
                categories.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-primary">{c.name}</td>
                    <td className="small muted">{c.description || "—"}</td>
                    <td className="num">{formatNumber(c.productCount)}</td>
                    <td className="num">
                      <Money paisa={c.inventoryValue} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <Button
                          size="sm"
                          onClick={() => {
                            setEditing(c);
                            setEditName(c.name);
                            setEditDescription(c.description ?? "");
                          }}
                        >
                          Rename
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(c)}>
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <Dialog
          title="Edit category"
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button onClick={() => setEditing(null)} disabled={busy}>
                Cancel
              </Button>
              <Button variant="primary" onClick={saveCategory} loading={busy}>
                Save
              </Button>
            </>
          }
        >
          <div className="stack">
            <Field label="Category name" required>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} autoFocus />
            </Field>
            <Field label="Description">
              <Textarea
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                rows={3}
              />
            </Field>
          </div>
        </Dialog>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete category"
        danger
        busy={deleteBusy}
        confirmLabel="Delete"
        message={
          <>
            Delete <strong>{deleting?.name}</strong>? Products in this category will not be deleted —
            they simply become uncategorised.
          </>
        }
        onConfirm={removeCategory}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}

function DemoPanel({ onChanged }: { onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmSeed, setConfirmSeed] = useState(false);

  async function seed() {
    setBusy(true);
    setMessage(null);
    try {
      await apiSend("POST", "/api/demo");
      setMessage({
        kind: "ok",
        text: "Demo data created: categories, suppliers, products, purchases, sales and adjustments with realistic dates.",
      });
      onChanged();
    } catch (err) {
      setMessage({
        kind: "error",
        text: err instanceof RequestError ? err.message : "Could not create demo data.",
      });
    } finally {
      setBusy(false);
      setConfirmSeed(false);
    }
  }

  async function reset() {
    setBusy(true);
    setMessage(null);
    try {
      await apiSend("DELETE", "/api/demo");
      setMessage({ kind: "ok", text: "Demo data removed. Your own records are never touched." });
      onChanged();
    } catch (err) {
      setMessage({
        kind: "error",
        text: err instanceof RequestError ? err.message : "Could not reset demo data.",
      });
    } finally {
      setBusy(false);
      setConfirmReset(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="section-title">Demo data</span>
        <span className="tiny muted">Optional · never loaded automatically</span>
      </div>
      <div className="panel-body stack">
        {message && (
          <Banner kind={message.kind === "ok" ? "ok" : "error"} onClose={() => setMessage(null)}>
            {message.text}
          </Banner>
        )}
        <div className="small muted" style={{ maxWidth: "72ch" }}>
          Demo mode inserts a clearly labelled sample dataset so the dashboard charts, reports and
          workflows can be evaluated without real business records. It only runs when the product
          table is empty, so it can never overwrite your data. Resetting removes only demo records,
          and only when this database was created by demo mode.
        </div>
        <div className="row">
          <Button variant="primary" onClick={() => setConfirmSeed(true)} loading={busy}>
            Load demo data
          </Button>
          <Button variant="danger" onClick={() => setConfirmReset(true)} disabled={busy}>
            Reset demo data
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmSeed}
        title="Load demo data"
        confirmLabel="Create demo data"
        busy={busy}
        message="This inserts sample categories, suppliers, products, purchases, sales and stock movements into the current database. It is refused if any product already exists."
        onConfirm={seed}
        onCancel={() => setConfirmSeed(false)}
      />

      <ConfirmDialog
        open={confirmReset}
        title="Reset demo data"
        danger
        confirmLabel="Delete demo data"
        busy={busy}
        message="This deletes the demo dataset. If you created your own products they are kept safe — the reset only runs on databases created by demo mode."
        onConfirm={reset}
        onCancel={() => setConfirmReset(false)}
      />
    </section>
  );
}
