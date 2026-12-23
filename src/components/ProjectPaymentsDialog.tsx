// Admins: project expenses.
//  Top: overall spend across all projects.
//  Then every project with its own spend — open one to see its breakdown and payment logs.
import { subProjectLabel, subPathLabel, subTops, useSubProjects } from "@/lib/subProjects";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { usePOAllocations, expandWholePOPayments, posOfProject, usePaymentPOSplits, expandMultiPOPayments } from "@/components/POShares";
import { usePurchaseOrders, POList, PODetailDialog, POEditDialog, poTotals, KIND_LABEL, KIND_SHORT, type PO, type OrderKind } from "@/components/PurchaseOrders";
import { format } from "date-fns";
import { FileText, Receipt, Loader2, IndianRupee, ChevronDown, ChevronRight, Search, Download, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { openFileLink, saveFile } from "@/lib/nativeFiles";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";

const BUCKET = "payment-bills";
import { billLocation, hasBillFile, downloadBillFile } from "@/lib/paymentBills";
const ACCOUNT_LABEL: Record<string, string> = { cash: "Cash", expense: "Expense account", chennai: "Chennai account", bangalore: "Bangalore account" };
/** Non-admins who can see project expense tracking (view only). Keep in sync with is_expense_viewer() in the database. */
export const EXPENSE_VIEWER_EMAILS = ["hari@triloautomation.com", "anu@triloautomation.com"];
export const formatINR = (n: number) => "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

type Row = {
  id: string; project_id: string | null; sub_project?: string | null; purpose: string; amount: number; status: string; created_at: string;
  requester_id: string; verifier_id: string | null; reviewed_by: string | null;
  paid_at: string | null; paid_by: string | null; bill_path: string; receipt_path: string | null; paid_from?: string | null;
  extra_bills?: { path: string; name: string }[] | null;
  original_amount?: number | null;   // set when the amount was adjusted (+ / −)
  po_id?: string | null;
  po_whole?: boolean | null;   // payment for the whole (shared) PO — split across its projects
  _shareOf?: string;           // a project's share of such a payment (not a real row)
};
type Proj = { id: string; name: string; color: string };
/** Payment requests raised without a project are tracked under this row. */
const NO_PROJECT: Proj = { id: "__no_project__", name: "No project (not specified)", color: "#9CA3AF" };
const pidOf = (r: { project_id: string | null }) => r.project_id ?? NO_PROJECT.id;

/** Approved requests count as spend (paid or still to be paid). */
export const isSpend = (status: string) => status === "approved";
/** Old payments imported from the bank statement: no requester, no bill file. */
export const isImported = (r: { bill_path?: string | null }) => (r.bill_path ?? "").startsWith("imported/");
const isPending = (status: string) => status === "pending" || status === "pending_verification";
const sum = (list: Row[]) => list.reduce((s, r) => s + Number(r.amount || 0), 0);
const totalsOf = (list: Row[]) => {
  const spend = list.filter((r) => isSpend(r.status));
  return {
    spend: sum(spend),
    paid: sum(spend.filter((r) => r.paid_at)),
    toPay: sum(spend.filter((r) => !r.paid_at)),
    pending: sum(list.filter((r) => isPending(r.status))),
    count: spend.length,
  };
};

const STATUS: Record<string, { label: string; cls: string }> = {
  pending_verification: { label: "Waiting for verification", cls: "bg-warning-light text-warning" },
  pending: { label: "Waiting for approval", cls: "bg-warning-light text-warning" },
  approved: { label: "Approved", cls: "bg-success-light text-success" },
  rejected: { label: "Rejected", cls: "bg-destructive-light text-destructive" },
};

/** Excel: Summary (per project), Payment logs (every request) and By account. */
async function exportExpensesExcel(projects: Proj[], rows: Row[], names: Record<string, string>, fileLabel: string, pos: PO[] = []) {
  const poNo = (id?: string | null) => (id ? pos.find((p) => p.id === id)?.po_number ?? "" : "");
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const money = "\"₹\"#,##0.00";
  const head = (ws: any, cols: string[]) => {
    const r = ws.addRow(cols);
    r.font = { bold: true };
    r.eachCell((c: any) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6E6E6" } }; c.border = { bottom: { style: "thin" } }; });
    return r;
  };
  const projOf = new Map(projects.map((p) => [p.id, p.name]));
  const mine = rows.filter((r) => projOf.has(pidOf(r)));
  const all = totalsOf(mine);

  // 1. Summary
  const ws = wb.addWorksheet("Summary");
  ws.addRow([`Project expenses — ${fileLabel}`]).font = { bold: true, size: 14 };
  ws.addRow([`Exported ${new Date().toLocaleString("en-IN")} · Spend = approved payment requests`]);
  ws.addRow([]);
  ws.addRow(["Overall spend", all.spend]).font = { bold: true };
  ws.addRow(["Paid", all.paid]);
  ws.addRow(["Approved, to pay", all.toPay]);
  ws.addRow(["Waiting approval", all.pending]);
  ws.addRow(["Approved payments", all.count]);
  for (let i = 4; i <= 7; i++) ws.getCell(`B${i}`).numFmt = money;
  ws.addRow([]);
  head(ws, ["Project", "Requests", "Approved payments", "Spend", "Paid", "Approved, to pay", "Waiting approval", "Rejected"]);
  const per = projects.map((p) => {
    const pr = mine.filter((r) => pidOf(r) === p.id);
    return { p, pr, t: totalsOf(pr), rejected: pr.filter((r) => r.status === "rejected").length };
  }).sort((a, b) => b.t.spend - a.t.spend || a.p.name.localeCompare(b.p.name));
  const first = ws.rowCount + 1;
  per.forEach(({ p, pr, t, rejected }) => ws.addRow([p.name, pr.length, t.count, t.spend, t.paid, t.toPay, t.pending, rejected]));
  const last = ws.rowCount;
  const tot = ws.addRow(["TOTAL", mine.length, all.count, all.spend, all.paid, all.toPay, all.pending, mine.filter((r) => r.status === "rejected").length]);
  tot.font = { bold: true };
  for (let r = first; r <= ws.rowCount; r++) ["D", "E", "F", "G"].forEach((c) => { ws.getCell(`${c}${r}`).numFmt = money; });
  [42, 11, 18, 16, 16, 18, 18, 10].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  if (last >= first) ws.autoFilter = { from: { row: first - 1, column: 1 }, to: { row: last, column: 8 } };

  // 2. Payment logs
  const wl = wb.addWorksheet("Payment logs");
  head(wl, ["Date", "Project", "Subproject", "Purpose", "Amount", "Status", "Requested by", "Verified by", "Approved by", "Paid on", "Paid by", "Paid from", "Bills", "PO"]);
  [...mine].sort((a, b) => (projOf.get(pidOf(a)) ?? "").localeCompare(projOf.get(pidOf(b)) ?? "") || b.created_at.localeCompare(a.created_at))
    .forEach((r) => {
      const imp = isImported(r);
      const row = wl.addRow([
        new Date(r.created_at), projOf.get(pidOf(r)) ?? "", subProjectLabel(r.sub_project), r.purpose, Number(r.amount || 0), STATUS[r.status]?.label ?? r.status,
        imp ? "From bank statement" : names[r.requester_id] ?? "", r.verifier_id ? names[r.verifier_id] ?? "" : "",
        r.reviewed_by ? names[r.reviewed_by] ?? "" : "", r.paid_at ? new Date(r.paid_at) : "", r.paid_by ? names[r.paid_by] ?? "" : "",
        r.paid_from ? ACCOUNT_LABEL[r.paid_from] ?? r.paid_from : "", imp ? 0 : 1 + (r.extra_bills?.length ?? 0), poNo(r.po_id),
      ]);
      row.getCell(1).numFmt = "dd-mmm-yyyy"; row.getCell(5).numFmt = money; row.getCell(10).numFmt = "dd-mmm-yyyy";
    });
  [13, 34, 18, 44, 14, 22, 20, 18, 18, 13, 18, 18, 7, 16].forEach((w, i) => { wl.getColumn(i + 1).width = w; });
  wl.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, wl.rowCount), column: 14 } };
  wl.views = [{ state: "frozen", ySplit: 1 }];

  // 3. By subproject (approved spend), per project
  const ws2 = wb.addWorksheet("By subproject");
  const cols = [...subTops().map((x) => x.label), "Not specified"];
  head(ws2, ["Project", ...cols, "Total"]);
  const spendRows = mine.filter((r) => isSpend(r.status));
  const keyOf = (r: Row) => subProjectLabel(r.sub_project) || "Not specified";
  const firstS = ws2.rowCount + 1;
  per.forEach(({ p }) => {
    const pr = spendRows.filter((r) => pidOf(r) === p.id);
    if (!pr.length) return;
    ws2.addRow([p.name, ...cols.map((c) => sum(pr.filter((r) => keyOf(r) === c)) || ""), sum(pr)]);
  });
  const st = ws2.addRow(["TOTAL", ...cols.map((c) => sum(spendRows.filter((r) => keyOf(r) === c))), sum(spendRows)]);
  st.font = { bold: true };
  for (let r = firstS; r <= ws2.rowCount; r++) for (let c = 2; c <= cols.length + 2; c++) ws2.getRow(r).getCell(c).numFmt = money;
  ws2.getColumn(1).width = 40; for (let c = 2; c <= cols.length + 2; c++) ws2.getColumn(c).width = 18;

  // 4. By account (approved spend)
  const wa = wb.addWorksheet("By account");
  head(wa, ["Paid from", "Payments", "Amount"]);
  const spend = mine.filter((r) => isSpend(r.status));
  const accounts = new Map<string, Row[]>();
  spend.forEach((r) => { const k = r.paid_at ? (r.paid_from ? ACCOUNT_LABEL[r.paid_from] ?? r.paid_from : "Not set") : "Not paid yet"; accounts.set(k, [...(accounts.get(k) ?? []), r]); });
  [...accounts.entries()].sort((a, b) => sum(b[1]) - sum(a[1])).forEach(([k, list]) => { wa.addRow([k, list.length, sum(list)]).getCell(3).numFmt = money; });
  const at = wa.addRow(["TOTAL", spend.length, sum(spend)]); at.font = { bold: true }; at.getCell(3).numFmt = money;
  [22, 11, 18].forEach((w, i) => { wa.getColumn(i + 1).width = w; });

  // 5./6. Sales Orders (vs project spend) and Purchase Orders (vs payments linked to them)
  for (const kind of ["vendor"] as OrderKind[]) {
    const list = pos.filter((po) => po.kind === kind && projOf.has(po.project_id));
    if (!list.length) continue;
    const sh = KIND_SHORT[kind];
    const wp = wb.addWorksheet(kind === "customer" ? "Sales orders" : "Purchase orders");
    head(wp, [`${sh} number`, kind === "customer" ? "Customer" : "Vendor", "Project", `${sh} date`, `${sh} value`,
      kind === "customer" ? "Project spend" : "Paid against PO", "Approved, to pay", "Waiting approval", kind === "customer" ? "SO value left" : "Balance", "% used"]);
    const firstP = wp.rowCount + 1;
    list.forEach((po) => {
      const t = poTotals(po, rows);
      const r = wp.addRow([po.po_number, po.party ?? "", projOf.get(po.project_id) ?? "", po.po_date ? new Date(po.po_date) : "",
        t.value || "", t.spent, t.toPay, t.pending, t.value ? t.balance : "", t.value ? t.pct / 100 : ""]);
      r.getCell(4).numFmt = "dd-mmm-yyyy";
      [5, 6, 7, 8, 9].forEach((c) => { r.getCell(c).numFmt = money; });
      r.getCell(10).numFmt = "0%";
    });
    [18, 26, 34, 13, 16, 18, 18, 18, 16, 9].forEach((w, i) => { wp.getColumn(i + 1).width = w; });
    wp.autoFilter = { from: { row: firstP - 1, column: 1 }, to: { row: wp.rowCount, column: 10 } };
  }

  const buf = await wb.xlsx.writeBuffer();
  await saveFile(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    `Project expenses - ${fileLabel.replace(/[\\/:*?"<>|]/g, "-")} - ${format(new Date(), "dd-MMM-yyyy")}.xlsx`);
}

async function openFile(path: string) {
  try {
    await openFileLink(async () => {
      const loc = billLocation(path);
      const { data, error } = await supabase.storage.from(loc.bucket).createSignedUrl(loc.path, 300);
      if (error) throw error;
      return data.signedUrl;
    });
  } catch (e: any) {
    toast.error("Could not open the file: " + (e?.message ?? ""));
  }
}

function SummaryTiles({ t, big, poBalance }: { t: ReturnType<typeof totalsOf>; big?: boolean; poBalance?: number }) {
  // "To be paid" = approved but not paid yet + what is still left on the project's Purchase Orders
  const showDue = poBalance != null;
  return (
    <div className={`grid gap-2 text-sm ${showDue ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
      {([
        ["Paid", t.paid, "text-success", "tint-green", ""],
        ["Approved, to pay", t.toPay, "text-ink-primary", "tint-blue", ""],
        ["Waiting approval", t.pending, "text-warning", "tint-amber", ""],
        ...(showDue ? [["To be paid", t.toPay + (poBalance ?? 0), "text-destructive", "tint-red",
          (poBalance ?? 0) > 0 ? `incl. PO balance ${formatINR(poBalance ?? 0)}` : "nothing left on POs"]] : []),
      ] as Array<[string, number, string, string, string]>).map(([label, val, cls, tint, sub]) => (
        <div key={label} className={`rounded-lg bg-card md:border md:border-border tint-solid ${tint} ${big ? "p-3" : "p-2.5"}`}>
          <p className="text-[11px] text-ink-muted">{label}</p>
          <p className={`font-semibold ${cls}`}>{formatINR(val)}</p>
          {sub && <p className="mt-0.5 text-[10px] leading-tight text-ink-muted">{sub}</p>}
        </div>
      ))}
    </div>
  );
}

/** Expenses tracked by subproject (Electrical, Mechanical …) across every payment request. */
function SubProjectsView({ rows, projects, names }: { rows: Row[]; projects: Proj[]; names: Record<string, string> }) {
  useSubProjects();   // keep the subproject list fresh
  const [openKey, setOpenKey] = useState<string | null>(null);
  const projName = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? "—" : "No project");
  const groups = [...subTops().map((s) => ({ key: s.key as string, label: s.label })), { key: "", label: "Not specified" }]
    .map((g) => {
      const gr = rows.filter((r) => (r.sub_project ?? "") === g.key);
      return { ...g, rows: gr, t: totalsOf(gr) };
    });
  const tracked = groups.filter((g) => g.key).reduce((s, g) => s + g.t.spend, 0);
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-muted">All payment requests, with or without a project. Tracked under a subproject: <span className="font-semibold text-ink-primary">{formatINR(tracked)}</span> approved.</p>
      {groups.filter((g) => g.key || g.rows.length).map((g) => {
        const isOpen = openKey === g.label;
        const byProject = new Map<string, number>();
        g.rows.filter((r) => isSpend(r.status)).forEach((r) => byProject.set(projName(r.project_id), (byProject.get(projName(r.project_id)) ?? 0) + Number(r.amount || 0)));
        return (
          <div key={g.label} className="overflow-hidden rounded-xl border border-border bg-card">
            <button type="button" onClick={() => setOpenKey(isOpen ? null : g.label)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30">
              <div className="min-w-0 flex-1">
                <p className={`truncate font-heading text-sm font-bold ${g.key ? "text-ink-primary" : "text-ink-muted"}`}>{g.label}</p>
                <p className="text-xs text-ink-muted">
                  {g.rows.length} request{g.rows.length === 1 ? "" : "s"} · {byProject.size} project{byProject.size === 1 ? "" : "s"}
                  {g.t.pending > 0 ? ` · ${formatINR(g.t.pending)} waiting approval` : ""}
                </p>
              </div>
              <div className="text-right">
                <p className={`font-heading text-base font-bold ${g.t.spend > 0 ? "text-ink-primary" : "text-ink-muted"}`}>{formatINR(g.t.spend)}</p>
                <p className="text-[11px] text-ink-muted">spent</p>
              </div>
              {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" /> : <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />}
            </button>
            {isOpen && (
              <div className="space-y-3 border-t border-border bg-muted/20 p-4">
                <SummaryTiles t={g.t} />
                {byProject.size > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {[...byProject.entries()].sort((a, b) => b[1] - a[1]).map(([name, total]) => (
                      <span key={name} className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-ink-secondary">
                        {name}: <span className="font-semibold text-ink-primary">{formatINR(total)}</span>
                      </span>
                    ))}
                  </div>
                )}
                <PaymentLogs rows={g.rows} names={names} projectName={projName} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Approved spend of one project split by subproject. */
function SubProjectSplit({ rows }: { rows: Row[] }) {
  const spend = rows.filter((r) => isSpend(r.status));
  const parts = [...subTops().map((s) => ({ key: s.key as string, label: s.label })), { key: "", label: "Not specified" }]
    .map((s) => ({ ...s, total: sum(spend.filter((r) => (r.sub_project ?? "") === s.key)) }))
    .filter((s) => s.total > 0);
  if (!parts.length || (parts.length === 1 && parts[0].key === "")) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {parts.map((s) => (
        <span key={s.label} className="rounded-full border border-border bg-card px-2.5 py-1 text-[11px] text-ink-secondary">
          {s.label}: <span className="font-semibold text-ink-primary">{formatINR(s.total)}</span>
        </span>
      ))}
    </div>
  );
}

/** Admins: move a payment to another project (or to "No project"). */
type MoveTo = {
  projects: Proj[]; busy: string | null; onMove: (id: string, projectId: string | null) => void;
  pos?: PO[]; onLinkPO?: (id: string, poId: string | null) => void;     // admins: link a payment to a purchase order
  onDelete?: (r: Row) => void;                                            // admins: delete a payment request
};

function PaymentLogs({ rows, names, projectName, moveTo, poNumber }: { rows: Row[]; names: Record<string, string>; projectName?: (id: string | null) => string; moveTo?: MoveTo; poNumber?: (id?: string | null) => string | null }) {
  const [filter, setFilter] = useState<"spend" | "pending" | "rejected" | "all">("all");
  const [q, setQ] = useState("");
  const [month, setMonth] = useState("all");          // "yyyy-MM"
  const [kind, setKind] = useState<"all" | "salary" | "other">("all");
  const [who, setWho] = useState("all");              // requester
  const isSalary = (r: Row) => (r.bill_path ?? "").startsWith("nobill/payslip/") || /^Salary – /.test(r.purpose ?? "");
  const months = useMemo(() => Array.from(new Set(rows.map((r) => r.created_at.slice(0, 7)))).sort().reverse(), [rows]);
  const requesters = useMemo(() => Array.from(new Set(rows.filter((r) => !isImported(r)).map((r) => r.requester_id)))
    .map((id) => ({ id, name: names[id] ?? "—" })).sort((a, b) => a.name.localeCompare(b.name)), [rows, names]);
  const hasSalary = rows.some(isSalary);
  const shown = rows.filter((r) =>
    (filter === "all" ? true : filter === "spend" ? isSpend(r.status) : filter === "pending" ? isPending(r.status) : r.status === "rejected")
    && (month === "all" || r.created_at.slice(0, 7) === month)
    && (kind === "all" || (kind === "salary" ? isSalary(r) : !isSalary(r)))
    && (who === "all" || r.requester_id === who)
    && (!q.trim() || `${r.purpose} ${names[r.requester_id] ?? ""} ${r.paid_from ?? ""} ${r.amount}`.toLowerCase().includes(q.trim().toLowerCase())));
  const filtered = q.trim() || month !== "all" || kind !== "all" || who !== "all";
  const shownTotal = shown.reduce((t, r) => t + Number(r.amount || 0), 0);
  const sel = "h-8 rounded-md border border-input bg-background px-2 text-xs text-ink-primary";
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <p className="mr-auto text-xs font-semibold uppercase tracking-wide text-ink-muted">Payment logs</p>
        {([["all", "All"], ["spend", "Approved"], ["pending", "In progress"], ["rejected", "Rejected"]] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${filter === k ? "border-primary bg-accent-light text-primary" : "border-border text-ink-secondary hover:bg-muted"}`}>
            {l}
          </button>
        ))}
      </div>
      {/* filters: search, month, salaries / other expenses, requested by */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[160px] flex-1">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search purpose, person, amount…"
            className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-xs text-ink-primary" />
        </div>
        <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className={sel}>
          <option value="all">All months</option>
          {months.map((m) => <option key={m} value={m}>{format(new Date(m + "-01T00:00:00"), "MMM yyyy")}</option>)}
        </select>
        {hasSalary && (
          <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={sel}>
            <option value="all">Salaries + expenses</option>
            <option value="salary">Salaries only</option>
            <option value="other">Expenses (no salaries)</option>
          </select>
        )}
        {requesters.length > 1 && (
          <select aria-label="Requested by" value={who} onChange={(e) => setWho(e.target.value)} className={sel}>
            <option value="all">Anyone</option>
            {requesters.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {filtered && (
          <button type="button" onClick={() => { setQ(""); setMonth("all"); setKind("all"); setWho("all"); }}
            className="h-8 rounded-md px-2 text-xs text-ink-muted hover:text-ink-primary hover:bg-muted">Clear</button>
        )}
      </div>
      {(filtered || filter !== "all") && (
        <p className="mb-2 text-xs text-ink-muted">{shown.length} of {rows.length} · <span className="font-semibold text-ink-primary">{formatINR(shownTotal)}</span></p>
      )}
      {!shown.length ? (
        <p className="rounded-lg border border-dashed border-border py-6 text-center text-sm text-ink-muted">
          {rows.length ? "Nothing in this list." : "No payment requests for this project yet."}
        </p>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border bg-card">
          {shown.map((r) => {
            const st = STATUS[r.status] ?? { label: r.status, cls: "bg-muted text-ink-muted" };
            return (
              <div key={r.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink-primary">{r.purpose}{r.sub_project && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary align-middle">{subPathLabel(r.sub_project, (r as any).sub_category)}</span>}</p>
                  <p className="text-xs text-ink-muted">
                    {format(new Date(r.created_at), "d MMM yyyy")}{projectName ? ` · ${projectName(r.project_id)}` : ""}{isImported(r) ? " · From bank statement" : ` · Requested by ${names[r.requester_id] ?? "—"}`}
                    {r.verifier_id && r.status !== "pending_verification" ? ` · Verified by ${names[r.verifier_id] ?? "—"}` : ""}
                    {r.reviewed_by && r.status === "approved" ? ` · Approved by ${names[r.reviewed_by] ?? "—"}` : ""}
                    {r.paid_at ? ` · Paid ${format(new Date(r.paid_at), "d MMM")}` : ""}
                    {r.paid_from ? ` · ${ACCOUNT_LABEL[r.paid_from] ?? r.paid_from}` : ""}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>
                      {r.status === "approved" ? (r.paid_at ? "Paid" : "Approved · not paid") : st.label}
                    </span>
                    {poNumber?.(r.po_id) && (
                      <span className="rounded-full bg-accent-light px-2 py-0.5 text-[11px] font-semibold text-primary">PO {poNumber(r.po_id)}</span>
                    )}
                    {!isImported(r) && [r.bill_path, ...(r.extra_bills ?? []).map((b) => b.path)].filter(hasBillFile).map((path, i, all) => (
                      <span key={path} className="inline-flex items-stretch overflow-hidden rounded-full border border-border text-[11px] text-ink-secondary">
                        <button type="button" onClick={() => openFile(path)} className="inline-flex items-center gap-1 px-2 py-0.5 hover:bg-muted">
                          <FileText className="h-3 w-3" /> {all.length > 1 ? `Bill ${i + 1}` : "Bill"}
                        </button>
                        <button type="button" title="Download bill" aria-label="Download bill"
                          onClick={() => downloadBillFile(path, `${(r.purpose ?? "Bill").slice(0, 60)} - bill ${i + 1}`).catch((e) => toast.error("Could not download: " + (e?.message ?? "")))}
                          className="border-l border-border px-1.5 hover:bg-muted"><Download className="h-3 w-3" /></button>
                      </span>
                    ))}
                    {r.receipt_path && (
                      <button type="button" onClick={() => openFile(r.receipt_path!)}
                        className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-ink-secondary hover:bg-muted">
                        <Receipt className="h-3 w-3" /> Receipt
                      </button>
                    )}
                    {r.receipt_path && (
                      <button type="button" title="Download payment receipt"
                        onClick={() => downloadBillFile(r.receipt_path!, `Payment receipt - ${r.purpose ?? ""}`.slice(0, 80)).catch((e) => toast.error("Could not download: " + (e?.message ?? "")))}
                        className="inline-flex items-center gap-1 rounded-full border border-success/40 px-2 py-0.5 text-[11px] text-success hover:bg-success/10">
                        <Download className="h-3 w-3" /> Receipt
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <p className={`font-heading text-base font-bold ${r.status === "rejected" ? "text-ink-muted line-through" : "text-ink-primary"}`}>
                    {formatINR(r.amount)}
                  </p>
                  {r.original_amount != null && Number(r.original_amount) !== Number(r.amount) && (
                    <p className="-mt-1 text-[11px] text-ink-muted" title="The amount was adjusted — see the payment's details">
                      adjusted from {formatINR(Number(r.original_amount))} ({Number(r.amount) > Number(r.original_amount) ? "+" : "−"}{formatINR(Math.abs(Number(r.amount) - Number(r.original_amount)))})
                    </p>
                  )}
                  {moveTo && !r._shareOf && (
                    <div className="flex items-center gap-1.5">
                      {moveTo.busy === r.id && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-muted" />}
                      {moveTo.onDelete && (
                        <button type="button" disabled={moveTo.busy === r.id} onClick={() => moveTo.onDelete!(r)} title="Delete this payment request" aria-label="Delete this payment request"
                          className="rounded-md border border-border p-1.5 text-ink-muted hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <select value={r.project_id ?? ""} disabled={moveTo.busy === r.id} aria-label="Move to project"
                        onChange={(e) => moveTo.onMove(r.id, e.target.value || null)}
                        className={`h-8 max-w-[210px] rounded-md border px-2 text-xs ${r.project_id ? "border-input bg-background text-ink-secondary" : "border-primary/50 bg-accent-light text-primary font-medium"}`}>
                        <option value="">{r.project_id ? "Move to: No project" : "Move to project…"}</option>
                        {moveTo.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                  )}
                  {moveTo?.onLinkPO && r.project_id && (moveTo.pos ?? []).some((po) => po.kind === "vendor" && po.project_id === r.project_id) && (
                    <select value={r.po_id ?? ""} disabled={moveTo.busy === r.id} aria-label="Purchase order"
                      onChange={(e) => moveTo.onLinkPO!(r.id, e.target.value || null)}
                      className="h-8 max-w-[210px] rounded-md border border-input bg-background px-2 text-xs text-ink-secondary">
                      <option value="">Not against a PO</option>
                      {(moveTo.pos ?? []).filter((po) => po.kind === "vendor" && po.project_id === r.project_id).map((po) => (
                        <option key={po.id} value={po.id}>PO {po.po_number}{po.party ? ` · ${po.party}` : ""}</option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
            );
          })}
          <div className="flex items-center justify-between bg-muted/40 px-3 py-2 text-sm">
            <span className="font-medium text-ink-secondary">Total ({shown.length})</span>
            <span className="font-heading font-bold text-ink-primary">{formatINR(sum(shown))}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ProjectExpensesDialog({ open, onClose, projects, poOnly = false }: {
  open: boolean; onClose: () => void; projects: Proj[];
  /** employees / managers: only the Purchase Orders view (no overall spend, projects or subprojects) */
  poOnly?: boolean;
}) {
  useSubProjects();   // load the subproject list (labels, groups, Excel columns)
  const [openId, setOpenId] = useState<string | null>(null);
  const [viewState, setView] = useState<"projects" | "subprojects" | "po">("projects");
  const view = poOnly ? "po" : viewState;
  const [find, setFind] = useState("");
  // admins can move payments between projects (e.g. out of "No project")
  const { profile } = useAuth();
  const canMove = !poOnly && (profile?.role === "admin" || profile?.role === "super_admin");
  const qc = useQueryClient();
  const [moving, setMoving] = useState<string | null>(null);
  const sortedProjects = useMemo(() => [...projects].sort((a, b) => a.name.localeCompare(b.name)), [projects]);
  const movePayment = async (id: string, projectId: string | null) => {
    setMoving(id);
    const { error } = await (supabase as any).rpc("set_payment_project", { p_id: id, p_project: projectId });
    setMoving(null);
    if (error) {
      toast.error(/set_payment_project|schema cache|function/i.test(error.message ?? "") ? "Run TRILO_payment_move_project.sql first" : error.message);
      return;
    }
    toast.success(`Moved to ${projectId ? sortedProjects.find((p) => p.id === projectId)?.name ?? "project" : "No project"}`);
    qc.invalidateQueries({ queryKey: ["project-expenses"] });
  };
  // purchase orders
  const { data: pos = [] } = usePurchaseOrders(open);
  const poById = useMemo(() => new Map(pos.map((p) => [p.id, p])), [pos]);
  const poNumber = (id?: string | null) => (id ? poById.get(id)?.po_number ?? null : null);
  const [poOpen, setPoOpen] = useState<PO | null>(null);
  const [poEdit, setPoEdit] = useState<{ projectId: string; po: PO | null; kind: OrderKind } | null>(null);
  const linkPO = async (id: string, poId: string | null) => {
    setMoving(id);
    const { error } = await (supabase as any).rpc("set_payment_po", { p_id: id, p_po: poId });
    setMoving(null);
    if (error) { toast.error(/set_payment_po|schema cache|function/i.test(error.message ?? "") ? "Run TRILO_purchase_orders.sql first" : error.message); return; }
    toast.success(poId ? `Linked to PO ${poNumber(poId) ?? ""}` : "Unlinked from the PO");
    qc.invalidateQueries({ queryKey: ["project-expenses"] });
  };
  const deletePayment = async (r: Row) => {
    if (!confirm(`Delete the payment request "${r.purpose}" (${formatINR(r.amount)})?\n\nIt is removed from Payments and project expenses, with its bills. This can't be undone.`)) return;
    setMoving(r.id);
    const { data, error } = await supabase.from("payment_requests").delete().eq("id", r.id).select("id");
    setMoving(null);
    if (error || !data?.length) { toast.error(error?.message ?? "Not allowed to delete this request"); return; }
    const paths = [r.bill_path, ...(r.extra_bills ?? []).map((b) => b.path), r.receipt_path]
      .filter((x): x is string => !!x && hasBillFile(x) && !x.startsWith("form-attachments:"));   // a claim's bills stay with its form
    if (paths.length) await supabase.storage.from("payment-bills").remove(paths).catch(() => {});
    toast.success("Payment request deleted");
    qc.invalidateQueries({ queryKey: ["project-expenses"] });
    qc.invalidateQueries({ queryKey: ["payment-requests"] });
  };
  const moveTo = canMove ? { projects: sortedProjects, busy: moving, onMove: movePayment, pos, onLinkPO: linkPO, onDelete: deletePayment } : undefined;

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ["project-expenses", poOnly ? "po-only" : "all"],
    enabled: open,
    queryFn: async () => {
      if (poOnly) {
        // only the payments linked to purchase orders (see TRILO_po_view_for_staff.sql)
        const { data, error } = await (supabase as any).rpc("po_payment_rows");
        if (error) {
          toast.error(/po_payment_rows|schema cache|function/i.test(error.message ?? "")
            ? "Payments against POs can't be shown yet — run TRILO_po_view_for_staff.sql" : error.message);
          return [] as Row[];
        }
        return (data ?? []) as Row[];
      }
      const { data, error } = await (supabase as any)
        .from("payment_requests")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Row[];
    },
  });

  const { data: names = {} } = useQuery({
    queryKey: ["profile-names"],
    enabled: open,
    queryFn: async () => {
      // everyone's name, also for people who can't read the profiles table directly
      const [{ data: active }, { data: direct }] = await Promise.all([
        supabase.rpc("get_active_profiles"),
        supabase.from("profiles").select("id, full_name"),
      ]);
      return Object.fromEntries([...(active ?? []), ...(direct ?? [])].map((p: any) => [p.id, p.full_name])) as Record<string, string>;
    },
  });

  // whole-PO payments of a shared PO are split across its projects for the project figures
  const { data: allocs = [] } = usePOAllocations(open);
  // a payment mapped to several POs → one line per PO with its part
  const { data: poSplits = [] } = usePaymentPOSplits(open);
  const rowsAll = useMemo(() => expandMultiPOPayments(rows, poSplits, pos, allocs) as Row[], [rows, poSplits, pos, allocs]);
  /** a project's Purchase Orders in total: value, paid against them, still to pay (its own share of shared POs) */
  const poSummaryOf = (projectId: string) =>
    posOfProject(projectId, pos, allocs).filter((po) => po.kind === "vendor").reduce((acc, po) => {
      const shares = allocs.filter((a) => a.po_id === po.id);
      const sum = (xs: any[]) => xs.reduce((t, r) => t + Number(r.amount || 0), 0);
      let value: number, against: any[], ded: number;
      if (shares.length > 1) {
        value = Number(shares.find((a) => a.project_id === projectId)?.amount ?? 0);
        ded = Number(po.value) > 0 ? Number(po.deducted || 0) * (value / Number(po.value)) : 0;   // its share of the deductions
        against = (rowsAll as any[]).filter((r) => r.po_id === po.id && r.project_id === projectId);
      } else {
        value = Number(po.value || 0);
        against = (rowsAll as any[]).filter((r) => r.po_id === po.id);
        ded = Number(po.deducted || 0);
      }
      const approved = against.filter((r) => r.status === "approved");
      const paid = sum(approved.filter((r) => r.paid_at));
      const approvedUnpaid = sum(approved.filter((r) => !r.paid_at));
      return {
        count: acc.count + 1,
        value: acc.value + value,
        paid: acc.paid + paid,
        approvedUnpaid: acc.approvedUnpaid + approvedUnpaid,
        deducted: acc.deducted + ded,
        toPay: acc.toPay + Math.max(0, value - paid - ded),
      };
    }, { count: 0, value: 0, paid: 0, approvedUnpaid: 0, deducted: 0, toPay: 0 });
  const projRows = useMemo(() => expandWholePOPayments(rowsAll, pos, allocs) as Row[], [rowsAll, pos, allocs]);
  const noProject = projRows.filter((r) => !r.project_id);
  // every request counts — ones raised without a project are tracked as "No project"
  const overall = useMemo(() => totalsOf(projRows), [projRows]);
  const list = useMemo(() => {
    const byProject = new Map<string, Row[]>();
    for (const r of projRows) byProject.set(pidOf(r), [...(byProject.get(pidOf(r)) ?? []), r]);
    return [...projects, ...(byProject.has(NO_PROJECT.id) ? [NO_PROJECT] : [])]
      .map((p) => ({ p, rows: byProject.get(p.id) ?? [], t: totalsOf(byProject.get(p.id) ?? []) }))
      .filter((x) => !find.trim() || x.p.name.toLowerCase().includes(find.trim().toLowerCase()))
      .sort((a, b) => b.t.spend - a.t.spend || b.rows.length - a.rows.length || a.p.name.localeCompare(b.p.name));
  }, [projRows, projects, find]);
  const [exporting, setExporting] = useState(false);
  const doExport = async (subset: Proj[], label: string) => {
    setExporting(true);
    try { await exportExpensesExcel(subset, projRows, names, label, pos); }
    catch (e: any) { toast.error("Could not export: " + (e?.message ?? "")); }
    finally { setExporting(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><IndianRupee className="h-5 w-5" /> {poOnly ? "Purchase Orders" : "Project expenses"}</DialogTitle>
          <DialogDescription>{poOnly ? "Purchase Orders of every project and the payments made against them." : "Spend = approved payment requests. Open a project to see its payment logs."}</DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-ink-muted" /></div>
        ) : (
          <div className="space-y-4">
            {!poOnly && (<>
            {/* Overall spend — all projects */}
            <div className="rounded-xl border border-border bg-accent-light/40 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Overall spend · all projects</p>
              <p className="mt-1 font-heading text-3xl font-bold text-ink-primary">{formatINR(overall.spend)}</p>
              <p className="mb-3 text-xs text-ink-muted">
                {overall.count} approved payment{overall.count === 1 ? "" : "s"} across {list.filter((x) => x.t.spend > 0 && x.p.id !== NO_PROJECT.id).length} project{list.filter((x) => x.t.spend > 0 && x.p.id !== NO_PROJECT.id).length === 1 ? "" : "s"}
                {noProject.length > 0 && ` · incl. ${formatINR(sum(noProject.filter((r) => isSpend(r.status))))} with no project`}
              </p>
              <SummaryTiles t={overall} big />
            </div>

            <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
              {([["projects", "Projects"], ["subprojects", "Subprojects"], ["po", "Purchase Orders"]] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setView(k)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === k ? "bg-primary text-primary-foreground" : "text-ink-secondary hover:text-ink-primary"}`}>{l}</button>
              ))}
            </div>
            </>)}

            {view === "subprojects" && (<>
              <div className="flex justify-end">
                <button type="button" disabled={exporting || !rows.length}
                  onClick={() => doExport([...projects, ...(noProject.length ? [NO_PROJECT] : [])], "All projects")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-muted disabled:opacity-50">
                  {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Export Excel
                </button>
              </div>
              <SubProjectsView rows={projRows} projects={projects} names={names} />
            </>)}

            {view === "po" && (
              <AllPOsView key={view} kind="vendor" pos={pos} rows={rowsAll} projects={projects} onOpen={setPoOpen}
                onAdd={canMove ? (projectId, kind) => setPoEdit({ projectId, po: null, kind }) : undefined} />
            )}

            {view === "projects" && (<>
            {/* Projects */}
            <div className="flex items-center gap-2">
              <p className="mr-auto font-heading text-sm font-bold text-ink-primary">Projects ({list.length})</p>
              <button type="button" disabled={exporting || !rows.length} onClick={() => doExport(list.map((x) => x.p), find.trim() ? `filtered "${find.trim()}"` : "All projects")}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-muted disabled:opacity-50">
                {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Export Excel
              </button>
              <div className="relative w-48 sm:w-60">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search project"
                  className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm outline-none" />
              </div>
            </div>

            <div className="space-y-2">
              {list.map(({ p, rows: pr, t }) => {
                const isOpen = openId === p.id;
                return (
                  <div key={p.id} className="overflow-hidden rounded-xl border border-border bg-card">
                    <button type="button" onClick={() => setOpenId(isOpen ? null : p.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30">
                      <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-heading text-sm font-bold text-ink-primary">{p.name}</p>
                        <p className="text-xs text-ink-muted">
                          {pr.length} request{pr.length === 1 ? "" : "s"}
                          {t.pending > 0 ? ` · ${formatINR(t.pending)} waiting approval` : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className={`font-heading text-base font-bold ${t.spend > 0 ? "text-ink-primary" : "text-ink-muted"}`}>{formatINR(t.spend)}</p>
                        <p className="text-[11px] text-ink-muted">spent</p>
                      </div>
                      {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" /> : <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />}
                    </button>
                    {isOpen && (
                      <div className="space-y-3 border-t border-border bg-muted/20 p-4">
                        <div>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Project expense</p>
                            <button type="button" disabled={exporting} onClick={() => doExport([p], p.name)}
                              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-background px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50">
                              <Download className="h-3.5 w-3.5" /> Export this project
                            </button>
                          </div>
                          <div className="mb-2 flex items-baseline gap-2">
                            <span className="font-heading text-2xl font-bold text-ink-primary">{formatINR(t.spend)}</span>
                            <span className="text-xs text-ink-muted">{t.count} approved payment{t.count === 1 ? "" : "s"}</span>
                          </div>
                          <SummaryTiles t={t} />
                          <SubProjectSplit rows={pr} />
                        </div>
                        {p.id !== NO_PROJECT.id && (["vendor"] as OrderKind[]).map((kind) => {
                          const mine = posOfProject(p.id, pos, allocs).filter((po) => po.kind === kind);
                          if (!mine.length && !canMove) return null;
                          return (
                            <div key={kind}>
                              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{KIND_LABEL[kind]}s</p>
                              {mine.length > 0 && (() => {
                                const s = poSummaryOf(p.id);
                                const pct = s.value > 0 ? Math.min(100, Math.round(((s.paid + s.deducted) / s.value) * 100)) : 0;
                                return (
                                  <div className="mb-2 rounded-lg border border-border bg-card p-3">
                                    <div className="grid grid-cols-3 gap-2 text-sm">
                                      <div><p className="text-[11px] text-ink-muted">PO value ({s.count})</p><p className="font-semibold text-ink-primary">{formatINR(s.value)}</p></div>
                                      <div><p className="text-[11px] text-ink-muted">Paid against POs</p><p className="font-semibold text-success">{formatINR(s.paid)}</p></div>
                                      <div><p className="text-[11px] text-ink-muted">To pay</p><p className="font-semibold text-destructive">{formatINR(s.toPay)}</p></div>
                                    </div>
                                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} /></div>
                                    <p className="mt-1 text-[11px] text-ink-muted">
                                      {pct}% of the PO value {s.deducted > 0 ? `paid or deducted (deductions ${formatINR(Math.round(s.deducted * 100) / 100)})` : "paid"}{s.approvedUnpaid > 0 ? ` · ${formatINR(s.approvedUnpaid)} of the "to pay" is already approved, waiting for payment` : ""}
                                    </p>
                                  </div>
                                );
                              })()}
                              <POList pos={mine} rows={rowsAll} onOpen={setPoOpen} canDeleteDoc={canMove} canDeletePO={canMove}
                                onAdd={canMove ? () => setPoEdit({ projectId: p.id, po: null, kind }) : undefined}
                                addLabel={`Add ${KIND_LABEL[kind].toLowerCase()}`}
                                empty={`No ${KIND_LABEL[kind].toLowerCase()}s for this project yet.`} />
                            </div>
                          );
                        })}
                        <PaymentLogs rows={pr} names={names} moveTo={moveTo} poNumber={poNumber} />
                      </div>
                    )}
                  </div>
                );
              })}
              {!list.length && <p className="py-8 text-center text-sm text-ink-muted">No projects found.</p>}
            </div>

            </>)}
          </div>
        )}
        <PODetailDialog po={poOpen} rows={rowsAll} names={names}
          projectName={poOpen ? projects.find((x) => x.id === poOpen.project_id)?.name : undefined}
          onClose={() => setPoOpen(null)}
          onEdit={canMove && poOpen ? () => { setPoEdit({ projectId: poOpen.project_id, po: poOpen, kind: poOpen.kind }); setPoOpen(null); } : undefined} />
        {poEdit && (
          <POEditDialog open projectId={poEdit.projectId} po={poEdit.po} kind={poEdit.kind}
            projectName={projects.find((x) => x.id === poEdit.projectId)?.name} onClose={() => setPoEdit(null)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Every Sales Order (vs project spend) or Purchase Order (vs payments linked to it) across projects. */
function AllPOsView({ kind, pos, rows, projects, onOpen, onAdd }: {
  kind: OrderKind; pos: PO[]; rows: Row[]; projects: Proj[]; onOpen: (po: PO) => void; onAdd?: (projectId: string, kind: OrderKind) => void;
}) {
  const [find, setFind] = useState("");
  const [addFor, setAddFor] = useState("");
  const sh = KIND_SHORT[kind];
  const projName = (id: string) => projects.find((p) => p.id === id)?.name ?? "—";
  const q = find.trim().toLowerCase();
  const all = pos.filter((po) => po.kind === kind);
  const shown = all.filter((po) => !q || [po.po_number, po.party, projName(po.project_id)].some((v) => (v ?? "").toLowerCase().includes(q)));
  const totals = shown.reduce((a, po) => { const t = poTotals(po, rows); return { value: a.value + t.value, spent: a.spent + t.spent }; }, { value: 0, spent: 0 });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-card p-3"><p className="text-[11px] text-ink-muted">{sh} value ({shown.length})</p><p className="font-heading text-base font-bold">{formatINR(totals.value)}</p></div>
        <div className="rounded-lg border border-border bg-card p-3"><p className="text-[11px] text-ink-muted">{kind === "customer" ? "Project spend" : "Paid against POs"}</p><p className="font-heading text-base font-bold text-success">{formatINR(totals.spent)}</p></div>
        <div className="col-span-2 rounded-lg border border-border bg-card p-3 sm:col-span-1"><p className="text-[11px] text-ink-muted">{kind === "customer" ? "SO value left" : "Balance"}</p><p className="font-heading text-base font-bold">{formatINR(totals.value - totals.spent)}</p></div>
      </div>
      {kind === "customer" && (
        <p className="text-xs text-ink-muted">Sales Orders are not linked to payments — each one is compared with its project's total approved spend.</p>
      )}
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Search ${sh} no., ${kind === "customer" ? "customer" : "vendor"} or project`}
          className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm outline-none" />
      </div>
      {onAdd && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border p-2">
          <select value={addFor} onChange={(e) => setAddFor(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm">
            <option value="">Add {kind === "customer" ? "a Sales Order" : "a Purchase Order"} to project…</option>
            {[...projects].sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="button" disabled={!addFor} onClick={() => { onAdd(addFor, kind); setAddFor(""); }}
            className="h-8 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-50">Add {sh}</button>
        </div>
      )}
      <POList pos={shown} rows={rows} projectName={projName} onOpen={onOpen}
        empty={all.length ? `No ${KIND_LABEL[kind].toLowerCase()}s match.` : `No ${KIND_LABEL[kind].toLowerCase()}s yet.`} />
    </div>
  );
}
