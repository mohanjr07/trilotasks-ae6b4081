import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { canSeeLeads, leadProjectDraft, type Lead } from "@/lib/leadsAccess";
import { motion, AnimatePresence } from "framer-motion";
import { CalendarDays,
  Plus, X, ChevronDown, ChevronRight, FolderKanban,
  MoreVertical, Pencil, Trash2, UserPlus, GripVertical, Check,
  CheckSquare, ArrowLeft, IndianRupee, ReceiptText, FileStack,
  FolderOpen, Handshake, Lock, CheckCircle2, TrendingUp, HandCoins
} from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import AnimatedPage from "@/components/AnimatedPage";
import UserAvatar from "@/components/UserAvatar";
import PriorityBadge from "@/components/PriorityBadge";
import StatusBadge from "@/components/StatusBadge";
import TaskDetailModal from "@/components/TaskDetailModal";
import ProjectExpensesDialog, { EXPENSE_VIEWER_EMAILS } from "@/components/ProjectPaymentsDialog";
import SalesOrdersDialog, { useSOEntries, soTotals } from "@/components/SalesOrderTracker";
import { posOfProject, usePOAllocations, usePaymentPOSplits } from "@/components/POShares";
import ProjectMeetingsDialog from "@/components/ProjectMeetings";
import ProjectDocumentsDialog from "@/components/ProjectDocuments";
import { PODraftFields, emptyPODraft, savePO, usePurchaseOrders, POList, POEditDialog, KIND_LABEL, type PODraft, type PO, type OrderKind } from "@/components/PurchaseOrders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { canSeeProjectNames } from "@/lib/projectNames";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";

// ─── Types ───────────────────────────────────────────────────────────────────
type Project = {
  id: string; name: string; description: string | null;
  color: string; status: string; created_at: string;
  converted?: boolean | null; lead_id?: string | null;   // TRILO_leads.sql
  project_number?: string | null;                         // TRILO_project_numbers.sql
  sub_project_number?: string | null;                     // TRILO_sub_project_number.sql
};
type ProjectTeam = { id: string; project_id: string; name: string };
type ProjectMember = {
  id: string; project_id: string; team_id: string | null;
  user_id: string; role: string; sort_order: number;
  user: { id: string; full_name: string; avatar_url: string | null; email: string; role: string };
};
type Profile = { id: string; full_name: string; avatar_url: string | null; email: string; role: string };

// ─── Colour palette ──────────────────────────────────────────────────────────
const PROJECT_COLORS = [
  "#6366f1","#8b5cf6","#ec4899","#f59e0b","#10b981",
  "#3b82f6","#ef4444","#14b8a6","#f97316","#84cc16",
];

/** Can see the Sales Orders tracker (view only). */
const SALES_ORDER_VIEWER_EMAILS = ["aiswarya.v@triloautomation.com", "harishkanna@triloautomation.com"];

/** Only these people can create projects and edit a project's details (also enforced in the database). */
const PROJECT_EDITOR_EMAILS = ["anu@triloautomation.com", "anuvenkatachalam14@gmail.com"];

/** Project profit (Sales Orders − expenses): admins and these people only. */
const PROFIT_VIEWER_EMAILS = ["anu@triloautomation.com", "anuvenkatachalam14@gmail.com"];
type Profit = { so: number; spent: number; profit: number; pct: number | null;
  billed?: number; received?: number; balanceBilling?: number; balancePayment?: number; hasSO?: boolean };
const inrShort = (n: number) => (n < 0 ? "−" : "") + "₹" + Math.round(Math.abs(n)).toLocaleString("en-IN");

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function ProjectsPage() {
  const { isAdmin, user, profile } = useAuth();
  const canEditProjects = PROJECT_EDITOR_EMAILS.includes((profile?.email ?? "").toLowerCase());
  const navigate = useNavigate();
  // project payments: admins, plus Hari (view only)
  const canSeePayments = ["admin", "super_admin"].includes(profile?.role ?? "")
    || EXPENSE_VIEWER_EMAILS.includes((profile?.email ?? "").toLowerCase());
  // these people can also see Sales Orders (view only) — see TRILO_sales_order_viewers.sql
  const canSeeSalesOrders = SALES_ORDER_VIEWER_EMAILS.includes((profile?.email ?? "").toLowerCase());
  // employees and managers: Purchase Orders only (everything else in Expenses stays hidden)
  const poOnly = !canSeePayments && (profile?.role === "employee" || profile?.role === "manager");
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [expensesOpen, setExpensesOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const [profitOpen, setProfitOpen] = useState(false);
  const canSeeProfit = ["admin", "super_admin"].includes(profile?.role ?? "") || PROFIT_VIEWER_EMAILS.includes((profile?.email ?? "").toLowerCase());
  // Leads → project requests (Anu creates the project for a converted lead)
  const isLeadsUser = canSeeLeads(profile as any);
  const canConvert = isLeadsUser || canEditProjects;
  // project numbers: admins and Anu assign them; names only for some people (the rest see the number)
  const canSetNumber = ["admin", "super_admin"].includes(profile?.role ?? "") || canEditProjects;
  const showNames = canSeeProjectNames(profile as any);
  const [fromLead, setFromLead] = useState<Lead | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: leadRequests = [] } = useQuery<Lead[]>({
    queryKey: ["lead-project-requests"],
    enabled: canEditProjects || isLeadsUser,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("lead_project_requests");
      if (error) return [];
      return (data ?? []) as Lead[];
    },
  });
  useEffect(() => {
    const id = searchParams.get("request");
    if (!id || !leadRequests.length) return;
    const l = leadRequests.find((x) => x.id === id);
    if (l && canEditProjects) setFromLead(l);
    searchParams.delete("request");
    setSearchParams(searchParams, { replace: true });
  }, [searchParams, leadRequests, canEditProjects]);

  const { data: allOrders = [] } = usePurchaseOrders(true);   // empty for people who can't see POs
  const { data: poAllocs = [] } = usePOAllocations(true);    // POs shared with other projects show on those too
  // Profit = Sales Order value − approved expenses (payments) of the project
  const { data: spendByProject = {} } = useQuery({
    queryKey: ["project-spend"],
    enabled: canSeeProfit,
    staleTime: 60_000,
    queryFn: async () => {
      const out: Record<string, number> = {};
      for (let off = 0; ; off += 1000) {
        const { data, error } = await (supabase as any).from("payment_requests").select("project_id, amount")
          .eq("status", "approved").not("project_id", "is", null).range(off, off + 999);
        if (error) break;
        for (const r of data ?? []) out[r.project_id] = (out[r.project_id] ?? 0) + Number(r.amount || 0);
        if (!data || data.length < 1000) break;
      }
      return out;
    },
  });
  // Sales Order billing / payments received (SO tracker) → balance billing & balance payment per project
  // PO balance pending = vendor PO value − deductions − approved payments against it (each project's share of shared POs)
  const { data: poSplits = [] } = usePaymentPOSplits(canSeeProfit);
  const { data: poSpent = {} } = useQuery({
    queryKey: ["po-spent"],
    enabled: canSeeProfit,
    staleTime: 60_000,
    queryFn: async () => {
      const byPO: Record<string, number> = {};
      const approved: Record<string, true> = {};
      for (let off = 0; ; off += 1000) {
        const { data, error } = await (supabase as any).from("payment_requests").select("id, po_id, amount")
          .eq("status", "approved").range(off, off + 999);
        if (error) break;
        for (const r of data ?? []) { approved[r.id] = true; if (r.po_id) byPO[r.po_id] = (byPO[r.po_id] ?? 0) + Number(r.amount || 0); }
        if (!data || data.length < 1000) break;
      }
      return { byPO, approved };
    },
  });
  const poBalanceByProject = useMemo(() => {
    const spent: Record<string, number> = { ...((poSpent as any).byPO ?? {}) };
    const ok = (poSpent as any).approved ?? {};
    for (const sp of poSplits as Array<{ payment_id: string; po_id: string; amount: number }>) if (ok[sp.payment_id]) spent[sp.po_id] = (spent[sp.po_id] ?? 0) + Number(sp.amount || 0);
    const out: Record<string, number> = {};
    for (const po of allOrders) {
      if (po.kind !== "vendor" || po.status === "closed" || !(Number(po.value) > 0)) continue;   // closed POs owe nothing
      const value = Number(po.value);
      const bal = Math.max(0, value - Number(po.deducted || 0) - (spent[po.id] ?? 0));
      if (bal <= 1) continue;
      const shares = (poAllocs as Array<{ po_id: string; project_id: string; amount: number }>).filter((a) => a.po_id === po.id);
      if (shares.length > 1) for (const a of shares) out[a.project_id] = (out[a.project_id] ?? 0) + bal * (Number(a.amount || 0) / value);
      else if (po.project_id) out[po.project_id] = (out[po.project_id] ?? 0) + bal;
    }
    return out;
  }, [allOrders, poAllocs, poSplits, poSpent]);
  const poBalanceTotal = Object.values(poBalanceByProject).reduce((t, v) => t + v, 0);
  const { data: soData } = useSOEntries(canSeeProfit);
  const soEntries = soData?.list ?? [];   // { list, missing }
  const profitByProject = useMemo(() => {
    const so: Record<string, number> = {}, billed: Record<string, number> = {}, recv: Record<string, number> = {};
    for (const o of allOrders) {
      if (o.kind !== "customer" || !o.project_id) continue;
      const t = soTotals(o, soEntries as any);
      so[o.project_id] = (so[o.project_id] ?? 0) + t.value;
      billed[o.project_id] = (billed[o.project_id] ?? 0) + t.billed;
      recv[o.project_id] = (recv[o.project_id] ?? 0) + t.received;
    }
    const out: Record<string, Profit> = {};
    for (const id of new Set([...Object.keys(so), ...Object.keys(spendByProject)])) {
      const v = so[id] ?? 0, sp = (spendByProject as Record<string, number>)[id] ?? 0;
      out[id] = {
        so: v, spent: sp, profit: v - sp, pct: v > 0 ? Math.round(((v - sp) / v) * 1000) / 10 : null,
        hasSO: v > 0, billed: billed[id] ?? 0, received: recv[id] ?? 0,
        balanceBilling: v - (billed[id] ?? 0), balancePayment: v - (recv[id] ?? 0),
      };
    }
    return out;
  }, [allOrders, spendByProject, soData]);
  const { data: projects = [], isLoading } = useQuery<Project[]>({
    queryKey: ["projects"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("projects").select("*").order("name", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: teams = [] } = useQuery<ProjectTeam[]>({
    queryKey: ["project-teams"],
    queryFn: async () => {
      const { data, error } = await supabase.from("project_teams").select("*").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: members = [] } = useQuery<ProjectMember[]>({
    queryKey: ["project-members"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("project_members")
        .select("*, user:profiles(id, full_name, avatar_url, email, role)")
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as ProjectMember[];
    },
  });

  const { data: allProfiles = [] } = useQuery<Profile[]>({
    queryKey: ["all-profiles-projects"],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles").select("id, full_name, avatar_url, email, role")
        .eq("is_active", true).order("full_name");
      return data ?? [];
    },
  });

  const deleteProject = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("projects").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["projects"] }); toast.success("Project deleted"); },
    onError: (e: any) => toast.error(e.message),
  });

  const toggleExpand = (id: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  return (
    <AnimatedPage>
      {/* phones: title on its own line, buttons below in equal pills; desktop: one row */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl sm:text-[28px] font-bold text-ink-primary">Projects</h1>
          <p className="text-sm text-ink-muted">{projects.length} project{projects.length !== 1 ? "s" : ""}
            {canSeeProfit && poBalanceTotal > 1 && <> · <span className="font-medium text-warning" title="All Purchase Orders: PO value − deductions − approved payments">PO balance pending {inrShort(poBalanceTotal)}</span></>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:min-w-[40%]">
          <Button variant="outline" onClick={() => navigate("/project-forms")} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
            <FileStack className="h-4 w-4" /> Forms
          </Button>
          {poOnly && (
            <Button variant="outline" onClick={() => setExpensesOpen(true)} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
              <IndianRupee className="h-4 w-4" /> Purchase Orders
            </Button>
          )}
          {canSeePayments && (
            <Button variant="outline" onClick={() => setExpensesOpen(true)} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
              <IndianRupee className="h-4 w-4" /> Expenses
            </Button>
          )}
          {(canSeePayments || canEditProjects || canSeeSalesOrders) && (
            <Button variant="outline" onClick={() => setSalesOpen(true)} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
              <ReceiptText className="h-4 w-4" /> <span className="sm:hidden">SOs</span><span className="hidden sm:inline">Sales Orders</span>
            </Button>
          )}
          {canSeeProfit && (
            <Button variant="outline" onClick={() => setProfitOpen(true)} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
              <TrendingUp className="h-4 w-4" /> Profit
            </Button>
          )}
          {canEditProjects && (
            <Button onClick={() => setCreateOpen(true)} className="h-10 flex-1 gap-2 rounded-full sm:flex-none sm:rounded-md">
              <Plus className="h-4 w-4" /> <span className="sm:hidden">New</span><span className="hidden sm:inline">New Project</span>
            </Button>
          )}
        </div>
      </div>

      {leadRequests.length > 0 && (
        <div className="mb-4 rounded-xl border border-warning/40 bg-warning/10 p-3">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <Handshake className="h-4 w-4" /> Project requests from Leads ({leadRequests.length})
          </p>
          <div className="space-y-2">
            {leadRequests.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-card px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-primary">{l.name}{l.location ? ` · ${l.location}` : ""}</p>
                  <p className="truncate text-xs text-ink-muted">{(l.products ?? "").replace(/\n/g, ", ")}</p>
                </div>
                {canEditProjects
                  ? <Button size="sm" className="h-8 gap-1" onClick={() => setFromLead(l)}><Plus className="h-3.5 w-3.5" /> Create project</Button>
                  : <span className="text-xs text-ink-muted">Waiting for Anu</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-20 rounded-xl bg-muted animate-pulse" />)}
        </div>
      ) : projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <FolderKanban className="h-12 w-12 text-ink-muted mb-4" />
          <p className="font-heading text-lg font-semibold text-ink-primary">No projects yet</p>
          <p className="text-sm text-ink-muted mb-4">Create your first project to organise your teams and tasks.</p>
          {canEditProjects && <Button onClick={() => setCreateOpen(true)}>Create Project</Button>}
        </div>
      ) : (
        <div className="space-y-4">
          {projects.map((project) => {
            const projectTeams = teams.filter((t) => t.project_id === project.id);
            const projectMembers = members.filter((m) => m.project_id === project.id);
            const isExpanded = expandedProjects.has(project.id);

            return (
              <ProjectCard
                key={project.id}
                project={project}
                projectTeams={projectTeams}
                projectMembers={projectMembers}
                projectPOs={posOfProject(project.id, allOrders, poAllocs).filter((o) => o.kind === "vendor")}
                profit={canSeeProfit ? profitByProject[project.id] : undefined}
                poBalance={canSeeProfit ? (poBalanceByProject[project.id] ?? 0) : undefined}
                allProfiles={allProfiles}
                isAdmin={isAdmin}
                canEdit={canEditProjects}
                canConvert={canConvert}
                canSetNumber={canSetNumber}
                showNames={showNames}
                isExpanded={isExpanded}
                currentUserId={user?.id ?? ""}
                onToggle={() => toggleExpand(project.id)}
                onEdit={() => setEditProject(project)}
                onDelete={() => {
                  if (confirm(`Delete project "${project.name}"? This cannot be undone.`)) {
                    deleteProject.mutate(project.id);
                  }
                }}
              />
            );
          })}
        </div>
      )}

      {(canSeePayments || canEditProjects || canSeeSalesOrders) && (
        <SalesOrdersDialog open={salesOpen} onClose={() => setSalesOpen(false)} projects={projects} canEdit={profile?.role === "admin" || profile?.role === "super_admin" || canEditProjects} />
      )}
      {canSeeProfit && (
        <ProjectProfitDialog open={profitOpen} onClose={() => setProfitOpen(false)} projects={projects} profit={profitByProject} />
      )}
      {(canSeePayments || poOnly) && <ProjectExpensesDialog open={expensesOpen} onClose={() => setExpensesOpen(false)} projects={projects} poOnly={poOnly} />}
      {canEditProjects && (
        <ProjectFormModal open={createOpen} onClose={() => setCreateOpen(false)} />
      )}
      {canEditProjects && fromLead && (
        <ProjectFormModal key={fromLead.id} open lead={fromLead} onClose={() => setFromLead(null)} />
      )}
      {canEditProjects && editProject && (
        <ProjectFormModal open={!!editProject} project={editProject} onClose={() => setEditProject(null)} />
      )}
    </AnimatedPage>
  );
}

// ─── Project Card ─────────────────────────────────────────────────────────────
function ProjectCard({
  project, projectTeams, projectMembers, projectPOs = [], allProfiles, profit, poBalance,
  isAdmin, canEdit = false, canConvert = false, canSetNumber = false, showNames = false, isExpanded, currentUserId, onToggle, onEdit, onDelete,
}: {
  canEdit?: boolean;
  canConvert?: boolean;
  canSetNumber?: boolean;
  showNames?: boolean;
  project: Project;
  projectPOs?: PO[];
  profit?: Profit;                 // admins + Anu only
  poBalance?: number;              // vendor POs still to pay (admins + Anu)
  projectTeams: ProjectTeam[];
  projectMembers: ProjectMember[];
  allProfiles: Profile[];
  isAdmin: boolean;
  isExpanded: boolean;
  currentUserId: string;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [addTeamOpen, setAddTeamOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState<string | null>(null);
  const [draggedMemberId, setDraggedMemberId] = useState<string | null>(null);
  const [dragOverTeam, setDragOverTeam] = useState<string | null>(null);
  const [activeTeam, setActiveTeam] = useState<ProjectTeam | null>(null);
  const [adminActiveTeam, setAdminActiveTeam] = useState<ProjectTeam | null>(null);
  const [selectedTask, setSelectedTask] = useState<any>(null);
  const qc = useQueryClient();

  const membersWithoutTeam = projectMembers.filter((m) => !m.team_id);

  const { data: myTeamTasks = [], isLoading: tasksLoading } = useQuery({
    queryKey: ["my-team-tasks", project.id, currentUserId, activeTeam?.id ?? null],
    queryFn: async () => {
      const { data: assignedIds } = await supabase
        .from("task_assignees")
        .select("task_id")
        .eq("user_id", currentUserId);
      if (!assignedIds?.length) return [];
      const taskIds = assignedIds.map((a: any) => a.task_id);
      let q = supabase
        .from("tasks")
        .select("*, task_assignees(user_id, user:profiles(id, full_name, avatar_url))")
        .in("id", taskIds)
        .eq("project_id", project.id)
        .order("created_at", { ascending: false });
      if (activeTeam?.id) q = q.eq("project_team_id", activeTeam.id);
      const { data } = await q;
      return data ?? [];
    },
    enabled: !isAdmin && !!currentUserId && isExpanded,
  });

  const { data: adminTeamTasks = [], isLoading: adminTasksLoading } = useQuery({
    queryKey: ["admin-team-tasks", project.id, adminActiveTeam?.id],
    queryFn: async () => {
      let q = supabase
        .from("tasks")
        .select("*, task_assignees(user_id, user:profiles(id, full_name, avatar_url))")
        .eq("project_id", project.id)
        .order("created_at", { ascending: false });
      if (adminActiveTeam?.id) q = q.eq("project_team_id", adminActiveTeam.id);
      const { data } = await q;
      return data ?? [];
    },
    enabled: isAdmin && !!adminActiveTeam,
  });

  const deleteTeam = useMutation({
    mutationFn: async (teamId: string) => {
      await supabase.from("project_members").update({ team_id: null }).eq("team_id", teamId);
      const { error } = await supabase.from("project_teams").delete().eq("id", teamId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project-teams"] });
      qc.invalidateQueries({ queryKey: ["project-members"] });
      toast.success("Team removed");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const removeMember = useMutation({
    mutationFn: async (memberId: string) => {
      const { error } = await supabase.from("project_members").delete().eq("id", memberId);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["project-members"] }); toast.success("Member removed"); },
    onError: (e: any) => toast.error(e.message),
  });

  const moveMember = useMutation({
    mutationFn: async ({ memberId, teamId }: { memberId: string; teamId: string | null }) => {
      const { error } = await supabase
        .from("project_members").update({ team_id: teamId }).eq("id", memberId);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["project-members"] }); },
    onError: (e: any) => toast.error(e.message),
  });

  const handleDrop = (teamId: string | null) => {
    if (!draggedMemberId) return;
    moveMember.mutate({ memberId: draggedMemberId, teamId });
    setDraggedMemberId(null);
    setDragOverTeam(null);
  };

  const isMemberOfProject = projectMembers.some((m) => m.user_id === currentUserId);
  // meetings + MOM: project members and admins
  const [meetingsOpen, setMeetingsOpen] = useState(false);
  // a project that isn't converted yet is only its details — no teams, members, tasks
  const converted = project.converted !== false;
  const [converting, setConverting] = useState(false);
  const [numberOpen, setNumberOpen] = useState(false);
  const markConverted = async (value: boolean) => {
    setConverting(true);
    const { error } = await (supabase as any).rpc("set_project_converted", { p_project: project.id, p_value: value });
    setConverting(false);
    if (error) { toast.error(/does not exist|schema cache/i.test(error.message) ? "Run TRILO_leads.sql first." : error.message); return; }
    toast.success(value ? "Project converted — teams and tasks are open" : "Marked as not converted");
    qc.invalidateQueries({ queryKey: ["projects"] });
  };
  const canMeet = (isAdmin || isMemberOfProject) && converted;
  // a person in two teams of the project is listed once
  const uniqueMembers = Array.from(new Map(projectMembers.map((m) => [m.user_id, { user_id: m.user_id, name: m.user?.full_name ?? "Member" }])).values());
  const [docsOpen, setDocsOpen] = useState(false);

  return (
    <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
      {/* Project Header */}
      <div
        className="flex items-center gap-3 px-4 sm:px-5 py-4 cursor-pointer hover:bg-muted/30 transition-colors"
        onClick={onToggle}
      >
        <div className="h-3 w-3 rounded-full flex-shrink-0" style={{ backgroundColor: project.color }} />
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="font-heading text-base font-bold text-ink-primary leading-snug">{project.name}</h2>
            {showNames && project.project_number && (
              <span className="rounded-pill border border-primary/30 bg-primary/5 px-2 py-0.5 text-xs font-semibold text-primary">#{project.project_number}{project.sub_project_number ? ` / ${project.sub_project_number}` : ""}</span>
            )}
            {profit && (profit.so > 0 || profit.spent > 0) && (
              <span title={`Sales Orders ${inrShort(profit.so)} − Expenses ${inrShort(profit.spent)}`}
                className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-xs font-semibold ${profit.profit >= 0 ? "border-success/40 bg-success/10 text-success" : "border-destructive/40 bg-destructive/10 text-destructive"}`}>
                <TrendingUp className="h-3 w-3" /> {profit.profit >= 0 ? "Profit" : "Loss"} {inrShort(profit.profit)}{profit.pct != null ? ` · ${profit.pct}%` : ""}
              </span>
            )}
            {poBalance != null && (projectPOs.length === 0 ? (
              <span title="No vendor Purchase Orders on this project"
                className="inline-flex items-center gap-1 rounded-pill border border-border px-2 py-0.5 text-xs font-medium text-ink-muted">
                <IndianRupee className="h-3 w-3" /> No PO
              </span>
            ) : poBalance > 1 ? (
              <span title="Purchase Orders: PO value − deductions − approved payments (this project's share of shared POs)"
                className="inline-flex items-center gap-1 rounded-pill border border-destructive/30 bg-destructive/5 px-2 py-0.5 text-xs font-semibold text-destructive">
                <IndianRupee className="h-3 w-3" /> PO to pay {inrShort(poBalance)}
              </span>
            ) : (
              <span title="Every Purchase Order on this project is paid, tallied or closed"
                className="inline-flex items-center gap-1 rounded-pill border border-success/40 bg-success/10 px-2 py-0.5 text-xs font-semibold text-success">
                <IndianRupee className="h-3 w-3" /> PO paid ✓
              </span>
            ))}
            {profit?.hasSO && (
              <span title={`Sales Order ${inrShort(profit.so)} − invoiced ${inrShort(profit.billed ?? 0)}`}
                className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-xs font-semibold ${(profit.balanceBilling ?? 0) > 1 ? "border-primary/30 bg-primary/5 text-primary" : "border-success/40 bg-success/10 text-success"}`}>
                <ReceiptText className="h-3 w-3" /> {(profit.balanceBilling ?? 0) > 1 ? `To bill ${inrShort(profit.balanceBilling ?? 0)}` : "Fully billed"}
              </span>
            )}
            {profit?.hasSO && (
              <span title={`Sales Order ${inrShort(profit.so)} − received ${inrShort(profit.received ?? 0)}`}
                className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-xs font-semibold ${(profit.balancePayment ?? 0) > 1 ? "border-warning/40 bg-warning/10 text-warning" : "border-success/40 bg-success/10 text-success"}`}>
                <HandCoins className="h-3 w-3" /> {(profit.balancePayment ?? 0) > 1 ? `To receive ${inrShort(profit.balancePayment ?? 0)}` : "Fully received"}
              </span>
            )}
            {showNames && canSetNumber && !project.project_number && (
              <button type="button" onClick={(e) => { e.stopPropagation(); setNumberOpen(true); }}
                className="rounded-pill border border-dashed border-border px-2 py-0.5 text-xs text-ink-muted hover:bg-muted">+ Project no.</button>
            )}
            {!converted && (
              <span className="inline-flex items-center gap-1 rounded-pill border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                <Lock className="h-3 w-3" /> Not converted
              </span>
            )}
            {converted && <><span className="text-xs text-ink-muted bg-muted px-2 py-0.5 rounded-pill">
              {projectMembers.length} member{projectMembers.length !== 1 ? "s" : ""}
            </span>
            <span className="text-xs text-ink-muted bg-muted px-2 py-0.5 rounded-pill">
              {projectTeams.length} team{projectTeams.length !== 1 ? "s" : ""}
            </span></>}
          </div>
          {project.description && (
            <p className="text-xs text-ink-muted truncate mt-0.5">{project.description}</p>
          )}
          {converted && projectPOs.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {projectPOs.map((po) => (
                <span key={po.id} title={po.party ?? undefined}
                  className="inline-flex max-w-full items-center gap-1 rounded-pill border border-primary/20 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-primary">
                  <span className="truncate">PO {po.po_number}</span>
                </span>
              ))}
            </div>
          )}
          {canMeet && (
            <button type="button" onClick={(e) => { e.stopPropagation(); setMeetingsOpen(true); }}
              className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-muted">
              <CalendarDays className="h-3 w-3" /> Meetings & MOM
            </button>
          )}
          {canMeet && (
            <button type="button" onClick={(e) => { e.stopPropagation(); setDocsOpen(true); }}
              className="mt-1.5 ml-1.5 inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-muted">
              <FolderOpen className="h-3 w-3" /> Documents
            </button>
          )}
          {docsOpen && (
            <div onClick={(e) => e.stopPropagation()}>
              <ProjectDocumentsDialog open onClose={() => setDocsOpen(false)} projectId={project.id} projectName={project.name} isMember={isMemberOfProject}
                members={uniqueMembers} />
            </div>
          )}
          {meetingsOpen && (
            <div onClick={(e) => e.stopPropagation()}>
              <ProjectMeetingsDialog open onClose={() => setMeetingsOpen(false)} projectId={project.id} projectName={project.name}
                members={uniqueMembers} />
            </div>
          )}
        </div>

        {/* Avatar stack */}
        <div className="hidden sm:flex -space-x-2 mr-2">
          {projectMembers.slice(0, 5).map((m) => (
            <div key={m.id} className="ring-2 ring-card rounded-full">
              <UserAvatar name={m.user?.full_name ?? ""} avatarUrl={m.user?.avatar_url} size="sm" />
            </div>
          ))}
          {projectMembers.length > 5 && (
            <div className="h-7 w-7 rounded-full bg-muted ring-2 ring-card flex items-center justify-center text-[10px] font-medium text-ink-muted">
              +{projectMembers.length - 5}
            </div>
          )}
        </div>

        {(isAdmin || canEdit || canSetNumber) && (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="text-ink-muted hover:text-ink-primary p-2 -m-1 rounded">
                  <MoreVertical className="h-4 w-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && <DropdownMenuItem onClick={onEdit}><Pencil className="h-3.5 w-3.5 mr-2" />Edit Project</DropdownMenuItem>}
                {canSetNumber && <DropdownMenuItem onClick={() => setNumberOpen(true)}><Pencil className="h-3.5 w-3.5 mr-2" />{project.project_number ? "Change project number" : "Assign project number"}</DropdownMenuItem>}
                {isAdmin && converted && <DropdownMenuItem onClick={() => setAddTeamOpen(true)}><Plus className="h-3.5 w-3.5 mr-2" />Add Team</DropdownMenuItem>}
                {isAdmin && <DropdownMenuItem className="text-destructive" onClick={onDelete}><Trash2 className="h-3.5 w-3.5 mr-2" />Delete Project</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}

        {isExpanded ? <ChevronDown className="h-4 w-4 text-ink-muted flex-shrink-0" /> : <ChevronRight className="h-4 w-4 text-ink-muted flex-shrink-0" />}
      </div>

      {/* Expanded content */}
      <AnimatePresence>
        {numberOpen && (
          <div onClick={(e) => e.stopPropagation()}>
            <ProjectNumberDialog project={project} showName={showNames} onClose={() => setNumberOpen(false)} />
          </div>
        )}
        {isExpanded && !converted && (
          <div className="border-t border-border px-5 py-4">
            {project.description
              ? <p className="whitespace-pre-line text-sm text-ink-secondary">{project.description}</p>
              : <p className="text-sm text-ink-muted">No details yet.</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
              <Lock className="h-4 w-4 text-ink-muted" />
              <p className="flex-1 text-xs text-ink-secondary">Teams, members and tasks open once this project is marked <b>Converted</b>.</p>
              {canConvert && (
                <Button size="sm" className="h-8 gap-1" disabled={converting} onClick={(e) => { e.stopPropagation(); markConverted(true); }}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Converted
                </Button>
              )}
            </div>
          </div>
        )}
        {isExpanded && converted && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="border-t border-border px-5 py-4">

              {/* ── ADMIN VIEW ── */}
              {isAdmin ? (
                <>
                  {adminActiveTeam ? (
                    /* ── Admin: task view for selected team ── */
                    <div>
                      <button
                        onClick={() => setAdminActiveTeam(null)}
                        className="flex items-center gap-1.5 text-sm text-ink-muted hover:text-primary mb-4 transition-colors"
                      >
                        <ArrowLeft className="h-4 w-4" /> Back to team management
                      </button>
                      <div className="flex items-center gap-2 mb-4">
                        <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: project.color }} />
                        <h3 className="font-heading text-base font-semibold text-ink-primary">{adminActiveTeam.name}</h3>
                        <span className="text-xs text-ink-muted bg-muted px-2 py-0.5 rounded-pill">All Tasks</span>
                      </div>

                      {adminTasksLoading ? (
                        <div className="space-y-2">
                          {[1,2,3].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
                        </div>
                      ) : adminTeamTasks.length === 0 ? (
                        <div className="flex flex-col items-center py-10 text-center">
                          <CheckSquare className="h-9 w-9 text-ink-muted mb-2" />
                          <p className="text-sm font-medium text-ink-primary">No tasks in this project</p>
                          <p className="text-xs text-ink-muted">Tasks assigned to this project will appear here.</p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {adminTeamTasks.map((task: any) => {
                            const assignees = task.task_assignees?.map((a: any) => a.user) ?? [];
                            const primaryAssignee = assignees[0];
                            const isOverdue = task.deadline && new Date(task.deadline) < new Date() && task.status !== "completed";
                            return (
                              <motion.div
                                key={task.id}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                onClick={() => setSelectedTask(task)}
                                className="flex items-center gap-3 rounded-lg bg-muted/30 border border-border p-3 cursor-pointer hover:border-primary/40 hover:shadow-sm transition-all"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-semibold text-ink-primary truncate">{task.title}</p>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    {assignees.length > 0 && (
                                      <span className="text-[11px] text-ink-muted">
                                        {assignees.length === 1
                                          ? primaryAssignee?.full_name
                                          : `${primaryAssignee?.full_name} +${assignees.length - 1}`}
                                      </span>
                                    )}
                                    {task.deadline && (
                                      <span className={`text-[11px] ${isOverdue ? "text-destructive font-medium" : "text-ink-muted"}`}>
                                        · Due {format(new Date(task.deadline), "MMM d, yyyy")}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <PriorityBadge priority={task.priority ?? "medium"} />
                                <StatusBadge status={task.status ?? "todo"} />
                                {(task.progress ?? 0) > 0 && (
                                  <div className="hidden sm:flex items-center gap-1.5 w-20">
                                    <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                      <div className="h-full rounded-full bg-primary" style={{ width: `${task.progress}%` }} />
                                    </div>
                                    <span className="text-[10px] text-ink-muted">{task.progress}%</span>
                                  </div>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    /* ── Admin: team management + clickable team cards ── */
                    <>
                      {/* Clickable team cards for admin to view tasks */}
                      {projectTeams.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 mb-4">
                          {projectTeams.map((team) => {
                            const teamMembers = projectMembers.filter((m) => m.team_id === team.id);
                            return (
                              <button
                                key={team.id}
                                onClick={() => setAdminActiveTeam(team)}
                                className="text-left rounded-lg border-2 border-primary/20 bg-accent-light/30 p-3 transition-all hover:shadow-md hover:border-primary/50 group"
                              >
                                <div className="flex items-center gap-2 mb-2">
                                  <div className="h-2 w-2 rounded-full" style={{ backgroundColor: project.color }} />
                                  <span className="text-sm font-semibold text-ink-primary group-hover:text-primary transition-colors">
                                    {team.name}
                                  </span>
                                  <span className="ml-auto text-[10px] font-medium bg-primary/10 text-primary px-2 py-0.5 rounded-pill">
                                    {teamMembers.length} member{teamMembers.length !== 1 ? "s" : ""}
                                  </span>
                                </div>
                                <div className="flex -space-x-1.5 mb-1">
                                  {teamMembers.slice(0, 5).map((m) => (
                                    <div key={m.id} className="ring-1 ring-card rounded-full">
                                      <UserAvatar name={m.user?.full_name ?? ""} avatarUrl={m.user?.avatar_url} size="sm" />
                                    </div>
                                  ))}
                                </div>
                                <p className="text-[11px] text-ink-muted group-hover:text-primary transition-colors">
                                  Click to view all tasks →
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Team management grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {projectTeams.map((team) => {
                          const teamMembers = projectMembers.filter((m) => m.team_id === team.id);
                          const isDragTarget = dragOverTeam === team.id;
                          return (
                            <div
                              key={team.id}
                              onDragOver={(e) => { e.preventDefault(); setDragOverTeam(team.id); }}
                              onDragLeave={() => setDragOverTeam(null)}
                              onDrop={() => handleDrop(team.id)}
                              className={`rounded-lg border-2 transition-colors p-3 ${isDragTarget ? "border-primary bg-accent-light" : "border-border bg-muted/20"}`}
                            >
                              <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2">
                                  <div className="h-2 w-2 rounded-full" style={{ backgroundColor: project.color }} />
                                  <span className="text-sm font-semibold text-ink-primary">{team.name}</span>
                                  <span className="text-xs text-ink-muted">({teamMembers.length})</span>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => setAssignOpen(team.id)}
                                    className="text-ink-muted hover:text-primary p-1 rounded"
                                    title="Add member"
                                  >
                                    <UserPlus className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    onClick={() => {
                                      if (confirm(`Remove team "${team.name}"? Members will become unassigned.`)) {
                                        deleteTeam.mutate(team.id);
                                      }
                                    }}
                                    className="text-ink-muted hover:text-destructive p-1 rounded"
                                    title="Remove team"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                              <div className="space-y-1.5 min-h-[40px]">
                                {teamMembers.length === 0 && (
                                  <p className="text-xs text-ink-muted text-center py-2">Drop members here</p>
                                )}
                                {teamMembers.map((m) => (
                                  <MemberChip
                                    key={m.id}
                                    member={m}
                                    isAdmin={isAdmin}
                                    onRemove={() => removeMember.mutate(m.id)}
                                    onDragStart={() => setDraggedMemberId(m.id)}
                                  />
                                ))}
                              </div>
                            </div>
                          );
                        })}

                        {/* Unassigned lane */}
                        {membersWithoutTeam.length > 0 && (
                          <div
                            onDragOver={(e) => { e.preventDefault(); setDragOverTeam("none"); }}
                            onDragLeave={() => setDragOverTeam(null)}
                            onDrop={() => handleDrop(null)}
                            className={`rounded-lg border-2 border-dashed transition-colors p-3 ${dragOverTeam === "none" ? "border-primary bg-accent-light" : "border-border"}`}
                          >
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-sm font-semibold text-ink-muted">Unassigned</span>
                              <span className="text-xs text-ink-muted">({membersWithoutTeam.length})</span>
                            </div>
                            <div className="space-y-1.5">
                              {membersWithoutTeam.map((m) => (
                                <MemberChip
                                  key={m.id}
                                  member={m}
                                  isAdmin={isAdmin}
                                  onRemove={() => removeMember.mutate(m.id)}
                                  onDragStart={() => setDraggedMemberId(m.id)}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-border">
                        <Button size="sm" variant="outline" onClick={() => setAddTeamOpen(true)} className="gap-1.5">
                          <Plus className="h-3.5 w-3.5" /> Add Team
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setAssignOpen("none")} className="gap-1.5">
                          <UserPlus className="h-3.5 w-3.5" /> Assign Member
                        </Button>
                      </div>
                    </>
                  )}
                </>
              ) : (
                /* ── EMPLOYEE VIEW: clickable team cards → show my tasks ── */
                activeTeam ? (
                  /* Task panel for selected team */
                  <div>
                    <button
                      onClick={() => setActiveTeam(null)}
                      className="flex items-center gap-1.5 text-sm text-ink-muted hover:text-primary mb-4 transition-colors"
                    >
                      <ArrowLeft className="h-4 w-4" /> Back to teams
                    </button>
                    <div className="flex items-center gap-2 mb-4">
                      <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: project.color }} />
                      <h3 className="font-heading text-base font-semibold text-ink-primary">{activeTeam.name}</h3>
                      <span className="text-xs text-ink-muted bg-muted px-2 py-0.5 rounded-pill">My Tasks</span>
                    </div>

                    {tasksLoading ? (
                      <div className="space-y-2">
                        {[1,2,3].map(i => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
                      </div>
                    ) : myTeamTasks.length === 0 ? (
                      <div className="flex flex-col items-center py-10 text-center">
                        <CheckSquare className="h-9 w-9 text-ink-muted mb-2" />
                        <p className="text-sm font-medium text-ink-primary">No tasks assigned</p>
                        <p className="text-xs text-ink-muted">You have no tasks in this project yet.</p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {myTeamTasks.map((task: any) => {
                          const isOverdue = task.deadline && new Date(task.deadline) < new Date() && task.status !== "completed";
                          return (
                            <motion.div
                              key={task.id}
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              onClick={() => setSelectedTask(task)}
                              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/30 border border-border p-3 cursor-pointer hover:border-primary/40 hover:shadow-sm transition-all"
                            >
                              <div className="min-w-0 flex-1 max-sm:basis-full">
                                <p className="text-sm font-semibold text-ink-primary break-words max-sm:line-clamp-2 sm:truncate">{task.title}</p>
                                {task.deadline && (
                                  <p className={`text-[11px] mt-0.5 ${isOverdue ? "text-destructive font-medium" : "text-ink-muted"}`}>
                                    Due {format(new Date(task.deadline), "MMM d, yyyy")}
                                  </p>
                                )}
                              </div>
                              <PriorityBadge priority={task.priority ?? "medium"} />
                              <StatusBadge status={task.status ?? "todo"} />
                              {(task.progress ?? 0) > 0 && (
                                <div className="hidden sm:flex items-center gap-1.5 w-20">
                                  <div className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden">
                                    <div className="h-full rounded-full bg-primary" style={{ width: `${task.progress}%` }} />
                                  </div>
                                  <span className="text-[10px] text-ink-muted">{task.progress}%</span>
                                </div>
                              )}
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  /* Team cards grid for employees */
                  isMemberOfProject ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                      {projectTeams.map((team) => {
                        const teamMembers = projectMembers.filter((m) => m.team_id === team.id);
                        const isMember = teamMembers.some((m) => m.user_id === currentUserId);
                        return isMember ? (
                          /* Clickable — user is in this team */
                          <button
                            key={team.id}
                            onClick={() => setActiveTeam(team)}
                            className="text-left rounded-lg border-2 border-primary/20 bg-accent-light/40 p-4 transition-all hover:shadow-md hover:border-primary/50 group"
                          >
                            <div className="flex items-center gap-2 mb-3">
                              <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: project.color }} />
                              <span className="text-sm font-semibold text-ink-primary group-hover:text-primary transition-colors">
                                {team.name}
                              </span>
                              <span className="ml-auto text-[10px] font-medium bg-primary/10 text-primary px-2 py-0.5 rounded-pill">
                                You're in this team
                              </span>
                            </div>
                            <div className="flex -space-x-2 mb-3">
                              {teamMembers.slice(0, 5).map((m) => (
                                <div key={m.id} className="ring-2 ring-card rounded-full">
                                  <UserAvatar name={m.user?.full_name ?? ""} avatarUrl={m.user?.avatar_url} size="sm" />
                                </div>
                              ))}
                              {teamMembers.length > 5 && (
                                <div className="h-7 w-7 rounded-full bg-muted ring-2 ring-card flex items-center justify-center text-[10px] font-medium text-ink-muted">
                                  +{teamMembers.length - 5}
                                </div>
                              )}
                            </div>
                            <p className="text-xs text-ink-muted">
                              {teamMembers.length} member{teamMembers.length !== 1 ? "s" : ""} · Click to view your tasks
                            </p>
                          </button>
                        ) : (
                          /* Non-clickable — user is not in this team */
                          <div
                            key={team.id}
                            className="text-left rounded-lg border-2 border-border bg-muted/20 p-4 opacity-50 cursor-not-allowed"
                          >
                            <div className="flex items-center gap-2 mb-3">
                              <div className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: project.color }} />
                              <span className="text-sm font-semibold text-ink-primary">{team.name}</span>
                            </div>
                            <div className="flex -space-x-2 mb-3">
                              {teamMembers.slice(0, 5).map((m) => (
                                <div key={m.id} className="ring-2 ring-card rounded-full">
                                  <UserAvatar name={m.user?.full_name ?? ""} avatarUrl={m.user?.avatar_url} size="sm" />
                                </div>
                              ))}
                              {teamMembers.length > 5 && (
                                <div className="h-7 w-7 rounded-full bg-muted ring-2 ring-card flex items-center justify-center text-[10px] font-medium text-ink-muted">
                                  +{teamMembers.length - 5}
                                </div>
                              )}
                            </div>
                            <p className="text-xs text-ink-muted">
                              {teamMembers.length} member{teamMembers.length !== 1 ? "s" : ""} · Not your team
                            </p>
                          </div>
                        );
                      })}
                      {projectTeams.length === 0 && (
                        <p className="text-sm text-ink-muted col-span-3 py-4">No teams in this project yet.</p>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center py-8 text-center">
                      <FolderKanban className="h-8 w-8 text-ink-muted mb-2" />
                      <p className="text-sm text-ink-muted">You are not assigned to this project.</p>
                    </div>
                  )
                )
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {addTeamOpen && (
        <AddTeamModal projectId={project.id} onClose={() => setAddTeamOpen(false)} />
      )}
      {assignOpen !== null && (
        <AssignMemberModal
          projectId={project.id}
          teams={projectTeams}
          defaultTeamId={assignOpen === "none" ? null : assignOpen}
          existingMemberIds={projectMembers.map((m) => m.user_id)}
          allProfiles={allProfiles}
          onClose={() => setAssignOpen(null)}
        />
      )}
      <TaskDetailModal task={selectedTask} onClose={() => setSelectedTask(null)} />
    </div>
  );
}

// ─── Member Chip ──────────────────────────────────────────────────────────────
function MemberChip({
  member, isAdmin, onRemove, onDragStart,
}: {
  member: ProjectMember; isAdmin: boolean;
  onRemove: () => void; onDragStart: () => void;
}) {
  return (
    <div
      draggable={isAdmin}
      onDragStart={onDragStart}
      className={`flex items-center gap-2 rounded-md bg-card border border-border px-2 py-1.5 text-sm group ${isAdmin ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      {isAdmin && <GripVertical className="h-3.5 w-3.5 text-ink-muted flex-shrink-0" />}
      <UserAvatar name={member.user?.full_name ?? ""} avatarUrl={member.user?.avatar_url} size="sm" />
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-ink-primary truncate">{member.user?.full_name}</p>
        <p className="text-[10px] text-ink-muted truncate capitalize">{member.user?.role}</p>
      </div>
      {isAdmin && (
        <button
          onClick={onRemove}
          className="text-ink-muted hover:text-destructive opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

// ─── Project Form Modal ───────────────────────────────────────────────────────
function ProjectFormModal({
  open, project, lead, onClose,
}: {
  open: boolean; project?: Project; lead?: Lead | null; onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const draft = lead ? leadProjectDraft(lead) : null;
  const [name, setName] = useState(project?.name ?? draft?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? draft?.description ?? "");
  const [number, setNumber] = useState(project?.project_number ?? "");
  const [subNumber, setSubNumber] = useState(project?.sub_project_number ?? "");
  const numberPatch = {
    ...(number.trim() !== (project?.project_number ?? "") ? { project_number: number.trim() || null } : {}),
    ...(subNumber.trim() !== (project?.sub_project_number ?? "") ? { sub_project_number: subNumber.trim() || null } : {}),
  };
  const [color, setColor] = useState(project?.color ?? PROJECT_COLORS[0]);
  const [saving, setSaving] = useState(false);
  // Purchase Order: entered with a new project; managed (add / edit) when editing one
  const [poDraft, setPoDraft] = useState<PODraft>(() => emptyPODraft());
  const { data: allPOs = [] } = usePurchaseOrders(open && !!project);
  const [poEdit, setPoEdit] = useState<PO | null>(null);
  const [poKind, setPoKind] = useState<OrderKind>("customer");
  const [poOpen, setPoOpen] = useState(false);

  const handleSubmit = async () => {
    if (!name.trim()) { toast.error("Project name is required"); return; }
    if (!project && poDraft.po_number.trim() && poDraft.kind === "customer" && !poDraft.file) { toast.error("Upload the SO document"); return; }
    setSaving(true);
    try {
      if (project) {
        const { data: updated, error } = await supabase.from("projects")
          .update({ name: name.trim(), description: description.trim() || null, color, updated_at: new Date().toISOString(), ...numberPatch } as any)
          .eq("id", project.id).select("id");
        if (error) throw error;
        if (!updated?.length) throw new Error("You don't have permission to edit projects");
        toast.success("Project updated");
      } else {
        const { data: created, error } = await supabase.from("projects")
          // from a converted lead: linked to it and converted (teams/tasks open); otherwise details only
          .insert({ name: name.trim(), description: description.trim() || null, color, created_by: user!.id, ...numberPatch,
                    ...(lead ? { lead_id: lead.id, converted: true } : {}) } as any)
          .select("id").single();
        if (error) throw error;
        if (poDraft.po_number.trim() && created?.id) {
          try {
            await savePO(created.id, poDraft);
            qc.invalidateQueries({ queryKey: ["purchase-orders"] });
          } catch (e: any) {
            toast.error("Project created, but the SO could not be saved: " + (e?.message ?? ""));
          }
        }
        setPoDraft(emptyPODraft());
        toast.success("Project created");
      }
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["lead-project-requests"] });
      qc.invalidateQueries({ queryKey: ["leads"] });
      onClose();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ display: open ? "flex" : "none" }}>
      <div className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative w-full max-w-[460px] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-xl bg-card p-5 sm:p-6 shadow-xl mx-4"
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-heading text-xl font-bold text-ink-primary">
            {project ? "Edit Project" : lead ? "New Project from Lead" : "New Project"}
          </h2>
          <button onClick={onClose} className="text-ink-muted hover:text-ink-primary"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium text-ink-primary">Project Name *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. VLM, Project Alpha" className="h-10" autoFocus />
          </div>
          <div>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <label className="block text-sm font-medium text-ink-primary">Project Number
                <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="e.g. TA-2026-014" className="mt-1.5 h-10" />
              </label>
              <label className="block w-32 text-sm font-medium text-ink-primary">Sub project no.
                <Input value={subNumber} onChange={(e) => setSubNumber(e.target.value)} placeholder="e.g. 01" className="mt-1.5 h-10" />
              </label>
            </div>
            <p className="mt-1 text-xs text-ink-muted">Most people see only this number — the name is shown to admins and the sales team.</p>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-ink-primary">Description</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Brief description of the project..." rows={3} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-ink-primary">Colour</label>
            <div className="flex flex-wrap gap-2">
              {PROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className="h-7 w-7 rounded-full flex items-center justify-center transition-transform hover:scale-110"
                  style={{ backgroundColor: c }}
                >
                  {color === c && <Check className="h-4 w-4 text-white" />}
                </button>
              ))}
            </div>
          </div>
          {!project ? (
            <div className="rounded-lg border border-border p-3">
              <p className="mb-2 text-sm font-medium text-ink-primary">Sales Order <span className="font-normal text-ink-muted">(optional — more can be added later)</span></p>
              <PODraftFields value={poDraft} onChange={setPoDraft} />
            </div>
          ) : (
            <div>
              {(["customer", "vendor"] as OrderKind[]).map((kind) => (
                <div key={kind} className="mb-3">
                  <label className="mb-1.5 block text-sm font-medium text-ink-primary">{KIND_LABEL[kind]}s</label>
                  <POList compact canDeleteDoc canDeletePO pos={allPOs.filter((p) => p.project_id === project.id && p.kind === kind)} rows={[]}
                    onOpen={(po) => { setPoEdit(po); setPoKind(po.kind); setPoOpen(true); }}
                    onAdd={() => { setPoEdit(null); setPoKind(kind); setPoOpen(true); }}
                    addLabel={`Add ${KIND_LABEL[kind].toLowerCase()}`}
                    empty={`No ${KIND_LABEL[kind].toLowerCase()}s for this project yet.`} />
                </div>
              ))}
              <POEditDialog projectId={project.id} projectName={project.name} po={poEdit} kind={poKind} open={poOpen} onClose={() => setPoOpen(false)} />
            </div>
          )}
        </div>
        <div className="flex gap-3 mt-6">
          <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSubmit} disabled={saving} className="flex-1">
            {saving ? "Saving..." : project ? "Save Changes" : "Create Project"}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Add Team Modal ───────────────────────────────────────────────────────────
function AddTeamModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    if (!name.trim()) { toast.error("Team name is required"); return; }
    setSaving(true);
    try {
      const { error } = await supabase.from("project_teams").insert({ project_id: projectId, name: name.trim() });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ["project-teams"] });
      toast.success("Team added");
      onClose();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      <div className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative w-full max-w-[360px] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-xl bg-card p-5 sm:p-6 shadow-xl mx-4"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-heading text-lg font-bold text-ink-primary">Add Team</h3>
          <button onClick={onClose} className="text-ink-muted"><X className="h-5 w-5" /></button>
        </div>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Design, Mechanical, Software"
          className="h-10 mb-4"
          autoFocus
          onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
        />
        <div className="flex gap-3">
          <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleSubmit} disabled={saving} className="flex-1">
            {saving ? "Adding..." : "Add Team"}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

// ─── Assign Member Modal ──────────────────────────────────────────────────────
function AssignMemberModal({
  projectId, teams, defaultTeamId, existingMemberIds, allProfiles, onClose,
}: {
  projectId: string;
  teams: ProjectTeam[];
  defaultTeamId: string | null;
  existingMemberIds: string[];
  allProfiles: Profile[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [teamId, setTeamId] = useState<string | null>(defaultTeamId);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  const available = allProfiles.filter(
    (p) => p.full_name.toLowerCase().includes(search.toLowerCase())
  );

  const toggle = (id: string) => {
    setSelectedUsers((prev) => prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]);
  };

  const handleAssign = async () => {
    if (!selectedUsers.length) { toast.error("Select at least one member"); return; }
    setSaving(true);
    try {
      // Find who's already in this exact team to avoid duplicates
      let alreadyInThisTeam: string[] = [];
      if (teamId) {
        const { data: existing } = await supabase
          .from("project_members")
          .select("user_id")
          .eq("project_id", projectId)
          .eq("team_id", teamId)
          .in("user_id", selectedUsers);
        alreadyInThisTeam = (existing ?? []).map((r: any) => r.user_id);
      } else {
        // For "Unassigned", check users already unassigned in this project
        const { data: existing } = await supabase
          .from("project_members")
          .select("user_id")
          .eq("project_id", projectId)
          .is("team_id", null)
          .in("user_id", selectedUsers);
        alreadyInThisTeam = (existing ?? []).map((r: any) => r.user_id);
      }

      const toInsert = selectedUsers.filter((id) => !alreadyInThisTeam.includes(id));
      const duplicateNames = selectedUsers
        .filter((id) => alreadyInThisTeam.includes(id))
        .map((id) => allProfiles.find((p) => p.id === id)?.full_name ?? id);

      if (toInsert.length > 0) {
        const { error } = await supabase.from("project_members").insert(
          toInsert.map((userId) => ({
            project_id: projectId,
            team_id: teamId ?? null,
            user_id: userId,
          }))
        );
        if (error) throw error;
        qc.invalidateQueries({ queryKey: ["project-members"] });
        toast.success(`${toInsert.length} member${toInsert.length > 1 ? "s" : ""} assigned`);
      }
      if (duplicateNames.length > 0) {
        toast.warning(`${duplicateNames.join(", ")} already in this team`);
      }

      onClose();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      <div className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        className="relative w-full max-w-[420px] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-xl bg-card p-5 sm:p-6 shadow-xl mx-4"
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-heading text-lg font-bold text-ink-primary">Assign Members</h3>
          <button onClick={onClose} className="text-ink-muted"><X className="h-5 w-5" /></button>
        </div>

        {teams.length > 0 && (
          <div className="mb-4">
            <label className="mb-1.5 block text-sm font-medium text-ink-primary">Assign to Team</label>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setTeamId(null)}
                className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${teamId === null ? "bg-primary text-white border-primary" : "border-border text-ink-secondary hover:bg-muted"}`}
              >
                Unassigned
              </button>
              {teams.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTeamId(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-sm border transition-colors ${teamId === t.id ? "bg-primary text-white border-primary" : "border-border text-ink-secondary hover:bg-muted"}`}
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mb-3">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search members..." className="h-9" autoFocus />
        </div>

        <div className="max-h-[240px] overflow-y-auto space-y-1 mb-4">
          {available.length === 0 ? (
            <p className="text-sm text-ink-muted text-center py-4">No members found</p>
          ) : (
            available.map((p) => {
              const selected = selectedUsers.includes(p.id);
              const alreadyInProject = existingMemberIds.includes(p.id);
              return (
                <button
                  key={p.id}
                  onClick={() => toggle(p.id)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 hover:bg-muted transition-colors"
                >
                  <div className={`h-4 w-4 rounded border flex items-center justify-center flex-shrink-0 ${selected ? "bg-primary border-primary" : "border-border"}`}>
                    {selected && <Check className="h-3 w-3 text-white" />}
                  </div>
                  <UserAvatar name={p.full_name} avatarUrl={p.avatar_url} size="sm" />
                  <div className="text-left flex-1">
                    <p className="text-sm font-medium text-ink-primary">{p.full_name}</p>
                    <p className="text-xs text-ink-muted capitalize">{p.role}</p>
                  </div>
                  {alreadyInProject && (
                    <span className="text-[10px] bg-accent-light text-primary px-1.5 py-0.5 rounded-pill font-medium shrink-0">
                      In project
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        <div className="flex gap-3">
          <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
          <Button onClick={handleAssign} disabled={saving || !selectedUsers.length} className="flex-1">
            {saving ? "Assigning..." : `Assign ${selectedUsers.length > 0 ? `(${selectedUsers.length})` : ""}`}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

/** Admins and Anu: assign or change a project's number. */
function ProjectNumberDialog({ project, showName, onClose }: { project: Project; showName: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(project.project_number ?? "");
  const [sub, setSub] = useState(project.sub_project_number ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const { error } = await (supabase as any).rpc("set_project_number", { p_project: project.id, p_number: value.trim() || null, p_sub: sub.trim() || null });
    setSaving(false);
    if (error) {
      const m = error.message ?? "";
      toast.error(/Enter the project number/i.test(m) ? "Enter the project number first" : /number_taken|duplicate|unique/i.test(m) ? `${value.trim()}${sub.trim() ? " / " + sub.trim() : ""} is already used` : /does not exist|schema cache|function/i.test(m) ? "Run TRILO_sub_project_number.sql first." : m);
      return;
    }
    toast.success("Project number saved");
    qc.invalidateQueries({ queryKey: ["projects"] });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Project & sub project number</DialogTitle>
          <DialogDescription>{showName ? project.name : "This project"}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <label className="block text-xs font-medium text-ink-secondary">Project number
            <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. TA-2026-014" className="mt-1 h-10"
              onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
          <label className="block w-28 text-xs font-medium text-ink-secondary">Sub project no.
            <Input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="e.g. 01" className="mt-1 h-10"
              onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={saving}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── Profit per project (admins + Anu) ────────────────────────────────────────
function ProjectProfitDialog({ open, onClose, projects, profit }: {
  open: boolean; onClose: () => void; projects: Project[]; profit: Record<string, Profit>;
}) {
  const [q, setQ] = useState("");
  const rows = projects
    .map((p) => ({ p, v: profit[p.id] ?? { so: 0, spent: 0, profit: 0, pct: null } }))
    .filter(({ p, v }) => (v.so > 0 || v.spent > 0) && (!q.trim() || `${p.name} ${p.project_number ?? ""}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.v.so - a.v.so);
  const tot = rows.reduce((t, { v }) => ({ so: t.so + v.so, spent: t.spent + v.spent }), { so: 0, spent: 0 });
  const totProfit = tot.so - tot.spent;
  const tone = (n: number) => (n >= 0 ? "text-success" : "text-destructive");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Project profit</DialogTitle>
          <DialogDescription>Profit = Sales Order value − approved expenses (payments) of the project.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[["Sales Orders", tot.so, "text-ink-primary"], ["Expenses", tot.spent, "text-ink-primary"], [totProfit >= 0 ? "Profit" : "Loss", totProfit, tone(totProfit)]].map(([l, v, c]) => (
            <div key={l as string} className="rounded-lg border border-border bg-muted/30 p-2">
              <p className="text-[11px] text-ink-muted">{l as string}</p>
              <p className={`font-heading text-sm sm:text-base font-bold tabular-nums ${c as string}`}>{inrShort(v as number)}</p>
            </div>
          ))}
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search project" className="h-9" />
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-muted">No projects with Sales Orders or expenses yet.</p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            <div className="hidden sm:grid grid-cols-[1fr_120px_120px_130px] gap-2 bg-muted/40 px-3 py-2 text-xs font-medium text-ink-muted">
              <span>Project</span><span className="text-right">Sales Orders</span><span className="text-right">Expenses</span><span className="text-right">Profit</span>
            </div>
            {rows.map(({ p, v }) => (
              <div key={p.id} className="grid grid-cols-2 sm:grid-cols-[1fr_120px_120px_130px] gap-x-2 gap-y-0.5 px-3 py-2 text-sm">
                <span className="col-span-2 sm:col-span-1 min-w-0 truncate font-medium text-ink-primary">
                  <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: p.color }} />
                  {p.name}{p.project_number ? <span className="ml-1 text-xs text-ink-muted">#{p.project_number}</span> : null}
                </span>
                <span className="text-xs sm:text-sm text-ink-secondary sm:text-right tabular-nums"><span className="sm:hidden text-ink-muted">SO </span>{inrShort(v.so)}</span>
                <span className="text-xs sm:text-sm text-ink-secondary text-right tabular-nums"><span className="sm:hidden text-ink-muted">Spent </span>{inrShort(v.spent)}</span>
                <span className={`col-span-2 sm:col-span-1 text-right font-semibold tabular-nums ${tone(v.profit)}`}>
                  {inrShort(v.profit)}{v.pct != null ? <span className="ml-1 text-xs font-normal">({v.pct}%)</span> : null}
                </span>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
