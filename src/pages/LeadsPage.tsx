// ─────────────────────────────────────────────────────────────────────────────
//  Leads — the enquiry database (PD / PC) and the monthly projections.
//  Only admins and the sales team (aiswarya.v@, harishkanna@) see this.
//  "Converted" on a lead asks Anu (by notification) to create the project.
//  (TRILO_leads.sql)
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { BarChart3, CheckCircle2, ChevronRight, Hourglass, Inbox, Target, Trophy, Eye, FileText, FolderKanban, Handshake, History, Loader2, MoreVertical, Pencil, Plus, Search, Trash2, Undo2, X } from "lucide-react";
import { openFileLink } from "@/lib/nativeFiles";
import { FilePickButtons, PickedFile } from "@/components/FilePick";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import AnimatedPage, { staggerContainer } from "@/components/AnimatedPage";
import StatCard from "@/components/StatCard";
import { motion } from "framer-motion";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from "recharts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { canSeeLeads, inr, type Lead, LEAD_COMPANIES, companyTone } from "@/lib/leadsAccess";
import { toast } from "sonner";

const sb = supabase as any;
type Tab = "DASH" | "ENQ" | "PROJ";
type Projection = { id: string; month_label: string; month_start: string; customer: string; pg: string | null; po_value: number | null; po_receipt: boolean; remarks: string | null; sort: number | null };
type Revision = { id: string; lead_id: string; rev_no: number; rev_date: string; quoted_value: number | null; final_quoted_value: number | null; products: string | null; notes: string | null; file_path: string | null; file_name: string | null; created_at: string };
type Summary = { id: string; section: string; label: string; value: number | null; sort: number | null };

const STATUSES = ["IN PROGRESS", "ON HOLD", "WORK IN PROGRESS", "COMPLETED", "LOST"];
const statusTone = (s: string | null) => {
  const v = (s ?? "").toUpperCase();
  if (v.includes("COMPLETED")) return "bg-success/15 text-success border-success/30";
  if (v.includes("LOST")) return "bg-destructive/10 text-destructive border-destructive/30";
  if (v.includes("HOLD")) return "bg-warning/15 text-warning border-warning/30";
  if (v) return "bg-primary/10 text-primary border-primary/25";
  return "bg-muted text-ink-muted border-border";
};
const errText = (e: any) => {
  const m = e?.message ?? String(e ?? "");
  if (/does not exist|schema cache/i.test(m)) return "Leads isn't set up yet — run TRILO_leads.sql.";
  return m;
};
const fmtDate = (d: string | null) => d ? format(new Date(d + "T00:00:00"), "d MMM yyyy") : "—";
/** the lead's year = year of its enquiry date (falls back to when it was added) */
const yearOf = (l: Lead) => Number((l.enquiry_date ?? l.created_at ?? "").slice(0, 4)) || new Date().getFullYear();
const leadValue = (l: Lead) => Number(l.final_quoted_value ?? l.quoted_value ?? 0);
/** dashboard buckets — every lead is in exactly one */
type Bucket = "WON" | "PO_PENDING" | "IN_PROGRESS" | "ON_HOLD" | "LOST";
const bucketOf = (l: Lead): Bucket => {
  const st = (l.status ?? "").trim().toUpperCase();
  if (st === "LOST") return "LOST";
  if (l.converted || st === "COMPLETED" || !!l.po_number || l.po_value != null) return "WON";
  if (/waiting\s*for\s*po|po\s*pending/i.test(l.remarks ?? "")) return "PO_PENDING";
  if (st === "ON HOLD") return "ON_HOLD";
  return "IN_PROGRESS";
};
const BUCKETS: { k: Bucket; label: string; tone: string }[] = [
  { k: "WON", label: "Won", tone: "text-success" },
  { k: "PO_PENDING", label: "PO pending", tone: "text-warning" },
  { k: "IN_PROGRESS", label: "In progress", tone: "text-primary" },
  { k: "ON_HOLD", label: "On hold", tone: "text-ink-secondary" },
  { k: "LOST", label: "Lost", tone: "text-destructive" },
];

function useLeadsData(enabled: boolean) {
  return useQuery({
    queryKey: ["leads"],
    enabled,
    queryFn: async () => {
      const [l, p, s, pr, rv] = await Promise.all([
        sb.from("leads").select("*").order("sort", { ascending: true, nullsFirst: false }).order("created_at"),
        sb.from("lead_projections").select("*").order("month_start").order("sort", { ascending: true, nullsFirst: false }),
        sb.from("lead_summary").select("*").order("sort", { ascending: true, nullsFirst: false }),
        sb.from("projects").select("*"),
        sb.from("lead_revisions").select("lead_id, rev_no"),       // TRILO_lead_revisions.sql
      ]);
      const latestRev: Record<string, number> = {};
      for (const x of (rv.data ?? []) as Array<{ lead_id: string; rev_no: number }>) latestRev[x.lead_id] = Math.max(latestRev[x.lead_id] ?? -1, x.rev_no);
      if (l.error) return { error: errText(l.error), leads: [] as Lead[], projections: [] as Projection[], summary: [] as Summary[], projects: [] as any[], latestRev, revisionsReady: false };
      return { error: null as string | null, leads: (l.data ?? []) as Lead[], projections: (p.data ?? []) as Projection[], summary: (s.data ?? []) as Summary[],
        projects: ((pr.data ?? []) as any[]).filter((x) => x.lead_id), latestRev, revisionsReady: !rv.error };
    },
  });
}

export default function LeadsPage() {
  const { profile } = useAuth();
  const allowed = canSeeLeads(profile as any);
  const { data, isLoading } = useLeadsData(allowed);
  const [tab, setTab] = useState<Tab>("DASH");   // Leads opens on its dashboard
  const [year, setYear] = useState<number | "ALL" | null>(null);   // null = the latest year that has leads
  const allLeads = data?.leads ?? [];
  const years = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of allLeads) m.set(yearOf(l), (m.get(yearOf(l)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [allLeads]);
  const thisYear = new Date().getFullYear();
  const yr = year ?? (years.some(([y]) => y === thisYear) ? thisYear : years[0]?.[0] ?? thisYear);
  const leads = yr === "ALL" ? allLeads : allLeads.filter((l) => yearOf(l) === yr);
  const [showOld, setShowOld] = useState(false);
  if (profile && !allowed) return <Navigate to="/" replace />;
  return (
    <AnimatedPage>
      <div className="mb-5">
        <h1 className="flex items-center gap-2 font-heading text-2xl sm:text-[28px] font-bold text-ink-primary"><Handshake className="h-6 w-6" /> Leads</h1>
        <p className="text-sm text-ink-muted">Enquiry database and monthly projections. Click <b>Convert</b> on a lead to ask Anu to create its project.</p>
      </div>
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-muted p-1 text-sm">
        {([["DASH", "Dashboard"], ["ENQ", `Enquiries (${leads.length})`], ["PROJ", "Projections"]] as [Tab, string][]).map(([k, t]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 font-medium ${tab === k ? "bg-card text-ink-primary shadow-sm" : "text-ink-muted hover:text-ink-primary"}`}>{t}</button>
        ))}
      </div>
      {tab !== "PROJ" && years.length > 0 && (() => {
        // the newest year(s) up front, older years behind a button
        const recent = years.filter(([y]) => y >= thisYear - 1);
        const older = years.filter(([y]) => y < thisYear - 1);
        const chip = (k: number | "ALL", label: string) => (
          <button key={String(k)} type="button" onClick={() => setYear(k)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${yr === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-ink-secondary hover:bg-muted"}`}>{label}</button>
        );
        const olderSelected = typeof yr === "number" && older.some(([y]) => y === yr);
        return (
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-ink-muted">Year</span>
            {recent.map(([y, n]) => chip(y, `${y} · ${n}`))}
            {older.length > 0 && (showOld || olderSelected
              ? older.map(([y, n]) => chip(y, `${y} · ${n}`))
              : <button type="button" onClick={() => setShowOld(true)} className="rounded-full border border-dashed border-border px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-muted">Older years ({older.reduce((t, [, n]) => t + n, 0)}) →</button>)}
            {chip("ALL", `All years · ${allLeads.length}`)}
          </div>
        );
      })()}
      {isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-ink-muted" /></div>
      ) : data?.error ? (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{data.error}</p>
      ) : tab === "PROJ" ? (
        <Projections rows={data?.projections ?? []} summary={data?.summary ?? []} />
      ) : tab === "DASH" ? (
        <LeadsDashboard leads={leads} yearLabel={yr === "ALL" ? "All years" : String(yr)} byYear={yr === "ALL"} />
      ) : (
        <Enquiries leads={leads} summary={data?.summary ?? []} projects={data?.projects ?? []} latestRev={data?.latestRev ?? {}} />
      )}
    </AnimatedPage>
  );
}

// ── PD / PC enquiries ───────────────────────────────────────────────────────
function Enquiries({ leads: allLeads, summary, projects, latestRev }: { leads: Lead[]; summary: Summary[]; projects: any[]; latestRev: Record<string, number> }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<string>("ALL");
  const [company, setCompany] = useState<string>("ALL");   // ALL | Trilo | Magic Aisles | NONE
  const [kind, setKind] = useState<"ALL" | "PD" | "PC">("ALL");   // PD / PC enquiries are one list now
  const leads = kind === "ALL" ? allLeads : allLeads.filter((l) => l.sheet === kind);
  const [edit, setEdit] = useState<Lead | "new" | null>(null);
  const [convert, setConvert] = useState<Lead | null>(null);
  const [revs, setRevs] = useState<Lead | null>(null);
  const [view, setView] = useState<Lead | null>(null);
  // click anywhere on a lead (not on its buttons / menu) → view it
  const openView = (l: Lead) => (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button, a, input, [role='menuitem'], [role='menu'], [role='dialog']")) return;
    setView(l);
  };
  const [seeAll, setSeeAll] = useState(false);   // phones: only the 4 most recent until "See all"
  const RevChip = ({ l }: { l: Lead }) => (
    <button type="button" onClick={() => setRevs(l)} title="Quotation revisions"
      className="ml-1.5 inline-flex items-center gap-0.5 rounded-full border border-border px-1.5 py-0 align-middle text-[10px] font-semibold text-ink-secondary hover:bg-muted">
      <History className="h-2.5 w-2.5" /> {latestRev[l.id] != null ? `Rev ${latestRev[l.id]}` : "Rev"}
    </button>
  );
  const CompanyChip = ({ l }: { l: Lead }) => (
    <>
      <span className="ml-1.5 inline-block rounded border border-border bg-muted px-1 py-0 align-middle text-[10px] font-semibold text-ink-secondary" title={l.sheet === "PD" ? "PD enquiry" : "PC enquiry"}>{l.sheet}</span>
      {l.company && <span className={`ml-1 inline-block rounded-full border px-1.5 py-0 align-middle text-[10px] font-semibold uppercase ${companyTone(l.company)}`}>{l.company}</span>}
    </>
  );
  const companyCounts = useMemo(() => {
    const m: Record<string, number> = { ALL: leads.length, NONE: 0 };
    for (const c of LEAD_COMPANIES) m[c] = 0;
    for (const l of leads) m[l.company ?? "NONE"] = (m[l.company ?? "NONE"] ?? 0) + 1;
    return m;
  }, [leads]);
  const byCompany = leads.filter((l) => company === "ALL" || (company === "NONE" ? !l.company : l.company === company));

  const statuses = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of byCompany) { const s = (l.status ?? "").trim() || "NO STATUS"; m.set(s, (m.get(s) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [byCompany]);
  const shown = byCompany.filter((l) => {
    if (status === "CONVERTED" ? !l.converted : status !== "ALL" && ((l.status ?? "").trim() || "NO STATUS") !== status) return false;
    if (!q.trim()) return true;
    const t = q.toLowerCase();
    return [l.name, l.location, l.reference, l.products, l.sso, l.remarks, l.po_number].some((x) => (x ?? "").toLowerCase().includes(t));
  });
  const total = shown.reduce((s, l) => s + Number(l.final_quoted_value ?? l.quoted_value ?? 0), 0);
  const projectOf = (l: Lead) => projects.find((p) => p.lead_id === l.id);

  const del = async (l: Lead) => {
    if (!confirm(`Delete the lead "${l.name}"?`)) return;
    const { error } = await sb.from("leads").delete().eq("id", l.id);
    if (error) return toast.error(errText(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
  };
  const undo = async (l: Lead) => {
    const { error } = await sb.rpc("convert_lead", { p_lead: l.id, p_value: false });
    if (error) return toast.error(errText(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
  };

  const ConvertCell = ({ l }: { l: Lead }) => {
    const p = projectOf(l);
    if (!l.converted) return (
      <Button size="sm" className="h-7 gap-1 px-2.5 bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => setConvert(l)} title="Mark this lead converted and ask Anu to create its project">
        <CheckCircle2 className="h-3.5 w-3.5" /> Convert
      </Button>
    );
    return p ? (
      <button type="button" onClick={() => navigate("/projects")} className="inline-flex max-w-full items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
        <FolderKanban className="h-3 w-3 shrink-0" /> <span className="truncate">{p.name}</span>
      </button>
    ) : (
      <span className="inline-block rounded-lg bg-warning/15 px-2 py-0.5 text-center text-[11px] font-medium leading-tight text-warning">Converted · project pending</span>
    );
  };
  const RowMenu = ({ l }: { l: Lead }) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button className="rounded p-1 text-ink-muted hover:text-ink-primary" aria-label="More"><MoreVertical className="h-4 w-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setView(l)}><Eye className="mr-2 h-3.5 w-3.5" /> View</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setRevs(l)}><History className="mr-2 h-3.5 w-3.5" /> Revisions</DropdownMenuItem>
        <DropdownMenuItem onClick={() => setEdit(l)}><Pencil className="mr-2 h-3.5 w-3.5" /> Edit</DropdownMenuItem>
        {l.converted && !projectOf(l) && <DropdownMenuItem onClick={() => undo(l)}><Undo2 className="mr-2 h-3.5 w-3.5" /> Undo converted</DropdownMenuItem>}
        <DropdownMenuItem className="text-destructive" onClick={() => del(l)}><Trash2 className="mr-2 h-3.5 w-3.5" /> Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="space-y-4">
      {/* PD / PC */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-ink-muted">Type</span>
        {(["ALL", "PD", "PC"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)}
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-ink-secondary hover:bg-muted"}`}>
            {k === "ALL" ? "PD + PC" : k} · {k === "ALL" ? allLeads.length : allLeads.filter((l) => l.sheet === k).length}
          </button>
        ))}
      </div>

      {/* company */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-ink-muted">Company</span>
        {(["ALL", ...LEAD_COMPANIES, ...(companyCounts.NONE ? ["NONE"] : [])] as string[]).map((c) => (
          <button key={c} type="button" onClick={() => setCompany(c)}
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${company === c ? "border-primary bg-primary text-primary-foreground" : `${companyTone(c === "ALL" || c === "NONE" ? null : c)} hover:opacity-80`}`}>
            {c === "ALL" ? "All companies" : c === "NONE" ? "Not set" : c} · {companyCounts[c] ?? 0}
          </button>
        ))}
      </div>

      {/* status chips */}
      <div className="flex flex-wrap gap-1.5">
        {[["ALL", byCompany.length] as [string, number], ...statuses, ["CONVERTED", byCompany.filter((l) => l.converted).length] as [string, number]].map(([s, n]) => (
          <button key={s} type="button" onClick={() => setStatus(s)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${status === s ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-ink-secondary hover:bg-muted"}`}>
            {s === "ALL" ? "All" : s === "CONVERTED" ? "Converted" : s.charAt(0) + s.slice(1).toLowerCase()} · {n}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customer, product, reference, PO…" className="h-10 pl-9" />
        </div>
        <Button onClick={() => setEdit("new")} className="h-10 gap-1.5"><Plus className="h-4 w-4" /> Add lead</Button>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-md border border-border bg-card px-2.5 py-1.5"><span className="text-ink-muted">Showing</span> <b>{shown.length}</b></span>
        <span className="rounded-md border border-border bg-card px-2.5 py-1.5"><span className="text-ink-muted">Quoted value</span> <b>{inr(total)}</b></span>
      </div>

      {/* phones: the 4 most recent leads, then "See all" */}
      <div className="space-y-2 md:hidden">
        {!seeAll && shown.length > 4 && <p className="text-xs font-medium text-ink-muted">Recent leads</p>}
        {(seeAll ? shown : [...shown].sort((a, b) => (b.sort ?? 0) - (a.sort ?? 0)).slice(0, 4)).map((l) => (
          <div key={l.id} className="cursor-pointer rounded-xl border border-border bg-card p-3 active:bg-muted/40" onClick={openView(l)}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink-primary">{l.name}{l.location ? <span className="font-normal text-ink-muted"> · {l.location}</span> : null}<CompanyChip l={l} /><RevChip l={l} /></p>
                <p className="whitespace-pre-line text-sm text-ink-secondary">{l.products ?? "—"}</p>
              </div>
              <RowMenu l={l} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              {l.status && <span className={`rounded-full border px-2 py-0.5 font-medium ${statusTone(l.status)}`}>{l.status}</span>}
              {l.sso && <span className="rounded-full bg-muted px-2 py-0.5">SSO: {l.sso}</span>}
              {l.remarks && <span className="rounded-full bg-muted px-2 py-0.5">{l.remarks}</span>}
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-ink-muted">Quoted</dt><dd className="text-right font-medium">{inr(l.quoted_value)}</dd>
              {l.final_quoted_value != null && <><dt className="text-ink-muted">Final quoted</dt><dd className="text-right font-medium">{inr(l.final_quoted_value)}</dd></>}
              {l.expected_order_date && <><dt className="text-ink-muted">Expected order</dt><dd className="text-right">{fmtDate(l.expected_order_date)}</dd></>}
              {l.po_number && <><dt className="text-ink-muted">PO</dt><dd className="truncate text-right">{l.po_number}{l.po_value != null ? ` · ${inr(l.po_value)}` : ""}</dd></>}
              {l.reference && <><dt className="text-ink-muted">Ref</dt><dd className="truncate text-right">{l.reference}</dd></>}
            </dl>
            <div className="mt-2"><ConvertCell l={l} /></div>
          </div>
        ))}
        {shown.length > 4 && (
          <Button variant="outline" className="h-10 w-full rounded-full" onClick={() => setSeeAll(!seeAll)}>
            {seeAll ? "Show recent only" : `See all ${shown.length} leads`}
          </Button>
        )}
      </div>

      {/* desktop: table — fits the page width, no sideways scrolling */}
      <div className="hidden rounded-xl border border-border bg-card md:block">
        <table className="w-full table-fixed text-sm">
          <colgroup>
            <col className="w-10" />
            <col className="w-[22%]" />
            <col className="w-[18%]" />
            <col className="w-[15%]" />
            <col className="w-[14%]" />
            <col className="w-[16%]" />
            <col className="w-[15%]" />
          </colgroup>
          <thead className="bg-muted/50 text-left text-xs text-ink-muted">
            <tr>
              <th className="px-2 py-2">#</th>
              <th className="px-2 py-2">Customer</th>
              <th className="px-2 py-2">Products</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-2 py-2 text-right">Value</th>
              <th className="px-2 py-2">Expected · PO</th>
              <th className="px-2 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((l) => (
              <tr key={l.id} className="cursor-pointer align-top hover:bg-muted/30" onClick={openView(l)} title="Click to view">
                <td className="px-2 py-2 text-ink-muted">{l.sl_no ?? ""}</td>
                <td className="px-2 py-2">
                  <p className="break-words font-medium text-ink-primary">{l.name}<CompanyChip l={l} /><RevChip l={l} /></p>
                  <p className="break-words text-xs text-ink-muted">{[l.sso ? `SSO: ${l.sso}` : null, l.location].filter(Boolean).join(" · ")}</p>
                  {l.reference && <p className="break-all text-[11px] text-ink-muted">{l.reference}</p>}
                </td>
                <td className="whitespace-pre-line break-words px-2 py-2">{l.products ?? ""}</td>
                <td className="px-2 py-2">
                  {l.status && <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone(l.status)}`}>{l.status}</span>}
                  {l.remarks && <p className="mt-1 break-words text-xs text-ink-muted">{l.remarks}</p>}
                </td>
                <td className="px-2 py-2 text-right">
                  {l.final_quoted_value != null ? (
                    <>
                      <p className="font-medium text-ink-primary">{inr(l.final_quoted_value)}</p>
                      <p className="text-[11px] text-ink-muted">Quoted {inr(l.quoted_value)}</p>
                    </>
                  ) : <p className="font-medium text-ink-primary">{inr(l.quoted_value)}</p>}
                  {l.coverage_pct != null && <p className="text-[11px] text-ink-muted">{l.coverage_pct}% cov</p>}
                </td>
                <td className="px-2 py-2 text-xs">
                  {l.expected_order_date && <p className="text-ink-primary">{fmtDate(l.expected_order_date)}</p>}
                  {l.po_number && <p className="break-all text-ink-secondary">{l.po_number}</p>}
                  {l.po_value != null && <p className="text-ink-muted">{inr(l.po_value)}</p>}
                </td>
                <td className="px-2 py-2">
                  <div className="flex items-start justify-end gap-1">
                    <ConvertCell l={l} />
                    <RowMenu l={l} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="py-8 text-center text-sm text-ink-muted">No leads here.</p>}

      <div className="grid gap-3 lg:grid-cols-2">
        <SummaryLines section="PD" title="PD summary" rows={summary.filter((x) => x.section === "PD")} autoTotal />
        <SummaryLines section="PC" title="PC summary" rows={summary.filter((x) => x.section === "PC")} autoTotal />
      </div>

      {edit && <LeadDialog sheet={edit === "new" ? (kind === "PC" ? "PC" : "PD") : edit.sheet} lead={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {convert && <ConvertDialog lead={convert} onClose={() => setConvert(null)} />}
      {revs && <RevisionsDialog lead={revs} onClose={() => setRevs(null)} />}
      {view && (
        <LeadViewDialog lead={leads.find((x) => x.id === view.id) ?? view} isPD project={projectOf(view)} onClose={() => setView(null)}
          onEdit={() => { const l = view; setView(null); setEdit(l); }}
          onRevisions={() => { const l = view; setView(null); setRevs(l); }}
          onConvert={() => { const l = view; setView(null); setConvert(l); }} />
      )}
    </div>
  );
}

function LeadViewDialog({ lead: l, isPD, project, onClose, onEdit, onRevisions, onConvert }: {
  lead: Lead; isPD: boolean; project: any; onClose: () => void; onEdit: () => void; onRevisions: () => void; onConvert: () => void;
}) {
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="grid grid-cols-[130px_1fr] gap-2 border-b border-border/60 py-1.5 text-sm last:border-0">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 whitespace-pre-line break-words text-ink-primary">{children}</dd>
    </div>
  );
  const has = (v: unknown) => v != null && v !== "";
  // who added / last edited it (TRILO_leads_last_edited.sql)
  const ids = [l.updated_by, l.created_by].filter(Boolean) as string[];
  const { data: people } = useQuery({
    queryKey: ["lead-people", ...ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data } = await sb.from("profiles").select("id, full_name").in("id", ids);
      return Object.fromEntries(((data ?? []) as Array<{ id: string; full_name: string | null }>).map((p) => [p.id, p.full_name ?? "Someone"]));
    },
  });
  const when = (d?: string) => (d ? format(new Date(d), "d MMM yyyy, h:mm a") : "");
  const edited = l.updated_at && l.created_at && Math.abs(new Date(l.updated_at).getTime() - new Date(l.created_at).getTime()) > 60_000;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-6">
            {l.name}
            {l.company && <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${companyTone(l.company)}`}>{l.company === "Magic Aisles" ? "MAGIC AISLES" : "TRILO"}</span>}
          </DialogTitle>
          <DialogDescription>{[`${l.sheet} enquiry`, l.sl_no != null ? `#${l.sl_no}` : null, l.location].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        <dl>
          {has(l.enquiry_date) && <Row label="Enquiry date">{fmtDate(l.enquiry_date ?? null)}</Row>}
          {has(l.status) && <Row label="Status"><span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusTone(l.status)}`}>{l.status}</span></Row>}
          {has(l.remarks) && <Row label="Remarks">{l.remarks}</Row>}
          {has(l.products) && <Row label="Products">{l.products}</Row>}
          {isPD && has(l.sso) && <Row label="SSO">{l.sso}</Row>}
          {has(l.reference) && <Row label="Reference">{l.reference}</Row>}
          <Row label="Quoted value">{inr(l.quoted_value)}</Row>
          {isPD && has(l.final_quoted_value) && <Row label="Final quoted">{inr(l.final_quoted_value)}</Row>}
          {isPD && has(l.coverage_pct) && <Row label="Coverage">{l.coverage_pct}%</Row>}
          {has(l.expected_order_date) && <Row label="Expected order">{fmtDate(l.expected_order_date)}</Row>}
          {has(l.po_number) && <Row label="PO number">{l.po_number}</Row>}
          {has(l.po_value) && <Row label="PO value">{inr(l.po_value)}</Row>}
          <Row label="Converted">{l.converted ? `Yes${l.converted_at ? ` · ${format(new Date(l.converted_at), "d MMM yyyy")}` : ""}${project ? ` · Project: ${project.name ?? ""}` : ""}` : "No"}</Row>
        </dl>
        <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-ink-secondary">
          {l.updated_by || edited ? (
            <p><span className="text-ink-muted">Last edited by</span> <b className="text-ink-primary">{(l.updated_by && people?.[l.updated_by]) || "—"}</b>{l.updated_at ? <span className="text-ink-muted"> · {when(l.updated_at)}</span> : null}</p>
          ) : (
            <p className="text-ink-muted">Not edited yet</p>
          )}
          {l.created_by && people?.[l.created_by] && <p className="mt-0.5 text-ink-muted">Added by {people[l.created_by]}{l.created_at ? ` · ${when(l.created_at)}` : ""}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="outline" className="gap-1.5" onClick={onRevisions}><History className="h-4 w-4" /> Revisions</Button>
          {!l.converted && <Button variant="outline" className="gap-1.5" onClick={onConvert}><CheckCircle2 className="h-4 w-4" /> Convert</Button>}
          <Button className="gap-1.5" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ConvertDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const { error } = await sb.rpc("convert_lead", { p_lead: lead.id, p_value: true });
    setBusy(false);
    if (error) return toast.error(errText(error));
    toast.success("Marked converted — Anu has been asked to create the project");
    qc.invalidateQueries({ queryKey: ["leads"] });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-success" /> Lead converted?</DialogTitle>
          <DialogDescription>
            <b>{lead.name}</b>{lead.products ? ` — ${lead.products.replace(/\n/g, ", ")}` : ""}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-ink-secondary">This marks the lead as converted and sends Anu a notification to <b>create the project</b> for it. The project will open with these lead details.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={go} disabled={busy}>{busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Yes, request project</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function LeadDialog({ sheet: sheet0, lead, onClose }: { sheet: "PD" | "PC"; lead: Lead | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    o.sheet = lead?.sheet ?? sheet0;
    o.enquiry_date = lead?.enquiry_date ?? (lead ? "" : format(new Date(), "yyyy-MM-dd"));
    for (const k of ["company", "sl_no", "sso", "name", "location", "reference", "products", "status", "remarks", "quoted_value", "final_quoted_value", "coverage_pct", "expected_order_date", "po_number", "po_value"])
      o[k] = lead && (lead as any)[k] != null ? String((lead as any)[k]) : "";
    return o;
  });
  const [saving, setSaving] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const num = (s: string) => { const v = s.replace(/,/g, "").trim(); return v === "" || isNaN(Number(v)) ? null : Number(v); };
  const t = (s: string) => s.trim() || null;

  const save = async () => {
    if (!f.name.trim()) return toast.error("Customer name is required");
    if (!f.company) return toast.error("Choose the company — Trilo or Magic Aisles");
    setSaving(true);
    const row: any = {
      sheet: f.sheet === "PC" ? "PC" : "PD", enquiry_date: t(f.enquiry_date), company: f.company || null, sl_no: num(f.sl_no), sso: t(f.sso), name: f.name.trim(), location: t(f.location), reference: t(f.reference), products: t(f.products),
      status: t(f.status)?.toUpperCase() ?? null, remarks: t(f.remarks), quoted_value: num(f.quoted_value), final_quoted_value: num(f.final_quoted_value),
      coverage_pct: num(f.coverage_pct), expected_order_date: t(f.expected_order_date), po_number: t(f.po_number), po_value: num(f.po_value),
      updated_at: new Date().toISOString(),
    };
    if (!lead) row.sort = 100000 + Math.floor(Date.now() / 1000) % 100000;
    const { data: saved, error } = lead ? await sb.from("leads").update(row).eq("id", lead.id).select("id") : await sb.from("leads").insert(row).select("id");
    setSaving(false);
    if (error) return toast.error(errText(error));
    if (!lead && saved?.[0]?.id && (row.quoted_value != null || row.final_quoted_value != null)) {
      // the first quotation = Rev 0
      await sb.from("lead_revisions").insert({ lead_id: saved[0].id, rev_no: 0, quoted_value: row.quoted_value, final_quoted_value: row.final_quoted_value, products: row.products, notes: "First quotation" });
    }
    toast.success(lead ? "Lead updated" : "Lead added");
    qc.invalidateQueries({ queryKey: ["leads"] });
    onClose();
  };

  const F = ({ k, label, type = "text", ph }: { k: string; label: string; type?: string; ph?: string }) => (
    <label className="block text-xs font-medium text-ink-secondary">{label}
      <Input type={type} value={f[k]} onChange={set(k)} placeholder={ph} className="mt-1 h-9" inputMode={/value|pct|sl_no/.test(k) ? "decimal" : undefined} />
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{lead ? "Edit lead" : "New lead"}</DialogTitle>
          <DialogDescription>Enquiry details as in the sheet.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 text-xs font-medium text-ink-secondary">Company *
            <div className="mt-1 grid grid-cols-2 gap-2">
              {LEAD_COMPANIES.map((c) => (
                <button key={c} type="button" onClick={() => setF({ ...f, company: c })}
                  className={`h-9 rounded-md border text-sm font-semibold ${f.company === c ? "border-primary bg-primary text-primary-foreground" : `${companyTone(c)} hover:opacity-80`}`}>{c}</button>
              ))}
            </div>
          </div>
          <div className="text-xs font-medium text-ink-secondary">Type
            <div className="mt-1 grid grid-cols-2 gap-2">
              {(["PD", "PC"] as const).map((k) => (
                <button key={k} type="button" onClick={() => setF({ ...f, sheet: k })}
                  className={`h-9 rounded-md border text-sm font-semibold ${f.sheet === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted"}`}>{k}</button>
              ))}
            </div>
          </div>
          {F({ k: "enquiry_date", label: "Enquiry date (sets the year)", type: "date" })}
          <div className="col-span-2">{F({ k: "name", label: "Customer *", ph: "e.g. Yusen" })}</div>
          {F({ k: "location", label: "Location", ph: "e.g. BLR" })}
          {F({ k: "sso", label: "SSO", ph: "e.g. Jai" })}
          <div className="col-span-2">{F({ k: "reference", label: "Reference number", ph: "TAPL/JS/…" })}</div>
          <label className="col-span-2 block text-xs font-medium text-ink-secondary">Products
            <Textarea value={f.products} onChange={set("products")} rows={2} className="mt-1" />
          </label>
          <label className="block text-xs font-medium text-ink-secondary">Status
            <Input list="lead-statuses" value={f.status} onChange={set("status")} className="mt-1 h-9" placeholder="IN PROGRESS" />
            <datalist id="lead-statuses">{STATUSES.map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          {F({ k: "remarks", label: "Remarks", ph: "Waiting for PO" })}
          {F({ k: "quoted_value", label: "Quoted value (₹)" })}
          {F({ k: "final_quoted_value", label: "Final quoted value (₹)" })}
          {F({ k: "coverage_pct", label: "% of coverage" })}
          {F({ k: "expected_order_date", label: "Expected order date", type: "date" })}
          {F({ k: "po_number", label: "PO number" })}
          {F({ k: "po_value", label: "PO value (₹)" })}
          {F({ k: "sl_no", label: "Sl no" })}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── summary lines (Order bank, SUM, FWRD …) ─────────────────────────────────
const isTotalLabel = (l: string) => /^\s*(grand\s+)?total\s*$/i.test(l);

function SummaryLines({ section, title = "Summary", rows: allRows, autoTotal = false }: { section: string; title?: string; rows: Summary[]; autoTotal?: boolean }) {
  const qc = useQueryClient();
  // with autoTotal the "Total" line is worked out from the other lines (never typed)
  const rows = autoTotal ? allRows.filter((r) => !isTotalLabel(r.label)) : allRows;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const valOf = (r: Summary) => {
    const d = drafts[r.id];
    if (d === undefined) return Number(r.value ?? 0);
    const n = Number(d.replace(/,/g, "").trim());
    return isNaN(n) ? 0 : n;
  };
  const total = rows.reduce((t, r) => t + valOf(r), 0);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["leads"] });
  const add = async () => {
    if (!label.trim()) return;
    if (autoTotal && isTotalLabel(label)) return toast.error("Total is added up automatically");
    const v = value.replace(/,/g, "").trim();
    const { error } = await sb.from("lead_summary").insert({ section, label: label.trim(), value: v === "" ? null : Number(v), sort: rows.length + 1 });
    if (error) return toast.error(errText(error));
    setLabel(""); setValue(""); setAdding(false); refresh();
  };
  const update = async (r: Summary, v: string) => {
    const n = v.replace(/,/g, "").trim();
    const { error } = await sb.from("lead_summary").update({ value: n === "" ? null : Number(n) }).eq("id", r.id);
    if (error) toast.error(errText(error)); else refresh();
  };
  const del = async (r: Summary) => {
    if (!confirm(`Remove "${r.label}"?`)) return;
    await sb.from("lead_summary").delete().eq("id", r.id); refresh();
  };
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-ink-primary">{title}</p>
        {!adding && <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-xs font-medium text-primary"><Plus className="h-3.5 w-3.5" /> Add line</button>}
      </div>
      {rows.length === 0 && !adding && <p className="text-xs text-ink-muted">No summary lines.</p>}
      <div className="divide-y divide-border">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="min-w-0 flex-1 truncate text-ink-secondary">{r.label}</span>
            <Input defaultValue={r.value ?? ""} onChange={(e) => setDrafts({ ...drafts, [r.id]: e.target.value })}
              onBlur={(e) => { if (e.target.value !== String(r.value ?? "")) update(r, e.target.value); }}
              className="h-8 w-36 text-right" inputMode="decimal" />
            <span className="hidden w-32 text-right text-xs text-ink-muted sm:inline">{inr(valOf(r))}</span>
            <button type="button" onClick={() => del(r)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Remove"><X className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
      {autoTotal && rows.length > 0 && (
        <div className="mt-1 flex items-center gap-2 border-t-2 border-border pt-2 text-sm">
          <span className="min-w-0 flex-1 font-semibold text-ink-primary">Total <span className="text-xs font-normal text-ink-muted">(auto)</span></span>
          <span className="w-36 pr-3 text-right font-semibold text-ink-primary">{inr(total)}</span>
          <span className="hidden w-32 sm:inline" />
          <span className="w-[22px]" />
        </div>
      )}
      {adding && (
        <div className="mt-2 flex gap-2">
          <Input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (e.g. Order Bank)" className="h-8" />
          <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" className="h-8 w-32" inputMode="decimal" />
          <Button size="sm" className="h-8" onClick={add}>Add</Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={() => setAdding(false)}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

// ── dashboard ───────────────────────────────────────────────────────────────
const STAGE_COLOR: Record<Bucket, string> = {
  WON: "hsl(142,72%,39%)", PO_PENDING: "hsl(32,95%,44%)", IN_PROGRESS: "hsl(224,72%,53%)", ON_HOLD: "hsl(220,9%,62%)", LOST: "hsl(0,72%,51%)",
};
/** ₹32.2 Cr / ₹4.5 L / ₹82,000 */
const inrShort = (v: number) => {
  const n = Math.abs(v);
  if (n >= 1e7) return `₹${(v / 1e7).toFixed(n >= 1e9 ? 0 : 2).replace(/\.(\d*?)0+$/, ".$1").replace(/\.$/, "")} Cr`;
  if (n >= 1e5) return `₹${(v / 1e5).toFixed(1).replace(/\.0$/, "")} L`;
  return inr(v);
};
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase() || "—";

/** Every lead behind a number on the dashboard (a salesperson, a stage …), with all its details. */
function LeadListDialog({ title, leads, onClose }: { title: string; leads: Lead[]; onClose: () => void }) {
  const [openId, setOpenId] = useState<string | null>(leads.length === 1 ? leads[0].id : null);
  const [stage, setStage] = useState<Bucket | "ALL">("ALL");
  const shown = (stage === "ALL" ? leads : leads.filter((l) => bucketOf(l) === stage)).slice().sort((a, b) => leadValue(b) - leadValue(a));
  const count = (k: Bucket) => leads.filter((l) => bucketOf(l) === k).length;
  const total = shown.reduce((t, l) => t + leadValue(l), 0);
  const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <div className="grid grid-cols-[120px_1fr] gap-2 py-1 text-xs">
      <dt className="text-ink-muted">{label}</dt><dd className="min-w-0 whitespace-pre-line break-words text-ink-primary">{children}</dd>
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{leads.length} lead{leads.length === 1 ? "" : "s"} · {inr(leads.reduce((t, l) => t + leadValue(l), 0))} quoted</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {([["ALL", `All · ${leads.length}`], ...BUCKETS.filter((b) => count(b.k) > 0).map((b) => [b.k, `${b.label} · ${count(b.k)}`])] as [Bucket | "ALL", string][]).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setStage(k)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${stage === k ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-ink-secondary hover:bg-muted"}`}>
              {k !== "ALL" && <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLOR[k] }} />}{l}
            </button>
          ))}
        </div>
        {stage !== "ALL" && <p className="text-xs text-ink-muted">{shown.length} shown · {inr(total)}</p>}
        <div className="divide-y divide-border rounded-xl border border-border">
          {shown.map((l) => {
            const b = BUCKETS.find((x) => x.k === bucketOf(l))!;
            const isOpen = openId === l.id;
            return (
              <div key={l.id}>
                <button type="button" onClick={() => setOpenId(isOpen ? null : l.id)} className="flex w-full items-start gap-3 p-3 text-left hover:bg-muted/40">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STAGE_COLOR[b.k] }} title={b.label} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink-primary">{l.name}{l.location ? <span className="font-normal text-ink-muted"> · {l.location}</span> : null}
                      <span className="ml-1.5 rounded border border-border bg-muted px-1 text-[10px] font-semibold text-ink-secondary align-middle">{l.sheet}</span>
                      {l.company && <span className={`ml-1 rounded-full border px-1.5 text-[10px] font-semibold uppercase align-middle ${companyTone(l.company)}`}>{l.company}</span>}
                    </p>
                    <p className="truncate text-xs text-ink-muted">{[l.products?.split("\n")[0], b.label, l.remarks].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums text-ink-primary">{inr(leadValue(l))}</p>
                    {l.expected_order_date && <p className="text-[11px] text-ink-muted">exp. {fmtDate(l.expected_order_date)}</p>}
                  </div>
                </button>
                {isOpen && (
                  <dl className="border-t border-border bg-muted/20 px-4 py-2">
                    {l.enquiry_date && <Row label="Enquiry date">{fmtDate(l.enquiry_date)}</Row>}
                    <Row label="Status">{[l.status, l.remarks].filter(Boolean).join(" — ") || "—"}</Row>
                    {l.products && <Row label="Products">{l.products}</Row>}
                    {l.sso && <Row label="SSO">{l.sso}</Row>}
                    {l.reference && <Row label="Reference">{l.reference}</Row>}
                    <Row label="Quoted value">{inr(l.quoted_value)}</Row>
                    {l.final_quoted_value != null && <Row label="Final quoted">{inr(l.final_quoted_value)}</Row>}
                    {l.coverage_pct != null && <Row label="Coverage">{l.coverage_pct}%</Row>}
                    {l.expected_order_date && <Row label="Expected order">{fmtDate(l.expected_order_date)}</Row>}
                    {l.po_number && <Row label="PO number">{l.po_number}</Row>}
                    {l.po_value != null && <Row label="PO value">{inr(l.po_value)}</Row>}
                    <Row label="Converted">{l.converted ? "Yes" : "No"}</Row>
                  </dl>
                )}
              </div>
            );
          })}
          {shown.length === 0 && <p className="p-6 text-center text-sm text-ink-muted">No leads.</p>}
        </div>
        <p className="text-[11px] text-ink-muted">Tap a lead for all its details. To edit, open it from the Enquiries tab.</p>
      </DialogContent>
    </Dialog>
  );
}

function LeadsDashboard({ leads: all, yearLabel, byYear }: { leads: Lead[]; yearLabel: string; byYear: boolean }) {
  const [company, setCompany] = useState<string>("ALL");
  const [kind, setKind] = useState<"ALL" | "PD" | "PC">("ALL");
  const leads = all.filter((l) => (company === "ALL" || l.company === company) && (kind === "ALL" || l.sheet === kind));
  const [drill, setDrill] = useState<{ title: string; leads: Lead[] } | null>(null);   // click a number → its leads
  const sum = (xs: Lead[], f: (l: Lead) => number = leadValue) => xs.reduce((t, l) => t + f(l), 0);
  const by = useMemo(() => {
    const m: Record<Bucket, Lead[]> = { WON: [], PO_PENDING: [], IN_PROGRESS: [], ON_HOLD: [], LOST: [] };
    for (const l of leads) m[bucketOf(l)].push(l);
    return m;
  }, [leads]);
  const won = by.WON, lost = by.LOST;
  const winRate = won.length + lost.length ? Math.round((won.length / (won.length + lost.length)) * 100) : 0;
  const wonValue = sum(won, (l) => Number(l.po_value ?? leadValue(l)));
  const open = [...by.PO_PENDING, ...by.IN_PROGRESS, ...by.ON_HOLD];

  // enquiries per month (one year) or per year (all years)
  const trend = useMemo(() => {
    const m = new Map<string, { n: number; v: number }>();
    if (!byYear) for (let i = 0; i < 12; i++) m.set(String(i).padStart(2, "0"), { n: 0, v: 0 });
    for (const l of leads) {
      const d = l.enquiry_date ?? l.created_at ?? "";
      const k = byYear ? d.slice(0, 4) : String(Number(d.slice(5, 7)) - 1).padStart(2, "0");
      const e = m.get(k) ?? { n: 0, v: 0 };
      e.n++; e.v += leadValue(l); m.set(k, e);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, e]) => ({ label: byYear ? k : format(new Date(2026, Number(k), 1), "MMM"), enquiries: e.n, value: e.v }));
  }, [leads, byYear]);

  const stages = BUCKETS.map((b) => ({ ...b, n: by[b.k].length, v: sum(by[b.k]), color: STAGE_COLOR[b.k] }));
  const stageTotal = stages.reduce((t, x) => t + x.v, 0);

  const sso = useMemo(() => {
    const m = new Map<string, Lead[]>();
    for (const l of leads) { const k = (l.sso ?? "").trim() || "Not assigned"; m.set(k, [...(m.get(k) ?? []), l]); }
    return [...m.entries()].map(([name, xs]) => ({
      name, leads: xs, n: xs.length, value: sum(xs),
      won: xs.filter((l) => bucketOf(l) === "WON").length,
      pending: xs.filter((l) => bucketOf(l) === "PO_PENDING").length,
      lost: xs.filter((l) => bucketOf(l) === "LOST").length,
    })).sort((a, b) => b.value - a.value);
  }, [leads]);
  const maxSso = Math.max(1, ...sso.map((r) => r.value));

  const today = format(new Date(), "yyyy-MM-dd");
  const expected = open.filter((l) => l.expected_order_date).sort((a, b) => (a.expected_order_date! < b.expected_order_date! ? -1 : 1)).slice(0, 7);
  const biggest = [...open].sort((a, b) => leadValue(b) - leadValue(a)).slice(0, 6);

  const Seg = ({ items, value, onPick }: { items: [string, string][]; value: string; onPick: (k: any) => void }) => (
    <div className="inline-flex rounded-lg bg-muted p-0.5">
      {items.map(([k, l]) => (
        <button key={k} type="button" onClick={() => onPick(k)}
          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${value === k ? "bg-card text-ink-primary shadow-sm" : "text-ink-muted hover:text-ink-primary"}`}>{l}</button>
      ))}
    </div>
  );
  const Card = ({ title, sub, tint, className = "", children }: { title: string; sub?: string; tint: string; className?: string; children: React.ReactNode }) => (
    <div className={`rounded-card bg-card ${tint} tint-soft p-4 sm:p-5 shadow-card ${className}`}>
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink-primary">{title}</h3>
        {sub && <span className="text-xs text-ink-muted">{sub}</span>}
      </div>
      {children}
    </div>
  );
  const StageChip = ({ l }: { l: Lead }) => {
    const b = BUCKETS.find((x) => x.k === bucketOf(l))!;
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-ink-secondary">
        <span className="h-2 w-2 rounded-full" style={{ background: STAGE_COLOR[b.k] }} />{b.label}
      </span>
    );
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Seg items={[["ALL", "All companies"], ...LEAD_COMPANIES.map((c) => [c, c] as [string, string])]} value={company} onPick={setCompany} />
        <Seg items={[["ALL", "PD + PC"], ["PD", "PD"], ["PC", "PC"]]} value={kind} onPick={setKind} />
        <span className="ml-auto text-xs text-ink-muted">{yearLabel} · {leads.length} enquiries · {inrShort(sum(leads))} quoted</span>
      </div>

      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4 [&>*]:cursor-pointer"
        onClick={(e) => {
          const i = Array.from(e.currentTarget.children).findIndex((c) => c.contains(e.target as Node));
          const pick = [
            { title: `All enquiries · ${yearLabel}`, leads },
            { title: "Won", leads: by.WON },
            { title: "PO pending", leads: by.PO_PENDING },
            { title: "Won & lost", leads: [...by.WON, ...by.LOST] },
          ][i];
          if (pick) setDrill(pick);
        }}>
        <StatCard title="Enquiries" value={leads.length} subtitle={`${inrShort(sum(leads))} quoted`} icon={Inbox} />
        <StatCard title="Won" value={won.length} subtitle={`${inrShort(wonValue)} order value`} icon={Trophy} iconBg="bg-success-light" iconColor="text-success" />
        <StatCard title="PO pending" value={by.PO_PENDING.length} subtitle={`${inrShort(sum(by.PO_PENDING))} waiting for PO`} icon={Hourglass} iconBg="bg-warning-light" iconColor="text-warning" />
        <StatCard title="Win rate %" value={winRate} subtitle={`${won.length} won · ${lost.length} lost`} icon={Target} iconBg="bg-purple-light" iconColor="text-purple" />
      </motion.div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card title={`Enquiries per ${byYear ? "year" : "month"}`} sub={yearLabel} tint="tint-blue" className="lg:col-span-3">
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={trend} margin={{ top: 10, right: 8, left: 8, bottom: 0 }}>
              <defs>
                <linearGradient id="leadsTrend" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="hsl(224,72%,53%)" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="hsl(224,72%,53%)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="label" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: "hsl(60,3%,41%)" }} />
              <YAxis hide allowDecimals={false} />
              <Tooltip cursor={{ stroke: "hsl(224,72%,53%)", strokeOpacity: 0.2 }}
                contentStyle={{ borderRadius: 12, border: "none", boxShadow: "var(--shadow-md)", fontSize: 12 }}
                formatter={(v: any, k: any, p: any) => [`${v} enquiries · ${inrShort(p?.payload?.value ?? 0)}`, ""]} separator="" />
              <Area type="monotone" dataKey="enquiries" stroke="hsl(224,72%,53%)" strokeWidth={2} fill="url(#leadsTrend)"
                dot={{ r: 3, fill: "hsl(224,72%,53%)", strokeWidth: 0 }} activeDot={{ r: 5 }} />
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card title="Pipeline by stage" sub="quoted value" tint="tint-violet" className="lg:col-span-2">
          {stageTotal > 0 ? (
            <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
              <div className="relative h-[170px] w-[170px] shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={stages.filter((x) => x.v > 0)} dataKey="v" nameKey="label" innerRadius={55} outerRadius={78} paddingAngle={3} stroke="none">
                      {stages.filter((x) => x.v > 0).map((x) => <Cell key={x.k} fill={x.color} />)}
                    </Pie>
                    <Tooltip formatter={(v: any, n: any) => [inrShort(Number(v)), n]} contentStyle={{ borderRadius: 12, border: "none", boxShadow: "var(--shadow-md)", fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-heading text-lg font-semibold text-ink-primary">{inrShort(stageTotal)}</span>
                  <span className="text-[11px] text-ink-muted">{leads.length} leads</span>
                </div>
              </div>
              <ul className="w-full space-y-2.5">
                {stages.map((x) => (
                  <li key={x.k}>
                    <button type="button" disabled={!x.n} onClick={() => setDrill({ title: x.label, leads: by[x.k] })}
                      className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-0.5 text-left text-sm hover:bg-muted/60 disabled:cursor-default disabled:hover:bg-transparent">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: x.color }} />
                      <span className="flex-1 text-ink-secondary">{x.label} <span className="text-ink-muted">· {x.n}</span></span>
                      <span className="font-medium tabular-nums text-ink-primary">{inrShort(x.v)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : <p className="py-12 text-center text-sm text-ink-muted">No leads here.</p>}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card title="Salespeople" sub="by quoted value" tint="tint-green" className="lg:col-span-3">
          {sso.length === 0 ? <p className="py-8 text-center text-sm text-ink-muted">No leads here.</p> : (
            <div className="space-y-3">
              {sso.map((r) => (
                <button type="button" key={r.name} onClick={() => setDrill({ title: `${r.name} — leads`, leads: r.leads })}
                  className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted/50" title="See all their leads">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-light text-xs font-semibold text-primary">{initials(r.name)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-medium text-ink-primary">{r.name}</p>
                      <p className="shrink-0 text-sm font-semibold tabular-nums text-ink-primary">{inrShort(r.value)}</p>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(r.value / maxSso) * 100}%` }} />
                    </div>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      {r.n} lead{r.n === 1 ? "" : "s"}
                      {r.won > 0 && <> · <span className="text-success">{r.won} won</span></>}
                      {r.pending > 0 && <> · <span className="text-warning">{r.pending} PO pending</span></>}
                      {r.lost > 0 && <> · <span className="text-destructive">{r.lost} lost</span></>}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card title="Expected orders" sub="open leads" tint="tint-amber" className="lg:col-span-2">
          {expected.length === 0 ? <p className="py-8 text-center text-sm text-ink-muted">No open lead has an expected order date.</p> : (
            <ul className="divide-y divide-border">
              {expected.map((l) => {
                const late = l.expected_order_date! < today;
                return (
                  <li key={l.id} className="-mx-2 flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-muted/50" onClick={() => setDrill({ title: l.name, leads: [l] })}>
                    <div className={`flex w-12 shrink-0 flex-col items-center rounded-lg py-1 ${late ? "bg-destructive/10 text-destructive" : "bg-muted text-ink-secondary"}`}
                      title={late ? "Date has passed" : undefined}>
                      <span className="text-[10px] font-medium uppercase leading-none">{format(new Date(l.expected_order_date! + "T00:00:00"), "MMM")}</span>
                      <span className="font-heading text-base font-semibold leading-tight">{format(new Date(l.expected_order_date! + "T00:00:00"), "d")}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink-primary">{l.name}</p>
                      <StageChip l={l} />
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-ink-primary">{inrShort(leadValue(l))}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Biggest open leads" sub="not won or lost yet" tint="tint-blue">
        {biggest.length === 0 ? <p className="py-8 text-center text-sm text-ink-muted">No open leads.</p> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {biggest.map((l) => (
              <div key={l.id} className="cursor-pointer rounded-xl border border-border bg-card p-4 transition-shadow hover:shadow-card-hover" onClick={() => setDrill({ title: l.name, leads: [l] })}>
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate font-medium text-ink-primary">{l.name}</p>
                  <StageChip l={l} />
                </div>
                <p className="mt-0.5 truncate text-xs text-ink-muted">{[l.products?.split("\n")[0], l.sso].filter(Boolean).join(" · ") || "—"}</p>
                <p className="mt-3 font-heading text-xl font-semibold tabular-nums text-ink-primary">{inrShort(leadValue(l))}</p>
              </div>
            ))}
          </div>
        )}
      </Card>
      {drill && <LeadListDialog title={drill.title} leads={drill.leads} onClose={() => setDrill(null)} />}
      <p className="text-center text-[11px] text-ink-muted">Click a card, a stage or a salesperson to see those leads · Won = converted, completed or has a PO · PO pending = remarks say “waiting for PO” · values use the final quoted value when there is one</p>
    </div>
  );
}

// ── monthly projections ─────────────────────────────────────────────────────
function Projections({ rows, summary }: { rows: Projection[]; summary: Summary[] }) {
  const qc = useQueryClient();
  const months = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (!m.has(r.month_label)) m.set(r.month_label, r.month_start);
    for (const s of summary) if (s.section !== "PD" && s.section !== "PC" && !m.has(s.section)) m.set(s.section, "9999-12-31");
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([label, start]) => ({ label, start }));
  }, [rows, summary]);
  const [sel, setSel] = useState<string | null>(null);
  const [extraMonth, setExtraMonth] = useState<{ label: string; start: string } | null>(null);
  const allMonths = extraMonth && !months.some((m) => m.label === extraMonth.label) ? [...months, extraMonth] : months;
  const current = allMonths.find((m) => m.label === sel) ?? allMonths[allMonths.length - 1];
  const [edit, setEdit] = useState<Projection | "new" | null>(null);
  const [newMonth, setNewMonth] = useState(false);
  const list = rows.filter((r) => r.month_label === current?.label);
  const total = list.reduce((s, r) => s + Number(r.po_value ?? 0), 0);
  const received = list.filter((r) => r.po_receipt).reduce((s, r) => s + Number(r.po_value ?? 0), 0);

  const del = async (r: Projection) => {
    if (!confirm(`Remove "${r.customer}" from ${r.month_label}?`)) return;
    const { error } = await sb.from("lead_projections").delete().eq("id", r.id);
    if (error) return toast.error(errText(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
  };
  const toggle = async (r: Projection) => {
    const { error } = await sb.from("lead_projections").update({ po_receipt: !r.po_receipt }).eq("id", r.id);
    if (error) return toast.error(errText(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {allMonths.map((m) => (
          <button key={m.label} type="button" onClick={() => setSel(m.label)}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${current?.label === m.label ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-ink-secondary hover:bg-muted"}`}>{m.label}</button>
        ))}
        <button type="button" onClick={() => setNewMonth(true)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-3 py-1 text-xs font-medium text-ink-secondary hover:bg-muted"><Plus className="h-3 w-3" /> Month</button>
      </div>

      {current ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[["Total PO value", total], ["PO received", received], ["Forward", total - received]].map(([t, v]) => (
              <div key={t as string} className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-ink-muted">{t}</p>
                <p className="font-heading text-base font-bold text-ink-primary sm:text-lg">{inr(v as number)}</p>
              </div>
            ))}
          </div>
          <div className="flex justify-end"><Button onClick={() => setEdit("new")} className="h-9 gap-1.5"><Plus className="h-4 w-4" /> Add to {current.label}</Button></div>
          <div className="divide-y divide-border rounded-xl border border-border bg-card">
            {list.length === 0 && <p className="p-4 text-center text-sm text-ink-muted">Nothing in this month yet.</p>}
            {list.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="font-medium text-ink-primary">{r.customer}</p>
                  <p className="text-xs text-ink-muted">{[r.pg, r.remarks].filter(Boolean).join(" · ")}</p>
                </div>
                <span className="w-32 text-right text-sm font-medium">{inr(r.po_value)}</span>
                <button type="button" onClick={() => toggle(r)} title="PO receipt — tap to change"
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${r.po_receipt ? "bg-success/15 text-success" : "bg-muted text-ink-muted"}`}>PO {r.po_receipt ? "received" : "not received"}</button>
                <button type="button" onClick={() => setEdit(r)} className="p-1 text-ink-muted hover:text-ink-primary" aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" onClick={() => del(r)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
          <SummaryLines section={current.label} rows={summary.filter((s) => s.section === current.label)} />
        </>
      ) : (
        <p className="py-8 text-center text-sm text-ink-muted">No projections yet — add a month.</p>
      )}

      {edit && current && <ProjectionDialog month={current} row={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {newMonth && <NewMonthDialog onClose={() => setNewMonth(false)} onAdd={(m) => { setExtraMonth(m); setSel(m.label); setNewMonth(false); }} />}
    </div>
  );
}

function NewMonthDialog({ onClose, onAdd }: { onClose: () => void; onAdd: (m: { label: string; start: string }) => void }) {
  const [month, setMonth] = useState(format(new Date(), "yyyy-MM"));
  const go = () => {
    if (!month) return;
    const d = new Date(month + "-01T00:00:00");
    const fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;           // Apr–Mar financial year
    const label = `${format(d, "MMM")} ${String(fy).slice(2)}-${String(fy + 1).slice(2)}`;
    onAdd({ label, start: month + "-01" });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>New projection month</DialogTitle><DialogDescription>Then add the customers for that month.</DialogDescription></DialogHeader>
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-10" />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={go}>Add month</Button></div>
      </DialogContent>
    </Dialog>
  );
}

function ProjectionDialog({ month, row, onClose }: { month: { label: string; start: string }; row: Projection | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [customer, setCustomer] = useState(row?.customer ?? "");
  const [pg, setPg] = useState(row?.pg ?? "");
  const [value, setValue] = useState(row?.po_value != null ? String(row.po_value) : "");
  const [receipt, setReceipt] = useState(row?.po_receipt ?? false);
  const [remarks, setRemarks] = useState(row?.remarks ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!customer.trim()) return toast.error("Customer is required");
    setSaving(true);
    const v = value.replace(/,/g, "").trim();
    const data: any = { customer: customer.trim(), pg: pg.trim() || null, po_value: v === "" ? null : Number(v), po_receipt: receipt, remarks: remarks.trim() || null };
    const { error } = row ? await sb.from("lead_projections").update(data).eq("id", row.id)
      : await sb.from("lead_projections").insert({ ...data, month_label: month.label, month_start: month.start, sort: Math.floor(Date.now() / 1000) % 1000000 });
    setSaving(false);
    if (error) return toast.error(errText(error));
    qc.invalidateQueries({ queryKey: ["leads"] });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{row ? "Edit" : "Add"} — {month.label}</DialogTitle><DialogDescription>Projection line.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <label className="block text-xs font-medium text-ink-secondary">Customer *<Input value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-1 h-9" placeholder="e.g. Curefit, BLR" /></label>
          <label className="block text-xs font-medium text-ink-secondary">PG (product)<Input value={pg} onChange={(e) => setPg(e.target.value)} className="mt-1 h-9" placeholder="e.g. Gravity Spiral" /></label>
          <label className="block text-xs font-medium text-ink-secondary">PO value (₹)<Input value={value} onChange={(e) => setValue(e.target.value)} className="mt-1 h-9" inputMode="decimal" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={receipt} onChange={(e) => setReceipt(e.target.checked)} /> PO received</label>
          <label className="block text-xs font-medium text-ink-secondary">Remarks<Input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="mt-1 h-9" placeholder="Awaiting PO" /></label>
        </div>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={saving}>Save</Button></div>
      </DialogContent>
    </Dialog>
  );
}

// ── quotation revisions of one lead ─────────────────────────────────────────
function RevisionsDialog({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: revs = [], isLoading, error } = useQuery({
    queryKey: ["lead-revisions", lead.id],
    queryFn: async () => {
      const { data, error } = await sb.from("lead_revisions").select("*").eq("lead_id", lead.id).order("rev_no", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Revision[];
    },
  });
  const latest = revs[0];
  const [adding, setAdding] = useState(false);
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [quoted, setQuoted] = useState("");
  const [finalV, setFinalV] = useState("");
  const [products, setProducts] = useState(lead.products ?? "");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["lead-revisions", lead.id] }); qc.invalidateQueries({ queryKey: ["leads"] }); };
  const num = (x: string) => { const v = x.replace(/,/g, "").trim(); return v === "" || isNaN(Number(v)) ? null : Number(v); };

  const startAdd = () => {
    setQuoted(latest?.quoted_value != null ? String(latest.quoted_value) : lead.quoted_value != null ? String(lead.quoted_value) : "");
    setFinalV(latest?.final_quoted_value != null ? String(latest.final_quoted_value) : "");
    setProducts(latest?.products ?? lead.products ?? "");
    setNotes(""); setFile(null); setAdding(true);
  };
  const save = async () => {
    if (!notes.trim() && num(quoted) == null && !file) return toast.error("Enter what changed, the new value, or attach the quotation");
    setSaving(true);
    try {
      let file_path: string | null = null;
      if (file) {
        file_path = `${lead.id}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
        const { error: upErr } = await supabase.storage.from("lead-files").upload(file_path, file, { contentType: file.type || undefined });
        if (upErr) throw upErr;
      }
      const { error } = await sb.from("lead_revisions").insert({
        lead_id: lead.id, rev_date: date, quoted_value: num(quoted), final_quoted_value: num(finalV),
        products: products.trim() || null, notes: notes.trim() || null, file_path, file_name: file?.name ?? null,
      });
      if (error) { if (file_path) await supabase.storage.from("lead-files").remove([file_path]); throw error; }
      toast.success("Revision added");
      setAdding(false); refresh();
    } catch (e: any) { toast.error(errText(e)); }
    setSaving(false);
  };
  const del = async (r: Revision) => {
    if (!confirm(`Delete Rev ${r.rev_no}?`)) return;
    const { error } = await sb.from("lead_revisions").delete().eq("id", r.id);
    if (error) return toast.error(errText(error));
    if (r.file_path) await supabase.storage.from("lead-files").remove([r.file_path]);
    refresh();
  };
  const open = async (path: string) => {
    try {
      await openFileLink(async () => {
        const { data, error } = await supabase.storage.from("lead-files").createSignedUrl(path, 300);
        if (error) throw error;
        return data.signedUrl;
      });
    } catch (e: any) { toast.error("Could not open the file: " + (e?.message ?? "")); }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><History className="h-5 w-5" /> Revisions — {lead.name}</DialogTitle>
          <DialogDescription>Every quotation revision before conversion. The lead shows the latest one.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Revisions aren't set up yet — run TRILO_lead_revisions.sql.</p>
        ) : (
          <>
            {!adding ? (
              <Button onClick={startAdd} className="gap-1.5"><Plus className="h-4 w-4" /> New revision {latest ? `(Rev ${latest.rev_no + 1})` : "(Rev 0)"}</Button>
            ) : (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <p className="text-sm font-semibold">Rev {latest ? latest.rev_no + 1 : 0}</p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-medium text-ink-secondary">Date<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 h-9" /></label>
                  <span />
                  <label className="block text-xs font-medium text-ink-secondary">Quoted value (₹)<Input value={quoted} onChange={(e) => setQuoted(e.target.value)} inputMode="decimal" className="mt-1 h-9" /></label>
                  <label className="block text-xs font-medium text-ink-secondary">Final quoted (₹)<Input value={finalV} onChange={(e) => setFinalV(e.target.value)} inputMode="decimal" className="mt-1 h-9" /></label>
                </div>
                <label className="block text-xs font-medium text-ink-secondary">Products / scope<Textarea value={products} onChange={(e) => setProducts(e.target.value)} rows={2} className="mt-1" /></label>
                <label className="block text-xs font-medium text-ink-secondary">What changed<Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="mt-1" placeholder="e.g. Added 2 diverters, 5% discount" /></label>
                {file ? <PickedFile file={file} onRemove={() => setFile(null)} /> : (
                  <div><p className="mb-1 text-xs font-medium text-ink-secondary">Quotation (optional)</p><FilePickButtons onPick={setFile} /></div>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
                  <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Save revision</Button>
                </div>
              </div>
            )}
            {isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-ink-muted" /> : revs.length === 0 ? (
              <p className="py-4 text-center text-sm text-ink-muted">No revisions yet.</p>
            ) : (
              <ol className="relative space-y-3 border-l border-border pl-4">
                {revs.map((r, i) => (
                  <li key={r.id} className="relative">
                    <span className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ${i === 0 ? "bg-primary" : "bg-border"}`} />
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink-primary">Rev {r.rev_no}
                          <span className="ml-2 font-normal text-ink-muted">{fmtDate(r.rev_date)}</span>
                          {i === 0 && <span className="ml-2 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">Latest</span>}
                        </p>
                        <p className="text-xs text-ink-secondary">Quoted {inr(r.quoted_value)}{r.final_quoted_value != null ? ` · Final ${inr(r.final_quoted_value)}` : ""}</p>
                        {r.products && <p className="whitespace-pre-line text-xs text-ink-muted">{r.products}</p>}
                        {r.notes && <p className="mt-0.5 text-sm text-ink-secondary">{r.notes}</p>}
                        {r.file_path && (
                          <button type="button" onClick={() => open(r.file_path!)} className="mt-1 inline-flex max-w-full items-center gap-1 text-xs font-medium text-primary">
                            <FileText className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{r.file_name ?? "Quotation"}</span>
                          </button>
                        )}
                      </div>
                      <button type="button" onClick={() => del(r)} className="p-1 text-ink-muted hover:text-destructive" aria-label="Delete revision"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
