import { useEffect, useMemo, useState } from "react";
import { subProjectLabel, subPathLabel, useSubProjects } from "@/lib/subProjects";
import SubProjectsManager from "@/components/SubProjectsManager";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import {
  Wallet, Plus, X, Paperclip, FileText, CheckCircle2, XCircle, Clock,
  ExternalLink, Loader2, Trash2, ShieldCheck, Download, PauseCircle, PlayCircle, Pencil, CalendarClock } from "lucide-react";
import PaymentComments from "@/components/PaymentComments";
import FixedExpensesDialog from "@/components/FixedExpensesDialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import AnimatedPage, { staggerContainer, staggerItem } from "@/components/AnimatedPage";
import EmptyState from "@/components/EmptyState";
import StatusBadge from "@/components/StatusBadge";
import StatCard from "@/components/StatCard";
import UserAvatar from "@/components/UserAvatar";
import { toast } from "sonner";
import { format } from "date-fns";
import { openFileLink } from "@/lib/nativeFiles";
import { POEditDialog, usePurchaseOrders } from "@/components/PurchaseOrders";
import PaymentPOSplitDialog from "@/components/PaymentPOSplitDialog";
import { usePaymentPOSplits } from "@/components/POShares";
import { billLocation, hasBillFile, downloadBillFile } from "@/lib/paymentBills";

const BUCKET = "payment-bills";

type PaymentRequest = {
  id: string;
  requester_id: string;
  project_id: string | null;
  sub_project?: string | null;   // Electrical / Mechanical / Consumables / Internal / External Transport …
  sub_category?: string | null;  // optional sub-category under the subproject
  purpose: string;
  amount: number;
  bill_path: string;
  bill_name: string | null;
  extra_bills?: { path: string; name: string }[] | null;   // more bill files (the first is bill_path)
  status: "pending_verification" | "pending" | "approved" | "rejected";
  verifier_id: string | null;
  verified_at: string | null;
  paid_at?: string | null;
  paid_by?: string | null;
  receipt_path?: string | null;
  on_hold?: boolean | null;       // admin put it on hold (TRILO_payment_hold.sql)
  hold_reason?: string | null;
  held_by?: string | null;
  held_at?: string | null;
  receipt_name?: string | null;
  original_amount?: number | null;
  fixed_expense_id?: string | null;   // a month of a fixed expense (security salary, office rent …)
  fixed_month?: string | null;   // set once the amount has adjustments (TRILO_payment_adjustments.sql)
  paid_from?: string | null;      // which account the money went out from
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  verify_note?: string | null;   // optional comment from the manager who verified
  created_at: string;
  requester?: { full_name: string; avatar_url: string | null } | null;
  project?: { name: string; color: string } | null;
};

const PAYER_EMAILS = ["anu@triloautomation.com"];
/** Accounts a payment can be paid from (keep in sync with payment_requests.paid_from in the database) */
export const PAID_FROM = [
  { key: "cash", label: "Cash" },
  { key: "expense", label: "Expense account" },
  { key: "chennai", label: "Chennai account" },
  { key: "bangalore", label: "Bangalore account" },
] as const;
export const paidFromLabel = (k?: string | null) => PAID_FROM.find((a) => a.key === k)?.label ?? null;

/** Old payments imported from the bank statement have no requester and no bill file. */
const imported = (r: { bill_path?: string | null }) => (r.bill_path ?? "").startsWith("imported/");
const formatINR = (n: number) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

export default function PaymentsPage() {
  const { profile, user } = useAuth();
  const qc = useQueryClient();

  const isAdmin = profile?.role === "admin" || profile?.role === "super_admin";
  const isAccountant = (profile?.department ?? "").trim().toLowerCase() === "accountant";
  // Anu pays out approved requests and marks them paid
  const isPayer = PAYER_EMAILS.includes((profile?.email ?? "").toLowerCase());
  const canSeeAll = isAdmin || isAccountant || isPayer;
  const subs = useSubProjects();
  const [subManager, setSubManager] = useState(false);              // admins + Anu: manage subprojects / sub-categories

  const [tab, setTab] = useState<"all" | "pending" | "approved" | "rejected" | "topay" | "onhold" | "fixed">("all");
  const [fixedOpen, setFixedOpen] = useState(false);
  const [openAfterLoad, setOpenAfterLoad] = useState<string | null>(null);   // a payment just created from Fixed expenses
  const [holdNote, setHoldNote] = useState<string | null>(null);   // admin typing the hold reason
  const [receiptBusy, setReceiptBusy] = useState(false);
  /** replace (file) or remove (null) the receipt of a paid payment — admins and Anu */
  const changeReceipt = async (r: PaymentRequest, file: File | null) => {
    if (!file && !confirm("Remove the payment receipt? You can attach a new one after.")) return;
    setReceiptBusy(true);
    try {
      let path: string | null = null;
      if (file) {
        path = `receipts/${r.id}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
        if (upErr) throw upErr;
      }
      const { data: old, error } = await (supabase as any).rpc("set_payment_receipt", { p_id: r.id, p_path: path, p_name: file?.name ?? null });
      if (error) {
        if (path) await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
        throw new Error(/set_payment_receipt|schema cache|function/i.test(error.message ?? "") && /exist|find|cache/i.test(error.message ?? "") ? "Run TRILO_payment_receipt_replace.sql in Supabase first" : error.message);
      }
      if (old && old !== path && hasBillFile(old)) await supabase.storage.from(BUCKET).remove([old]).catch(() => {});
      setSelected((s) => (s && s.id === r.id ? ({ ...s, receipt_path: path, receipt_name: file?.name ?? null } as any) : s));
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      qc.invalidateQueries({ queryKey: ["project-expenses"] });
      qc.invalidateQueries({ queryKey: ["payment-comments", r.id] });
      toast.success(file ? "Receipt attached" : "Receipt removed");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't change the receipt");
    } finally {
      setReceiptBusy(false);
    }
  };
  const [editPay, setEditPay] = useState<{ purpose: string; amount: string; sub: string; cat?: string } | null>(null);   // editing the request
  const canEditPay = (r: { requester_id: string; status: string; paid_at?: string | null }) =>
    isAdmin || isPayer || (r.requester_id === user?.id && (r.status === "pending" || r.status === "pending_verification") && !r.paid_at);
  const editMutation = useMutation({
    mutationFn: async (v: { id: string; purpose: string; amount: number; sub: string | null; cat?: string | null }) => {
      const { error } = await (supabase as any).rpc("edit_payment_request", { p_id: v.id, p_purpose: v.purpose, p_amount: v.amount, p_sub_project: v.sub });
      if (error) throw new Error(/edit_payment_request|schema cache|function/i.test(error.message ?? "") && /exist|find|cache/i.test(error.message ?? "") ? "Run TRILO_payment_edit.sql in Supabase first" : error.message);
      if (!subs.missing) {
        const { error: e2 } = await (supabase as any).rpc("set_payment_sub_category", { p_id: v.id, p_sub_category: v.sub ? v.cat || null : null });
        if (e2) throw e2;
      }
    },
    onSuccess: (_d, v) => {
      setSelected((s) => (s && s.id === v.id ? ({ ...s, purpose: v.purpose, amount: v.amount, sub_project: v.sub, sub_category: v.sub ? v.cat || null : null } as any) : s));
      setEditPay(null);
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      qc.invalidateQueries({ queryKey: ["project-expenses"] });
      qc.invalidateQueries({ queryKey: ["payment-comments", v.id] });
      toast.success("Payment request updated");
    },
    onError: (e: any) => toast.error(e.message),
  });
  const [requestOpen, setRequestOpen] = useState(false);
  const [selected, setSelected] = useState<PaymentRequest | null>(null);
  const [rejectNote, setRejectNote] = useState<string | null>(null);
  const [comment, setComment] = useState("");   // optional comment while verifying / approving // manager rejecting: reason being typed
  const [paying, setPaying] = useState(false);                       // Anu: receipt picker open
  const [receipt, setReceipt] = useState<File | null>(null);
  const [paidFrom, setPaidFrom] = useState("");                     // Anu: which account she paid from
  const [accountFilter, setAccountFilter] = useState("all");        // admins: filter paid payments by account

  // everyone's names + roles (for the verifier dropdown and labels)
  const { data: people = [] } = useQuery({
    queryKey: ["payment-people"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_active_profiles");
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; full_name: string; role: string }>;
    },
    staleTime: 5 * 60 * 1000,
  });
  const nameOf = (id?: string | null) => (id ? people.find((p) => p.id === id)?.full_name : undefined);
  const managers = people.filter((p) => p.role === "manager" && p.id !== user?.id)
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const { data: requests = [], isLoading } = useQuery({
    queryKey: ["payment-requests", user?.id, canSeeAll],
    queryFn: async () => {
      // the server sends at most 1000 rows at a time → load page by page so nothing is cut off
      const out: PaymentRequest[] = [];
      for (let from = 0; ; from += 1000) {
        let q = supabase
          .from("payment_requests")
          .select("*, requester:profiles!payment_requests_requester_id_fkey(full_name, avatar_url), project:projects(name, color)")
          .order("created_at", { ascending: false }).order("id")
          .range(from, from + 999);
        // employees see their own requests + the ones they were asked to verify
        if (!canSeeAll) q = q.or(`requester_id.eq.${user!.id},verifier_id.eq.${user!.id}`);
        const { data, error } = await q;
        if (error) throw error;
        out.push(...((data ?? []) as unknown as PaymentRequest[]));
        if (!data || data.length < 1000) break;
      }
      return out;
    },
    enabled: !!user,
  });

  const { data: projects = [] } = useQuery({
    queryKey: ["projects-for-payments"],
    queryFn: async () => {
      const { data, error } = await supabase.from("projects").select("id, name").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const stats = useMemo(() => ({
    total: requests.length,
    pending: requests.filter((r) => r.status === "pending" || r.status === "pending_verification").length,
    approved: requests.filter((r) => r.status === "approved").length,
    rejected: requests.filter((r) => r.status === "rejected").length,
  }), [requests]);

  // "To pay" = approved and not yet paid — but not salary (paid when the payslip is made), expense claims or fixed expenses
  const needsPaying = (r: PaymentRequest) => r.status === "approved" && !r.paid_at && !r.fixed_expense_id && !/\bsalary\b|expense claim/i.test(r.purpose ?? "");
  const filtered = useMemo(
    () => requests
      .filter((r) => tab === "all" || (tab === "fixed" ? !!r.fixed_expense_id : tab === "onhold" ? !!r.on_hold : r.status === tab) || (tab === "pending" && r.status === "pending_verification")
        || (tab === "topay" && needsPaying(r)))
      .filter((r) => accountFilter === "all" || (accountFilter === "none" ? !!r.paid_at && !r.paid_from : r.paid_from === accountFilter)),
    [requests, tab, accountFilter]
  );
  const filteredTotal = useMemo(() => filtered.reduce((s, r) => s + Number(r.amount || 0), 0), [filtered]);

  const openBill = async (path: string) => {
    try {
      await openFileLink(async () => {
        const loc = billLocation(path);
        const { data, error } = await supabase.storage.from(loc.bucket).createSignedUrl(loc.path, 300);
        if (error) throw error;
        return data.signedUrl;
      });
    } catch (e: any) {
      toast.error("Could not open the bill: " + (e?.message ?? ""));
    }
  };

  const downloadBill = async (path: string, name: string) => {
    try { await downloadBillFile(path, name); }
    catch (e: any) { toast.error("Could not download: " + (e?.message ?? "")); }
  };
  const dlBtn = "shrink-0 flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors";

  const reviewMutation = useMutation({
    mutationFn: async ({ id, status, note }: { id: string; status: "approved" | "rejected"; note?: string }) => {
      const { error } = await supabase
        .from("payment_requests")
        .update({ status, reviewed_by: user!.id, reviewed_at: new Date().toISOString(), review_note: note ?? null })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success(vars.status === "approved" ? "Payment request approved" : "Payment request rejected");
      setSelected(null);
      setComment("");
    },
    onError: (e: any) => toast.error("Failed to update: " + (e?.message ?? "")),
  });

  const verifyMutation = useMutation({
    mutationFn: async ({ id, ok, note }: { id: string; ok: boolean; note?: string }) => {
      const { error } = await (supabase as any).rpc("verify_payment_request", { p_id: id, p_ok: ok, p_note: note ?? null });
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success(vars.ok ? "Verified — sent to admins for approval" : "Payment request rejected");
      setRejectNote(null);
      setComment("");
      setSelected(null);
    },
    onError: (e: any) => toast.error("Failed: " + (e?.message ?? "")),
  });
  // admins: change the project of any request (also after approval / payment) — expense tracking follows it
  const projectMutation = useMutation({
    mutationFn: async ({ id, projectId }: { id: string; projectId: string | null }) => {
      const { error } = await (supabase as any).rpc("set_payment_project", { p_id: id, p_project: projectId });
      if (error) {
        if (/set_payment_project|schema cache|function/i.test(error.message ?? "")) throw new Error("run TRILO_payment_move_project.sql first");
        throw error;
      }
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      qc.invalidateQueries({ queryKey: ["project-expenses"] });
      const p = (projects as Array<{ id: string; name: string }>).find((x) => x.id === v.projectId);
      setSelected((s) => (s && s.id === v.id ? { ...s, project_id: v.projectId, project: p ? { ...(s.project ?? {}), name: p.name } : null } as any : s));
      toast.success(`Moved to ${p?.name ?? "No project"}`);
    },
    onError: (e: any) => toast.error("Failed: " + (e?.message ?? "")),
  });
  const accountMutation = useMutation({
    mutationFn: async ({ id, account }: { id: string; account: string }) => {
      const { error } = await (supabase as any).rpc("set_payment_account", { p_id: id, p_paid_from: account });
      if (error) throw error;
    },
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      setSelected((s) => (s && s.id === v.id ? { ...s, paid_from: v.account } : s));
      toast.success("Account saved");
    },
    onError: (e: any) => toast.error("Failed: " + (e?.message ?? "")),
  });
  const paidMutation = useMutation({
    mutationFn: async (id: string) => {
      if (!paidFrom) throw new Error("Choose which account it was paid from");
      // the receipt is optional — it can also be attached later from the payment
      let path: string | null = null;
      if (receipt) {
        path = `receipts/${id}/${Date.now()}_${receipt.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, receipt, { contentType: receipt.type || undefined, upsert: false });
        if (upErr) throw upErr;
      }
      const { error } = await (supabase as any).rpc("mark_payment_paid", { p_id: id, p_receipt_path: path, p_receipt_name: receipt?.name ?? null, p_paid_from: paidFrom });
      if (error) {
        if (path) await supabase.storage.from(BUCKET).remove([path]).catch(() => {});
        throw new Error(/Upload the payment receipt/i.test(error.message ?? "") ? "Run TRILO_payment_receipt_optional.sql in Supabase to make the receipt optional" : error.message);
      }
    },
    onSuccess: () => {
      setPaying(false);
      setReceipt(null);
      setPaidFrom("");
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success("Marked as paid — everyone involved has been notified");
      setSelected(null);
    },
    onError: (e: any) => toast.error("Could not update: " + (e?.message ?? "")),
  });

  const holdMutation = useMutation({
    mutationFn: async ({ id, hold, reason }: { id: string; hold: boolean; reason?: string }) => {
      const { error } = await (supabase as any).rpc("set_payment_hold", { p_id: id, p_hold: hold, p_reason: reason ?? null });
      if (error) throw error;
      return { id, hold, reason };
    },
    onSuccess: ({ id, hold, reason }) => {
      setHoldNote(null);
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      qc.invalidateQueries({ queryKey: ["payment-comments", id] });
      setSelected((s) => (s && s.id === id ? { ...s, on_hold: hold, ...(hold ? { hold_reason: reason ?? null, held_by: user?.id ?? null, held_at: new Date().toISOString() } : {}) } : s));
      toast.success(hold ? "Payment put on hold — the requester and accounts have been asked to respond" : "Hold released");
    },
    onError: (e: any) => toast.error(/does not exist|schema cache/i.test(e?.message ?? "") ? "On hold isn't set up yet — run TRILO_payment_hold.sql" : e?.message ?? "Couldn't update"),
  });

  const waitingForMe = requests.filter((r) => r.status === "pending_verification" && r.verifier_id === user?.id).length;

  const deleteMutation = useMutation({
    mutationFn: async (r: PaymentRequest) => {
      const { data, error } = await supabase.from("payment_requests").delete().eq("id", r.id).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error("not allowed (run the admin-delete SQL in Supabase)");
      const paths = [r.bill_path, ...(r.extra_bills ?? []).map((b) => b.path)].filter((x) => hasBillFile(x) && !x.startsWith("form-attachments:"));   // the claim's bills stay with the form
      if (paths.length) await supabase.storage.from(BUCKET).remove(paths).catch(() => {});
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payment-requests"] });
      toast.success("Payment request deleted");
      setSelected(null);
    },
    onError: (e: any) => toast.error("Failed to delete: " + (e?.message ?? "")),
  });

  const confirmDelete = (r: PaymentRequest) => {
    if (window.confirm(`Delete "${r.purpose}" (${formatINR(r.amount)})? This cannot be undone.`)) {
      deleteMutation.mutate(r);
    }
  };

  const tabs = [
    { key: "all" as const, label: "All" },
    { key: "pending" as const, label: `Pending (${stats.pending})${waitingForMe ? ` · ${waitingForMe} to verify` : ""}` },
    { key: "approved" as const, label: "Approved" },
    { key: "rejected" as const, label: "Rejected" },
    ...(requests.some((r) => r.on_hold) || isAdmin ? [{ key: "onhold" as const, label: `On hold (${requests.filter((r) => r.on_hold).length})` }] : []),
    ...(isPayer || isAdmin || isAccountant
      ? [{ key: "topay" as const, label: `To pay (${requests.filter(needsPaying).length})` }] : []),
    ...((isPayer || isAdmin) && requests.some((r) => r.fixed_expense_id)
      ? [{ key: "fixed" as const, label: `Fixed (${requests.filter((r) => r.fixed_expense_id).length})` }] : []),
  ];
  // open a payment created from Fixed expenses once the list has it
  useEffect(() => {
    if (!openAfterLoad) return;
    const r = requests.find((x) => x.id === openAfterLoad);
    if (r) { setSelected(r); setOpenAfterLoad(null); setFixedOpen(false); }
  }, [openAfterLoad, requests]);

  return (
    <AnimatedPage>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
        <div>
          <h1 className="font-heading text-xl sm:text-[28px] font-bold text-ink-primary">Payments</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            {canSeeAll ? "Review and track payment requests across the team." : "Request a payment and track its approval."}
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
        {(isAdmin || isPayer) && (
          <Button variant="outline" onClick={() => setFixedOpen(true)} className="gap-2">
            <CalendarClock className="h-4 w-4" /> Fixed expenses
          </Button>
        )}
        {(isAdmin || isPayer) && (
          <Button variant="outline" onClick={() => setSubManager(true)} className="hidden sm:inline-flex">Subprojects</Button>
        )}
        <Button onClick={() => setRequestOpen(true)} className="gap-2 shrink-0">
          <Plus className="h-4 w-4" /> Request Payment
        </Button>
        </div>
      </div>
      {subManager && <SubProjectsManager open={subManager} onClose={() => setSubManager(false)} />}
      {(isAdmin || isPayer) && (
        <FixedExpensesDialog open={fixedOpen} onClose={() => setFixedOpen(false)}
          projects={(projects as Array<{ id: string; name: string }>) ?? []}
          onOpenPayment={(id) => setOpenAfterLoad(id)} />
      )}

      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6">
        <StatCard title="Total Requests" value={stats.total} icon={Wallet} />
        <StatCard title="Pending" value={stats.pending} icon={Clock} iconBg="bg-warning-light" iconColor="text-warning" />
        <StatCard title="Approved" value={stats.approved} icon={CheckCircle2} iconBg="bg-success-light" iconColor="text-success" />
        <StatCard title="Rejected" value={stats.rejected} icon={XCircle} iconBg="bg-destructive-light" iconColor="text-destructive" />
      </motion.div>

      {/* Filter — Select on mobile, tab strip on larger screens */}
      <div className="mb-4">
        <div className="sm:hidden">
          <Select value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
            <SelectTrigger className="h-9 text-xs w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              {tabs.map((t) => (
                <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="hidden sm:flex gap-1 border-b border-border overflow-x-auto no-scrollbar">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`relative px-4 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${tab === t.key ? "text-primary" : "text-ink-muted hover:text-ink-secondary"}`}
            >
              {t.label}
              {tab === t.key && (
                <motion.div layoutId="payments-tab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />
              )}
            </button>
          ))}
        </div>
      </div>

      {canSeeAll && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-ink-muted">Paid from</span>
          <Select value={accountFilter} onValueChange={setAccountFilter}>
            <SelectTrigger className="h-8 w-[190px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All accounts</SelectItem>
              {PAID_FROM.map((a) => <SelectItem key={a.key} value={a.key}>{a.label}</SelectItem>)}
              <SelectItem value="none">Paid — account not set</SelectItem>
            </SelectContent>
          </Select>
          {accountFilter !== "all" && (
            <span className="text-xs text-ink-secondary">
              {filtered.length} payment{filtered.length === 1 ? "" : "s"} · <span className="font-semibold text-ink-primary">{formatINR(filteredTotal)}</span>
            </span>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 rounded-xl bg-muted animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={requests.length === 0 ? "No payment requests yet" : "Nothing here"}
          description={
            requests.length === 0
              ? "Attach a bill, pick a project, and submit your first request."
              : "Try a different filter."
          }
          actionLabel={requests.length === 0 ? "Request Payment" : undefined}
          onAction={requests.length === 0 ? () => setRequestOpen(true) : undefined}
        />
      ) : (
        <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="space-y-2">
          {filtered.map((r) => (
            <motion.div
              key={r.id}
              variants={staggerItem}
              onClick={() => setSelected(r)}
              className="rounded-xl border border-border bg-card p-4 shadow-sm hover:shadow-md transition-shadow cursor-pointer"
            >
              <div className="flex items-start gap-3">
                {(canSeeAll || r.requester_id !== user?.id) && !imported(r) && (
                  <UserAvatar name={r.requester?.full_name ?? nameOf(r.requester_id) ?? ""} avatarUrl={r.requester?.avatar_url} size="sm" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-ink-primary truncate">{r.purpose}</p>
                    <StatusBadge status={r.status} />
                    {r.on_hold && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-warning"><PauseCircle className="h-3 w-3" /> On hold</span>
                    )}
                    {r.paid_at ? (
                      <span className="inline-flex items-center rounded-full bg-success-light px-2.5 py-0.5 text-xs font-semibold text-success">₹ Paid</span>
                    ) : r.status === "approved" ? (
                      <span className="inline-flex items-center rounded-full bg-warning-light px-2.5 py-0.5 text-xs font-medium text-warning">Payment pending</span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                    {(canSeeAll || r.requester_id !== user?.id) && !imported(r) && <span className="truncate">{r.requester?.full_name ?? nameOf(r.requester_id)}</span>}
                    {imported(r) && <span className="truncate">From bank statement · {format(new Date(r.created_at), "d MMM yyyy")}</span>}
                    {r.status === "pending_verification" && r.verifier_id && (
                      <span className="truncate">{r.verifier_id === user?.id ? "Waiting for your verification" : `Verifier: ${nameOf(r.verifier_id) ?? "—"}`}</span>
                    )}
                    {r.verified_at && r.verifier_id && (
                      <span className="truncate text-success">✓ Verified by {nameOf(r.verifier_id) ?? "—"}</span>
                    )}
                    {r.status === "approved" && r.reviewed_by && (
                      <span className="truncate text-success">✓ Approved by {nameOf(r.reviewed_by) ?? "—"}</span>
                    )}
                    {r.paid_at && (
                      <span className="truncate text-success">✓ Paid by {nameOf(r.paid_by) ?? "Accounts"}{paidFromLabel(r.paid_from) ? ` · ${paidFromLabel(r.paid_from)}` : ""}</span>
                    )}
                    {r.status === "rejected" && r.reviewed_by && (
                      <span className="truncate text-destructive">✗ Rejected by {nameOf(r.reviewed_by) ?? "—"}</span>
                    )}
                    {r.fixed_expense_id && <span className="shrink-0 rounded-full bg-accent-light px-1.5 py-0.5 text-[10px] font-semibold text-primary">Fixed · monthly</span>}
                    {r.project?.name && <span className="truncate">{r.project.name}{r.sub_project ? ` · ${subPathLabel(r.sub_project, r.sub_category)}` : ""}</span>}
                    {!r.project?.name && r.sub_project && <span className="truncate">{subPathLabel(r.sub_project, r.sub_category)}</span>}
                    <span>{format(new Date(r.created_at), "MMM d, yyyy")}</span>
                  </div>
                </div>
                <p className="shrink-0 font-heading text-base font-bold text-ink-primary">{formatINR(r.amount)}</p>
                {isAdmin && (
                  <button
                    onClick={(e) => { e.stopPropagation(); confirmDelete(r); }}
                    disabled={deleteMutation.isPending}
                    className="shrink-0 -mr-1 rounded-md p-1.5 text-ink-muted hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                    title="Delete request"
                    aria-label="Delete request"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </motion.div>
          ))}
        </motion.div>
      )}

      <RequestPaymentModal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        projects={projects}
        managers={managers}
        fixedVerifier={(profile?.email ?? "").toLowerCase() === "production@triloautomation.com" ? "Hari" : null}
        skipVerification={(profile?.email ?? "").toLowerCase() !== "production@triloautomation.com" && ["manager", "admin", "super_admin"].includes(profile?.role ?? "")}
        userId={user?.id ?? ""}
        onDone={() => qc.invalidateQueries({ queryKey: ["payment-requests"] })}
      />

      <AnimatePresence>
        {selected && (
          <>
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/40 z-40" onClick={() => { setSelected(null); setRejectNote(null); setComment(""); setPaying(false); setReceipt(null); setHoldNote(null); setEditPay(null); }}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4"
            >
              <div className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4 max-h-[85vh] overflow-y-auto">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-lg font-semibold text-ink-primary truncate">{selected.purpose}</h3>
                    <p className="text-xs text-ink-muted mt-0.5">
                      {format(new Date(selected.created_at), "MMM d, yyyy 'at' h:mm a")}
                    </p>
                  </div>
                  <button onClick={() => { setSelected(null); setRejectNote(null); setComment(""); setPaying(false); setReceipt(null); setHoldNote(null); setEditPay(null); }} className="text-ink-muted hover:text-ink-primary shrink-0">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                {editPay ? (
                  <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
                    <label className="block text-xs font-medium text-ink-muted">What is it for *
                      <Input value={editPay.purpose} onChange={(e) => setEditPay({ ...editPay, purpose: e.target.value })} className="mt-1 h-9" />
                    </label>
                    <label className="block text-xs font-medium text-ink-muted">Amount (₹) *
                      <Input type="number" inputMode="decimal" min={0} step="0.01" value={editPay.amount} disabled={!!selected.paid_at && !(isAdmin || isPayer)}
                        onChange={(e) => setEditPay({ ...editPay, amount: e.target.value })} className="mt-1 h-9" />
                      {selected.paid_at && <span className="mt-1 block text-[11px]">{isAdmin || isPayer ? "Already paid — changing the amount changes the paid figure in Payments and project expenses." : "Already paid — only an admin or Anu can change the amount."}</span>}
                    </label>
                    <div className="text-xs font-medium text-ink-muted">
                      <span className="flex items-center justify-between">Subproject
                        {(isAdmin || isPayer) && <button type="button" onClick={() => setSubManager(true)} className="text-[11px] font-medium text-primary hover:underline">Manage list</button>}
                      </span>
                      <Select value={editPay.sub || "__none__"} onValueChange={(v) => setEditPay({ ...editPay, sub: v === "__none__" ? "" : v, cat: "" })}>
                        <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="Select a subproject" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">None</SelectItem>
                          {subs.tops.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    {editPay.sub && subs.childrenOf(editPay.sub).length > 0 && (
                      <div className="text-xs font-medium text-ink-muted">Sub-category
                        <Select value={editPay.cat || "__none__"} onValueChange={(v) => setEditPay({ ...editPay, cat: v === "__none__" ? "" : v })}>
                          <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="Select a sub-category" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">None</SelectItem>
                            {subs.childrenOf(editPay.sub).map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                    <p className="text-[11px] text-ink-muted">The change is noted in the comments below. Project and PO are changed in their own boxes.</p>
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditPay(null)} disabled={editMutation.isPending}>Cancel</Button>
                      <Button size="sm" disabled={editMutation.isPending || !editPay.purpose.trim() || !(Number(editPay.amount) > 0)}
                        onClick={() => editMutation.mutate({ id: selected.id, purpose: editPay.purpose.trim(), amount: Number(editPay.amount), sub: editPay.sub || null, cat: editPay.cat || null })}>
                        {editMutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Save changes
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
                    <span className="text-sm text-ink-secondary">Amount</span>
                    <span className="ml-auto text-right">
                      <span className="block font-heading text-lg font-bold text-ink-primary">{formatINR(selected.amount)}</span>
                      {selected.original_amount != null && Number(selected.original_amount) !== Number(selected.amount) && (
                        <span className="block text-[11px] text-ink-muted">adjusted from {formatINR(Number(selected.original_amount))}</span>
                      )}
                    </span>
                    {canEditPay(selected as any) && !imported(selected) && (
                      <Button variant="outline" size="sm" className="h-7 gap-1 px-2" title="Edit this request"
                        onClick={() => setEditPay({ purpose: selected.purpose ?? "", amount: String(selected.amount ?? ""), sub: selected.sub_project ?? "", cat: selected.sub_category ?? "" })}>
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Button>
                    )}
                  </div>
                )}

                {!editPay && (
                  <PaymentAdjustments payment={selected} canEdit={isAdmin || isPayer}
                    onChanged={(amount, original) => {
                      setSelected((s) => (s && s.id === selected.id ? ({ ...s, amount, original_amount: original } as any) : s));
                      qc.invalidateQueries({ queryKey: ["payment-requests"] });
                      qc.invalidateQueries({ queryKey: ["project-expenses"] });
                      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
                      qc.invalidateQueries({ queryKey: ["payment-comments", selected.id] });
                    }} />
                )}

                {selected.on_hold && (
                  <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
                    <p className="flex items-center gap-1.5 font-semibold text-warning"><PauseCircle className="h-4 w-4" /> On hold</p>
                    {selected.hold_reason && <p className="mt-1 whitespace-pre-wrap text-ink-primary">{selected.hold_reason}</p>}
                    <p className="mt-1 text-xs text-ink-muted">
                      {nameOf(selected.held_by) ? `By ${nameOf(selected.held_by)}` : ""}{selected.held_at ? ` · ${format(new Date(selected.held_at), "d MMM, h:mm a")}` : ""}
                      {" · "}It can't be approved or paid until the hold is released. Reply in the comments below.
                    </p>
                  </div>
                )}

                <div className="space-y-2 text-sm">
                  {(canSeeAll || selected.requester_id !== user?.id) && !imported(selected) && (
                    <div className="flex items-center justify-between">
                      <span className="text-ink-muted">Requested by</span>
                      <span className="text-ink-primary font-medium">{selected.requester?.full_name ?? nameOf(selected.requester_id) ?? "—"}</span>
                    </div>
                  )}
                  {selected.verifier_id && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink-muted">Verified by</span>
                      <span className="text-ink-primary font-medium text-right">
                        {nameOf(selected.verifier_id) ?? "—"}
                        <span className="block text-xs font-normal text-ink-muted">
                          {selected.verified_at ? `✓ Verified ${format(new Date(selected.verified_at), "MMM d, h:mm a")}`
                            : selected.status === "pending_verification" ? "Waiting for verification"
                            : selected.status === "rejected" && selected.reviewed_by === selected.verifier_id ? "Rejected" : ""}
                        </span>
                      </span>
                    </div>
                  )}
                  {(selected.status === "approved" || (selected.status === "rejected" && selected.reviewed_by !== selected.verifier_id)) && selected.reviewed_by && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink-muted">{selected.status === "approved" ? "Approved by" : "Rejected by"}</span>
                      <span className="text-ink-primary font-medium text-right">
                        {nameOf(selected.reviewed_by) ?? "—"}
                        {selected.reviewed_at && (
                          <span className="block text-xs font-normal text-ink-muted">{format(new Date(selected.reviewed_at), "MMM d, h:mm a")}</span>
                        )}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-ink-muted">Project</span>
                    {isAdmin ? (
                      <Select value={(selected as any).project_id ?? "__none__"} disabled={projectMutation.isPending}
                        onValueChange={(v) => projectMutation.mutate({ id: selected.id, projectId: v === "__none__" ? null : v })}>
                        <SelectTrigger className="h-8 w-[200px] text-xs"><SelectValue placeholder="Choose project" /></SelectTrigger>
                        <SelectContent className="max-h-72">
                          <SelectItem value="__none__">No project</SelectItem>
                          {(projects as Array<{ id: string; name: string }>).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-ink-primary font-medium truncate max-w-[200px]">{selected.project?.name ?? "—"}</span>
                    )}
                  </div>
                  <SelectedPO payment={selected as any} isAdmin={isAdmin} canSplit={isAdmin || isPayer} onChanged={(po) => {
                    setSelected((s) => (s && s.id === selected.id ? ({ ...s, po_id: po } as any) : s));
                    qc.invalidateQueries({ queryKey: ["payment-requests"] });
                    qc.invalidateQueries({ queryKey: ["project-expenses"] });
                  }} />
                  <div className="flex items-center justify-between">
                    <span className="text-ink-muted">Subproject</span>
                    <span className="text-ink-primary font-medium">{subPathLabel(selected.sub_project, selected.sub_category) || "—"}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-ink-muted">Status</span>
                    <StatusBadge status={selected.status} />
                  </div>
                  {selected.status === "approved" && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink-muted">Payment</span>
                      {selected.paid_at ? (
                        <span className="text-right font-medium text-success">
                          ✓ Payment done
                          <span className="block text-xs font-normal text-ink-muted">
                            by {nameOf(selected.paid_by) ?? "Accounts"} · {format(new Date(selected.paid_at), "MMM d, h:mm a")}
                          </span>
                        </span>
                      ) : (
                        <span className="text-right font-medium text-warning">Not paid yet</span>
                      )}
                    </div>
                  )}
                  {selected.paid_at && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-ink-muted">Paid from</span>
                      {isPayer || isAdmin ? (
                        <Select value={selected.paid_from ?? ""} onValueChange={(v) => accountMutation.mutate({ id: selected.id, account: v })}>
                          <SelectTrigger className="h-8 w-[180px] text-xs"><SelectValue placeholder="Choose account" /></SelectTrigger>
                          <SelectContent>
                            {PAID_FROM.map((a) => <SelectItem key={a.key} value={a.key}>{a.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-ink-primary font-medium">{paidFromLabel(selected.paid_from) ?? "—"}</span>
                      )}
                    </div>
                  )}
                  {selected.verify_note && (
                    <div className="pt-1">
                      <span className="text-ink-muted">Comment from {nameOf(selected.verifier_id) ?? "verifier"}: </span>
                      <span className="text-ink-primary whitespace-pre-wrap">{selected.verify_note}</span>
                    </div>
                  )}
                  {selected.review_note && (
                    <div className="pt-1">
                      <span className="text-ink-muted">
                        {selected.status === "rejected" ? "Reason" : "Comment"}{selected.reviewed_by ? ` from ${nameOf(selected.reviewed_by) ?? "—"}` : ""}:{" "}
                      </span>
                      <span className="text-ink-primary whitespace-pre-wrap">{selected.review_note}</span>
                    </div>
                  )}
                </div>

                {!imported(selected) && [{ path: selected.bill_path, name: selected.bill_name ?? "Bill" }, ...(selected.extra_bills ?? [])].filter((b) => hasBillFile(b.path)).map((b, i, all) => (
                  <div key={b.path} className="flex gap-2">
                    <button
                      onClick={() => openBill(b.path)}
                      className="flex-1 flex items-center justify-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-2.5 text-sm font-medium text-ink-primary hover:bg-muted transition-colors"
                    >
                      <FileText className="h-4 w-4" /> {all.length > 1 ? `View bill ${i + 1} of ${all.length}` : "View attached bill"} <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => downloadBill(b.path, b.name || `Bill ${i + 1}`)} title="Download bill"
                      className={`${dlBtn} border-border bg-muted/30 text-ink-primary hover:bg-muted`}>
                      <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download</span>
                    </button>
                  </div>
                ))}

                {selected.receipt_path && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => openBill(selected.receipt_path!)}
                      className="flex-1 flex items-center justify-center gap-2 rounded-lg border border-success/40 bg-success-light px-4 py-2.5 text-sm font-medium text-success hover:opacity-90 transition-opacity"
                    >
                      <FileText className="h-4 w-4" /> View payment receipt <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => downloadBill(selected.receipt_path!, selected.receipt_name || `Payment receipt - ${selected.purpose}`.slice(0, 80))}
                      title="Download payment receipt"
                      className={`${dlBtn} border-success/40 bg-success-light text-success hover:opacity-90`}>
                      <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download</span>
                    </button>
                  </div>
                )}
                {(isPayer || isAdmin) && selected.paid_at && !imported(selected) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 font-medium text-ink-secondary hover:bg-muted ${receiptBusy ? "pointer-events-none opacity-50" : ""}`}>
                      {receiptBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
                      {selected.receipt_path ? "Replace receipt" : "Attach payment receipt"}
                      <input type="file" accept="image/*,.pdf" className="hidden" disabled={receiptBusy}
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) changeReceipt(selected, f); }} />
                    </label>
                    {selected.receipt_path && (
                      <button type="button" disabled={receiptBusy} onClick={() => changeReceipt(selected, null)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-destructive/30 px-2.5 py-1.5 font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50">
                        <Trash2 className="h-3.5 w-3.5" /> Remove receipt
                      </button>
                    )}
                  </div>
                )}

                {isPayer && selected.status === "approved" && !selected.paid_at && !selected.on_hold && (
                  !paying ? (
                    <Button className="w-full gap-1.5 bg-success hover:bg-success/90 text-white" onClick={() => setPaying(true)}>
                      <CheckCircle2 className="h-4 w-4" /> Payment done
                    </Button>
                  ) : (
                    <div className="space-y-2 rounded-lg border border-border p-3">
                      <p className="text-xs font-medium text-ink-muted">Paid from *</p>
                      <div className="grid grid-cols-2 gap-2">
                        {PAID_FROM.map((a) => (
                          <button key={a.key} type="button" onClick={() => setPaidFrom(a.key)}
                            className={`h-9 rounded-md border text-xs font-medium transition-colors ${paidFrom === a.key ? "border-primary bg-accent-light text-primary" : "border-input text-ink-secondary hover:bg-muted"}`}>
                            {a.label}
                          </button>
                        ))}
                      </div>
                      <p className="pt-1 text-xs font-medium text-ink-muted">Upload the payment receipt <span className="font-normal">(optional — you can attach it later)</span></p>
                      <div className="relative">
                        <label className="flex items-center gap-2 w-full text-sm rounded-md border border-dashed border-border bg-background px-3 py-3 pr-10 cursor-pointer hover:bg-muted/40 transition-colors">
                          <Paperclip className="h-4 w-4 text-ink-muted shrink-0" />
                          <span className="truncate text-ink-secondary">{receipt ? receipt.name : "Tap to choose a photo or PDF of the receipt"}</span>
                          <input type="file" accept="image/*,.pdf" className="hidden"
                            onChange={(e) => { setReceipt(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                        </label>
                        {receipt && (
                          <button type="button" onClick={() => setReceipt(null)} aria-label="Remove receipt"
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-ink-muted hover:text-destructive hover:bg-destructive/10">
                            <X className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Button variant="outline" className="flex-1" disabled={paidMutation.isPending}
                          onClick={() => { setPaying(false); setReceipt(null); setPaidFrom(""); }}>Cancel</Button>
                        <Button className="flex-1 gap-1.5 bg-success hover:bg-success/90 text-white" disabled={!paidFrom || paidMutation.isPending}
                          onClick={() => paidMutation.mutate(selected.id)}>
                          {paidMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          {paidMutation.isPending ? "Saving…" : "Confirm payment"}
                        </Button>
                      </div>
                    </div>
                  )
                )}

                {selected.status === "pending_verification" && selected.verifier_id === user?.id && !isAdmin && !selected.on_hold && (
                  rejectNote === null ? (
                    <div className="space-y-2 pt-2">
                    <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2}
                      placeholder="Comment (optional)" />
                    <div className="flex gap-3">
                      <Button variant="outline" className="flex-1 gap-1.5" disabled={verifyMutation.isPending}
                        onClick={() => setRejectNote(comment)}>
                        <XCircle className="h-4 w-4" /> Reject
                      </Button>
                      <Button className="flex-1 gap-1.5" disabled={verifyMutation.isPending}
                        onClick={() => verifyMutation.mutate({ id: selected.id, ok: true, note: comment.trim() || undefined })}>
                        <ShieldCheck className="h-4 w-4" /> Verified
                      </Button>
                    </div>
                    </div>
                  ) : (
                    <div className="space-y-2 pt-2">
                      <Textarea value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} rows={2}
                        placeholder="Why is this bill being rejected?" autoFocus />
                      <div className="flex gap-3">
                        <Button variant="outline" className="flex-1" onClick={() => setRejectNote(null)}>Cancel</Button>
                        <Button variant="destructive" className="flex-1" disabled={!rejectNote.trim() || verifyMutation.isPending}
                          onClick={() => verifyMutation.mutate({ id: selected.id, ok: false, note: rejectNote })}>
                          Reject
                        </Button>
                      </div>
                    </div>
                  )
                )}

                {isAdmin && !selected.on_hold && (selected.status === "pending" || selected.status === "pending_verification") && (
                  <div className="space-y-2 pt-2">
                  {selected.status === "pending_verification" && (
                    <p className="rounded-md bg-warning-light px-3 py-2 text-xs text-warning">Not verified yet — as admin you can approve or reject it now, without waiting for verification.</p>
                  )}
                  <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2}
                    placeholder="Comment (optional)" />
                  <div className="flex gap-3">
                    <Button
                      variant="outline"
                      className="flex-1 gap-1.5"
                      disabled={reviewMutation.isPending}
                      onClick={() => reviewMutation.mutate({ id: selected.id, status: "rejected", note: comment.trim() || undefined })}
                    >
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                    <Button
                      className="flex-1 gap-1.5"
                      disabled={reviewMutation.isPending}
                      onClick={() => reviewMutation.mutate({ id: selected.id, status: "approved", note: comment.trim() || undefined })}
                    >
                      <CheckCircle2 className="h-4 w-4" /> Approve
                    </Button>
                  </div>
                  </div>
                )}

                {isAdmin && !selected.paid_at && selected.status !== "rejected" && !imported(selected) && (
                  selected.on_hold ? (
                    <Button variant="outline" className="w-full gap-1.5 border-success/40 text-success hover:bg-success/10 hover:text-success"
                      disabled={holdMutation.isPending} onClick={() => holdMutation.mutate({ id: selected.id, hold: false })}>
                      {holdMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />} Release hold
                    </Button>
                  ) : holdNote === null ? (
                    <Button variant="outline" className="w-full gap-1.5 border-warning/50 text-warning hover:bg-warning/10 hover:text-warning"
                      onClick={() => setHoldNote("")}>
                      <PauseCircle className="h-4 w-4" /> Put on hold
                    </Button>
                  ) : (
                    <div className="space-y-2 rounded-lg border border-warning/50 p-3">
                      <p className="text-xs font-medium text-ink-muted">Why is it on hold? (the requester and accounts are asked to reply)</p>
                      <Textarea value={holdNote} onChange={(e) => setHoldNote(e.target.value)} rows={2} autoFocus placeholder="e.g. Need the GST bill / confirm the vendor's bank details" />
                      <div className="flex gap-2">
                        <Button variant="outline" className="flex-1" onClick={() => setHoldNote(null)}>Cancel</Button>
                        <Button className="flex-1 gap-1.5 bg-warning text-white hover:bg-warning/90" disabled={!holdNote.trim() || holdMutation.isPending}
                          onClick={() => holdMutation.mutate({ id: selected.id, hold: true, reason: holdNote.trim() })}>
                          {holdMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />} Put on hold
                        </Button>
                      </div>
                    </div>
                  )
                )}

                {!imported(selected) && user && (
                  <PaymentComments paymentId={selected.id} userId={user.id} nameOf={nameOf} onHold={!!selected.on_hold} />
                )}

                {isAdmin && (
                  <Button
                    variant="outline"
                    className="w-full gap-1.5 text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                    disabled={deleteMutation.isPending}
                    onClick={() => confirmDelete(selected)}
                  >
                    <Trash2 className="h-4 w-4" /> {deleteMutation.isPending ? "Deleting..." : "Delete request"}
                  </Button>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </AnimatedPage>
  );
}

// ─── Request Payment Modal ─────────────────────────────────────────────────
function RequestPaymentModal({
  open, onClose, projects, managers, skipVerification, fixedVerifier, userId, onDone,
}: {
  fixedVerifier?: string | null;   // production@ → always verified by Hari (set by the database)
  skipVerification: boolean;   // managers / admins: straight to the admins
  open: boolean;
  onClose: () => void;
  projects: { id: string; name: string }[];
  managers: { id: string; full_name: string }[];
  userId: string;
  onDone: () => void;
}) {
  const [projectId, setProjectId] = useState<string>("");
  const [subProject, setSubProject] = useState<string>("");
  const [subCategory, setSubCategory] = useState<string>("");
  const subs = useSubProjects();
  const { profile: me } = useAuth();
  const canManageSubs = me?.role === "admin" || me?.role === "super_admin" || PAYER_EMAILS.includes((me?.email ?? "").toLowerCase());
  const [subManager, setSubManager] = useState(false);
  const [poId, setPoId] = useState<string>("");          // optional: the purchase order this payment is against
  const [poWhole, setPoWhole] = useState(false);         // shared PO: payment for the whole PO (split across its projects)
  const { data: poOptions = [] } = useQuery({
    queryKey: ["po-options", projectId],
    enabled: !!projectId,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("project_po_options", { p_project: projectId });
      if (error) return [] as Array<{ id: string; po_number: string; kind: string; party: string | null; shared?: boolean }>;
      return (data ?? []) as Array<{ id: string; po_number: string; kind: string; party: string | null; shared?: boolean }>;
    },
  });
  const selectedPOShared = !!poOptions.find((o) => o.id === poId)?.shared;
  const [purpose, setPurpose] = useState("");
  const [amount, setAmount] = useState("");
  const [files, setFiles] = useState<File[]>([]);   // any number of bill files
  const [verifierId, setVerifierId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setProjectId("");
    setSubProject(""); setSubCategory("");
    setPoId("");
    setPurpose("");
    setAmount("");
    setFiles([]);
    setVerifierId("");
  };

  const handleSubmit = async () => {
    if (!purpose.trim()) return toast.error("Enter the purpose of this payment");
    if (!amount || Number(amount) <= 0) return toast.error("Enter a valid amount");
    if (!files.length) return toast.error("Attach the bill");
    if (!skipVerification && !fixedVerifier && !verifierId) return toast.error("Choose the manager who will verify the bill");
    if (!userId) return toast.error("You must be logged in");

    setSubmitting(true);
    try {
      // upload every bill (a dropped mobile connection shows up as "Failed to fetch" — retry each a couple of times)
      const uploaded: { path: string; name: string }[] = [];
      const cleanup = () => uploaded.length && supabase.storage.from(BUCKET).remove(uploaded.map((u) => u.path)).catch(() => {});
      for (const [i, file] of files.entries()) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${userId}/${Date.now()}_${i}_${safeName}`;
        let upErr: any = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            ({ error: upErr } = await supabase.storage
              .from(BUCKET)
              .upload(path, file, { contentType: file.type || undefined, upsert: false }));
          } catch (e) { upErr = e; }
          // an earlier attempt got through but its reply was lost → the file is already there
          if (attempt > 0 && upErr && /exists|duplicate/i.test(String(upErr?.message ?? ""))) upErr = null;
          if (!upErr || !/fetch|network|load failed/i.test(String(upErr?.message ?? upErr))) break;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
        if (upErr) { await cleanup(); throw upErr; }
        uploaded.push({ path, name: file.name });
      }
      const [first, ...rest] = uploaded;

      const { error: insErr } = await supabase.from("payment_requests").insert({
        requester_id: userId,
        project_id: projectId || null,
        ...(subProject ? { sub_project: subProject } : {}),   // only sent when chosen
        ...(subProject && subCategory ? { sub_category: subCategory } : {}),
        ...(poId && projectId ? { po_id: poId } : {}),         // only sent when chosen
        ...(poId && projectId && selectedPOShared && poWhole ? { po_whole: true } : {}),
        purpose: purpose.trim(),
        amount: Number(amount),
        bill_path: first.path,
        bill_name: first.name,
        extra_bills: rest,
        // production@: the database sets Hari as the verifier
        verifier_id: skipVerification || fixedVerifier ? null : verifierId,
        status: skipVerification ? "pending" : "pending_verification",
      } as any);
      if (insErr) {
        await cleanup();
        throw insErr;
      }

      toast.success(fixedVerifier ? `Sent to ${fixedVerifier} for approval` : skipVerification ? "Payment request sent to the admins for approval"
        : `Sent to ${managers.find((m) => m.id === verifierId)?.full_name ?? "the manager"} for verification`);
      reset();
      onDone();
      onClose();
    } catch (e: any) {
      const msg = String(e?.message ?? "");
      toast.error(/failed to fetch|network|load failed/i.test(msg)
        ? "Could not reach the server — check your internet connection and try again. (If the bill is a very large photo, try a smaller one.)"
        : "Could not submit request: " + msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 z-40" onClick={() => !submitting && onClose()}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4 max-h-[85vh] overflow-y-auto">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-ink-primary">Request Payment</h3>
                <button disabled={submitting} onClick={onClose} className="text-ink-muted hover:text-ink-primary disabled:opacity-50">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">Project</label>
                  <Select
                    value={projectId || "none"}
                    onValueChange={(v) => { setProjectId(v === "none" ? "" : v); setPoId(""); }}
                  >
                    <SelectTrigger className="h-10"><SelectValue placeholder="Select a project" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No specific project</SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {projectId && poOptions.some((o) => o.kind === "vendor") && (
                  <div>
                    <label className="text-xs font-medium text-ink-muted mb-1.5 block">Purchase Order</label>
                    <Select value={poId || "none"} onValueChange={(v) => { setPoId(v === "none" ? "" : v); setPoWhole(false); }}>
                      <SelectTrigger className="h-10"><SelectValue placeholder="Select a PO" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not against a PO</SelectItem>
                        {poOptions.filter((o) => o.kind === "vendor").map((o) => (
                          <SelectItem key={o.id} value={o.id}>PO {o.po_number}{o.party ? ` · ${o.party}` : ""}{o.shared ? " · shared" : ""}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedPOShared && (
                      <div className="mt-2 grid grid-cols-1 gap-1.5 rounded-md border border-border bg-muted/30 p-2 text-sm">
                        <p className="text-xs text-ink-muted">This PO is used for more than one project. This payment is for:</p>
                        <label className="flex items-center gap-2"><input type="radio" checked={!poWhole} onChange={() => setPoWhole(false)} /> Only this project</label>
                        <label className="flex items-center gap-2"><input type="radio" checked={poWhole} onChange={() => setPoWhole(true)} /> The whole PO — split across its projects</label>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 flex items-center justify-between">Subproject
                    {canManageSubs && <button type="button" onClick={() => setSubManager(true)} className="text-[11px] font-medium text-primary hover:underline">Add / edit subprojects</button>}
                  </label>
                  <Select value={subProject || "none"} onValueChange={(v) => { setSubProject(v === "none" ? "" : v); setSubCategory(""); }}>
                    <SelectTrigger className="h-10"><SelectValue placeholder="Select a subproject" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Not specified</SelectItem>
                      {subs.tops.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                {subProject && subs.childrenOf(subProject).length > 0 && (
                  <div>
                    <label className="text-xs font-medium text-ink-muted mb-1.5 block">Sub-category</label>
                    <Select value={subCategory || "none"} onValueChange={(v) => setSubCategory(v === "none" ? "" : v)}>
                      <SelectTrigger className="h-10"><SelectValue placeholder="Select a sub-category" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not specified</SelectItem>
                        {subs.childrenOf(subProject).map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {subManager && <SubProjectsManager open={subManager} onClose={() => setSubManager(false)} />}

                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">Purpose *</label>
                  <Textarea
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="What is this payment for?"
                    rows={3}
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">Amount (₹) *</label>
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="h-10"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">
                    Attach bills * {files.length > 0 && <span className="font-normal">({files.length})</span>}
                  </label>
                  <div className="space-y-2">
                    {files.map((f, i) => (
                      <div key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
                        <FileText className="h-4 w-4 shrink-0 text-ink-muted" />
                        <span className="min-w-0 flex-1 truncate text-ink-primary">{f.name}</span>
                        <button type="button" onClick={() => setFiles((all) => all.filter((_, j) => j !== i))} disabled={submitting}
                          className="rounded-md p-1 text-ink-muted hover:text-destructive hover:bg-destructive/10 disabled:opacity-50"
                          title="Remove attachment" aria-label={`Remove ${f.name}`}>
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <label className="flex items-center gap-2 w-full text-sm rounded-md border border-dashed border-border bg-background px-3 py-3 cursor-pointer hover:bg-muted/40 transition-colors">
                      <Paperclip className="h-4 w-4 text-ink-muted shrink-0" />
                      <span className="truncate text-ink-secondary">
                        {files.length ? "Add more bills" : "Tap to choose photos or PDFs of the bills"}
                        <span className="hidden sm:inline text-ink-muted"> — or drag &amp; drop here</span>
                      </span>
                      <input
                        type="file"
                        multiple
                        accept="image/*,.pdf"
                        className="hidden"
                        onChange={(e) => { const picked = Array.from(e.target.files ?? []); setFiles((all) => [...all, ...picked]); e.target.value = ""; }}
                      />
                    </label>
                  </div>
                </div>

                {fixedVerifier && (
                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">Approval by</label>
                  <div className="h-10 flex items-center rounded-md border border-input bg-muted/40 px-3 text-sm font-medium text-ink-primary">{fixedVerifier}</div>
                  <p className="mt-1 text-[11px] text-ink-muted">{fixedVerifier} approves it first, then it goes to the admins for authorization.</p>
                </div>
                )}
                {!skipVerification && !fixedVerifier && (
                <div>
                  <label className="text-xs font-medium text-ink-muted mb-1.5 block">Payment verification by *</label>
                  <Select value={verifierId} onValueChange={setVerifierId}>
                    <SelectTrigger className="h-10"><SelectValue placeholder="Choose a manager" /></SelectTrigger>
                    <SelectContent>
                      {managers.map((m) => (
                        <SelectItem key={m.id} value={m.id}>{m.full_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-[11px] text-ink-muted">They check the bill first; then it goes to the admins for approval.</p>
                </div>
                )}
              </div>

              <Button onClick={handleSubmit} disabled={submitting} className="w-full gap-2">
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                {submitting ? "Submitting…" : "Request"}
              </Button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}


/** Payment detail: the purchase order it is against (admins can change it, also after approval). */
function SelectedPO({ payment, isAdmin, canSplit = isAdmin, onChanged }: {
  payment: { id: string; project_id: string | null; po_id?: string | null; po_whole?: boolean | null; amount: number; purpose?: string }; isAdmin: boolean; canSplit?: boolean; onChanged: (poId: string | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [whole, setWhole] = useState(!!payment.po_whole);
  const [splitOpen, setSplitOpen] = useState(false);
  const { data: allSplits = [] } = usePaymentPOSplits();
  const { data: allPOs = [] } = usePurchaseOrders();
  const mySplits = allSplits.filter((s) => s.payment_id === payment.id);
  const { data: options = [] } = useQuery({
    queryKey: ["po-options", payment.project_id],
    enabled: !!payment.project_id,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("project_po_options", { p_project: payment.project_id });
      if (error) return [] as Array<{ id: string; po_number: string; kind: string; party: string | null; shared?: boolean }>;
      return (data ?? []) as Array<{ id: string; po_number: string; kind: string; party: string | null; shared?: boolean }>;
    },
  });
  if (!payment.project_id || (!isAdmin && !canSplit && !options.some((o) => o.kind === "vendor") && !payment.po_id && mySplits.length < 2)) return null;
  const current = options.find((o) => o.id === payment.po_id);
  const setScope = async (w: boolean) => {
    setBusy(true);
    const { error } = await (supabase as any).rpc("set_payment_po_whole", { p_id: payment.id, p_whole: w });
    setBusy(false);
    if (error) { toast.error(/set_payment_po_whole|function/i.test(error.message) ? "Run TRILO_po_shared_projects.sql first" : "Failed: " + error.message); return; }
    setWhole(w);
    toast.success(w ? "Counted for the whole PO (split across its projects)" : "Counted for this project only");
    onChanged(payment.po_id ?? null);
  };
  const change = async (v: string) => {
    if (v === "__add__") { setAdding(true); return; }
    if (v === "__split__") { setSplitOpen(true); return; }
    const po = v === "__none__" ? null : v;
    setBusy(true);
    const { error } = await (supabase as any).rpc("set_payment_po", { p_id: payment.id, p_po: po });
    setBusy(false);
    if (error) { toast.error("Failed: " + error.message); return; }
    toast.success(po ? "Linked to the purchase order" : "Unlinked from the purchase order");
    onChanged(po);
  };
  return (
    <>
    <div className="flex items-center justify-between">
      <span className="text-ink-muted">Purchase Order</span>
      {isAdmin && <POEditDialog projectId={payment.project_id} kind="vendor" open={adding} onClose={() => setAdding(false)} />}
      {canSplit && <PaymentPOSplitDialog payment={payment} open={splitOpen} onClose={() => setSplitOpen(false)} onSaved={() => onChanged(null)} />}
      {mySplits.length > 1 ? (
        <span className="flex items-center gap-2">
          <span className="text-ink-primary font-medium">{mySplits.length} POs</span>
          {canSplit && <button type="button" onClick={() => setSplitOpen(true)} className="text-xs font-medium text-primary hover:underline">Edit split</button>}
        </span>
      ) : isAdmin ? (
        <Select value={payment.po_id ?? "__none__"} disabled={busy} onValueChange={change}>
          <SelectTrigger className="h-8 w-[200px] text-xs"><SelectValue placeholder="Choose PO" /></SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value="__none__">Not against a PO</SelectItem>
            {options.filter((o) => o.kind === "vendor").map((o) => <SelectItem key={o.id} value={o.id}>PO {o.po_number}{o.party ? ` · ${o.party}` : ""}</SelectItem>)}
            <SelectItem value="__split__" className="text-primary">Split across several POs…</SelectItem>
            <SelectItem value="__add__" className="text-primary">+ Add a purchase order…</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <span className="flex items-center gap-2">
          <span className="text-ink-primary font-medium truncate max-w-[160px]">{current ? `PO ${current.po_number}` : "—"}</span>
          {canSplit && <button type="button" onClick={() => setSplitOpen(true)} className="text-xs font-medium text-primary hover:underline">Split across POs</button>}
        </span>
      )}
    </div>
    {mySplits.length > 1 && (
      <div className="space-y-1 rounded-md bg-muted/40 p-2 text-xs">
        {mySplits.map((s) => {
          const p = allPOs.find((x) => x.id === s.po_id);
          return (
            <div key={s.po_id} className="flex justify-between gap-2">
              <span className="min-w-0 truncate text-ink-secondary">PO {p?.po_number ?? "—"}{p?.party ? ` · ${p.party}` : ""}</span>
              <span className="font-semibold text-ink-primary">{formatINR(Number(s.amount))}</span>
            </div>
          );
        })}
      </div>
    )}
    {mySplits.length < 2 && current?.shared && (
      <div className="flex items-center justify-between gap-2">
        <span className="text-ink-muted">Counts for</span>
        {isAdmin ? (
          <Select value={whole ? "whole" : "project"} disabled={busy} onValueChange={(v) => setScope(v === "whole")}>
            <SelectTrigger className="h-8 w-[200px] text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="project">This project only</SelectItem>
              <SelectItem value="whole">Whole PO (split across projects)</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <span className="text-ink-primary font-medium">{whole ? "Whole PO (split)" : "This project only"}</span>
        )}
      </div>
    )}
    </>
  );
}

// ─── Payment adjustments (+ / − with a reason) ─────────────────────────────
type Adjustment = { id: string; payment_id: string; amount: number; reason: string; created_by: string | null; created_at: string };
function PaymentAdjustments({ payment, canEdit, onChanged }: {
  payment: { id: string; amount: number; original_amount?: number | null };
  canEdit: boolean;
  onChanged: (amount: number, original: number | null) => void;
}) {
  const qc = useQueryClient();
  const { data: list } = useQuery({
    queryKey: ["payment-adjustments", payment.id],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("payment_adjustments")
        .select("*, by:profiles!payment_adjustments_created_by_fkey(full_name)").eq("payment_id", payment.id).order("created_at");
      if (error) return null;   // not set up yet
      return (data ?? []) as Array<Adjustment & { by?: { full_name: string | null } | null }>;
    },
  });
  const [adding, setAdding] = useState(false);
  const [sign, setSign] = useState<1 | -1>(-1);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const errText = (m: string) => (/add_payment_adjustment|remove_payment_adjustment|schema cache|function/i.test(m) && /exist|find|cache/i.test(m) ? "Run TRILO_payment_adjustments.sql in Supabase first" : m);
  const after = (newAmount: number, left: number) => {
    const total = left;
    onChanged(newAmount, total === 0 ? null : newAmount - total);
    qc.invalidateQueries({ queryKey: ["payment-adjustments", payment.id] });
  };
  const add = async () => {
    const a = Number(amount);
    if (!(a > 0)) { toast.error("Enter the amount"); return; }
    if (!reason.trim()) { toast.error("Give a reason"); return; }
    setBusy(true);
    const { data, error } = await (supabase as any).rpc("add_payment_adjustment", { p_id: payment.id, p_amount: sign * a, p_reason: reason.trim() });
    setBusy(false);
    if (error) { toast.error(errText(error.message ?? "")); return; }
    const sumAfter = (list ?? []).reduce((t, x) => t + Number(x.amount), 0) + sign * a;
    after(Number(data), sumAfter);
    setAmount(""); setReason(""); setAdding(false);
    toast.success(`Adjusted — amount now ${formatINR(Number(data))}`);
  };
  const remove = async (x: Adjustment) => {
    if (!confirm(`Remove the adjustment ${x.amount > 0 ? "+" : "−"}${formatINR(Math.abs(Number(x.amount)))} (${x.reason})?`)) return;
    setBusy(true);
    const { data, error } = await (supabase as any).rpc("remove_payment_adjustment", { p_adj: x.id });
    setBusy(false);
    if (error) { toast.error(errText(error.message ?? "")); return; }
    const sumAfter = (list ?? []).filter((y) => y.id !== x.id).reduce((t, y) => t + Number(y.amount), 0);
    after(Number(data), sumAfter);
    toast.success(`Adjustment removed — amount now ${formatINR(Number(data))}`);
  };

  if (list === undefined) return null;
  if (list === null) return canEdit ? <p className="text-[11px] text-ink-muted">Payment adjustments: run <b>TRILO_payment_adjustments.sql</b> in Supabase to switch this on.</p> : null;
  if (!list.length && !canEdit) return null;
  const original = payment.original_amount != null ? Number(payment.original_amount) : Number(payment.amount);
  return (
    <div className="rounded-lg border border-border p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Adjustments{list.length ? ` (${list.length})` : ""}</p>
        {canEdit && !adding && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            <Plus className="h-3.5 w-3.5" /> Adjust amount
          </button>
        )}
      </div>
      {list.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <div className="flex justify-between text-xs text-ink-muted"><span>Original amount</span><span className="tabular-nums">{formatINR(original)}</span></div>
          {list.map((x) => (
            <div key={x.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-ink-primary">{x.reason}</p>
                <p className="text-[11px] text-ink-muted">{[x.by?.full_name, format(new Date(x.created_at), "d MMM yyyy")].filter(Boolean).join(" · ")}</p>
              </div>
              <span className={`shrink-0 font-semibold tabular-nums ${Number(x.amount) > 0 ? "text-destructive" : "text-success"}`}>
                {Number(x.amount) > 0 ? "+" : "−"}{formatINR(Math.abs(Number(x.amount)))}
              </span>
              {canEdit && (
                <button type="button" disabled={busy} onClick={() => remove(x)} className="p-0.5 text-ink-muted hover:text-destructive" aria-label="Remove adjustment">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
          <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-ink-primary"><span>Final amount</span><span className="tabular-nums">{formatINR(Number(payment.amount))}</span></div>
        </div>
      )}
      {adding && (
        <div className="mt-2 space-y-2 rounded-md bg-muted/40 p-2">
          <div className="flex gap-2">
            <div className="inline-flex shrink-0 rounded-md border border-border bg-card p-0.5">
              {([[-1, "− Less"], [1, "+ More"]] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setSign(k)}
                  className={`rounded px-2 py-1 text-xs font-semibold ${sign === k ? (k < 0 ? "bg-success text-white" : "bg-destructive text-white") : "text-ink-muted"}`}>{l}</button>
              ))}
            </div>
            <Input type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₹ amount" className="h-9" />
          </div>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={sign < 0 ? "Reason — e.g. short supply, vendor refund, discount" : "Reason — e.g. extra loading charges, freight"} className="h-9" />
          {Number(amount) > 0 && <p className="text-[11px] text-ink-muted">Amount {formatINR(Number(payment.amount))} → <b className="text-ink-primary">{formatINR(Number(payment.amount) + sign * Number(amount))}</b></p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setAdding(false); setAmount(""); setReason(""); }} disabled={busy}>Cancel</Button>
            <Button size="sm" onClick={add} disabled={busy} className="gap-1.5">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save adjustment</Button>
          </div>
        </div>
      )}
    </div>
  );
}
