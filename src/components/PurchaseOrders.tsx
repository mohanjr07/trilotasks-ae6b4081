// ─────────────────────────────────────────────────────────────────────────────
//  Sales Orders and Purchase Orders, per project (several of each).
//   • Sales Order (SO)    — the customer's order for the project. Not linked to
//                           payments; shown against the project's total spend.
//   • Purchase Order (PO) — our order on a supplier. Payments are linked to it;
//                           value vs paid, balance and a graph over time.
//  (Both live in the purchase_orders table: kind = 'customer' → SO, 'vendor' → PO.)
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { FileText, Plus, Loader2, Upload, X, Pencil, ExternalLink, ClipboardList, Camera, ImageIcon, Trash2 } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { openFileLink } from "@/lib/nativeFiles";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import POInvoices from "@/components/POInvoices";
import PaymentPOSplitDialog from "@/components/PaymentPOSplitDialog";
import { useAuth } from "@/contexts/AuthContext";
import { Split } from "lucide-react";
import { POSharesEditor, POSplitView, saveAllocations, usePOAllocations, validateAllocations, type AllocDraft } from "@/components/POShares";
import { FilePickButtons, PickedFile } from "@/components/FilePick";
export { FilePickButtons, PickedFile };

const sb = supabase as any;
const BUCKET = "po-documents";

export type OrderKind = "customer" | "vendor";
export type PO = {
  id: string; project_id: string; kind: OrderKind; po_number: string; party: string | null;
  po_date: string | null; value: number | null; taxable_value?: number | null; notes: string | null; doc_path: string | null; doc_name: string | null;
  status: "open" | "closed"; created_at: string;
  deducted?: number;   // total of its "other deductions" (discounts …) — added by usePurchaseOrders
};
export type PODeduction = { id: string; po_id: string; amount: number; comment: string; created_by: string | null; created_at: string };
/** The payment fields these views need. */
export type POPayment = {
  id: string; po_id?: string | null; project_id: string | null; amount: number; status: string; purpose: string;
  created_at: string; paid_at: string | null; requester_id: string; bill_path?: string | null; po_whole?: boolean | null;
};

export const KIND_LABEL: Record<OrderKind, string> = { customer: "Sales Order", vendor: "Purchase Order" };
export const KIND_SHORT: Record<OrderKind, string> = { customer: "SO", vendor: "PO" };
const PARTY: Record<OrderKind, string> = { customer: "Customer", vendor: "Vendor" };
const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const isPending = (s: string) => s === "pending" || s === "pending_verification";
const sumOf = (l: POPayment[]) => l.reduce((s, r) => s + Number(r.amount || 0), 0);

/** Every SO / PO the user may see (admins, Hari, Anu). Empty list for others or before the SQL is run. */
export function usePurchaseOrders(enabled = true) {
  return useQuery({
    queryKey: ["purchase-orders"],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const [{ data, error }, ded] = await Promise.all([
        sb.from("purchase_orders").select("*").order("po_date", { ascending: false, nullsFirst: false }),
        sb.from("po_deductions").select("po_id, amount"),          // TRILO_po_deductions.sql (ignored if not run yet)
      ]);
      if (error) return [] as PO[];
      const byPO: Record<string, number> = {};
      for (const d of (ded.data ?? []) as Array<{ po_id: string; amount: number }>) byPO[d.po_id] = (byPO[d.po_id] ?? 0) + Number(d.amount || 0);
      return ((data ?? []) as PO[]).map((p) => ({ ...p, deducted: byPO[p.id] ?? 0 }));
    },
  });
}

/** PO: payments linked to it. SO: the whole project's spend (SOs are not linked to payments). */
export function poTotals(po: PO, rows: POPayment[]) {
  const mine = po.kind === "vendor" ? rows.filter((r) => r.po_id === po.id) : rows.filter((r) => r.project_id === po.project_id);
  const approved = mine.filter((r) => r.status === "approved");
  const spent = sumOf(approved);
  const value = Number(po.value || 0);
  const deducted = po.kind === "vendor" ? Number(po.deducted || 0) : 0;   // discounts etc. close the gap without a payment
  const balance = value - spent - deducted;
  return {
    deducted,
    /** fully paid / tallied (with deductions) */
    tallied: po.kind === "vendor" && value > 0 && Math.abs(balance) <= 1,
    count: mine.length,
    spent,
    paid: sumOf(approved.filter((r) => r.paid_at)),
    toPay: sumOf(approved.filter((r) => !r.paid_at)),
    pending: sumOf(mine.filter((r) => isPending(r.status))),
    value,
    balance,
    pct: value > 0 ? Math.round(((spent + deducted) / value) * 100) : 0,
  };
}

export async function openPODoc(po: Pick<PO, "doc_path">) {
  if (!po.doc_path) return;
  try {
    await openFileLink(async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(po.doc_path!, 300);
      if (error) throw error;
      return data.signedUrl;
    });
  } catch (e: any) {
    toast.error("Could not open the document: " + (e?.message ?? ""));
  }
}

// ── form ─────────────────────────────────────────────────────────────────────
/** Sort key for an order number: financial year, then the running number.
 *  "Trilo/Airroll/094/26-27" → year 26, number 94 · "SO MAPL/26-27/368" → 26, 368. */
function orderKey(n: string): [number, number, string] {
  const s = (n ?? "").trim();
  const fy = s.match(/(?:\d{2})?(\d{2})\s*-\s*(\d{2})(?!.*\d{2}\s*-\s*\d{2})/);   // "26-27" or "2026-27" (the last one)
  const year = fy ? Number(fy[1]) : 0;
  const rest = fy ? s.replace(fy[0], " ") : s;
  const nums = rest.match(/\d+/g) ?? [];
  const serial = nums.length ? Number(nums[nums.length - 1]) : 0;
  return [year, serial, s.toLowerCase()];
}
/** POs / SOs in ascending order of their number (oldest first). */
export function sortOrders<T extends Pick<PO, "po_number" | "po_date">>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const [ya, sa, ta] = orderKey(a.po_number), [yb, sb, tb] = orderKey(b.po_number);
    return ya - yb || sa - sb || String(a.po_date ?? "").localeCompare(String(b.po_date ?? "")) || ta.localeCompare(tb, undefined, { numeric: true });
  });
}

/** Delete an order's uploaded document (the file and the link to it). */
export async function deletePODoc(po: Pick<PO, "id" | "doc_path">) {
  if (!po.doc_path) return;
  const { data, error } = await sb.from("purchase_orders").update({ doc_path: null, doc_name: null }).eq("id", po.id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("You don't have permission to change this order");
  await supabase.storage.from(BUCKET).remove([po.doc_path]).catch(() => {});
}

/** Delete a whole SO / PO. Its payments stay (just unlinked); its splits, shares and invoices go. */
export async function deletePO(po: Pick<PO, "id">) {
  const { data, error } = await sb.rpc("delete_purchase_order", { p_id: po.id });
  if (error) throw new Error(/delete_purchase_order|schema cache|function/i.test(error.message ?? "") && /exist|find|cache/i.test(error.message ?? "") ? "Run TRILO_delete_po.sql in Supabase first" : error.message);
  const files = ((data ?? []) as string[]).filter(Boolean);
  if (files.length) await supabase.storage.from(BUCKET).remove(files).catch(() => {});
}

export type PODraft = { kind: OrderKind; po_number: string; party: string; po_date: string; value: string; taxable: string; notes: string; file: File | null };
export const emptyPODraft = (kind: OrderKind = "customer"): PODraft =>
  ({ kind, po_number: "", party: "", po_date: format(new Date(), "yyyy-MM-dd"), value: "", taxable: "", notes: "", file: null });

export function PODraftFields({ value, onChange, existingDoc, onDeleteExisting }: { value: PODraft; onChange: (d: PODraft) => void; existingDoc?: string | null; onDeleteExisting?: () => void }) {
  const set = (patch: Partial<PODraft>) => onChange({ ...value, ...patch });
  const s = KIND_SHORT[value.kind];
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">{s} number *</label>
          <Input value={value.po_number} onChange={(e) => set({ po_number: e.target.value })} placeholder={value.kind === "customer" ? "e.g. 4500123456" : "e.g. TRL/PO/118"} className="h-10" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">{PARTY[value.kind]}</label>
          <Input value={value.party} onChange={(e) => set({ party: e.target.value })} placeholder={value.kind === "customer" ? "e.g. Caterpillar" : "e.g. Anand Steels"} className="h-10" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-ink-muted">{s} date</label>
          <Input type="date" value={value.po_date} onChange={(e) => set({ po_date: e.target.value })} className="h-10" />
        </div>
        {value.kind === "customer" ? (<>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Taxable value (₹, without GST)</label>
            <Input type="number" inputMode="decimal" min="0" value={value.taxable} onChange={(e) => set({ taxable: e.target.value })} placeholder="0" className="h-10" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">Invoice value (₹, with GST)</label>
            <Input type="number" inputMode="decimal" min="0" value={value.value} onChange={(e) => set({ value: e.target.value })} placeholder="0" className="h-10" />
            {value.value !== "" && value.taxable !== "" && (
              <p className={`mt-1 text-[11px] ${Number(value.value) < Number(value.taxable) ? "text-destructive" : "text-ink-muted"}`}>
                {Number(value.value) < Number(value.taxable)
                  ? "Invoice value can't be less than the taxable value"
                  : `GST ${inr(Number(value.value) - Number(value.taxable))}`}
              </p>
            )}
          </div>
        </>) : (
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-muted">{s} value (₹)</label>
            <Input type="number" inputMode="decimal" min="0" value={value.value} onChange={(e) => set({ value: e.target.value })} placeholder="0" className="h-10" />
          </div>
        )}
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-ink-muted">Notes</label>
        <Textarea value={value.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} placeholder="Scope, terms, payment milestones…" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-ink-muted">{s} document{value.kind === "customer" ? " *" : ""}</label>
        {value.file ? (
          <PickedFile file={value.file} onRemove={() => set({ file: null })} />
        ) : (
          <>
            {existingDoc && (
              <p className="mb-1.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                <span>Current: {existingDoc} — pick a new one to replace it</span>
                {onDeleteExisting && (
                  <button type="button" onClick={onDeleteExisting} className="inline-flex items-center gap-1 font-medium text-destructive hover:underline">
                    <Trash2 className="h-3 w-3" /> Delete file
                  </button>
                )}
              </p>
            )}
            <FilePickButtons onPick={(f) => set({ file: f })} />
          </>
        )}
      </div>
    </div>
  );
}

/** Insert or update an SO / PO (uploads the document first). */
export async function savePO(projectId: string, d: PODraft, existing?: PO | null) {
  const s = KIND_SHORT[d.kind];
  // the file on record now (it may have been deleted since this form was opened)
  if (existing) {
    const { data: cur } = await sb.from("purchase_orders").select("doc_path, doc_name").eq("id", existing.id).maybeSingle();
    if (cur) existing = { ...existing, doc_path: cur.doc_path, doc_name: cur.doc_name };
  }
  if (!d.po_number.trim()) throw new Error(`Enter the ${s} number`);
  if (d.kind === "customer" && !d.file && !existing?.doc_path) throw new Error("Upload the SO document");
  if (d.kind === "customer" && d.value !== "" && d.taxable !== "" && Number(d.value) < Number(d.taxable))
    throw new Error("Invoice value can't be less than the taxable value");
  let doc_path = existing?.doc_path ?? null;
  let doc_name = existing?.doc_name ?? null;
  if (d.file) {
    if (d.file.size > 25 * 1024 * 1024) throw new Error(`The ${s} document is larger than 25 MB`);
    const path = `${projectId}/${crypto.randomUUID()}-${d.file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, d.file, { contentType: d.file.type || undefined });
    if (upErr) throw new Error(/bucket/i.test(upErr.message) ? "Order storage isn't set up yet — run TRILO_purchase_orders.sql" : upErr.message);
    if (existing?.doc_path) supabase.storage.from(BUCKET).remove([existing.doc_path]).catch(() => {});
    doc_path = path; doc_name = d.file.name;
  }
  const row = {
    project_id: projectId, kind: d.kind, po_number: d.po_number.trim(), party: d.party.trim() || null,
    po_date: d.po_date || null, value: d.value === "" ? null : Number(d.value), ...(d.kind === "customer" ? { taxable_value: d.taxable === "" ? null : Number(d.taxable) } : {}), notes: d.notes.trim() || null, doc_path, doc_name,
  };
  const q = existing ? sb.from("purchase_orders").update(row).eq("id", existing.id).select("id").single()
                     : sb.from("purchase_orders").insert(row).select("id").single();
  const { data: saved, error } = await q;
  if (error) {
    if (/taxable_value/.test(error.message)) throw new Error("Run TRILO_so_taxable_value.sql first");
    if (/purchase_orders/.test(error.message) && /exist|schema/.test(error.message)) throw new Error("Orders aren't set up yet — run TRILO_purchase_orders.sql");
    if (/duplicate|unique/i.test(error.message)) throw new Error(`This project already has that ${s} number`);
    throw error;
  }
  return (saved?.id ?? existing?.id) as string;
}

export function POEditDialog({ projectId, projectName, po, kind = "customer", open, onClose }: {
  projectId: string; projectName?: string; po?: PO | null; kind?: OrderKind; open: boolean; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<PODraft>(() => emptyPODraft(kind));
  const [docGone, setDocGone] = useState<string | null>(null);   // the file was deleted while this was open
  const [saving, setSaving] = useState(false);
  const [lastKey, setLastKey] = useState("");
  // one PO for several projects (Purchase Orders only)
  const { data: allocs = [] } = usePOAllocations(open);
  const [shared, setShared] = useState(false);
  const [shareRows, setShareRows] = useState<AllocDraft[]>([]);
  const [allocKey, setAllocKey] = useState("");
  const key = `${open}-${po?.id ?? "new"}-${kind}`;
  if (open && `${key}-${allocs.length}` !== allocKey) {
    setAllocKey(`${key}-${allocs.length}`);
    const mine = po ? allocs.filter((a) => a.po_id === po.id) : [];
    setShared(mine.length > 1);
    setShareRows(mine.length > 1 ? mine.map((a) => ({ project_id: a.project_id, amount: String(a.amount) })) : []);
  }
  if (key !== lastKey) {
    setLastKey(key);
    setDraft(po ? { kind: po.kind, po_number: po.po_number, party: po.party ?? "", po_date: po.po_date ?? "", value: po.value == null ? "" : String(po.value), taxable: po.taxable_value == null ? "" : String(po.taxable_value), notes: po.notes ?? "", file: null } : emptyPODraft(kind));
  }
  const label = KIND_LABEL[po?.kind ?? kind];
  const isVendor = (po?.kind ?? kind) === "vendor";
  const toggleShared = (on: boolean) => {
    setShared(on);
    if (on && shareRows.length < 2) setShareRows([{ project_id: projectId, amount: draft.value }, { project_id: "", amount: "" }]);
  };
  const save = async () => {
    if (isVendor && shared) {
      const msg = validateAllocations(shareRows, draft.value);
      if (msg) { toast.error(msg); return; }
    }
    setSaving(true);
    try {
      const id = await savePO(projectId, draft, po);
      if (isVendor && id && (shared || (po && allocs.some((a) => a.po_id === po.id)))) {
        await saveAllocations(id, shared ? shareRows : []);
        qc.invalidateQueries({ queryKey: ["po-allocations"] });
      }
      toast.success(po ? `${label} updated` : `${label} added`);
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["po-options"] });
      onClose();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not save");
    } finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto overflow-x-hidden [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>{po ? `Edit ${label.toLowerCase()}` : `Add ${label.toLowerCase()}`}</DialogTitle>
          {projectName && <DialogDescription>{projectName}</DialogDescription>}
        </DialogHeader>
        <PODraftFields value={draft} onChange={setDraft} existingDoc={po?.doc_path && docGone !== po.id ? po.doc_name ?? "uploaded file" : null}
          onDeleteExisting={po?.doc_path ? async () => {
            if (!confirm(`Delete the uploaded file "${po.doc_name ?? "file"}"? This can't be undone.`)) return;
            try {
              await deletePODoc(po);
              setDocGone(po.id);
              qc.invalidateQueries({ queryKey: ["purchase-orders"] });
              toast.success("File deleted");
            } catch (e: any) { toast.error(e?.message ?? "Couldn't delete the file"); }
          } : undefined} />
        {isVendor && (
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-primary">
              <input type="checkbox" checked={shared} onChange={(e) => toggleShared(e.target.checked)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
              Used for more than one project
            </label>
            {shared && <POSharesEditor rows={shareRows} onChange={setShareRows} poValue={draft.value} />}
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="gap-1.5">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {po ? "Save" : `Add ${KIND_SHORT[po?.kind ?? kind]}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── list + detail ────────────────────────────────────────────────────────────
function Bar({ pct }: { pct: number }) {
  const over = pct > 100;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={`h-full rounded-full ${over ? "bg-destructive" : pct === 100 ? "bg-success" : pct >= 85 ? "bg-warning" : "bg-primary"}`} style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

/** Cards of SOs or POs; tap one to open its detail. */
export function POList({ pos, rows, projectName, onOpen, onAdd, addLabel, empty, compact, canDeleteDoc, canDeletePO }: {
  pos: PO[]; rows: POPayment[]; projectName?: (id: string) => string; onOpen: (po: PO) => void;
  onAdd?: () => void; addLabel?: string; empty?: string;
  compact?: boolean;   // just number, party and value (no totals)
  canDeleteDoc?: boolean;   // show 🗑 next to the uploaded file
  canDeletePO?: boolean;    // show "Delete" for the whole order
}) {
  const { data: allocs = [] } = usePOAllocations();
  const qc = useQueryClient();
  const [gone, setGone] = useState<string[]>([]);   // files just deleted
  const [busy, setBusy] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);   // orders just deleted
  const delPO = async (po: PO) => {
    const n = rows.filter((r) => r.po_id === po.id).length;
    if (!confirm(`Delete ${KIND_SHORT[po.kind]} ${po.po_number}?${n ? `\n\nIts ${n} payment${n === 1 ? "" : "s"} will NOT be deleted — they just won't be linked to this ${KIND_SHORT[po.kind]} any more.` : ""}\nIts uploaded file and invoices are deleted. This can't be undone.`)) return;
    setBusy("po:" + po.id);
    try {
      await deletePO(po);
      setRemoved((g) => [...g, po.id]);
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["project-expenses"] });
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success(`${KIND_SHORT[po.kind]} ${po.po_number} deleted`);
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete");
    } finally {
      setBusy(null);
    }
  };
  const delDoc = async (po: PO) => {
    if (!confirm(`Delete the uploaded file "${po.doc_name ?? `${KIND_SHORT[po.kind]} document`}" of ${KIND_SHORT[po.kind]} ${po.po_number}? This can't be undone.`)) return;
    setBusy(po.id);
    try {
      await deletePODoc(po);
      setGone((g) => [...g, po.id]);
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      toast.success("File deleted");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete the file");
    } finally {
      setBusy(null);
    }
  };
  // a <span role="button"> because the whole card is already a button
  const act = (fn: () => void) => ({
    role: "button" as const, tabIndex: 0,
    onClick: (e: React.MouseEvent) => { e.stopPropagation(); fn(); },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); fn(); } },
  });
  return (
    <div className="space-y-2">
      {sortOrders(pos.filter((po) => !removed.includes(po.id))).map((po) => {
        const t = poTotals(po, rows);
        const s = KIND_SHORT[po.kind];
        const sharedWith = allocs.filter((a) => a.po_id === po.id).length;
        return (
          <button key={po.id} type="button" onClick={() => onOpen(po)}
            className="w-full rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-muted/40">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-heading text-sm font-bold text-ink-primary">{s} {po.po_number}</span>
              {po.status === "closed" && !t.tallied && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-ink-muted">Closed</span>}
              {t.tallied && <span className="rounded-full bg-success-light px-2 py-0.5 text-[10px] font-semibold text-success" title="Paid + deductions = PO value">Closed · tallied</span>}
              {sharedWith > 1 && <span className="rounded-full bg-accent-light px-2 py-0.5 text-[10px] font-semibold text-primary">Shared · {sharedWith} projects</span>}
              {po.doc_path && !gone.includes(po.id) && (
                <span className="inline-flex items-center gap-0.5">
                  <span {...act(() => openPODoc(po))} title={`Open ${po.doc_name ?? "file"}`} className="rounded p-0.5 text-ink-muted hover:bg-muted hover:text-primary">
                    <FileText className="h-3.5 w-3.5" />
                  </span>
                  {canDeleteDoc && (
                    <span {...act(() => { if (busy !== po.id) delDoc(po); })} title="Delete the uploaded file" aria-label="Delete the uploaded file"
                      className="rounded p-0.5 text-ink-muted hover:bg-destructive/10 hover:text-destructive">
                      {busy === po.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                    </span>
                  )}
                </span>
              )}
              <span className="ml-auto text-xs text-ink-muted">
                {compact || po.kind === "customer" ? (po.value != null ? inr(Number(po.value)) : "") : `${t.count} payment${t.count === 1 ? "" : "s"}`}
              </span>
              {canDeletePO && (
                <span {...act(() => { if (busy !== "po:" + po.id) delPO(po); })} title={`Delete this ${s}`} aria-label={`Delete this ${s}`}
                  className="-my-1 rounded p-1 text-ink-muted hover:bg-destructive/10 hover:text-destructive">
                  {busy === "po:" + po.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-ink-muted">
              {[po.party, projectName?.(po.project_id), po.po_date ? format(new Date(po.po_date), "d MMM yyyy") : null].filter(Boolean).join(" · ")}
            </p>
            {!compact && po.kind === "vendor" && (<>
              <div className="mt-2"><Bar pct={t.pct} /></div>
              <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs">
                <span className="text-ink-secondary">Paid against it <b className="text-ink-primary">{inr(t.spent)}</b>{t.deducted ? <> + deductions <b className="text-ink-primary">{inr(t.deducted)}</b></> : null}{t.value ? ` of ${inr(t.value)} (${t.pct}%)` : ""}</span>
                {t.value > 0 && <span className={t.balance < 0 ? "font-semibold text-destructive" : "text-ink-secondary"}>{t.balance < 0 ? "Over by " : "Balance "}<b>{inr(Math.abs(t.balance))}</b></span>}
              </div>
            </>)}
            {!compact && po.kind === "customer" && t.value > 0 && (
              <p className="mt-1.5 text-xs text-ink-secondary">Project spend so far <b className="text-ink-primary">{inr(t.spent)}</b> · {t.pct}% of the SO value</p>
            )}
          </button>
        );
      })}
      {!pos.length && <p className="rounded-lg border border-dashed border-border py-4 text-center text-xs text-ink-muted">{empty ?? "Nothing here yet."}</p>}
      {onAdd && (
        <button type="button" onClick={onAdd} className="flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <Plus className="h-4 w-4" /> {addLabel ?? "Add"}
        </button>
      )}
    </div>
  );
}

/** "Other deductions" on a PO: discount, short supply, rate difference … (amount + comment). */
function PODeductions({ po, list, canEdit, names, balance }: { po: PO; list: PODeduction[] | null; canEdit: boolean; names: Record<string, string>; balance: number }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => ["purchase-orders", "project-expenses"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const done = () => { qc.invalidateQueries({ queryKey: ["po-deductions", po.id] }); refresh(); };
  const add = async () => {
    const a = Number(amount);
    if (!(a > 0)) { toast.error("Enter the deduction amount"); return; }
    if (!comment.trim()) { toast.error("Add a comment — why it is deducted"); return; }
    setBusy(true);
    const { error } = await sb.from("po_deductions").insert({ po_id: po.id, amount: a, comment: comment.trim() });
    setBusy(false);
    if (error) { toast.error(/po_deductions/.test(error.message) && /exist|schema|find/i.test(error.message) ? "Run TRILO_po_deductions.sql in Supabase first" : error.message); return; }
    setAmount(""); setComment(""); setAdding(false);
    toast.success("Deduction added");
    done();
  };
  const del = async (d: PODeduction) => {
    if (!confirm(`Remove the deduction of ${inr(Number(d.amount))} ("${d.comment}")?`)) return;
    const { error } = await sb.from("po_deductions").delete().eq("id", d.id);
    if (error) { toast.error(error.message); return; }
    toast.success("Deduction removed");
    done();
  };
  if (list === null) {
    return canEdit ? <p className="rounded-lg border border-dashed border-border p-3 text-xs text-ink-muted">Other deductions: run <b>TRILO_po_deductions.sql</b> in Supabase to switch this on.</p> : null;
  }
  const total = list.reduce((a, d) => a + Number(d.amount || 0), 0);
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Other deductions ({list.length}){total ? ` · ${inr(total)}` : ""}</p>
        {canEdit && !adding && (
          <button type="button" onClick={() => { setAdding(true); if (balance > 0 && !amount) setAmount(String(Math.round(balance * 100) / 100)); }}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><Plus className="h-3.5 w-3.5" /> Add deduction</button>
        )}
      </div>
      {list.length === 0 && !adding && <p className="text-xs text-ink-muted">None. Use this for a discount, short supply, rate difference … so the PO tallies and closes.</p>}
      {list.length > 0 && (
        <ul className="divide-y divide-border">
          {list.map((d) => (
            <li key={d.id} className="flex items-start gap-2 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words text-ink-primary">{d.comment}</p>
                <p className="text-[11px] text-ink-muted">{[d.created_by ? names[d.created_by] : null, format(new Date(d.created_at), "d MMM yyyy")].filter(Boolean).join(" · ")}</p>
              </div>
              <span className="shrink-0 font-semibold tabular-nums text-ink-primary">− {inr(Number(d.amount))}</span>
              {canEdit && <button type="button" onClick={() => del(d)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Remove deduction"><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div className="mt-2 space-y-2 rounded-md bg-muted/40 p-2">
          <div className="flex gap-2">
            <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹ amount" className="h-9 w-36" />
            <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Comment — e.g. 2% discount, short supply of 4 bearings" className="h-9 flex-1" />
          </div>
          <p className="text-[11px] text-ink-muted">Balance now {inr(balance)}{Number(amount) > 0 ? ` → after this ${inr(balance - Number(amount))}` : ""}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setAdding(false); setAmount(""); setComment(""); }} disabled={busy}>Cancel</Button>
            <Button size="sm" onClick={add} disabled={busy} className="gap-1.5">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Add deduction</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PODetailDialog({ po, rows, names, projectName, onClose, onEdit }: {
  po: PO | null; rows: POPayment[]; names: Record<string, string>; projectName?: string; onClose: () => void; onEdit?: () => void;
}) {
  const { data: deductions } = useQuery({
    queryKey: ["po-deductions", po?.id],
    enabled: !!po && po.kind === "vendor",
    queryFn: async () => {
      const { data, error } = await sb.from("po_deductions").select("*").eq("po_id", po!.id).order("created_at");
      if (error) return null;            // table not set up yet
      return (data ?? []) as PODeduction[];
    },
  });
  const t = po ? poTotals(deductions ? { ...po, deducted: deductions.reduce((a, d) => a + Number(d.amount || 0), 0) } : po, rows) : null;
  const isPO = po?.kind === "vendor";
  // admins and Anu can map one payment to several POs
  const { profile } = useAuth() as any;
  const canSplit = ["admin", "super_admin"].includes(profile?.role ?? "") || (profile?.email ?? "").toLowerCase() === "anu@triloautomation.com";
  const [splitFor, setSplitFor] = useState<{ id: string; amount?: number; purpose?: string; po_id?: string | null } | null>(null);
  const s = po ? KIND_SHORT[po.kind] : "";
  const qc = useQueryClient();
  const [docGone, setDocGone] = useState<string | null>(null);   // id of the order whose file was just deleted
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [deletingPO, setDeletingPO] = useState(false);
  const removePO = async () => {
    if (!po) return;
    const n = rows.filter((r) => r.po_id === po.id).length;
    if (!confirm(`Delete ${s} ${po.po_number}?${n ? `\n\nIts ${n} payment${n === 1 ? "" : "s"} will NOT be deleted — they just won't be linked to this ${s} any more.` : ""}\nIts uploaded file and invoices are deleted. This can't be undone.`)) return;
    setDeletingPO(true);
    try {
      await deletePO(po);
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["project-expenses"] });
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success(`${s} ${po.po_number} deleted`);
      onClose();
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete");
    } finally {
      setDeletingPO(false);
    }
  };
  const removeDoc = async () => {
    if (!po?.doc_path) return;
    if (!confirm(`Delete the uploaded file "${po.doc_name ?? `${s} document`}"? This can't be undone.${po.kind === "customer" ? " You can upload a new one with Edit." : ""}`)) return;
    setDeletingDoc(true);
    try {
      await deletePODoc(po);
      setDocGone(po.id);
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      toast.success("File deleted");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete the file");
    } finally {
      setDeletingDoc(false);
    }
  };
  const list = useMemo(() => (po && isPO ? rows.filter((r) => r.po_id === po.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) : []), [po, isPO, rows]);
  // running total of approved payments against the PO, day by day
  const chart = useMemo(() => {
    const ok = list.filter((r) => r.status === "approved")
      .map((r) => ({ d: (r.paid_at ?? r.created_at).slice(0, 10), a: Number(r.amount || 0) }))
      .sort((a, b) => a.d.localeCompare(b.d));
    let run = 0;
    const pts: Array<{ d: string; label: string; total: number }> = [];
    for (const p of ok) {
      run += p.a;
      const last = pts[pts.length - 1];
      if (last && last.d === p.d) last.total = run;
      else pts.push({ d: p.d, label: format(new Date(p.d), "d MMM"), total: run });
    }
    if (pts.length === 1) pts.unshift({ d: "", label: "", total: 0 });
    return pts;
  }, [list]);

  const tiles: Array<[string, string, string]> = !po || !t ? [] : isPO ? [
    ["PO value", t.value ? inr(t.value) : "—", "text-ink-primary"],
    ["Paid against PO", inr(t.spent), "text-success"],
    [t.tallied ? "Balance · closed ✓" : t.balance < 0 ? "Over by" : "Balance", t.value ? inr(Math.abs(t.balance)) : "—", t.tallied ? "text-success" : t.balance < 0 ? "text-destructive" : "text-ink-primary"],
    ["Waiting approval", inr(t.pending), "text-warning"],
  ] : [
    ["Invoice value (with GST)", t.value ? inr(t.value) : "—", "text-ink-primary"],
    ["Taxable value (without GST)", po.taxable_value != null ? inr(Number(po.taxable_value)) : "—", "text-ink-primary"],
    ["GST", po.taxable_value != null && t.value ? inr(t.value - Number(po.taxable_value)) : "—", "text-ink-primary"],
    ["SO date", po.po_date ? format(new Date(po.po_date), "d MMM yyyy") : "—", "text-ink-primary"],
  ];

  return (
    <Dialog open={!!po} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92dvh] overflow-y-auto overflow-x-hidden [&>*]:min-w-0">
        {po && t && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <ClipboardList className="h-5 w-5" /> {s} {po.po_number}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${isPO ? "bg-warning-light text-warning" : "bg-accent-light text-primary"}`}>{KIND_LABEL[po.kind]}</span>
              </DialogTitle>
              <DialogDescription>
                {[po.party, projectName, po.po_date ? format(new Date(po.po_date), "d MMM yyyy") : null].filter(Boolean).join(" · ")}
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tiles.map(([l, v, c]) => (
                <div key={l} className="rounded-lg border border-border bg-card p-3">
                  <p className="text-[11px] text-ink-muted">{l}</p>
                  <p className={`font-heading text-base font-bold ${c}`}>{v}</p>
                </div>
              ))}
            </div>
            {t.value > 0 && (
              <div>
                <Bar pct={t.pct} />
                <p className="mt-1 text-right text-xs text-ink-muted">
                  {isPO ? `${t.pct}% of the PO used${t.deducted ? ` (incl. ${inr(t.deducted)} deductions)` : ""}${t.toPay ? ` · ${inr(t.toPay)} approved, not yet paid` : ""}`
                        : `Project spend is ${t.pct}% of the SO value (all approved payments of the project)`}
                </p>
              </div>
            )}

            {isPO && deductions !== undefined && (
              <PODeductions po={po} list={deductions} canEdit={canSplit} names={names} balance={t.balance} />
            )}

            {isPO && (
              <div className="rounded-lg border border-border p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Paid against this PO over time</p>
                {chart.length ? (
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <defs>
                          <linearGradient id="poFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                            <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickLine={false} />
                        <YAxis width={56} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickLine={false}
                          tickFormatter={(v) => (v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(v))}
                          domain={[0, (max: number) => Math.max(max, t.value || 0) * 1.08]} />
                        <Tooltip formatter={(v: number) => [inr(v), "Paid so far"]} labelFormatter={(l) => l || "Start"} />
                        {t.value > 0 && <ReferenceLine y={t.value} stroke="hsl(var(--destructive))" strokeDasharray="6 4" label={{ value: `PO ${inr(t.value)}`, position: "insideTopRight", fontSize: 11 }} />}
                        <Area type="monotone" dataKey="total" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#poFill)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-6 text-center text-sm text-ink-muted">No approved payments against this PO yet.</p>
                )}
              </div>
            )}

            {po.notes && <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm text-ink-secondary">{po.notes}</p>}

            <div className="flex flex-wrap gap-2">
              {po.doc_path && docGone !== po.id && (
                <div className="flex max-w-full items-center">
                  <Button variant="outline" size="sm" className={`max-w-full gap-1.5 ${onEdit ? "rounded-r-none" : ""}`} onClick={() => openPODoc(po)}>
                    <FileText className="h-4 w-4 shrink-0" /> <span className="min-w-0 truncate">{po.doc_name ?? `${s} document`}</span> <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  </Button>
                  {onEdit && (
                    <Button variant="outline" size="sm" className="rounded-l-none border-l-0 px-2 text-ink-muted hover:text-destructive" onClick={removeDoc} disabled={deletingDoc}
                      title="Delete this file" aria-label="Delete this file">
                      {deletingDoc ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
              )}
              {onEdit && (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit {s}</Button>
              )}
              {canSplit && (
                <Button variant="outline" size="sm" className="gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={removePO} disabled={deletingPO}>
                  {deletingPO ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete {s}
                </Button>
              )}
            </div>

            {isPO && <POSplitView po={po} rows={rows} />}

            {isPO && <POInvoices po={po} />}

            {splitFor && <PaymentPOSplitDialog payment={splitFor} open onClose={() => setSplitFor(null)} />}
            {isPO && (
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Payments against this PO ({list.length})</p>
                <div className="divide-y divide-border rounded-lg border border-border">
                  {list.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      <div className="min-w-0 flex-1 max-sm:basis-full">
                        <p className="text-sm font-medium text-ink-primary break-words">{r.purpose}</p>
                        <p className="text-xs text-ink-muted">
                          {format(new Date(r.created_at), "d MMM yyyy")}
                          {(r.bill_path ?? "").startsWith("imported/") ? " · From bank statement" : ` · ${names[r.requester_id] ?? "—"}`}
                          {r.paid_at ? ` · Paid ${format(new Date(r.paid_at), "d MMM")}` : ""}
                        </p>
                      </div>
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.status === "approved" ? "bg-success-light text-success" : r.status === "rejected" ? "bg-destructive-light text-destructive" : "bg-warning-light text-warning"}`}>
                        {r.status === "approved" ? (r.paid_at ? "Paid" : "Approved") : r.status === "rejected" ? "Rejected" : "Waiting"}
                      </span>
                      <span className={`font-heading text-sm font-bold ${r.status === "rejected" ? "text-ink-muted line-through" : "text-ink-primary"}`}>{inr(r.amount)}</span>
                      {canSplit && (
                        <button type="button" title="Split this payment across several POs"
                          onClick={() => {
                            const orig = (r as any)._shareOf as string | undefined;
                            setSplitFor(orig ? { id: orig, purpose: r.purpose.split(" · part for PO")[0] }
                                             : { id: r.id, amount: Number(r.amount), purpose: r.purpose, po_id: r.po_id ?? null });
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-muted">
                          <Split className="h-3 w-3" /> {(r as any)._shareOf ? "Edit split" : "Split"}
                        </button>
                      )}
                    </div>
                  ))}
                  {!list.length && <p className="px-3 py-4 text-center text-sm text-ink-muted">No payments linked yet. Link a payment from Payments or from the project's payment logs.</p>}
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
