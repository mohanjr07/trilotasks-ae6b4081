// ─────────────────────────────────────────────────────────────────────────────
//  Fixed expenses (Salary, Security salary, Office rent …), monthly or yearly — admins and Anu.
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

type Fixed = { id: string; name: string; category: string; section_id?: string | null; frequency?: "monthly" | "yearly"; due_month?: number | null; amount: number; due_day: number | null; payee: string | null; project_id: string | null; notes: string | null; active: boolean; created_at?: string; source?: "manual" | "payslips" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const isYearly = (f: Partial<Fixed>) => f.frequency === "yearly";
/** the month a payment is stored against: monthly = that month, yearly = the due month of that year (TRILO_fixed_frequency_salary.sql) */
const slotOf = (f: Partial<Fixed>, m: string) => (isYearly(f) ? `${m.slice(0, 4)}-${String(f.due_month ?? Number(m.slice(5, 7))).padStart(2, "0")}-01` : m.slice(0, 7) + "-01");
/** is the item due in this month? */
const dueIn = (f: Partial<Fixed>, m: string) => !isYearly(f) || !f.due_month || f.due_month === Number(m.slice(5, 7));
type MonthPay = { id: string; fixed_expense_id: string; fixed_month: string; status: string; paid_at: string | null; amount: number };

export default function FixedExpensesDialog({ open, onClose, projects, onOpenPayment }: {
  open: boolean; onClose: () => void; projects: Array<{ id: string; name: string }>; onOpenPayment?: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [month, setMonth] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [edit, setEdit] = useState<Partial<Fixed> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<"month" | "year">("month");
  const [allSlipMonths, setAllSlipMonths] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["fixed-expenses"],
    enabled: open,
    queryFn: async () => {
      const [f, p, sec, ps] = await Promise.all([
        sb.from("fixed_expenses").select("*").order("name"),
        sb.from("payment_requests").select("id, fixed_expense_id, fixed_month, status, paid_at, amount").not("fixed_expense_id", "is", null),
        sb.from("fixed_expense_sections").select("*").order("sort").order("name"),
        sb.rpc("fixed_payslip_totals"),                                   // TRILO_fixed_salary_payslips.sql
      ]);
      const slipTotals: Record<string, { total: number; slips: number }> = {};
      for (const r of (ps.data ?? []) as Array<{ pay_month: string; total: number; slips: number }>) slipTotals[String(r.pay_month).slice(0, 7) + "-01"] = { total: Number(r.total || 0), slips: Number(r.slips || 0) };
      if (f.error) return { missing: true, sectionsMissing: true, items: [] as Fixed[], pays: [] as MonthPay[], sections: [] as Section[], slipTotals, slipsMissing: true };
      return { missing: false, slipsMissing: !!ps.error, sectionsMissing: !!sec.error, items: (f.data ?? []) as Fixed[], pays: (p.data ?? []) as MonthPay[], sections: (sec.data ?? []) as Section[], slipTotals };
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
  const payFor = (f: Fixed, m = month) => (data?.pays ?? []).find((p) => p.fixed_expense_id === f.id && p.fixed_month?.slice(0, 10) === slotOf(f, m));
  // the salary item that follows the Payslips page: its amount is the month's total net pay
  const isSlips = (f: Partial<Fixed>) => f.source === "payslips";
  const slips = (m: string) => data?.slipTotals?.[m.slice(0, 7) + "-01"];
  const slipYear = (y: string) => Object.entries(data?.slipTotals ?? {}).filter(([m]) => m.startsWith(y)).reduce((t, [, v]) => t + v.total, 0);
  const amountFor = (f: Fixed, m: string) => (isSlips(f) ? slips(m)?.total ?? 0 : Number(f.amount || 0));
  const active = items.filter((i) => i.active);
  const dueNow = active.filter((i) => dueIn(i, month));
  const monthTotal = dueNow.reduce((t, i) => t + amountFor(i, month), 0);
  const yearlyCost = active.reduce((t, i) => t + (isSlips(i) ? slipYear(month.slice(0, 4)) : Number(i.amount || 0) * (isYearly(i) ? 1 : 12)), 0);
  const done = useMemo(() => dueNow.filter((i) => (isSlips(i) ? !!slips(month) : payFor(i))).length, [dueNow, data, month]);   // eslint-disable-line react-hooks/exhaustive-deps
  // ── year view: expected vs paid per item ──
  const year = month.slice(0, 4);
  const yearRows = useMemo(() => items.map((f) => {
    const pays = (data?.pays ?? []).filter((p) => p.fixed_expense_id === f.id && p.fixed_month?.startsWith(year));
    // salary from payslips: a month with payslips counts as paid — linked automatically, nothing to raise
    const paid = isSlips(f) ? slipYear(year) : pays.filter((p) => p.paid_at).reduce((t, p) => t + Number(p.amount || 0), 0);
    const inPay = isSlips(f) ? 0 : pays.filter((p) => !p.paid_at).reduce((t, p) => t + Number(p.amount || 0), 0);
    // monthly items count only from the month they were added (or from January)
    const from = f.created_at && f.created_at.slice(0, 4) === year ? Number(f.created_at.slice(5, 7)) : f.created_at && f.created_at.slice(0, 4) > year ? 13 : 1;
    const startsIn = (i: number) => !f.created_at || `${year}-${String(i).padStart(2, "0")}` >= f.created_at.slice(0, 7);
    const plan = isYearly(f) ? (startsIn(f.due_month ?? 12) ? 1 : 0) : Math.max(0, 13 - from);
    const expected = f.active ? Math.max(isSlips(f) ? slipYear(year) : Number(f.amount || 0) * plan, paid + inPay) : paid + inPay;
    return { f, pays, paid, inPay, expected, pending: Math.max(0, expected - paid - inPay) };
  }).filter((r) => r.f.active || r.pays.length), [items, data, year]);
  const yearTot = yearRows.reduce((t, r) => ({ expected: t.expected + r.expected, paid: t.paid + r.paid, inPay: t.inPay + r.inPay, pending: t.pending + r.pending }), { expected: 0, paid: 0, inPay: 0, pending: 0 });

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
    const sameAmt = Math.abs(Number(c.amount) - amountFor(f, monthOfPay(c))) <= 1 && amountFor(f, monthOfPay(c)) > 0;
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
    for (const f of items.filter((x) => !isSlips(x))) {
      const taken = new Set((data?.pays ?? []).filter((p) => p.fixed_expense_id === f.id).map((p) => p.fixed_month));
      const byMonth = new Map<string, { c: Cand; sc: number }>();
      for (const c of cands) {
        if (c.fixed_expense_id || used.has(c.id)) continue;
        const sc = score(f, c);
        if (sc < 13) continue;                       // same amount AND at least one matching word
        const m = slotOf(f, monthOfPay(c));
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
    toast.success(`${f.name} for ${isYearly(f) ? year : format(new Date(month), "MMM yyyy")} added to Payments`, onOpenPayment ? { action: { label: "Open", onClick: () => onOpenPayment(String(id)) } } : undefined);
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
    if (!isSlips(edit) && !(Number(edit.amount) > 0)) { toast.error(`Enter the ${isYearly(edit) ? "yearly" : "monthly"} amount`); return; }
    const hasFreq = items.some((i) => "frequency" in i);
    if (isYearly(edit) && !hasFreq && items.length) { toast.error("Run TRILO_fixed_frequency_salary.sql in Supabase to add yearly items"); return; }
    const row = {
      name: edit.name.trim(), category: edit.category ?? "other", amount: isSlips(edit) ? Number(edit.amount || 1) : Number(edit.amount),
      ...(data?.sectionsMissing ? {} : { section_id: edit.section_id || null }),
      due_day: edit.due_day ? Math.min(31, Math.max(1, Number(edit.due_day))) : null,
      ...(hasFreq || isYearly(edit) ? { frequency: isYearly(edit) ? "yearly" : "monthly", due_month: isYearly(edit) ? Number(edit.due_month || Number(month.slice(5, 7))) : null } : {}),
      payee: edit.payee?.trim() || null, project_id: edit.project_id || null, notes: edit.notes?.trim() || null, active: edit.active ?? true,
    };
    setBusy("save");
    const { error } = edit.id ? await sb.from("fixed_expenses").update(row).eq("id", edit.id) : await sb.from("fixed_expenses").insert(row);
    setBusy(null);
    if (error) { toast.error(/frequency|due_month/.test(error.message) ? "Run TRILO_fixed_frequency_salary.sql in Supabase to add yearly items" : error.message); return; }
    toast.success(edit.id ? "Saved" : "Fixed expense added");
    setEdit(null);
    refresh();
  };

  /** salary month on month, straight from the Payslips page, with what was paid for each month */
  const SlipMonths = ({ f }: { f: Fixed }) => {
    const months = Object.entries(data?.slipTotals ?? {}).sort((a, b) => b[0].localeCompare(a[0]));
    if (!months.length) return <p className="basis-full pl-12 text-xs text-ink-muted">No payslips yet — add them on the Payslips page and the month's total shows here.</p>;
    const shown = allSlipMonths ? months : months.slice(0, 6);
    const tot = months.reduce((t, [, v]) => t + v.total, 0);
    return (
      <div className="basis-full pl-12">
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 bg-muted/50 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            <span>Month</span><span className="text-right">Payslips</span><span className="text-right">Total salary</span><span className="text-right">Payment</span>
          </div>
          {shown.map(([m, v]) => {
            return (
              <button key={m} type="button" onClick={() => setMonth(m)} title="Open this month"
                className={`grid w-full grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 border-t border-border px-3 py-1.5 text-left text-sm hover:bg-muted/40 ${m === month ? "bg-primary/5" : ""}`}>
                <span className="font-medium text-ink-primary">{format(new Date(m + "T00:00:00"), "MMMM yyyy")}</span>
                <span className="text-right tabular-nums text-ink-muted">{v.slips}</span>
                <span className="text-right font-semibold tabular-nums text-ink-primary">{inr(v.total)}</span>
                <span className="justify-self-end rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">Linked from payslips ✓</span>
              </button>
            );
          })}
          <div className="flex items-center justify-between border-t border-border bg-muted/30 px-3 py-1.5 text-xs">
            {months.length > 6 ? (
              <button type="button" onClick={() => setAllSlipMonths(!allSlipMonths)} className="font-medium text-primary hover:underline">
                {allSlipMonths ? "Show last 6 months" : `Show all ${months.length} months`}
              </button>
            ) : <span />}
            <span className="text-ink-muted">All months: <b className="text-ink-primary">{inr(tot)}</b></span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5" /> Fixed expenses</DialogTitle>
          <DialogDescription>Monthly or yearly payments like salary, security salary and office rent. Click <b>Pay</b> to put it in Payments (already approved).</DialogDescription>
        </DialogHeader>

        {isLoading ? <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-ink-muted" /></div>
        : data?.missing ? <p className="rounded-lg border border-warning/40 bg-warning-light p-3 text-sm text-warning">Run <b>TRILO_fixed_expenses.sql</b> in Supabase to switch this on.</p>
        : link ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-ink-secondary">Link a payment already in Payments to <b className="text-ink-primary">{link.name}</b> for <b className="text-ink-primary">{isYearly(link) ? `${year} (yearly)` : format(new Date(month), "MMMM yyyy")}</b></p>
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
                    onClick={async () => { setBusy(c.id); try { await linkOne(link, c, slotOf(link, month)); toast.success("Linked"); setLink(null); setLinkQ(""); refresh(); qc.invalidateQueries({ queryKey: ["fixed-candidates"] }); } catch (e: any) { toast.error(e.message); } finally { setBusy(null); } }}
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
            <p className="text-[11px] text-ink-muted">Best matches first (same amount, similar name). Linking doesn't change the payment — it just counts it as {isYearly(link) ? "this year's" : "this month's"} {link.name}.</p>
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
                      <p className="text-[11px] text-ink-muted">→ <b>{x.f.name}</b> · {isYearly(x.f) ? x.month.slice(0, 4) : format(new Date(x.month), "MMM yyyy")} · {x.c.paid_at ? `paid ${format(new Date(x.c.paid_at), "d MMM yyyy")}` : x.c.status.replace("_", " ")}</p>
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
            {isSlips(edit) && <p className="rounded-lg bg-primary/5 p-2.5 text-xs text-ink-secondary">The amount follows the <b>Payslips</b> page: each month it is the total net pay of that month's payslips.</p>}
            <div className={isSlips(edit) ? "hidden" : ""}>
              <p className="mb-1 text-xs font-medium text-ink-secondary">Repeats</p>
              <div className="inline-flex rounded-lg border border-border p-0.5">
                {(["monthly", "yearly"] as const).map((fq) => (
                  <button key={fq} type="button" onClick={() => setEdit({ ...edit, frequency: fq, due_month: fq === "yearly" ? edit.due_month ?? Number(month.slice(5, 7)) : null })}
                    className={`rounded-md px-4 py-1.5 text-sm font-medium ${(edit.frequency ?? "monthly") === fq ? "bg-primary text-primary-foreground" : "text-ink-secondary hover:bg-muted"}`}>
                    {fq === "monthly" ? "Monthly" : "Yearly"}
                  </button>
                ))}
              </div>
            </div>
            <div className={`grid gap-3 ${isSlips(edit) ? "hidden" : isYearly(edit) ? "grid-cols-3" : "grid-cols-2"}`}>
              <label className="block text-xs font-medium text-ink-secondary">{isYearly(edit) ? "Yearly" : "Monthly"} amount (₹) *
                <Input type="number" inputMode="decimal" min={0} value={edit.amount ?? ""} onChange={(e) => setEdit({ ...edit, amount: e.target.value as any })} className="mt-1 h-9" />
              </label>
              {isYearly(edit) && (
                <label className="block text-xs font-medium text-ink-secondary">Due month
                  <select value={edit.due_month ?? Number(month.slice(5, 7))} onChange={(e) => setEdit({ ...edit, due_month: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                    {MONTHS.map((mn, i) => <option key={mn} value={i + 1}>{mn}</option>)}
                  </select>
                </label>
              )}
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
              <div className="inline-flex rounded-lg border border-border p-0.5">
                {(["month", "year"] as const).map((v) => (
                  <button key={v} type="button" onClick={() => setView(v)}
                    className={`rounded-md px-3 py-1 text-xs font-semibold ${view === v ? "bg-primary text-primary-foreground" : "text-ink-secondary hover:bg-muted"}`}>{v === "month" ? "Monthly" : "Yearly"}</button>
                ))}
              </div>
              <div className="inline-flex items-center rounded-lg border border-border">
                <button type="button" className="p-2 text-ink-muted hover:text-ink-primary" onClick={() => setMonth(format(addMonths(new Date(month), view === "year" ? -12 : -1), "yyyy-MM-01"))} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-[110px] text-center text-sm font-semibold text-ink-primary">{view === "year" ? year : format(new Date(month), "MMMM yyyy")}</span>
                <button type="button" className="p-2 text-ink-muted hover:text-ink-primary" onClick={() => setMonth(format(addMonths(new Date(month), view === "year" ? 12 : 1), "yyyy-MM-01"))} aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
              </div>
              <span className="text-xs text-ink-muted">{view === "year" ? `${inr(yearlyCost)} a year` : `${done} of ${dueNow.length} in Payments · ${inr(monthTotal)} this month`}</span>
              <div className="ml-auto flex gap-2">
                {items.length > 0 && <Button size="sm" variant="outline" onClick={() => setMatchOpen(true)}>Map earlier payments</Button>}
                {!data?.sectionsMissing && <Button size="sm" variant="outline" onClick={() => setManage(!manage)}>{manage ? "Done" : "Sections"}</Button>}
                <Button size="sm" className="gap-1.5" onClick={() => setEdit({ category: "other", section_id: sections[0]?.id ?? null, name: sections[0]?.name ?? "", active: true })}><Plus className="h-4 w-4" /> Add item</Button>
              </div>
            </div>
            {data?.sectionsMissing && <p className="text-[11px] text-ink-muted">To add your own sections, run <b>TRILO_fixed_expense_sections.sql</b> in Supabase.</p>}
            {!data?.sectionsMissing && (data?.slipsMissing || !items.some((i) => i.source === "payslips")) && (
              <p className="rounded-lg border border-warning/40 bg-warning-light p-2.5 text-xs text-warning">To show the month-by-month salary from Payslips under <b>Salary</b>, run <b>TRILO_fixed_salary_payslips.sql</b> in Supabase.</p>
            )}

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
              <p className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-ink-muted">No fixed expenses yet. Add Salary, Security salary and Office rent to start.</p>
            ) : view === "year" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[["Expected", yearTot.expected, "text-ink-primary"], ["Paid", yearTot.paid, "text-success"], ["In Payments · to pay", yearTot.inPay, "text-warning"], ["Not raised yet", yearTot.pending, "text-destructive"]].map(([l, v, c]) => (
                    <div key={l as string} className="rounded-xl border border-border p-3">
                      <p className="text-[11px] text-ink-muted">{l}</p>
                      <p className={`text-lg font-bold tabular-nums ${c}`}>{inr(v as number)}</p>
                    </div>
                  ))}
                </div>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {yearRows.map(({ f, pays, paid, inPay, expected, pending }) => (
                    <div key={f.id} className={`p-3 ${f.active ? "" : "opacity-60"}`}>
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                        <p className="min-w-0 flex-1 font-medium text-ink-primary">{f.name}
                          <span className="ml-2 text-[11px] font-normal text-ink-muted">{[sectionName(f.section_id), isYearly(f) ? `Yearly · due ${MONTHS[(f.due_month ?? 1) - 1]}` : "Monthly"].filter(Boolean).join(" · ")}</span></p>
                        <span className="text-xs tabular-nums text-ink-muted">Expected <b className="text-ink-primary">{inr(expected)}</b></span>
                        <span className="text-xs tabular-nums text-success">Paid {inr(paid)}</span>
                        {inPay > 0 && <span className="text-xs tabular-nums text-warning">To pay {inr(inPay)}</span>}
                        {pending > 0 && <span className="text-xs tabular-nums text-destructive">Pending {inr(pending)}</span>}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {MONTHS.map((mn, i) => {
                          const m = `${year}-${String(i + 1).padStart(2, "0")}-01`;
                          const due = dueIn(f, m);
                          const p = isSlips(f) ? (slips(m) ? ({ paid_at: m } as MonthPay) : undefined) : pays.find((x) => x.fixed_month?.slice(0, 10) === m);
                          return (
                            <button key={mn} type="button" disabled={!due && !p} title={`${mn}: ${p ? (p.paid_at ? "paid" : "in Payments, to pay") : due ? "not raised" : "not due"}`}
                              onClick={() => { setMonth(m); setView("month"); }}
                              className={`h-6 w-9 rounded text-[10px] font-semibold ${p ? (p.paid_at ? "bg-success/20 text-success" : "bg-warning/20 text-warning") : due ? "border border-border text-ink-muted hover:bg-muted" : "text-ink-muted/40"}`}>
                              {mn.slice(0, 3)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-ink-muted">Green = paid, amber = in Payments to pay, outlined = not raised yet. Click a month to open it.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {[...sections.map((x) => ({ id: x.id as string | null, name: x.name })), { id: null as string | null, name: data?.sectionsMissing ? "" : "No section" }].map((sec) => {
                  const list = data?.sectionsMissing ? items : items.filter((f) => (f.section_id ?? null) === sec.id);
                  if (!list.length || (data?.sectionsMissing && sec.id !== null)) return null;
                  const SecIcon = iconFor(sec.name);
                  const secTotal = list.filter((f) => f.active && dueIn(f, month)).reduce((t, f) => t + amountFor(f, month), 0);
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
                              <span className="text-xs text-ink-muted">{list.length} · {inr(secTotal)} this month</span>
                            </>
                          )}
                        </div>
                      )}
                      <div className="divide-y divide-border rounded-xl border border-border">
                        {list.map((f) => {
                          const c = { label: sectionName(f.section_id) ?? FIXED_CATEGORIES.find((x) => x.key === f.category)?.label ?? "", icon: iconFor(sectionName(f.section_id) ?? f.category) };
                  const p = payFor(f);
                  const due = dueIn(f, month);
                  return (
                    <div key={f.id} className={`flex flex-wrap items-center gap-3 p-3 ${f.active && (due || p) ? "" : "opacity-60"}`}>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-light text-primary"><c.icon className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink-primary">{f.name}{!f.active && <span className="ml-2 text-[11px] text-ink-muted">(stopped)</span>}</p>
                        <p className="text-xs text-ink-muted">{isSlips(f)
                          ? (slips(month) ? `${slips(month)!.slips} payslip${slips(month)!.slips === 1 ? "" : "s"} · from Payslips` : "No payslips for this month yet · from Payslips")
                          : [c.label, isYearly(f) ? `Yearly · ${MONTHS[(f.due_month ?? 1) - 1]}` : null, f.payee, f.due_day ? `due on the ${ordinal(f.due_day)}` : null].filter(Boolean).join(" · ")}</p>
                      </div>
                      <span className="font-semibold tabular-nums text-ink-primary">{isSlips(f) && !slips(month) ? "—" : inr(amountFor(f, month))}</span>
                      {isSlips(f) ? (
                        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${slips(month) ? "bg-success/15 text-success" : "bg-muted text-ink-muted"}`}
                          title="Linked automatically with the Payslips page">
                          {slips(month) ? "Linked from payslips ✓" : "Waiting for payslips"}
                        </span>
                      ) : p ? (
                        <span className="inline-flex items-center gap-0.5">
                          <button type="button" onClick={() => onOpenPayment?.(p.id)}
                            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${p.paid_at ? "bg-success/15 text-success" : "bg-warning/15 text-warning"}`}>
                            {p.paid_at ? (isYearly(f) ? `Paid for ${year} ✓` : "Paid ✓") : "In Payments · to pay"}
                          </button>
                          <button type="button" onClick={() => unlink(p.id)} title="Unlink this payment from the month" aria-label="Unlink"
                            className="rounded p-1 text-ink-muted hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
                        </span>
                      ) : !due ? (
                        <span className="rounded-full bg-muted px-2.5 py-1 text-xs text-ink-muted">Due in {MONTHS[(f.due_month ?? 1) - 1]}</span>
                      ) : (
                        <span className="inline-flex flex-wrap gap-1.5">
                          {f.active && !(isSlips(f) && !slips(month)) && (
                            <Button size="sm" variant="outline" className="h-8" disabled={busy === f.id} onClick={() => payNow(f)}>
                              {busy === f.id && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} {isYearly(f) ? "Pay this year" : "Pay this month"}
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="h-8 text-xs text-primary" onClick={() => setLink(f)} title="Already paid? Pick that payment from Payments">Link paid one</Button>
                        </span>
                      )}
                      <div className="flex">
                        <button type="button" onClick={() => setEdit(f)} className="p-1.5 text-ink-muted hover:text-ink-primary" aria-label="Edit"><Pencil className="h-4 w-4" /></button>
                        <button type="button" onClick={() => del(f)} className="p-1.5 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-4 w-4" /></button>
                      </div>
                      {isSlips(f) && <SlipMonths f={f} />}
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
