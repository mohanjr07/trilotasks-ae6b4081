// ─────────────────────────────────────────────────────────────────────────────
//  Fixed monthly expenses (Security salary, Office rent …) — admins and Anu.
//  Keep the list here; each month click "Pay this month" → the payment appears in
//  Payments already approved, ready to be marked paid with the receipt.
//  (TRILO_fixed_expenses.sql)
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addMonths, format } from "date-fns";
import { Building2, CalendarClock, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, ShieldCheck, Trash2, Wallet } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";

const sb = supabase as any;
const inr = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const FIXED_CATEGORIES = [
  { key: "security_salary", label: "Security salary", icon: ShieldCheck },
  { key: "office_rent", label: "Office rent", icon: Building2 },
  { key: "other", label: "Other fixed expense", icon: Wallet },
] as const;
const ordinal = (n: number) => n + ([11, 12, 13].includes(n % 100) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th");
const catOf = (k: string) => FIXED_CATEGORIES.find((c) => c.key === k) ?? FIXED_CATEGORIES[2];

type Fixed = { id: string; name: string; category: string; amount: number; due_day: number | null; payee: string | null; project_id: string | null; notes: string | null; active: boolean };
type MonthPay = { id: string; fixed_expense_id: string; fixed_month: string; status: string; paid_at: string | null; amount: number };

export default function FixedExpensesDialog({ open, onClose, projects, onOpenPayment }: {
  open: boolean; onClose: () => void; projects: Array<{ id: string; name: string }>; onOpenPayment?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [edit, setEdit] = useState<Partial<Fixed> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["fixed-expenses"],
    enabled: open,
    queryFn: async () => {
      const [f, p] = await Promise.all([
        sb.from("fixed_expenses").select("*").order("category").order("name"),
        sb.from("payment_requests").select("id, fixed_expense_id, fixed_month, status, paid_at, amount").not("fixed_expense_id", "is", null),
      ]);
      if (f.error) return { missing: true, items: [] as Fixed[], pays: [] as MonthPay[] };
      return { missing: false, items: (f.data ?? []) as Fixed[], pays: (p.data ?? []) as MonthPay[] };
    },
  });
  const items = data?.items ?? [];
  const payFor = (id: string) => (data?.pays ?? []).find((p) => p.fixed_expense_id === id && p.fixed_month === month);
  const active = items.filter((i) => i.active);
  const monthTotal = active.reduce((t, i) => t + Number(i.amount || 0), 0);
  const done = useMemo(() => active.filter((i) => payFor(i.id)).length, [active, data, month]);   // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { qc.invalidateQueries({ queryKey: ["fixed-expenses"] }); qc.invalidateQueries({ queryKey: ["payment-requests"] }); qc.invalidateQueries({ queryKey: ["project-expenses"] }); };

  const payNow = async (f: Fixed) => {
    setBusy(f.id);
    const { data: id, error } = await sb.rpc("create_fixed_payment", { p_fixed: f.id, p_month: month });
    setBusy(null);
    if (error) { toast.error(error.message); return; }
    toast.success(`${f.name} for ${format(new Date(month), "MMM yyyy")} added to Payments`, onOpenPayment ? { action: { label: "Open", onClick: () => onOpenPayment(String(id)) } } : undefined);
    refresh();
  };
  const del = async (f: Fixed) => {
    if (!confirm(`Delete "${f.name}" from fixed expenses? Payments already made stay in Payments.`)) return;
    const { error } = await sb.from("fixed_expenses").delete().eq("id", f.id);
    if (error) { toast.error(error.message); return; }
    refresh();
  };
  const save = async () => {
    if (!edit) return;
    if (!edit.name?.trim()) { toast.error("Enter a name"); return; }
    if (!(Number(edit.amount) > 0)) { toast.error("Enter the monthly amount"); return; }
    const row = {
      name: edit.name.trim(), category: edit.category ?? "other", amount: Number(edit.amount),
      due_day: edit.due_day ? Math.min(31, Math.max(1, Number(edit.due_day))) : null,
      payee: edit.payee?.trim() || null, project_id: edit.project_id || null, notes: edit.notes?.trim() || null, active: edit.active ?? true,
    };
    setBusy("save");
    const { error } = edit.id ? await sb.from("fixed_expenses").update(row).eq("id", edit.id) : await sb.from("fixed_expenses").insert(row);
    setBusy(null);
    if (error) { toast.error(error.message); return; }
    toast.success(edit.id ? "Saved" : "Fixed expense added");
    setEdit(null);
    refresh();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5" /> Fixed expenses</DialogTitle>
          <DialogDescription>Monthly payments like security salary and office rent. Click <b>Pay this month</b> to put a month's payment in Payments (already approved).</DialogDescription>
        </DialogHeader>

        {isLoading ? <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-ink-muted" /></div>
        : data?.missing ? <p className="rounded-lg border border-warning/40 bg-warning-light p-3 text-sm text-warning">Run <b>TRILO_fixed_expenses.sql</b> in Supabase to switch this on.</p>
        : edit ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {FIXED_CATEGORIES.map((c) => (
                <button key={c.key} type="button" onClick={() => setEdit({ ...edit, category: c.key, name: edit.name || (c.key === "other" ? "" : c.label) })}
                  className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-xs font-medium ${(edit.category ?? "other") === c.key ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-secondary hover:bg-muted"}`}>
                  <c.icon className="h-4 w-4" />{c.label}
                </button>
              ))}
            </div>
            <label className="block text-xs font-medium text-ink-secondary">Name *
              <Input value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Office rent – Chennai" className="mt-1 h-9" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-ink-secondary">Monthly amount (₹) *
                <Input type="number" inputMode="decimal" min={0} value={edit.amount ?? ""} onChange={(e) => setEdit({ ...edit, amount: e.target.value as any })} className="mt-1 h-9" />
              </label>
              <label className="block text-xs font-medium text-ink-secondary">Due on day (1–31)
                <Input type="number" min={1} max={31} value={edit.due_day ?? ""} onChange={(e) => setEdit({ ...edit, due_day: e.target.value as any })} placeholder="e.g. 5" className="mt-1 h-9" />
              </label>
            </div>
            <label className="block text-xs font-medium text-ink-secondary">Paid to
              <Input value={edit.payee ?? ""} onChange={(e) => setEdit({ ...edit, payee: e.target.value })} placeholder="e.g. landlord / security agency name" className="mt-1 h-9" />
            </label>
            <label className="block text-xs font-medium text-ink-secondary">Project (optional)
              <select value={edit.project_id ?? ""} onChange={(e) => setEdit({ ...edit, project_id: e.target.value || null })}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="block text-xs font-medium text-ink-secondary">Notes
              <Input value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} className="mt-1 h-9" />
            </label>
            {edit.id && (
              <label className="flex items-center gap-2 text-sm text-ink-secondary">
                <input type="checkbox" className="h-4 w-4 accent-primary" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
                Active (untick to stop it without deleting)
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
              <Button onClick={save} disabled={busy === "save"}>{busy === "save" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} {edit.id ? "Save" : "Add"}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-border">
                <button type="button" className="p-2 text-ink-muted hover:text-ink-primary" onClick={() => setMonth(format(addMonths(new Date(month), -1), "yyyy-MM-01"))} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[110px] text-center text-sm font-semibold text-ink-primary">{format(new Date(month), "MMMM yyyy")}</span>
                <button type="button" className="p-2 text-ink-muted hover:text-ink-primary" onClick={() => setMonth(format(addMonths(new Date(month), 1), "yyyy-MM-01"))} aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
              </div>
              <span className="text-xs text-ink-muted">{done} of {active.length} in Payments · {inr(monthTotal)} a month</span>
              <Button size="sm" className="ml-auto gap-1.5" onClick={() => setEdit({ category: "security_salary", name: "Security salary", active: true })}><Plus className="h-4 w-4" /> Add</Button>
            </div>

            {items.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-ink-muted">No fixed expenses yet. Add Security salary and Office rent to start.</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border">
                {items.map((f) => {
                  const c = catOf(f.category);
                  const p = payFor(f.id);
                  return (
                    <div key={f.id} className={`flex flex-wrap items-center gap-3 p-3 ${f.active ? "" : "opacity-60"}`}>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-light text-primary"><c.icon className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink-primary">{f.name}{!f.active && <span className="ml-2 text-[11px] text-ink-muted">(stopped)</span>}</p>
                        <p className="text-xs text-ink-muted">{[c.label, f.payee, f.due_day ? `due on the ${ordinal(f.due_day)}` : null].filter(Boolean).join(" · ")}</p>
                      </div>
                      <span className="font-semibold tabular-nums text-ink-primary">{inr(Number(f.amount))}</span>
                      {p ? (
                        <button type="button" onClick={() => onOpenPayment?.(p.id)}
                          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${p.paid_at ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
                          {p.paid_at ? "Paid ✓" : "In Payments · to pay"}
                        </button>
                      ) : f.active ? (
                        <Button size="sm" variant="outline" className="h-8" disabled={busy === f.id} onClick={() => payNow(f)}>
                          {busy === f.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Pay this month
                        </Button>
                      ) : null}
                      <div className="flex">
                        <button type="button" onClick={() => setEdit(f)} className="p-1.5 text-ink-muted hover:text-ink-primary" aria-label="Edit"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => del(f)} className="p-1.5 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
