import { Fragment, useState, useEffect } from "react";
import { endsNextDay, fmtMinutes, nextDate, rangeLabel, rangeMinutes, savedNextDay } from "@/lib/timeRange";
import MobileSegments from "@/components/MobileSegments";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Filter, CheckCircle2, XCircle, Clock, Calendar as CalendarIcon, X, Plus, RotateCcw, FileSpreadsheet, Trash2, AlertTriangle, Pencil } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import AnimatedPage, { staggerContainer, staggerItem } from "@/components/AnimatedPage";
import StatCard from "@/components/StatCard";
import StatusBadge from "@/components/StatusBadge";
import UserAvatar from "@/components/UserAvatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { exportLeavesToExcel } from "@/lib/leaveExcelExport";
import LeaveBalanceTable from "@/components/LeaveBalanceTable";
import { PERSON_MERGE } from "@/lib/personMerge";

export default function AdminLeavePage() {
  const { user, profile } = useAuth();
  const queryClient = useQueryClient();
  const isStrictAdmin = profile?.role === "admin";
  const myPeople = useMyLeavePeople();                       // people this person may mark leave for (set by admins)
  const [showMarkers, setShowMarkers] = useState(false);
  const [editLeave, setEditLeave] = useState<any>(null);   // admin: edit a leave
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  // filters
  const [fType, setFType] = useState("all");        // leave category
  const [fMonth, setFMonth] = useState("all");      // "yyyy-MM"
  const [fFrom, setFFrom] = useState("");           // date range (overlaps the leave)
  const [fTo, setFTo] = useState("");
  const [fDur, setFDur] = useState("all");          // full | half | time
  const [fReq, setFReq] = useState("any");          // requested within: today | 3 | 7 | 30 (days)
  const [fSort, setFSort] = useState<"leave" | "recent">("leave");   // by leave date, or newest requests first
  const [showFilters, setShowFilters] = useState(false);
  const [reviewReq, setReviewReq] = useState<any>(null);
  const [showAssignLeave, setShowAssignLeave] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [deleteReq, setDeleteReq] = useState<any>(null);
  const [selectedLeave, setSelectedLeave] = useState<any>(null);

  const clearRequest = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("leave_requests").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-leave"] });
      toast.success("Request cleared");
    },
    onError: (e: any) => toast.error(e.message),
  });

  const deleteRequest = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("leave_requests").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-leave"] });
      queryClient.invalidateQueries({ queryKey: ["my-leave"] });
      toast.success("Leave deleted permanently");
      setDeleteReq(null);
    },
    onError: (e: any) => toast.error(e.message),
  });

  // Revert an already-approved leave so it no longer counts as leave.
  // Primary strategy: set reverted_at + reverted_by and drop status back to "pending"
  //   (this way the quota calculator will skip the row because reverted_at is set).
  // Fallback (if the columns don't exist yet): set status to "rejected" with a note
  //   so the day no longer counts.
  const revertRequest = useMutation({
    mutationFn: async (req: any) => {
      // Try primary: reverted_at columns
      const primary = await supabase
        .from("leave_requests")
        .update({
          status: "pending",
          reverted_at: new Date().toISOString(),
          reverted_by: user!.id,
          admin_note: "Leave reverted by admin — does not count as leave.",
        })
        .eq("id", req.id);
      if (primary.error) {
        const msg = primary.error.message ?? "";
        const missingCol =
          msg.includes("reverted_at") ||
          msg.includes("reverted_by") ||
          msg.includes("schema cache") ||
          primary.error.code === "42703";
        if (missingCol) {
          // Fallback: mark rejected so the day no longer counts
          const fallback = await supabase
            .from("leave_requests")
            .update({
              status: "rejected",
              admin_note: "Reverted by admin (rollback). Does not count as leave.",
              reviewed_by: user!.id,
              reviewed_at: new Date().toISOString(),
            })
            .eq("id", req.id);
          if (fallback.error) throw fallback.error;
          return { usedFallback: true };
        }
        throw primary.error;
      }
      return { usedFallback: false };
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["admin-leave"] });
      queryClient.invalidateQueries({ queryKey: ["casual-leave-usage"] });
      queryClient.invalidateQueries({ queryKey: ["my-leave"] });
      // Invalidate People page caches so attendance % reflects the revert immediately
      queryClient.invalidateQueries({ queryKey: ["people-month-leaves"] });
      queryClient.invalidateQueries({ queryKey: ["people-leaves"] });
      if (result?.usedFallback) {
        toast.message("Reverted (as rejected). Run fix_half_day_and_revert.sql to enable a dedicated Reverted status.");
      } else {
        toast.success("Leave reverted — no longer counted as leave");
      }
    },
    onError: (e: any) => toast.error(e.message),
  });

  const { data: requests = [] } = useQuery({
    queryKey: ["admin-leave"],
    queryFn: async () => {
      const { data } = await supabase.from("leave_requests")
        .select("*, employee:profiles!leave_requests_employee_id_fkey(full_name, avatar_url, department), reviewer:profiles!leave_requests_reviewed_by_fkey(full_name, avatar_url)")
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const catOf = (r: any): string => r.leave_category ?? (r.type === "permission" ? "permission" : r.type === "on_duty" ? "on_duty" : "casual_leave");
  const durOf = (r: any) => (r.start_time ? "time" : r.is_half_day ? "half" : "full");
  const CAT_LABEL: Record<string, string> = {
    casual_leave: "Casual Leave", on_duty: "On Duty", permission: "Permission", work_from_home: "Work From Home",
    comp_off: "Comp Off", late: "Late", late_half_day: "Late half-day", unauthorised_leave: "Unauthorised Leave",
  };
  const typeOptions = [...new Set(requests.map(catOf))].sort((a, b) => (CAT_LABEL[a] ?? a).localeCompare(CAT_LABEL[b] ?? b));
  const monthOptions = [...new Set(requests.map((r: any) => String(r.start_date ?? "").slice(0, 7)).filter(Boolean))].sort().reverse();
  const activeFilters = [fType !== "all", fMonth !== "all", !!fFrom, !!fTo, fDur !== "all", fReq !== "any", fSort !== "leave"].filter(Boolean).length;
  const clearFilters = () => { setFType("all"); setFMonth("all"); setFFrom(""); setFTo(""); setFDur("all"); setFReq("any"); setFSort("leave"); };
  const reqSince = fReq === "any" ? null : fReq === "today"
    ? new Date(new Date().setHours(0, 0, 0, 0)).getTime()
    : Date.now() - Number(fReq) * 24 * 3600 * 1000;
  const filtered = requests.filter((r: any) => {
    const isReverted = !!r.reverted_at;
    if (tab === "reverted") {
      if (!isReverted) return false;
    } else if (tab !== "all") {
      if (isReverted) return false;           // hide reverted from pending/approved/rejected
      if (r.status !== tab) return false;
    }
    if (search && !r.employee?.full_name?.toLowerCase().includes(search.toLowerCase())) return false;
    if (fType !== "all" && catOf(r) !== fType) return false;
    const s0 = String(r.start_date ?? ""), e0 = String(r.end_date ?? r.start_date ?? "");
    if (fMonth !== "all" && !(s0.slice(0, 7) <= fMonth && e0.slice(0, 7) >= fMonth)) return false;
    if (fFrom && e0 < fFrom) return false;
    if (fTo && s0 > fTo) return false;
    if (fDur !== "all" && durOf(r) !== fDur) return false;
    if (reqSince != null && !(r.created_at && new Date(r.created_at).getTime() >= reqSince)) return false;
    return true;
  })
  // month by month: newest leave date first, then newest request — or newest requests first
  .sort((a: any, b: any) => fSort === "recent"
    ? String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
    : String(b.start_date ?? "").localeCompare(String(a.start_date ?? "")) || String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  // groups: leave month, or the day it was requested
  const monthOf = (r: any) => (fSort === "recent" ? (r.created_at ? format(new Date(r.created_at), "yyyy-MM-dd") : "") : String(r.start_date ?? "").slice(0, 7));
  const groupTitle = (r: any) => {
    if (fSort !== "recent") return r.start_date ? format(new Date(r.start_date + "T00:00:00"), "MMMM yyyy") : "No date";
    if (!r.created_at) return "No date";
    const d = new Date(r.created_at), today = new Date(), y = new Date(Date.now() - 864e5);
    const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
    return `Requested ${same(d, today) ? "today" : same(d, y) ? "yesterday" : format(d, "d MMM yyyy")}`;
  };
  const monthCount = filtered.reduce((m: Record<string, number>, r: any) => { const k = monthOf(r); m[k] = (m[k] ?? 0) + 1; return m; }, {});

  const pending = requests.filter((r: any) => r.status === "pending" && !r.reverted_at).length;
  const approved = requests.filter((r: any) => r.status === "approved" && !r.reverted_at).length;
  const rejected = requests.filter((r: any) => r.status === "rejected" && !r.reverted_at).length;
  const reverted = requests.filter((r: any) => !!r.reverted_at).length;

  const tabs = [
    { key: "all", label: "All" },
    { key: "pending", label: `Pending (${pending})` },
    { key: "approved", label: "Approved" },
    { key: "rejected", label: "Rejected" },
    { key: "reverted", label: `Reverted${reverted ? ` (${reverted})` : ""}` },
    // Paid-leave balance — admins only
    ...(isStrictAdmin ? [{ key: "balance", label: "Leave Balance" }] : []),
  ];

  return (
    <AnimatedPage>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="font-heading text-2xl sm:text-[28px] font-bold text-ink-primary flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>Leave & Permissions</span> {pending > 0 && <span className="text-xs sm:text-sm font-body font-medium bg-warning-light text-warning px-2 py-0.5 rounded-pill whitespace-nowrap">{pending} pending</span>}
        </h1>
        {!isStrictAdmin && myPeople.length > 0 && (
          <Button onClick={() => setShowAssignLeave(true)} size="sm"><Plus className="h-4 w-4 mr-1.5" /> Mark Leave</Button>
        )}
        {isStrictAdmin && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setShowMarkers(true)} size="sm" variant="outline">Who can mark leave</Button>
            <Button onClick={() => setShowExport(true)} size="sm" variant="outline">
              <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Export to Excel
            </Button>
            <Button onClick={() => setShowAssignLeave(true)} size="sm">
              <Plus className="h-4 w-4 mr-1.5" /> Assign Leave
            </Button>
          </div>
        )}
      </div>

      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 mb-6">
        <StatCard title="Total" value={requests.length} icon={CalendarIcon} />
        <StatCard title="Approved" value={approved} icon={CheckCircle2} iconBg="bg-success-light" iconColor="text-success" />
        <StatCard title="Rejected" value={rejected} icon={XCircle} iconBg="bg-destructive-light" iconColor="text-destructive" />
        <StatCard title="Pending" value={pending} icon={Clock} iconBg="bg-warning-light" iconColor="text-warning" />
      </motion.div>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <MobileSegments
          className="w-full"
          items={tabs.map((t) => ({ key: t.key, label: t.label.replace(/\s*\(\d+\)/, ""), count: t.key === "pending" ? pending : t.key === "reverted" ? reverted : undefined }))}
          value={tab as any}
          onChange={(k) => setTab(k as any)}
        />
        <div className="hidden md:flex gap-1 border-b border-border flex-1 min-w-0">
          {tabs.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`relative px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${tab === t.key ? "text-primary" : "text-ink-muted hover:text-ink-secondary"}`}>
              {t.label}
              {tab === t.key && <motion.div layoutId="admin-leave-tab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />}
            </button>
          ))}
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <div className="relative flex-1 sm:w-[220px] sm:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-ink-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employee..." className="pl-9 h-9" />
          </div>
          {tab !== "balance" && (
            <Button variant={showFilters || activeFilters ? "default" : "outline"} size="sm" className="h-9 gap-1.5" onClick={() => setShowFilters(!showFilters)}>
              <Filter className="h-4 w-4" /> Filter{activeFilters ? ` (${activeFilters})` : ""}
            </Button>
          )}
        </div>
      </div>

      {tab !== "balance" && (showFilters || activeFilters > 0) && (
        <div className="mb-6 rounded-card bg-card p-3 shadow-card sm:p-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <label className="text-xs font-medium text-ink-muted">Sort by
              <Select value={fSort} onValueChange={(v) => setFSort(v as "leave" | "recent")}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="leave">Leave date</SelectItem>
                  <SelectItem value="recent">Recent requests first</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-ink-muted">Requested
              <Select value={fReq} onValueChange={setFReq}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any time</SelectItem>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="3">Last 3 days</SelectItem>
                  <SelectItem value="7">Last 7 days</SelectItem>
                  <SelectItem value="30">Last 30 days</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-ink-muted">Leave type
              <Select value={fType} onValueChange={setFType}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {typeOptions.map((k) => <SelectItem key={k} value={k}>{CAT_LABEL[k] ?? k}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-ink-muted">Duration
              <Select value={fDur} onValueChange={setFDur}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any</SelectItem>
                  <SelectItem value="full">Full day(s)</SelectItem>
                  <SelectItem value="half">Half day</SelectItem>
                  <SelectItem value="time">Time (hours)</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-ink-muted">Month
              <Select value={fMonth} onValueChange={(v) => { setFMonth(v); if (v !== "all") { setFFrom(""); setFTo(""); } }}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value="all">All months</SelectItem>
                  {monthOptions.map((m) => <SelectItem key={m} value={m}>{format(new Date(m + "-01T00:00:00"), "MMMM yyyy")}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            <label className="text-xs font-medium text-ink-muted">From date
              <Input type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setFMonth("all"); }} className="mt-1 h-9" />
            </label>
            <label className="text-xs font-medium text-ink-muted">To date
              <Input type="date" value={fTo} min={fFrom || undefined} onChange={(e) => { setFTo(e.target.value); setFMonth("all"); }} className="mt-1 h-9" />
            </label>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-ink-muted">
            <span>Showing <b className="text-ink-primary">{filtered.length}</b> of {requests.length}</span>
            {activeFilters > 0 && <button type="button" onClick={clearFilters} className="font-medium text-primary hover:underline">Clear filters</button>}
          </div>
        </div>
      )}

      {tab === "balance" && isStrictAdmin ? (
        <LeaveBalanceTable requests={requests} search={search} />
      ) : (
      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="space-y-2">
        {filtered.map((req: any, i: number) => {
          const isReverted = !!req.reverted_at;
          const displayStatus = isReverted ? "reverted" : (req.status ?? "pending");
          const newMonth = i === 0 || monthOf(filtered[i - 1]) !== monthOf(req);
          return (
          <Fragment key={req.id}>
          {newMonth && (
            <div className="flex items-center gap-2 px-1 pt-4 first:pt-0">
              <h3 className="font-heading text-sm font-semibold text-ink-primary">{groupTitle(req)}</h3>
              <span className="rounded-pill bg-muted px-2 py-0.5 text-[11px] font-medium text-ink-muted">{monthCount[monthOf(req)]}</span>
              <div className="h-px flex-1 bg-border" />
            </div>
          )}
          <motion.div variants={staggerItem}
            className={`flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 sm:gap-4 rounded-card bg-card p-3 sm:p-4 shadow-card hover:shadow-card-hover transition-shadow cursor-pointer ${isReverted ? "opacity-70" : ""}`}
            onClick={(e) => { if ((e.target as HTMLElement).closest("button")) return; setSelectedLeave(req); }}>
            <UserAvatar name={req.employee?.full_name ?? "?"} avatarUrl={req.employee?.avatar_url} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink-primary">
                {req.employee?.full_name}
                {req.is_half_day && (
                  <span className="ml-2 text-[10px] font-semibold bg-purple-light text-purple px-1.5 py-0.5 rounded-pill align-middle">
                    Half Day{req.half_day_period ? ` · ${req.half_day_period}` : ""}
                  </span>
                )}
              </p>
              <p className="text-xs text-ink-muted">
                {req.leave_category === "casual_leave" ? "Casual Leave" : req.leave_category === "late_half_day" ? "Late half-day" : req.leave_category === "comp_off" ? `Comp Off${req.comp_off_for ? ` (for ${new Date(req.comp_off_for + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })})` : ""}` : req.leave_category === "on_duty" ? "On Duty" : req.leave_category === "work_from_home" ? "Work From Home" : req.leave_category === "unauthorised_leave" ? "Unauthorised Leave" : req.leave_category === "late" ? "Late" : req.leave_category === "permission" || req.type === "permission" ? "Permission" : req.leave_category ?? req.type}
                {" · "}
                {req.start_date && format(new Date(req.start_date), "MMM d")}
                {req.end_date && req.end_date !== req.start_date && `–${format(new Date(req.end_date), "MMM d")}`}
                {req.start_time && ` · ${rangeLabel(req.start_time, req.end_time, savedNextDay(req))}`}
              </p>
              {(fSort === "recent" || fReq !== "any") && req.created_at && (
                <p className="text-[11px] text-ink-muted">Requested {formatDistanceToNow(new Date(req.created_at), { addSuffix: true })} · {format(new Date(req.created_at), "d MMM, h:mm a")}</p>
              )}
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto pl-[52px] sm:pl-0">
            <StatusBadge status={displayStatus} />
            {isStrictAdmin && !isReverted && req.status !== "rejected" && (
              <Button size="icon" variant="outline" className="h-9 w-9 text-ink-muted border-border hover:bg-muted"
                onClick={(e) => { e.stopPropagation(); setEditLeave(req); }} title="Edit this leave">
                <Pencil className="h-4 w-4" />
              </Button>
            )}
            {isStrictAdmin && req.status === "pending" && !isReverted && (
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="text-success border-success/30 hover:bg-success-light"
                  onClick={() => setReviewReq({ ...req, action: "approved" })}>✓</Button>
                <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive-light"
                  onClick={() => setReviewReq({ ...req, action: "rejected" })}>✗</Button>
              </div>
            )}
            {isStrictAdmin && req.status === "approved" && !isReverted && (
              <Button
                size="sm"
                variant="outline"
                className="text-ink-muted border-border hover:bg-muted gap-1.5"
                onClick={() => {
                  if (window.confirm(`Revert approved leave for ${req.employee?.full_name}? It will no longer count as leave.`)) {
                    revertRequest.mutate(req);
                  }
                }}
                disabled={revertRequest.isPending}
                title="Revert this approved leave"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Revert
              </Button>
            )}
            {isStrictAdmin && (req.status === "rejected" || isReverted) && (
              <Button
                size="icon"
                variant="outline"
                className="h-9 w-9 text-destructive border-destructive/30 hover:bg-destructive-light"
                onClick={(e) => { e.stopPropagation(); setDeleteReq(req); }}
                title={isReverted ? "Delete this reverted leave permanently" : "Delete this rejected leave permanently"}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
            </div>
          </motion.div>
          </Fragment>
          );
        })}
        {filtered.length === 0 && <div className="py-16 text-center text-sm text-ink-muted">No requests found</div>}
      </motion.div>
      )}

      <ReviewModal request={reviewReq} onClose={() => setReviewReq(null)} />
      <LeaveDetailModal request={selectedLeave} onClose={() => setSelectedLeave(null)} />
      <DeleteLeaveModal
        request={deleteReq}
        onClose={() => setDeleteReq(null)}
        onConfirm={() => deleteReq && deleteRequest.mutate(deleteReq.id)}
        isPending={deleteRequest.isPending}
      />
      {isStrictAdmin && <AssignLeaveModal open={showAssignLeave} onClose={() => setShowAssignLeave(false)} />}
      {!isStrictAdmin && myPeople.length > 0 && <AssignLeaveModal open={showAssignLeave} onlyIds={myPeople} onClose={() => setShowAssignLeave(false)} />}
      {isStrictAdmin && showMarkers && <LeaveMarkersDialog open onClose={() => setShowMarkers(false)} />}
      {isStrictAdmin && editLeave && <AssignLeaveModal open editing={editLeave} onClose={() => setEditLeave(null)} />}
      {isStrictAdmin && <ExportLeaveModal open={showExport} onClose={() => setShowExport(false)} />}
    </AnimatedPage>
  );
}

function LeaveDetailModal({ request, onClose }: { request: any; onClose: () => void }) {
  if (!request) return null;
  const isReverted = !!request.reverted_at;
  const displayStatus = isReverted ? "reverted" : (request.status ?? "pending");

  const leaveTypeLabel =
    request.leave_category === "casual_leave" ? "Casual Leave"
    : request.leave_category === "late_half_day" ? "Late half-day (2 late days)"
    : request.leave_category === "comp_off" ? `Comp Off${request.comp_off_for ? ` (for ${new Date(request.comp_off_for + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })})` : ""}`
    : request.leave_category === "on_duty" ? "On Duty"
    : request.leave_category === "work_from_home" ? "Work From Home"
    : request.leave_category === "unauthorised_leave" ? "Unauthorised Leave"
    : request.leave_category === "late" ? "Late"
    : request.leave_category === "permission" || request.type === "permission" ? "Permission"
    : request.leave_category ?? request.type ?? "—";

  return (
    <AnimatePresence>
      {request && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-ink-primary/30"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
            className="relative w-full max-w-[480px] rounded-modal bg-card p-5 sm:p-6 shadow-modal mx-4"
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <UserAvatar name={request.employee?.full_name ?? "?"} avatarUrl={request.employee?.avatar_url} size="md" />
                <div>
                  <h2 className="font-heading text-lg font-bold text-ink-primary leading-tight">
                    {request.employee?.full_name}
                  </h2>
                  {request.employee?.department && (
                    <p className="text-xs text-ink-muted">{request.employee.department}</p>
                  )}
                </div>
              </div>
              <button onClick={onClose} className="text-ink-muted hover:text-ink-primary">
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Status badge */}
            <div className="flex items-center gap-2 mb-5">
              <StatusBadge status={displayStatus} />
              {request.is_half_day && (
                <span className="text-[10px] font-semibold bg-purple-light text-purple px-1.5 py-0.5 rounded-pill">
                  Half Day{request.half_day_period ? ` · ${request.half_day_period}` : ""}
                </span>
              )}
            </div>

            {/* Details grid */}
            <div className="rounded-lg bg-muted/40 divide-y divide-border text-sm mb-5">
              <div className="flex justify-between px-4 py-3">
                <span className="text-ink-muted">Leave Type</span>
                <span className="text-ink-primary font-medium">{leaveTypeLabel}</span>
              </div>
              <div className="flex justify-between px-4 py-3">
                <span className="text-ink-muted">Period</span>
                <span className="text-ink-primary font-medium">
                  {request.start_date && format(new Date(request.start_date), "MMM d, yyyy")}
                  {request.end_date && request.end_date !== request.start_date
                    ? ` – ${format(new Date(request.end_date), "MMM d, yyyy")}`
                    : ""}
                  {request.start_time && ` · ${rangeLabel(request.start_time, request.end_time, savedNextDay(request))}`}
                </span>
              </div>
              {request.reason && (
                <div className="px-4 py-3">
                  <span className="text-ink-muted block mb-1">Reason</span>
                  <span className="text-ink-primary">{request.reason}</span>
                </div>
              )}
              {request.admin_note && (
                <div className="px-4 py-3">
                  <span className="text-ink-muted block mb-1">Admin Note</span>
                  <span className="text-ink-primary">{request.admin_note}</span>
                </div>
              )}
              {request.created_at && (
                <div className="flex justify-between px-4 py-3">
                  <span className="text-ink-muted">Applied On</span>
                  <span className="text-ink-primary">{format(new Date(request.created_at), "MMM d, yyyy · h:mm a")}</span>
                </div>
              )}
              {request.reviewed_at && request.reviewer?.full_name && (
                <div className="flex justify-between px-4 py-3">
                  <span className="text-ink-muted">
                    {request.status === "approved" ? "Approved By" : request.status === "rejected" ? "Rejected By" : "Reviewed By"}
                  </span>
                  <span className="flex items-center gap-2 text-ink-primary font-medium">
                    <UserAvatar name={request.reviewer.full_name} avatarUrl={request.reviewer.avatar_url} size="sm" />
                    {request.reviewer.full_name}
                  </span>
                </div>
              )}
              {request.reviewed_at && (
                <div className="flex justify-between px-4 py-3">
                  <span className="text-ink-muted">Reviewed On</span>
                  <span className="text-ink-primary">{format(new Date(request.reviewed_at), "MMM d, yyyy · h:mm a")}</span>
                </div>
              )}
              {isReverted && request.reverted_at && (
                <div className="flex justify-between px-4 py-3">
                  <span className="text-ink-muted">Reverted On</span>
                  <span className="text-ink-primary">{format(new Date(request.reverted_at), "MMM d, yyyy · h:mm a")}</span>
                </div>
              )}
            </div>

            <Button variant="outline" onClick={onClose} className="w-full">Close</Button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

function ReviewModal({ request, onClose }: { request: any; onClose: () => void }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");

  const review = useMutation({
    mutationFn: async () => {
      await supabase.from("leave_requests").update({
        status: request.action,
        reviewed_by: user!.id,
        reviewed_at: new Date().toISOString(),
        admin_note: note || null,
      }).eq("id", request.id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-leave"] });
      toast.success(`Request ${request.action}`);
      onClose();
    },
  });

  if (!request) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
          className="relative w-full max-w-[460px] rounded-modal bg-card p-5 sm:p-6 shadow-modal mx-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-heading text-lg font-bold text-ink-primary">
              {request.action === "approved" ? "Approve" : "Reject"} Request
            </h2>
            <button onClick={onClose} className="text-ink-muted"><X className="h-5 w-5" /></button>
          </div>

          <div className="space-y-3 mb-4 text-sm">
            <div className="flex justify-between"><span className="text-ink-muted">Employee</span><span className="text-ink-primary font-medium">{request.employee?.full_name}</span></div>
            <div className="flex justify-between"><span className="text-ink-muted">Type</span><span className="text-ink-primary capitalize">{request.type}{request.leave_category ? ` (${request.leave_category})` : ""}</span></div>
            <div className="flex justify-between"><span className="text-ink-muted">Period</span>
              <span className="text-ink-primary">
                {format(new Date(request.start_date), "MMM d")}
                {request.end_date && request.end_date !== request.start_date && `–${format(new Date(request.end_date), "MMM d")}`}
              </span>
            </div>
            <div><span className="text-ink-muted">Reason</span><p className="mt-1 text-ink-primary">{request.reason}</p></div>
          </div>

          <div className="mb-4">
            <label className="mb-1.5 block text-sm font-medium text-ink-primary">Admin Note (optional)</label>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Add a note..." />
          </div>

          <div className="flex gap-3">
            <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
            <Button onClick={() => review.mutate()} disabled={review.isPending}
              className={`flex-1 ${request.action === "approved" ? "bg-success hover:bg-success/90" : "bg-destructive hover:bg-destructive/90"}`}>
              {review.isPending ? "Processing..." : request.action === "approved" ? "Approve" : "Reject"}
            </Button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}

/** people the signed-in person may mark leave for (admins set this in "Who can mark leave") */
export function useMyLeavePeople() {
  const { user } = useAuth();
  const { data = [] } = useQuery({
    queryKey: ["my-leave-people", user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("leave_markers").select("employee_id").eq("marker_id", user!.id);
      if (error) return [] as string[];                       // TRILO_leave_markers.sql not run yet
      return (data ?? []).map((r: any) => r.employee_id as string);
    },
  });
  return data;
}

/** Admins: pick a person (e.g. Hari) and the people he can mark leave for. */
function LeaveMarkersDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [marker, setMarker] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [find, setFind] = useState("");
  const [saving, setSaving] = useState(false);
  const { data: people = [] } = useQuery({
    queryKey: ["all-employees", "all"],
    queryFn: async () => (await supabase.from("profiles").select("id, full_name").eq("is_active", true).order("full_name")).data ?? [],
  });
  const { data: rows = [], error: loadErr } = useQuery({
    queryKey: ["leave-markers"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("leave_markers").select("marker_id, employee_id");
      if (error) throw error;
      return data as Array<{ marker_id: string; employee_id: string }>;
    },
  });
  const nameOf = (id: string) => (people as any[]).find((p) => p.id === id)?.full_name ?? "—";
  const markers = Array.from(new Set(rows.map((r) => r.marker_id)));
  const choose = (id: string) => { setMarker(id); setPicked(new Set(rows.filter((r) => r.marker_id === id).map((r) => r.employee_id))); };
  const save = async () => {
    if (!marker) return;
    setSaving(true);
    try {
      const sb = supabase as any;
      const { error: d } = await sb.from("leave_markers").delete().eq("marker_id", marker);
      if (d) throw d;
      if (picked.size) { const { error: i } = await sb.from("leave_markers").insert([...picked].map((e) => ({ marker_id: marker, employee_id: e }))); if (i) throw i; }
      toast.success(`${nameOf(marker)} can mark leave for ${picked.size} ${picked.size === 1 ? "person" : "people"}`);
      queryClient.invalidateQueries({ queryKey: ["leave-markers"] });
      queryClient.invalidateQueries({ queryKey: ["my-leave-people"] });
      setMarker("");
    } catch (e: any) { toast.error(e.message); } finally { setSaving(false); }
  };
  const list = (people as any[]).filter((p) => p.id !== marker && (!find.trim() || p.full_name.toLowerCase().includes(find.trim().toLowerCase())));
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Who can mark leave</DialogTitle>
          <DialogDescription>Choose a person and the people they can mark leave for. They get a “Mark Leave” button on the leave page — only for those people.</DialogDescription>
        </DialogHeader>
        {loadErr ? (
          <p className="rounded-lg border border-warning/40 bg-warning-light p-3 text-sm text-warning">Run <b>TRILO_leave_markers.sql</b> in Supabase to switch this on.</p>
        ) : !marker ? (
          <div className="space-y-3">
            {markers.length > 0 && (
              <div className="divide-y divide-border rounded-xl border border-border">
                {markers.map((m) => (
                  <button key={m} type="button" onClick={() => choose(m)} className="flex w-full items-center justify-between p-3 text-left hover:bg-muted/40">
                    <span className="font-medium text-ink-primary">{nameOf(m)}</span>
                    <span className="text-xs text-ink-muted">{rows.filter((r) => r.marker_id === m).length} people · Edit</span>
                  </button>
                ))}
              </div>
            )}
            <label className="block text-xs font-medium text-ink-secondary">{markers.length ? "Add another person" : "Person who will mark leave"}
              <select value="" onChange={(e) => e.target.value && choose(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                <option value="">Choose a person — e.g. Hari</option>
                {(people as any[]).filter((p) => !markers.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </select>
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-ink-secondary"><b className="text-ink-primary">{nameOf(marker)}</b> can mark leave for:</p>
            <div className="flex gap-2">
              <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search people" className="h-9" />
              <Button size="sm" variant="outline" className="h-9" onClick={() => setPicked(new Set([...picked, ...list.map((p) => p.id)]))}>Select shown</Button>
              <Button size="sm" variant="ghost" className="h-9" onClick={() => setPicked(new Set())}>Clear</Button>
            </div>
            <div className="max-h-[45vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {list.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/40">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={picked.has(p.id)}
                    onChange={(e) => { const n = new Set(picked); e.target.checked ? n.add(p.id) : n.delete(p.id); setPicked(n); }} />
                  <span className="text-sm text-ink-primary">{p.full_name}</span>
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-ink-muted">{picked.size} selected</span>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setMarker("")}>Back</Button>
                <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Assign leave on behalf of people — or, with `editing`, change an existing leave. */
export function AssignLeaveModal({ open, onClose, editing, onlyIds }: { open: boolean; onClose: () => void; editing?: any; onlyIds?: string[] }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // several people can get the same leave in one go
  const [employeeIds, setEmployeeIds] = useState<string[]>([]);
  const [empFind, setEmpFind] = useState("");
  const [leaveCategory, setLeaveCategory] = useState("casual_leave");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [compOffFor, setCompOffFor] = useState("");   // Comp Off: the day worked
  // Half-day toggle — available for every category except Permission
  // (which uses an explicit time range instead).
  // For "Late" the default is half-day to match the previous behaviour;
  // for every other category the default is full-day.
  const [duration, setDuration] = useState<"full" | "half" | "time">("full");
  const [halfDayPeriod, setHalfDayPeriod] = useState<"AM" | "PM">("AM");
  // "Permission" time range — only used when leaveCategory === "permission"
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [nextDay, setNextDay] = useState(false);   // On Duty: the end time is on the next day

  const isPermission = leaveCategory === "permission";
  // Half-day is allowed for everything that isn't a Permission (which is
  // already a partial-day construct of its own).
  const supportsHalfDay = !isPermission;
  const isHalfDay = supportsHalfDay && duration === "half";
  // On Duty can also be a From–To time range
  const isOdTime = leaveCategory === "on_duty" && duration === "time";
  const needsTime = isPermission || isOdTime;
  // On Duty can end the next day: automatically when the end time is earlier than the start, or ticked
  const overnight = isOdTime && endsNextDay(startTime, endTime, nextDay);

  const resetForm = () => {
    setEmployeeIds([]);
    setEmpFind("");
    setLeaveCategory("casual_leave");
    setStartDate("");
    setEndDate("");
    setReason("");
    setCompOffFor("");
    setDuration("full");
    setHalfDayPeriod("AM");
    setStartTime("");
    setEndTime("");
    setNextDay(false);
  };

  // editing: start from the leave's current values
  useEffect(() => {
    if (!open || !editing) return;
    const cat = editing.leave_category ?? (editing.type === "permission" ? "permission" : editing.type === "on_duty" ? "on_duty" : "casual_leave");
    setEmployeeIds([editing.employee_id]);
    setLeaveCategory(cat);
    setStartDate(editing.start_date ?? "");
    setEndDate(editing.end_date && editing.end_date !== editing.start_date ? editing.end_date : "");
    setReason(editing.reason ?? "");
    setCompOffFor(editing.comp_off_for ?? "");
    setHalfDayPeriod(editing.half_day_period === "PM" ? "PM" : "AM");
    setStartTime(editing.start_time ? String(editing.start_time).slice(0, 5) : "");
    setEndTime(editing.end_time ? String(editing.end_time).slice(0, 5) : "");
    setNextDay(savedNextDay(editing));
    // after the category effect below has run
    setTimeout(() => setDuration(editing.is_half_day ? "half" : editing.start_time && cat === "on_duty" ? "time" : "full"), 0);
  }, [open, editing?.id]);

  // When the user switches to "Late", auto-default to half-day (its old behaviour).
  // Switching away from Late doesn't auto-reset — the admin's explicit choice wins.
  useEffect(() => {
    if (leaveCategory === "late") setDuration("half");
    else if (leaveCategory !== "on_duty") setDuration((d) => (d === "time" ? "full" : d));
  }, [leaveCategory]);

  const { data: employees = [] } = useQuery({
    queryKey: ["all-employees", onlyIds?.join(",") ?? "all"],
    queryFn: async () => {
      let q = supabase.from("profiles").select("id, full_name").eq("is_active", true).order("full_name");
      if (onlyIds) q = q.in("id", onlyIds.length ? onlyIds : ["00000000-0000-0000-0000-000000000000"]);   // a leave marker: only his people
      const { data } = await q;
      return data ?? [];
    },
    enabled: open,
  });

  const assign = useMutation({
    mutationFn: async () => {
      if (!employeeIds.length || !startDate || !reason.trim()) {
        toast.error("Employee(s), start date, and reason are required");
        return false;
      }
      if (leaveCategory === "comp_off" && !compOffFor) {
        toast.error("Comp Off: choose the date that was worked");
        return false;
      }
      if (needsTime) {
        if (!startTime || !endTime) {
          toast.error("Start time and end time are required");
          return false;
        }
        // On Duty may run past midnight (8:00 PM → 1:00 AM); Permission stays within the day
        if ((startTime === endTime && !overnight) || (isPermission && startTime > endTime)) {
          toast.error("End time must be after start time");
          return false;
        }
      }
      const payload: Record<string, unknown> = {
        type: isPermission
          ? "permission"
          : leaveCategory === "on_duty"
          ? "on_duty"
          : "leave",
        leave_category: leaveCategory,
        start_date: startDate,
        // Half-day and Permission both collapse to a single date
        end_date: overnight ? nextDate(startDate) : isHalfDay || needsTime ? startDate : endDate || startDate,
        reason: reason.trim(),
        comp_off_for: leaveCategory === "comp_off" ? compOffFor : null,
        status: "approved",
        reviewed_by: user!.id,
        reviewed_at: new Date().toISOString(),
      };
      if (isHalfDay) {
        payload.is_half_day = true;
        payload.half_day_period = halfDayPeriod; // AM = First Half, PM = Second Half
      }
      if (needsTime) {
        payload.start_time = startTime;
        payload.end_time = endTime;
      }
      if (editing) {
        // keep its approval as it is; only the leave details change
        const { status: _s, reviewed_by: _rb, reviewed_at: _ra, ...details } = payload as any;
        const { data: saved, error } = await supabase.from("leave_requests").update({
          ...details,
          is_half_day: isHalfDay,
          half_day_period: isHalfDay ? halfDayPeriod : null,
          start_time: needsTime ? startTime : null,
          end_time: needsTime ? endTime : null,
        } as any).eq("id", editing.id).select("id");
        if (error) throw error;
        if (!saved?.length) throw new Error("You don't have permission to edit this leave");
        return true;
      }
      const { error } = await supabase.from("leave_requests").insert(employeeIds.map((id) => ({ ...payload, employee_id: id })) as any);
      if (error) throw error;
      return true;
    },
    onSuccess: (ok) => {
      if (!ok) return;
      queryClient.invalidateQueries({ queryKey: ["admin-leave"] });
      queryClient.invalidateQueries({ queryKey: ["casual-leave-usage"] });
      queryClient.invalidateQueries({ queryKey: ["my-leave"] });
      toast.success(editing ? "Leave updated" : employeeIds.length > 1 ? `Leave assigned to ${employeeIds.length} people` : "Leave assigned on behalf of employee");
      resetForm();
      onClose();
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
          <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
            className="relative w-full max-w-[460px] max-h-[92dvh] overflow-y-auto rounded-modal bg-card p-5 sm:p-6 shadow-modal mx-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-heading text-xl font-bold text-ink-primary">
                {editing ? `Edit ${isPermission ? "Permission" : "Leave"} — ${editing.employee?.full_name ?? ""}` : isPermission ? "Assign Permission on Behalf" : "Assign Leave on Behalf"}
              </h2>
              <button onClick={onClose} className="text-ink-muted hover:text-ink-primary"><X className="h-5 w-5" /></button>
            </div>

            <div className="space-y-4">
              {!editing && <div>
                {(() => {
                  const shown = (employees as any[]).filter((e) => !empFind.trim() || (e.full_name ?? "").toLowerCase().includes(empFind.trim().toLowerCase()));
                  const allShown = shown.length > 0 && shown.every((e) => employeeIds.includes(e.id));
                  const toggle = (id: string) => setEmployeeIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
                  return (<>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="text-sm font-medium text-ink-primary">
                        Employees * {employeeIds.length > 0 && <span className="font-normal text-ink-muted">({employeeIds.length} selected)</span>}
                      </label>
                      <div className="flex gap-3 text-xs">
                        {shown.length > 0 && (
                          <button type="button" className="text-primary hover:underline"
                            onClick={() => setEmployeeIds((s) => allShown ? s.filter((id) => !shown.some((e) => e.id === id)) : Array.from(new Set([...s, ...shown.map((e) => e.id)])))}>
                            {allShown ? "Unselect all" : "Select all"}
                          </button>
                        )}
                        {employeeIds.length > 0 && <button type="button" className="text-ink-muted hover:underline" onClick={() => setEmployeeIds([])}>Clear</button>}
                      </div>
                    </div>
                    <div className="rounded-md border border-input">
                      <div className="relative border-b border-border">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                        <input value={empFind} onChange={(e) => setEmpFind(e.target.value)} placeholder="Search people"
                          className="h-9 w-full bg-transparent pl-9 pr-3 text-sm outline-none" />
                      </div>
                      <div className="max-h-44 overflow-y-auto py-1">
                        {shown.map((e) => {
                          const on = employeeIds.includes(e.id);
                          return (
                            <button type="button" key={e.id} onClick={() => toggle(e.id)}
                              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted ${on ? "text-primary font-medium" : "text-ink-primary"}`}>
                              <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? "bg-primary border-primary text-primary-foreground" : "border-input"}`}>
                                {on && <CheckCircle2 className="h-3 w-3" />}
                              </span>
                              {e.full_name}
                            </button>
                          );
                        })}
                        {!shown.length && <p className="px-3 py-2 text-sm text-ink-muted">No one found</p>}
                      </div>
                    </div>
                  </>);
                })()}
              </div>}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Leave Category *</label>
                <Select value={leaveCategory} onValueChange={setLeaveCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="casual_leave">Casual Leave</SelectItem>
                    <SelectItem value="on_duty">On Duty</SelectItem>
                    <SelectItem value="work_from_home">Work From Home</SelectItem>
                    <SelectItem value="comp_off">Comp Off</SelectItem>
                    <SelectItem value="unauthorised_leave">Unauthorised Leave</SelectItem>
                    <SelectItem value="late">Late</SelectItem>
                    <SelectItem value="permission">Permission</SelectItem>
                  </SelectContent>
                </Select>
                {leaveCategory === "comp_off" && (
                  <div className="mt-2">
                    <label className="mb-1 block text-xs font-medium text-ink-primary">Comp Off for — the day worked *</label>
                    <Input type="date" value={compOffFor} onChange={(e) => setCompOffFor(e.target.value)} />
                  </div>
                )}
                {isPermission && (
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Short time-off during work hours — pick date, start time, and end time.
                  </p>
                )}
              </div>

              {supportsHalfDay && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink-secondary">Duration *</label>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setDuration("full")}
                        className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                          duration === "full"
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-ink-secondary hover:bg-muted"
                        }`}
                      >
                        Full Day
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuration("half")}
                        className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                          duration === "half"
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-ink-secondary hover:bg-muted"
                        }`}
                      >
                        Half Day
                      </button>
                      {leaveCategory === "on_duty" && (
                        <button
                          type="button"
                          onClick={() => setDuration("time")}
                          className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                            duration === "time"
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card text-ink-secondary hover:bg-muted"
                          }`}
                        >
                          Time
                        </button>
                      )}
                    </div>
                  </div>

                  {isHalfDay && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-ink-secondary">Half Day Period *</label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setHalfDayPeriod("AM")}
                          className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                            halfDayPeriod === "AM"
                              ? "border-primary bg-accent-light text-primary"
                              : "border-border bg-card text-ink-secondary hover:bg-muted"
                          }`}
                        >
                          First Half
                        </button>
                        <button
                          type="button"
                          onClick={() => setHalfDayPeriod("PM")}
                          className={`flex-1 rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                            halfDayPeriod === "PM"
                              ? "border-primary bg-accent-light text-primary"
                              : "border-border bg-card text-ink-secondary hover:bg-muted"
                          }`}
                        >
                          Second Half
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] text-ink-muted">
                        Employee will be marked as half-day for the {halfDayPeriod === "AM" ? "first" : "second"} half of the day.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {needsTime ? (
                <>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-primary">Date *</label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-ink-primary">Start Time *</label>
                      <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-ink-primary">End Time *</label>
                      <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                    </div>
                  </div>
                  {isOdTime && (
                    <label className="-mt-1 flex items-center gap-2 text-sm text-ink-secondary">
                      <input type="checkbox" className="h-4 w-4 accent-primary"
                        checked={overnight} disabled={!!startTime && !!endTime && endTime < startTime}
                        onChange={(e) => setNextDay(e.target.checked)} />
                      End time is on the next day
                    </label>
                  )}
                  {startTime && endTime && (startTime !== endTime || overnight) && !(isPermission && startTime > endTime) && (
                    <p className="-mt-2 text-[11px] text-ink-muted">
                      Total <b>{fmtMinutes(rangeMinutes(startTime, endTime, overnight))}</b>
                      {overnight && startDate ? ` — ends on ${format(new Date(nextDate(startDate) + "T00:00:00"), "d MMM")}` : overnight ? " — ends the next day" : ""}
                    </p>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-primary">
                      {isHalfDay ? "Date *" : "Start Date *"}
                    </label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-primary">End Date</label>
                    <Input
                      type="date"
                      value={isHalfDay ? "" : endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      disabled={isHalfDay}
                      placeholder={isHalfDay ? "Not used for half-day" : undefined}
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Reason *</label>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Reason for leave..." />
              </div>
              <div className="flex gap-3 pt-2">
                <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
                <Button onClick={() => assign.mutate()} disabled={assign.isPending} className="flex-1">
                  {assign.isPending ? (editing ? "Saving..." : "Assigning...") : editing ? "Save changes" : `${isPermission ? "Assign Permission" : "Assign Leave"}${employeeIds.length > 1 ? ` (${employeeIds.length})` : ""}`}
                </Button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

// ─── Export Leave Modal (admin only) ─────────────────────────────────────────
//   Asks the admin to pick a month + year, fetches every active employee and
//   every leave_request that overlaps the chosen month, then hands the data
//   to leaveExcelExport.ts which renders the attendance grid spreadsheet.
function ExportLeaveModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const now = new Date();
  const [year, setYear] = useState<number>(now.getFullYear());
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [exporting, setExporting] = useState(false);

  const monthOptions = [
    { v: 1, l: "January" }, { v: 2, l: "February" }, { v: 3, l: "March" },
    { v: 4, l: "April" }, { v: 5, l: "May" }, { v: 6, l: "June" },
    { v: 7, l: "July" }, { v: 8, l: "August" }, { v: 9, l: "September" },
    { v: 10, l: "October" }, { v: 11, l: "November" }, { v: 12, l: "December" },
  ];
  const yearOptions: number[] = [];
  for (let y = now.getFullYear() - 3; y <= now.getFullYear() + 1; y++) yearOptions.push(y);

  const handleExport = async () => {
    setExporting(true);
    try {
      // 1) Leave requests touching the chosen month.
      // Local YYYY-MM-DD (toISOString() shifts India midnight to the previous day,
      // which dropped every leave starting on the last day of the month).
      const pad = (n: number) => String(n).padStart(2, "0");
      const monthStart = `${year}-${pad(month)}-01`;
      const monthEnd = `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`;
      // Touches the month if start_date <= monthEnd AND (end_date >= monthStart OR end_date is null).
      const overlapFilter = `end_date.gte.${monthStart},end_date.is.null`;
      let leaveRequests: any[] = [];
      const reqRes = await supabase
        .from("leave_requests")
        .select("employee_id, start_date, end_date, reverted_at, status, type, leave_category, is_half_day, half_day_period")
        .lte("start_date", monthEnd)
        .or(overlapFilter);
      if (reqRes.error) {
        // Fallback if reverted_at column doesn't exist yet — re-query without it
        if (reqRes.error.code === "42703" || (reqRes.error.message ?? "").includes("reverted_at")) {
          const fallback = await supabase
            .from("leave_requests")
            .select("employee_id, start_date, end_date, status, type, leave_category, is_half_day, half_day_period")
            .lte("start_date", monthEnd)
            .or(overlapFilter);
          if (fallback.error) throw fallback.error;
          leaveRequests = fallback.data ?? [];
        } else {
          throw reqRes.error;
        }
      } else {
        leaveRequests = reqRes.data ?? [];
      }

      // People with an approved (not reverted) leave this month must ALWAYS appear,
      // even if they are an admin or have since been deactivated.
      const withLeave = new Set(
        leaveRequests
          .filter((r: any) => (!r.status || r.status === "approved") && !r.reverted_at)
          .map((r: any) => r.employee_id as string),
      );

      // 2) Rows: active non-admin employees + anyone who has a leave this month.
      const empRes = await supabase
        .from("profiles")
        .select("id, full_name, role, is_active, company")
        .order("full_name");
      if (empRes.error) throw empRes.error;
      const adminRoles = new Set(["admin", "super_admin"]);
      const allEmployees = (empRes.data ?? [])
        .filter((e: any) =>
          withLeave.has(e.id) || (e.is_active !== false && !adminRoles.has(e.role)),
        )
        .map(({ id, full_name }: any) => ({ id, full_name: full_name || "(no name)" })) as Array<{ id: string; full_name: string }>;

      // Same person with two accounts → ONE row on the sheet (Excel only; the
      // accounts stay separate in the app). Key = lower-case name, value = row name.
      const EXCEL_MERGE = PERSON_MERGE;
      {
        const canonicalId: Record<string, string> = {}; // row name → id that keeps the row
        const remap: Record<string, string> = {};        // other account id → kept id
        const merged: Array<{ id: string; full_name: string }> = [];
        for (const e of allEmployees) {
          const target = EXCEL_MERGE[(e.full_name ?? "").trim().toLowerCase()];
          if (!target) { merged.push(e); continue; }
          if (!canonicalId[target]) {
            canonicalId[target] = e.id;
            merged.push({ id: e.id, full_name: target });
          } else {
            remap[e.id] = canonicalId[target];
          }
        }
        // Profiles not in the row list (e.g. admin duplicate without leave) still merge
        for (const p of empRes.data ?? []) {
          const target = EXCEL_MERGE[((p as any).full_name ?? "").trim().toLowerCase()];
          if (target && canonicalId[target] && (p as any).id !== canonicalId[target]) remap[(p as any).id] = canonicalId[target];
        }
        leaveRequests = leaveRequests.map((r: any) =>
          remap[r.employee_id] ? { ...r, employee_id: remap[r.employee_id] } : r,
        );
        allEmployees.splice(0, allEmployees.length, ...merged);
      }

      // Which table each person goes in comes from their Company (Users → Edit → Company):
      //   "Magic Aisles" → MAPL table, "Trilo" → main table.
      // Users with no company set fall back to this name list.
      const MAPL_NAMES = new Set(["lingesh", "surya barani", "jagadesh", "puspakanth", "pushpakanth"]);
      const companyById: Record<string, string | null> = {};
      for (const p of empRes.data ?? []) companyById[(p as any).id] = (p as any).company ?? null;
      const isMapl = (e: { id: string; full_name: string }) => {
        const c = companyById[e.id];
        if (c === "Magic Aisles") return true;
        if (c === "Trilo") return false;
        return MAPL_NAMES.has((e.full_name ?? "").trim().toLowerCase());
      };
      const employees = allEmployees.filter((e) => !isMapl(e));
      const maplEmployees = allEmployees.filter((e) => isMapl(e));
      const additionalGroups = maplEmployees.length
        ? [{ title: "MAPL", employees: maplEmployees }]
        : [];

      await exportLeavesToExcel({ year, month, employees, leaveRequests, additionalGroups });
      toast.success("Excel file ready — check your downloads");
      onClose();
    } catch (e: any) {
      toast.error(e.message ?? "Failed to export");
    } finally {
      setExporting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
          <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
            className="relative w-full max-w-[420px] rounded-modal bg-card p-5 sm:p-6 shadow-modal mx-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-heading text-xl font-bold text-ink-primary">Export Leave Records</h2>
              <button onClick={onClose} className="text-ink-muted hover:text-ink-primary"><X className="h-5 w-5" /></button>
            </div>

            <p className="text-sm text-ink-muted mb-4">
              Generates the monthly attendance sheet — present rows stay blank, leaves are marked
              <span className="font-semibold text-ink-primary"> L</span>, half-days mark only F or A,
              and Sundays are shaded red.
            </p>

            <div className="grid grid-cols-2 gap-3 mb-5">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Month</label>
                <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {monthOptions.map((m) => (
                      <SelectItem key={m.v} value={String(m.v)}>{m.l}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Year</label>
                <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {yearOptions.map((y) => (
                      <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex gap-3">
              <Button variant="outline" onClick={onClose} className="flex-1">Cancel</Button>
              <Button onClick={handleExport} disabled={exporting} className="flex-1">
                {exporting ? "Generating..." : "Download .xlsx"}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

function DeleteLeaveModal({
  request,
  onClose,
  onConfirm,
  isPending,
}: {
  request: any;
  onClose: () => void;
  onConfirm: () => void;
  isPending: boolean;
}) {
  return (
    <AnimatePresence>
      {request && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-ink-primary/40"
            onClick={onClose}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className="relative w-full max-w-[440px] rounded-modal bg-card p-5 sm:p-6 shadow-modal mx-4"
          >
            <div className="flex items-start gap-3 mb-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive-light">
                <AlertTriangle className="h-5 w-5 text-destructive" />
              </div>
              <div>
                <h2 className="font-heading text-lg font-bold text-ink-primary">
                  Delete leave permanently?
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  This will permanently remove the leave request for{" "}
                  <span className="font-medium text-ink-primary">
                    {request.employee?.full_name}
                  </span>
                  . This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-muted/50 p-3 mb-5 text-xs text-ink-secondary space-y-1">
              <div>
                <span className="text-ink-muted">Type: </span>
                {request.leave_category === "casual_leave"
                  ? "Casual Leave"
                  : request.leave_category === "permission" || request.type === "permission"
                  ? "Permission"
                  : request.leave_category ?? request.type}
              </div>
              <div>
                <span className="text-ink-muted">Date: </span>
                {request.start_date && format(new Date(request.start_date), "MMM d, yyyy")}
                {request.end_date && request.end_date !== request.start_date &&
                  ` – ${format(new Date(request.end_date), "MMM d, yyyy")}`}
              </div>
            </div>

            <div className="flex gap-3">
              <Button variant="outline" onClick={onClose} className="flex-1" disabled={isPending}>
                Cancel
              </Button>
              <Button
                onClick={onConfirm}
                disabled={isPending}
                className="flex-1 bg-destructive hover:bg-destructive/90 text-white gap-1.5"
              >
                <Trash2 className="h-4 w-4" />
                {isPending ? "Deleting..." : "Delete permanently"}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
