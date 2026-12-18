// ─────────────────────────────────────────────────────────────────────────────
//  Fixed monthly expenses (Security salary, Office rent …) — admins and Anu.
//  Keep the list here; each month click "Pay this month" → the payment appears in
//  Payments already approved, ready to be marked paid with the receipt.
//  (TRILO_fixed_expenses.sql)
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addMonths, format } from "date-fns";
import { Building2, CalendarClock, Check, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, ShieldCheck, Trash2, Wallet, X, Zap, Wifi, Droplets, Car } from "lucide-react";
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
/** an icon that fits the section's name */
const iconFor = (name?: string | null) => {
  const n = (name ?? "").toLowerCase();
  return /secur|guard|watch/.test(n) ? ShieldCheck : /rent|office|building|lease/.test(n) ? Building2 : /electric|power|eb\b/.test(n) ? Zap
    : /internet|wifi|broadband|phone|mobile/.test(n) ? Wifi : /water/.test(n) ? Droplets : /vehicle|car|fuel|diesel|petrol/.test(n) ? Car : Wallet;
};
type Section = { id: string; name: string; sort: number };

type Fixed = { id: string; name: string; category: string; section_id?: string | null; amount: number; due_day: number | null; payee: string | null; project_id: string | null; notes: string | null; active: boolean };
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
      const [f, p, sec] = await Promise.all([
        sb.from("fixed_expenses").select("*").order("name"),
        sb.from("payment_requests").select("id, fixed_expense_id, fixed_month, status, paid_at, amount").not("fixed_expense_id", "is", null),
        sb.from("fixed_expense_sections").select("*").order("sort").order("name"),
      ]);
      if (f.error) return { missing: true, sectionsMissing: true, items: [] as Fixed[], pays: [] as MonthPay[], sections: [] as Section[] };
      return { missing: false, sectionsMissing: !!sec.error, items: (f.data ?? []) as Fixed[], pays: (p.data ?? []) as MonthPay[], sections: (sec.data ?? []) as Section[] };
    },
  });
  const items = data?.items ?? [];
  const sections = data?.sections ?? [];
  const sectionName = (id?: string | null) => sections.find((x) => x.id === id)?.name ?? null;
  // sections manager
  const [manage, setManage] = useState(false);
  const [newSection, setNewSection] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [quickSection, setQuickSection] = useState<string | null>(null);   // "+ New section" inside the item form
  const addQuickSection = async () => {
    const name = (quickSection ?? "").trim();
    if (!name) return;
    const { data: row, error } = await sb.from("fixed_expense_sections").insert({ name, sort: sections.length + 1 }).select("id").single();
    if (error) { toast.error(/duplicate|unique/i.test(error.message) ? "That section already exists" : error.message); return; }
    setQuickSection(null);
    setEdit((e) => (e ? { ...e, section_id: row.id } : e));
    refresh();
    toast.success(`Section "${name}" added`);
  };
  const addSection = async () => {
    const name = newSection.trim();
    if (!name) return;
    const { error } = await sb.from("fixed_expense_sections").insert({ name, sort: sections.length + 1 });
    if (error) { toast.error(/duplicate|unique/i.test(error.message) ? "That section already exists" : error.message); return; }
    setNewSection(""); refresh(); toast.success(`Section "${name}" added`);
  };
  const renameSection = async () => {
    if (!renaming?.name.trim()) return;
    const { error } = await sb.from("fixed_expense_sections").update({ name: renaming.name.trim() }).eq("id", renaming.id);
    if (error) { toast.error(/duplicate|unique/i.test(error.message) ? "That section already exists" : error.message); return; }
    setRenaming(null); refresh();
  };
  const deleteSection = async (x: Section): Promise<boolean> => {
    const n = items.filter((i) => i.section_id === x.id).length;
    if (!confirm(`Delete the section "${x.name}"?${n ? `\n\nIts ${n} item${n === 1 ? "" : "s"} stay, under "No section".` : ""}`)) return false;
    const { error } = await sb.from("fixed_expense_sections").delete().eq("id", x.id);
    if (error) { toast.error(error.message); return false; }
    refresh();
    return true;
  };
  const payFor = (id: string) => (data?.pays ?? []).find((p) => p.fixed_expense_id === id && p.fixed_month === month);
  const active = items.filter((i) => i.active);
  const monthTotal = active.reduce((t, i) => t + Number(i.amount || 0), 0);
  const done = useMemo(() => active.filter((i) => payFor(i.id)).length, [active, data, month]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── link payments already in Payments (earlier, already-paid months) ──
  type Cand = { id: string; purpose: string; amount: number; created_at: string; paid_at: string | null; status: string; fixed_expense_id: string | null };
  const [link, setLink] = useState<Fixed | null>(null);          // picker for one item + the shown month
  const [linkQ, setLinkQ] = useState("");
  const [matchOpen, setMatchOpen] = useState(false);              // auto-match earlier months
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const { data: cands = [] } = useQuery({
    queryKey: ["fixed-candidates"],
    enabled: open && (!!link || matchOpen),
    queryFn: async () => {
      const { data } = await sb.from("payment_requests").select("id, purpose, amount, created_at, paid_at, status, fixed_expense_id")
        .neq("status", "rejected").order("created_at", { ascending: false }).limit(2000);
      return (data ?? []) as Cand[];
    },
  });
  const monthOfPay = (c: Cand) => format(new Date(c.paid_at ?? c.created_at), "yyyy-MM-01");
  const words = (t?: string | null) => (t ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !["the", "and", "for", "charges", "payment", "month"].includes(w));
  /** how well a payment fits an item: same amount + shared words */
  const score = (f: Fixed, c: Cand) => {
    const sameAmt = Math.abs(Number(c.amount) - Number(f.amount)) <= 1;
    const w = new Set([...words(f.name), ...words(f.payee), ...words(sectionName(f.section_id))]);
    const hits = words(c.purpose).filter((x) => w.has(x)).length;
    return (sameAmt ? 10 : 0) + hits * 3;
  };
  const linkOne = async (f: Fixed, c: Cand, m: string) => {
    const { error } = await sb.rpc("link_fixed_payment", { p_payment: c.id, p_fixed: f.id, p_month: m });
    if (error) throw new Error(/link_fixed_payment|schema cache|function/i.test(error.message) && /exist|find|cache/i.test(error.message) ? "Run TRILO_fixed_link_payments.sql in Supabase first" : error.message);
  };
  const unlink = async (paymentId: string) => {
    if (!confirm("Unlink this payment from the fixed expense? The payment stays in Payments.")) return;
    const { error } = await sb.rpc("unlink_fixed_payment", { p_payment: paymentId });
    if (error) { toast.error(error.message); return; }
    refresh(); qc.invalidateQueries({ queryKey: ["fixed-candidates"] });
  };
  // auto-match: for every item, the best unlinked payment in each month that has none yet
  const suggestions = useMemo(() => {
    if (!matchOpen) return [] as Array<{ key: string; f: Fixed; c: Cand; month: string }>;
    const out: Array<{ key: string; f: Fixed; c: Cand; month: string }> = [];
    const used = new Set<string>();
    for (const f of items) {
      const taken = new Set((data?.pays ?? []).filter((p) => p.fixed_expense_id === f.id).map((p) => p.fixed_month));
      const byMonth = new Map<string, { c: Cand; sc: number }>();
      for (const c of cands) {
        if (c.fixed_expense_id || used.has(c.id)) continue;
        const sc = score(f, c);
        if (sc < 13) continue;                       // same amount AND at least one matching word
        const m = monthOfPay(c);
        if (taken.has(m)) continue;
        const best = byMonth.get(m);
        if (!best || sc > best.sc) byMonth.set(m, { c, sc });
      }
      for (const [m, { c }] of [...byMonth.entries()].sort((a, b) => b[0].localeCompare(a[0]))) {
        used.add(c.id);
        out.push({ key: `${f.id}|${c.id}`, f, c, month: m });
      }
    }
    return out;
  }, [matchOpen, items, cands, data]);   // eslint-disable-line react-hooks/exhaustive-deps
  const applyMatches = async () => {
    const chosen = suggestions.filter((x) => picked[x.key] ?? true);
    if (!chosen.length) return;
    setBusy("match");
    let ok = 0;
    for (const x of chosen) {
      try { await linkOne(x.f, x.c, x.month); ok++; } catch (e: any) { toast.error(e.message); break; }
    }
    setBusy(null);
    if (ok) toast.success(`${ok} earlier payment${ok === 1 ? "" : "s"} mapped`);
    setMatchOpen(false); setPicked({});
    refresh(); qc.invalidateQueries({ queryKey: ["fixed-candidates"] });
  };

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
      ...(data?.sectionsMissing ? {} : { section_id: edit.section_id || null }),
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
        : link ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-secondary">Link a payment already in Payments to <b className="text-ink-primary">{link.name}</b> for <b className="text-ink-primary">{format(new Date(month), "MMMM yyyy")}</b></p>
              <Button size="sm" variant="ghost" onClick={() => { setLink(null); setLinkQ(""); }}>Back</Button>
            </div>
            <Input autoFocus value={linkQ} onChange={(e) => setLinkQ(e.target.value)} placeholder="Search payments — name, amount…" className="h-9" />
            <div className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {cands
                .filter((c) => !c.fixed_expense_id)
                .filter((c) => !linkQ.trim() || c.purpose.toLowerCase().includes(linkQ.toLowerCase()) || String(c.amount).includes(linkQ.replace(/[,₹\s]/g, "")))
                .map((c) => ({ c, sc: score(link, c) }))
                .sort((a, b) => b.sc - a.sc || b.c.created_at.localeCompare(a.c.created_at))
                .slice(0, 80)
                .map(({ c, sc }) => (
                  <button key={c.id} type="button" disabled={busy === c.id}
                    onClick={async () => { setBusy(c.id); try { await linkOne(link, c, month); toast.success("Linked"); setLink(null); setLinkQ(""); refresh(); qc.invalidateQueries({ queryKey: ["fixed-candidates"] }); } catch (e: any) { toast.error(e.message); } finally { setBusy(null); } }}
                    className="flex w-full items-center gap-3 p-3 text-left hover:bg-muted/50">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-primary">{c.purpose}{sc >= 10 && <span className="ml-2 rounded-full bg-success/15 px-1.5 text-[10px] font-semibold text-success">same amount</span>}</p>
                      <p className="text-[11px] text-ink-muted">{format(new Date(c.created_at), "d MMM yyyy")} · {c.paid_at ? `paid ${format(new Date(c.paid_at), "d MMM")}` : c.status.replace("_", " ")}</p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums text-ink-primary">{inr(Number(c.amount))}</span>
                    {busy === c.id && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
                  </button>
                ))}
            </div>
            <p className="text-[11px] text-ink-muted">Best matches first (same amount, similar name). Linking doesn't change the payment — it just counts it as this month's {link.name}.</p>
          </div>
        ) : matchOpen ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-secondary">Earlier payments that look like your fixed expenses (same amount and a matching name). Untick any that are wrong.</p>
              <Button size="sm" variant="ghost" onClick={() => { setMatchOpen(false); setPicked({}); }}>Back</Button>
            </div>
            {suggestions.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-ink-muted">No matches found. Use <b>Link paid one</b> on an item to pick a payment by hand.</p>
            ) : (
              <div className="max-h-[50vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
                {suggestions.map((x) => (
                  <label key={x.key} className="flex cursor-pointer items-center gap-3 p-3 hover:bg-muted/40">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={picked[x.key] ?? true} onChange={(e) => setPicked({ ...picked, [x.key]: e.target.checked })} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-primary">{x.c.purpose}</p>
                      <p className="text-[11px] text-ink-muted">→ <b>{x.f.name}</b> · {format(new Date(x.month), "MMM yyyy")} · {x.c.paid_at ? `paid ${format(new Date(x.c.paid_at), "d MMM yyyy")}` : x.c.status.replace("_", " ")}</p>
                    </div>
                    <span className="shrink-0 font-semibold tabular-nums">{inr(Number(x.c.amount))}</span>
                  </label>
                ))}
              </div>
            )}
            {suggestions.length > 0 && (
              <div className="flex justify-end">
                <Button onClick={applyMatches} disabled={busy === "match"} className="gap-1.5">
                  {busy === "match" && <Loader2 className="h-4 w-4 animate-spin" />} Map {suggestions.filter((x) => picked[x.key] ?? true).length} payment(s)
                </Button>
              </div>
            )}
          </div>
        ) : edit ? (
          <div className="space-y-3">
            {data?.sectionsMissing ? (
              <div className="grid grid-cols-3 gap-2">
                {FIXED_CATEGORIES.map((c) => (
                  <button key={c.key} type="button" onClick={() => setEdit({ ...edit, category: c.key, name: edit.name || (c.key === "other" ? "" : c.label) })}
                    className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-xs font-medium ${(edit.category ?? "other") === c.key ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-secondary hover:bg-muted"}`}>
                    <c.icon className="h-4 w-4" />{c.label}
                  </button>
                ))}
              </div>
            ) : (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <p className="text-xs font-medium text-ink-secondary">Section</p>
                  {sections.length > 0 && (
                    <button type="button" onClick={() => { setManage(!manage); setRenaming(null); }} className="text-xs font-medium text-primary hover:underline">
                      {manage ? "Done editing sections" : "Edit sections"}
                    </button>
                  )}
                </div>
                {manage && (
                  <ul className="mb-2 space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2">
                    {sections.map((x) => {
                      const Icon = iconFor(x.name);
                      return (
                        <li key={x.id} className="flex items-center gap-2 rounded-md bg-card px-2 py-1">
                          <Icon className="h-4 w-4 shrink-0 text-primary" />
                          {renaming?.id === x.id ? (
                            <>
                              <Input autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); renameSection(); } if (e.key === "Escape") setRenaming(null); }} className="h-8 flex-1" />
                              <button type="button" onClick={renameSection} className="p-1 text-success" aria-label="Save name"><Check className="h-4 w-4" /></button>
                              <button type="button" onClick={() => setRenaming(null)} className="p-1 text-ink-muted" aria-label="Cancel"><X className="h-4 w-4" /></button>
                            </>
                          ) : (
                            <>
                              <span className="flex-1 text-sm text-ink-primary">{x.name}</span>
                              <button type="button" onClick={() => setRenaming({ id: x.id, name: x.name })} className="p-1 text-ink-muted hover:text-ink-primary" aria-label="Rename section"><Pencil className="h-3.5 w-3.5" /></button>
                              <button type="button" onClick={async () => { if ((await deleteSection(x)) && edit.section_id === x.id) setEdit({ ...edit, section_id: null }); }}
                                className="p-1 text-ink-muted hover:text-destructive" aria-label="Delete section"><Trash2 className="h-3.5 w-3.5" /></button>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {sections.map((x) => {
                    const Icon = iconFor(x.name);
                    return (
                      <button key={x.id} type="button" onClick={() => setEdit({ ...edit, section_id: x.id, name: edit.name || x.name })}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium ${edit.section_id === x.id ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-secondary hover:bg-muted"}`}>
                        <Icon className="h-3.5 w-3.5" />{x.name}
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setEdit({ ...edit, section_id: null })}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium ${!edit.section_id ? "border-primary bg-primary/10 text-primary" : "border-border text-ink-muted hover:bg-muted"}`}>No section</button>
                  {quickSection === null && (
                    <button type="button" onClick={() => setQuickSection("")}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-primary/50 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/5">
                      <Plus className="h-3.5 w-3.5" /> New section
                    </button>
                  )}
                </div>
                {quickSection !== null && (
                  <div className="mt-2 flex gap-2">
                    <Input autoFocus value={quickSection} onChange={(e) => setQuickSection(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addQuickSection(); } if (e.key === "Escape") setQuickSection(null); }}
                      placeholder="Section name — e.g. Electricity" className="h-9" />
                    <Button size="sm" className="h-9" onClick={addQuickSection} disabled={!quickSection.trim()}>Add</Button>
                    <Button size="sm" variant="ghost" className="h-9" onClick={() => setQuickSection(null)}>Cancel</Button>
                  </div>
                )}
              </div>
            )}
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
              <div className="ml-auto flex gap-2">
                {items.length > 0 && <Button size="sm" variant="outline" onClick={() => setMatchOpen(true)}>Map earlier payments</Button>}
                {!data?.sectionsMissing && <Button size="sm" variant="outline" onClick={() => setManage(!manage)}>{manage ? "Done" : "Sections"}</Button>}
                <Button size="sm" className="gap-1.5" onClick={() => setEdit({ category: "other", section_id: sections[0]?.id ?? null, name: sections[0]?.name ?? "", active: true })}><Plus className="h-4 w-4" /> Add item</Button>
              </div>
            </div>
            {data?.sectionsMissing && <p className="text-[11px] text-ink-muted">To add your own sections, run <b>TRILO_fixed_expense_sections.sql</b> in Supabase.</p>}

            {manage && !data?.sectionsMissing && (
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">Sections</p>
                <ul className="space-y-1.5">
                  {sections.map((x) => {
                    const Icon = iconFor(x.name);
                    const n = items.filter((i) => i.section_id === x.id).length;
                    return (
                      <li key={x.id} className="flex items-center gap-2 rounded-lg bg-card px-2 py-1.5">
                        <Icon className="h-4 w-4 shrink-0 text-primary" />
                        {renaming?.id === x.id ? (
                          <>
                            <Input autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                              onKeyDown={(e) => { if (e.key === "Enter") renameSection(); if (e.key === "Escape") setRenaming(null); }} className="h-8 flex-1" />
                            <button type="button" onClick={renameSection} className="p-1 text-success" aria-label="Save"><Check className="h-4 w-4" /></button>
                            <button type="button" onClick={() => setRenaming(null)} className="p-1 text-ink-muted" aria-label="Cancel"><X className="h-4 w-4" /></button>
                          </>
                        ) : (
                          <>
                            <span className="flex-1 text-sm text-ink-primary">{x.name} <span className="text-xs text-ink-muted">· {n} item{n === 1 ? "" : "s"}</span></span>
                            <button type="button" onClick={() => setRenaming({ id: x.id, name: x.name })} className="p-1 text-ink-muted hover:text-ink-primary" aria-label="Rename"><Pencil className="h-3.5 w-3.5" /></button>
                            <button type="button" onClick={() => deleteSection(x)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-2 flex gap-2">
                  <Input value={newSection} onChange={(e) => setNewSection(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addSection(); }}
                    placeholder="New section — e.g. Electricity, Internet, Housekeeping" className="h-9" />
                  <Button size="sm" className="h-9" onClick={addSection} disabled={!newSection.trim()}><Plus className="mr-1 h-4 w-4" /> Add section</Button>
                </div>
              </div>
            )}

            {items.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-ink-muted">No fixed expenses yet. Add Security salary and Office rent to start.</p>
            ) : (
              <div className="space-y-4">
                {[...sections.map((x) => ({ id: x.id as string | null, name: x.name })), { id: null as string | null, name: data?.sectionsMissing ? "" : "No section" }].map((sec) => {
                  const list = data?.sectionsMissing ? items : items.filter((f) => (f.section_id ?? null) === sec.id);
                  if (!list.length || (data?.sectionsMissing && sec.id !== null)) return null;
                  const SecIcon = iconFor(sec.name);
                  const secTotal = list.filter((f) => f.active).reduce((t, f) => t + Number(f.amount || 0), 0);
                  return (
                    <div key={sec.id ?? "none"}>
                      {sec.name && (
                        <div className="mb-1.5 flex items-center gap-2 px-1">
                          <SecIcon className="h-4 w-4 shrink-0 text-primary" />
                          {sec.id && renaming?.id === sec.id ? (
                            <>
                              <Input autoFocus value={renaming.name} onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                                onKeyDown={(e) => { if (e.key === "Enter") renameSection(); if (e.key === "Escape") setRenaming(null); }}
                                className="h-8 max-w-[240px] text-sm font-semibold" />
                              <button type="button" onClick={renameSection} className="p-1 text-success" aria-label="Save name"><Check className="h-4 w-4" /></button>
                              <button type="button" onClick={() => setRenaming(null)} className="p-1 text-ink-muted" aria-label="Cancel"><X className="h-4 w-4" /></button>
                            </>
                          ) : (
                            <>
                              <h4 className="text-sm font-semibold text-ink-primary">{sec.name}</h4>
                              {sec.id && (
                                <button type="button" onClick={() => setRenaming({ id: sec.id!, name: sec.name })} title="Rename this section"
                                  className="rounded p-1 text-ink-muted hover:bg-muted hover:text-ink-primary" aria-label="Rename section"><Pencil className="h-3.5 w-3.5" /></button>
                              )}
                              <span className="text-xs text-ink-muted">{list.length} · {inr(secTotal)} a month</span>
                            </>
                          )}
                        </div>
                      )}
                      <div className="divide-y divide-border rounded-xl border border-border">
                        {list.map((f) => {
                          const c = { label: sectionName(f.section_id) ?? FIXED_CATEGORIES.find((x) => x.key === f.category)?.label ?? "", icon: iconFor(sectionName(f.section_id) ?? f.category) };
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
                        <span className="inline-flex items-center gap-0.5">
                          <button type="button" onClick={() => onOpenPayment?.(p.id)}
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${p.paid_at ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
                            {p.paid_at ? "Paid ✓" : "In Payments · to pay"}
                          </button>
                          <button type="button" onClick={() => unlink(p.id)} title="Unlink this payment from the month" aria-label="Unlink"
                            className="rounded p-1 text-ink-muted hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
                        </span>
                      ) : (
                        <span className="inline-flex flex-wrap gap-1.5">
                          {f.active && (
                            <Button size="sm" variant="outline" className="h-8" disabled={busy === f.id} onClick={() => payNow(f)}>
                              {busy === f.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Pay this month
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="h-8 text-xs text-primary" onClick={() => setLink(f)} title="Already paid? Pick that payment from Payments">Link paid one</Button>
                        </span>
                      )}
                      <div className="flex">
                        <button type="button" onClick={() => setEdit(f)} className="p-1.5 text-ink-muted hover:text-ink-primary" aria-label="Edit"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => del(f)} className="p-1.5 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </div>
                  );
                        })}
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
