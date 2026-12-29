import { useState } from "react";
import { endsNextDay, fmtMinutes, nextDate, rangeLabel, rangeMinutes, savedNextDay } from "@/lib/timeRange";
import MobileSegments from "@/components/MobileSegments";
import { motion } from "framer-motion";
import { Plus, Calendar as CalendarIcon } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import AnimatedPage, { staggerContainer, staggerItem } from "@/components/AnimatedPage";
import StatusBadge from "@/components/StatusBadge";
import StatCard from "@/components/StatCard";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { AnimatePresence } from "framer-motion";
import { X, CheckCircle2, Clock, XCircle } from "lucide-react";
import { AssignLeaveModal } from "@/pages/AdminLeavePage";
import { useMyLeavePeople } from "@/lib/leaveMarkers";

export default function EmployeeLeavePage() {
  const { user } = useAuth();
  const myPeople = useMyLeavePeople();               // set by admins: people I can mark leave for
  const [markOpen, setMarkOpen] = useState(false);
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [tab, setTab] = useState("all");

  const { data: requests = [] } = useQuery({
    queryKey: ["my-leave", user?.id],
    queryFn: async () => {
      const { data } = await supabase.from("leave_requests").select("*, reviewer:profiles!leave_requests_reviewed_by_fkey(full_name, avatar_url)").eq("employee_id", user!.id).order("start_date", { ascending: false }).order("created_at", { ascending: false });
      return data ?? [];
    },
    enabled: !!user,
  });

  const filtered = requests.filter((r: any) => {
    if (tab === "all") return true;
    if (
      tab === "casual_leave" ||
      tab === "on_duty" ||
      tab === "work_from_home" ||
      tab === "comp_off" ||
      tab === "unauthorised_leave" ||
      tab === "late" ||
      tab === "permission"
    ) {
      return r.leave_category === tab;
    }
    return r.status === tab;
  });

  const approved = requests.filter((r: any) => r.status === "approved").length;
  const pending = requests.filter((r: any) => r.status === "pending").length;

  const tabs = [
    { key: "all", label: "All" },
    { key: "casual_leave", label: "Casual" },
    { key: "on_duty", label: "On Duty" },
    { key: "work_from_home", label: "WFH" },
    { key: "comp_off", label: "Comp Off" },
    { key: "unauthorised_leave", label: "Unauthorised" },
    { key: "permission", label: "Permission" },
    { key: "approved", label: "Approved" },
    { key: "rejected", label: "Rejected" },
  ];

  // Strip seconds ("14:30:00" -> "14:30") for display
  const fmtTime = (t?: string | null) => (t ? t.slice(0, 5) : "");

  return (
    <AnimatedPage>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 className="font-heading text-2xl sm:text-[28px] font-bold text-ink-primary">Leave & Permissions</h1>
        <div className="flex flex-wrap gap-2">
          {myPeople.length > 0 && (
            <Button variant="outline" onClick={() => setMarkOpen(true)} className="gap-2">
              <Plus className="h-4 w-4" /> Mark leave for my team
            </Button>
          )}
          <Button onClick={() => setCreateOpen(true)} className="gap-2">
            <Plus className="h-4 w-4" /> New Request
          </Button>
        </div>
      </div>
      {myPeople.length > 0 && <AssignLeaveModal open={markOpen} onlyIds={myPeople} onClose={() => setMarkOpen(false)} />}

      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="grid grid-cols-3 gap-2 sm:gap-4 mb-6">
        <StatCard title="Approved" value={approved} icon={CheckCircle2} iconBg="bg-success-light" iconColor="text-success" />
        <StatCard title="Pending" value={pending} icon={Clock} iconBg="bg-warning-light" iconColor="text-warning" />
        <StatCard title="Total" value={requests.length} icon={CalendarIcon} />
      </motion.div>

      {/* Tabs */}
      <MobileSegments className="mb-5" items={tabs} value={tab as any} onChange={(k) => setTab(k as any)} />
      <div className="hidden md:flex gap-1 mb-6 border-b border-border">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`relative px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${tab === t.key ? "text-primary" : "text-ink-muted hover:text-ink-secondary"}`}>
            {t.label}
            {tab === t.key && <motion.div layoutId="leave-tab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />}
          </button>
        ))}
      </div>

      <motion.div variants={staggerContainer} initial="hidden" animate="visible" className="space-y-3">
        {filtered.map((req: any) => {
          const isReverted = !!req.reverted_at;
          return (
          <motion.div key={req.id} variants={staggerItem}
            className={`rounded-card bg-card p-4 shadow-card border-l-4 ${isReverted ? "opacity-70" : ""}`}
            style={{ borderLeftColor: isReverted ? "hsl(215,16%,47%)" : req.status === "pending" ? "hsl(32,95%,44%)" : req.status === "approved" ? "hsl(142,72%,39%)" : "hsl(0,72%,51%)" }}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex gap-2 mb-1 flex-wrap">
                  <span className="text-xs font-medium bg-accent-light text-primary px-2 py-0.5 rounded-pill capitalize">
                    {req.leave_category === "casual_leave" ? "Casual Leave" : req.leave_category === "late_half_day" ? "Late half-day" : req.leave_category === "comp_off" ? `Comp Off${req.comp_off_for ? ` (for ${new Date(req.comp_off_for + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })})` : ""}` : req.leave_category === "on_duty" ? "On Duty" : req.leave_category === "work_from_home" ? "Work From Home" : req.leave_category === "unauthorised_leave" ? "Unauthorised Leave" : req.leave_category === "late" ? "Late" : req.leave_category === "permission" || req.type === "permission" ? "Permission" : req.leave_category ?? req.type}
                  </span>
                  {req.is_half_day && (
                    <span className="text-xs font-medium bg-purple-light text-purple px-2 py-0.5 rounded-pill">
                      Half Day{req.half_day_period ? ` · ${req.half_day_period}` : ""}
                    </span>
                  )}
                  {isReverted && (
                    <span className="text-xs font-medium bg-muted text-ink-muted px-2 py-0.5 rounded-pill">
                      Reverted
                    </span>
                  )}
                </div>
                <p className="text-sm text-ink-primary font-medium">
                  {req.start_date && format(new Date(req.start_date), "MMM d, yyyy")}
                  {req.end_date && req.end_date !== req.start_date && ` — ${format(new Date(req.end_date), "MMM d, yyyy")}`}
                  {req.start_time && ` · ${rangeLabel(req.start_time, req.end_time, savedNextDay(req))}`}
                </p>
                <p className="text-xs text-ink-muted mt-1">{req.reason}</p>
                {req.reviewer?.full_name && (req.status === "approved" || req.status === "rejected") && (
                  <p className="text-xs text-ink-muted mt-1">
                    {req.status === "approved" ? "Approved" : "Rejected"} by <span className="font-medium text-ink-secondary">{req.reviewer.full_name}</span>
                  </p>
                )}
                {req.admin_note && req.status === "rejected" && (
                  <div className="mt-2 rounded-lg bg-destructive-light px-3 py-2 text-xs text-destructive">{req.admin_note}</div>
                )}
              </div>
              <StatusBadge status={isReverted ? "reverted" : (req.status ?? "pending")} />
            </div>
          </motion.div>
          );
        })}
        {filtered.length === 0 && (
          <div className="py-16 text-center text-sm text-ink-muted">No requests found</div>
        )}
      </motion.div>

      <NewLeaveModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </AnimatedPage>
  );
}

function NewLeaveModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState("casual_leave");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [compOffFor, setCompOffFor] = useState("");   // Comp Off: the day worked (holiday / Sunday) this day off is for
  // Half-day state
  const [isHalfDay, setIsHalfDay] = useState(false);
  // On Duty must say how long: full day, half day (AM/PM) or a from–to time range
  const [odMode, setOdMode] = useState<"" | "full" | "half" | "time">("");
  const [halfDayPeriod, setHalfDayPeriod] = useState<"AM" | "PM">("AM");
  // Permission state — a short time-based leave on a single date
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [nextDay, setNextDay] = useState(false);   // On Duty: the end time is on the next day

  // Strip seconds ("14:30:00" -> "14:30") for display
  const fmtTime = (t?: string | null) => (t ? t.slice(0, 5) : "");

  // The month we count usage against is the month of the *selected* start date,
  // not today's month. If no date is picked yet, fall back to today's month so
  // the hint text still shows something sensible when the modal first opens.
  // (Bug fix: previously the limit never reset when applying for a future month
  // before that month started — e.g. mid-June with quota used up, applying for
  // a July date still counted June's usage and blocked the request.)
  const targetMonth = (() => {
    const ref = startDate ? new Date(startDate + "T00:00:00") : new Date();
    return { year: ref.getFullYear(), month: ref.getMonth() };
  })();
  const isFutureMonth = (() => {
    const today = new Date();
    return (
      targetMonth.year > today.getFullYear() ||
      (targetMonth.year === today.getFullYear() && targetMonth.month > today.getMonth())
    );
  })();

  // Count how many days of a request fall inside a given month.
  // A leave spanning a month boundary (e.g. Aug 31 – Sep 1) is split:
  // 1 day counts against August's quota and 1 against September's.
  // Sundays are not counted (rest day, consistent with the calendar view).
  const countDaysInMonth = (r: { start_date: string; end_date?: string | null; is_half_day?: boolean | null }, year: number, month: number) => {
    if (r.is_half_day) {
      const d = new Date(r.start_date + "T00:00:00");
      return d.getFullYear() === year && d.getMonth() === month ? 0.5 : 0;
    }
    const s = new Date(r.start_date + "T00:00:00");
    const e = r.end_date ? new Date(r.end_date + "T00:00:00") : new Date(s);
    let total = 0;
    const cursor = new Date(s);
    while (cursor.getTime() <= e.getTime()) {
      if (
        cursor.getFullYear() === year &&
        cursor.getMonth() === month &&
        cursor.getDay() !== 0 // skip Sundays
      ) {
        total += 1;
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    return total;
  };

  // Check how many casual leave days were approved in the *target* month (half-day = 0.5).
  // Matches any request whose date range overlaps the month, not just those starting in it.
  const { data: approvedCasualDays = 0 } = useQuery({
    queryKey: ["casual-leave-usage", user?.id, targetMonth.year, targetMonth.month],
    queryFn: async () => {
      // Local YYYY-MM-DD (toISOString() shifts India midnight to the previous day).
      const pad = (n: number) => String(n).padStart(2, "0");
      const monthStart = `${targetMonth.year}-${pad(targetMonth.month + 1)}-01`;
      const monthEnd = `${targetMonth.year}-${pad(targetMonth.month + 1)}-${pad(new Date(targetMonth.year, targetMonth.month + 1, 0).getDate())}`;
      // Select with the new columns; if the schema hasn't been migrated yet,
      // fall back to the old column set (is_half_day / reverted_at absent).
      let rows: any[] | null = null;
      const withNewCols = await supabase
        .from("leave_requests")
        .select("start_date, end_date, is_half_day, reverted_at")
        .eq("employee_id", user!.id)
        .eq("type", "leave")
        .eq("leave_category", "casual_leave")
        .eq("status", "approved")
        .lte("start_date", monthEnd)
        .or(`end_date.gte.${monthStart},end_date.is.null`);
      if (withNewCols.error) {
        const { data } = await supabase
          .from("leave_requests")
          .select("start_date, end_date")
          .eq("employee_id", user!.id)
          .eq("type", "leave")
          .eq("leave_category", "casual_leave")
          .eq("status", "approved")
          .lte("start_date", monthEnd)
          .or(`end_date.gte.${monthStart},end_date.is.null`);
        rows = data ?? [];
      } else {
        rows = withNewCols.data ?? [];
      }
      if (!rows) return 0;
      let total = 0;
      rows.forEach((r: any) => {
        // Skip reverted rows entirely
        if (r.reverted_at) return;
        // A null end_date only counts if the start date itself is in this month
        if (!r.end_date) {
          const d = new Date(r.start_date + "T00:00:00");
          if (d.getFullYear() !== targetMonth.year || d.getMonth() !== targetMonth.month) return;
        }
        total += countDaysInMonth(r, targetMonth.year, targetMonth.month);
      });
      return total;
    },
    enabled: !!user,
    staleTime: 0,
    refetchOnMount: "always",
  });

  // Monthly quota is 2 full-days per month (= 4 half-days, or any mix).
  const MONTHLY_QUOTA = 2;
  const remainingDays = Math.max(0, MONTHLY_QUOTA - approvedCasualDays);
  const remainingHalfDays = Math.max(0, Math.round(remainingDays * 2));
  const casualDisabled = remainingDays <= 0;
  // If a half-day is requested and user still has >= 0.5 days remaining, allow it.
  const halfDayAllowed = remainingDays >= 0.5 && !casualDisabled;

  // Auto-switch away from casual if fully disabled
  const effectiveCategory = casualDisabled && category === "casual_leave" ? "on_duty" : category;

  const isPermission = category === "permission";
  const isWFH = effectiveCategory === "work_from_home";
  const isCompOff = effectiveCategory === "comp_off";
  const isOnDuty = effectiveCategory === "on_duty";
  const odHalf = isOnDuty && odMode === "half";
  const odTime = isOnDuty && odMode === "time";
  const casualHalf = effectiveCategory === "casual_leave" && isHalfDay;
  const singleDate = casualHalf || odHalf || odTime || isCompOff;
  const needsTime = isPermission || odTime;
  const overnight = odTime && endsNextDay(startTime, endTime, nextDay);

  // Validate that a YYYY-MM-DD string is a real calendar date.
  // JS's Date constructor silently rolls invalid days (e.g. "2026-06-31" → Jul 1),
  // so we compare each field after parsing to catch impossible dates.
  const isValidDate = (s: string) => {
    if (!s) return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return false;
    const [, y, mo, d] = m;
    const dt = new Date(`${s}T00:00:00`);
    return (
      dt.getFullYear() === Number(y) &&
      dt.getMonth() + 1 === Number(mo) &&
      dt.getDate() === Number(d)
    );
  };

  const submit = useMutation({
    mutationFn: async () => {
      const useHalfDay = casualHalf || odHalf;

      if (isOnDuty && !odMode) {
        toast.error("On Duty: choose Full day, Half day or a time range");
        throw new Error("missing time");
      }

      if (!isValidDate(startDate)) {
        toast.error("Please enter a valid date (that month may not have that day)");
        throw new Error("bad date");
      }
      if (isCompOff) {
        const today = new Date().toISOString().slice(0, 10);
        if (!compOffFor || !isValidDate(compOffFor)) { toast.error("Comp Off: choose the date you worked"); throw new Error("comp off date"); }
        if (compOffFor > today) { toast.error("Comp Off: the worked date can't be in the future"); throw new Error("comp off date"); }
        if (compOffFor === startDate) { toast.error("Comp Off: the day off must be a different day from the day worked"); throw new Error("comp off date"); }
        const { data: used } = await (supabase as any).from("leave_requests").select("id, status, reverted_at")
          .eq("employee_id", user!.id).eq("leave_category", "comp_off").eq("comp_off_for", compOffFor);
        if ((used ?? []).some((u: any) => u.status !== "rejected" && !u.reverted_at)) {
          toast.error("You've already taken a Comp Off for that worked day"); throw new Error("comp off used");
        }
      }
      if (!isPermission && !singleDate && endDate && !isValidDate(endDate)) {
        toast.error("Please enter a valid end date");
        throw new Error("bad date");
      }
      if (!isPermission && !singleDate && endDate && endDate < startDate) {
        toast.error("End date cannot be before start date");
        throw new Error("bad date");
      }

      // Casual leave quota is 2 days per month. A leave spanning a month
      // boundary (e.g. Aug 31 – Sep 1) must fit within EACH month's quota:
      // 1 day against August and 1 day against September.
      if (effectiveCategory === "casual_leave" && !useHalfDay) {
        const s = new Date(startDate + "T00:00:00");
        const e = new Date((endDate || startDate) + "T00:00:00");
        // Collect every (year, month) this request touches
        const months: Array<{ year: number; month: number }> = [];
        const cursor = new Date(s.getFullYear(), s.getMonth(), 1);
        while (cursor.getTime() <= e.getTime()) {
          months.push({ year: cursor.getFullYear(), month: cursor.getMonth() });
          cursor.setMonth(cursor.getMonth() + 1);
        }
        const { data: approvedRows } = await supabase
          .from("leave_requests")
          .select("start_date, end_date, is_half_day, reverted_at")
          .eq("employee_id", user!.id)
          .eq("type", "leave")
          .eq("leave_category", "casual_leave")
          .eq("status", "approved")
          .lte("start_date", (endDate || startDate))
          .or(`end_date.gte.${startDate},end_date.is.null`);
        const newReq = { start_date: startDate, end_date: endDate || startDate, is_half_day: false };
        for (const m of months) {
          const used = (approvedRows ?? [])
            .filter((r: any) => !r.reverted_at)
            .reduce((sum: number, r: any) => sum + countDaysInMonth(r, m.year, m.month), 0);
          const requested = countDaysInMonth(newReq, m.year, m.month);
          if (requested > 0 && used + requested > MONTHLY_QUOTA) {
            const label = new Date(m.year, m.month, 1).toLocaleString(undefined, { month: "long", year: "numeric" });
            toast.error(`Casual leave limit exceeded for ${label} (${used + requested}/${MONTHLY_QUOTA} days). Split the request or pick another category.`);
            throw new Error("quota exceeded");
          }
        }
      }

      // Permission-specific validation: time range required and start < end
      if (needsTime) {
        if (!startTime || !endTime) {
          toast.error(isPermission ? "Start time and end time are required for Permission" : "From and To time are required for On Duty");
          throw new Error("missing time");
        }
        // On Duty may run past midnight (8:00 PM → 1:00 AM); Permission stays within the day
        if ((startTime === endTime && !overnight) || (isPermission && startTime > endTime)) {
          toast.error("End time must be after start time");
          throw new Error("bad time range");
        }
      }

      const payload: any = {
        employee_id: user!.id,
        type: isPermission ? "permission" : "leave",
        reason,
        start_date: startDate,
        // Permission and half-day both collapse to a single date
        end_date: overnight ? nextDate(startDate) : isPermission || singleDate ? startDate : (endDate || startDate),
        leave_category: isPermission ? "permission" : effectiveCategory,
      };
      if (isCompOff) payload.comp_off_for = compOffFor;
      if (useHalfDay) {
        payload.is_half_day = true;
        payload.half_day_period = halfDayPeriod;
      }
      if (needsTime) {
        payload.start_time = startTime;
        payload.end_time = endTime;
      }

      const tryInsert = await supabase.from("leave_requests").insert([payload]);
      if (tryInsert.error) {
        // If the new columns are missing, retry without them so the request still goes through
        const msg = tryInsert.error.message ?? "";
        const missingCol = msg.includes("is_half_day") || msg.includes("half_day_period") || msg.includes("schema cache") || tryInsert.error.code === "42703";
        if (missingCol) {
          delete payload.is_half_day;
          delete payload.half_day_period;
          const retry = await supabase.from("leave_requests").insert([payload]);
          if (retry.error) throw retry.error;
          toast.message("Submitted without half-day flag — run fix_half_day_and_revert.sql to enable half-day support.");
          return;
        }
        throw tryInsert.error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-leave"] });
      queryClient.invalidateQueries({ queryKey: ["casual-leave-usage"] });
      toast.success(isPermission ? "Permission request submitted" : isWFH ? "WFH request submitted" : "Request submitted successfully");
      // Reset form
      setIsHalfDay(false);
      setOdMode("");
      setHalfDayPeriod("AM");
      setStartDate("");
      setEndDate("");
      setStartTime("");
      setEndTime("");
      setNextDay(false);
      setReason("");
      onClose();
    },
    onError: (e: any) => {
      if (e?.message === "missing time" || e?.message === "bad time range" || e?.message === "bad date") return;
      toast.error(e.message);
    },
  });

  const monthLabel = isFutureMonth
    ? new Date(targetMonth.year, targetMonth.month, 1).toLocaleString(undefined, { month: "long" })
    : "this month";

  const categories = [
    {
      value: "casual_leave",
      label: "Casual Leave",
      disabled: casualDisabled,
      hint: casualDisabled
        ? `Limit reached (${approvedCasualDays}/${MONTHLY_QUOTA} days in ${monthLabel})`
        : `${remainingDays} day${remainingDays !== 1 ? "s" : ""} remaining (or ${remainingHalfDays} half-day${remainingHalfDays !== 1 ? "s" : ""}) ${isFutureMonth ? `in ${monthLabel}` : "this month"}`,
    },
    { value: "on_duty", label: "On Duty", disabled: false, hint: "Choose Full day, Half day, or a From–To time (one is required)." },
    { value: "work_from_home", label: "Work From Home", disabled: false, hint: "Request to work remotely from home." },
    { value: "comp_off", label: "Comp Off", disabled: false, hint: "A day off in return for a day you worked (holiday / Sunday). Doesn't use your casual leave." },
    { value: "unauthorised_leave", label: "Unauthorised Leave", disabled: false },
    {
      value: "permission",
      label: "Permission",
      disabled: false,
      hint: "Short time-off during work hours — pick start and end time.",
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="absolute inset-0 bg-ink-primary/30" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 40 }}
            className="relative w-full md:max-w-[500px] rounded-t-modal md:rounded-modal bg-card p-5 sm:p-6 shadow-modal"
          >
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-heading text-xl font-bold text-ink-primary">
                {isPermission ? "New Permission Request" : isWFH ? "Work From Home Request" : "New Leave Request"}
              </h2>
              <button onClick={onClose} className="text-ink-muted"><X className="h-5 w-5" /></button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Leave Type</label>
                <Select value={effectiveCategory} onValueChange={setCategory}>
                  <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => (
                      <SelectItem key={c.value} value={c.value} disabled={c.disabled}>
                        {c.label}{c.disabled ? " (Limit reached)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {categories.find(c => c.value === effectiveCategory)?.hint && (
                  <p className="mt-1 text-xs text-ink-muted">{categories.find(c => c.value === effectiveCategory)?.hint}</p>
                )}
              </div>

              {/* Half-day toggle (only for Casual Leave) */}
              {effectiveCategory === "casual_leave" && (
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <label htmlFor="half-day-toggle" className="text-sm font-medium text-ink-primary cursor-pointer">
                        Half Day Leave
                      </label>
                      <p className="text-[11px] text-ink-muted mt-0.5">
                        2 half-days = 1 full leave. Max {Math.round(MONTHLY_QUOTA * 2)} half-days per month.
                      </p>
                    </div>
                    <button
                      id="half-day-toggle"
                      type="button"
                      disabled={!halfDayAllowed}
                      onClick={() => setIsHalfDay((v) => !v)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                        isHalfDay ? "bg-primary" : "bg-muted-foreground/30"
                      } ${!halfDayAllowed ? "opacity-50 cursor-not-allowed" : ""}`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          isHalfDay ? "translate-x-6" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                  {isHalfDay && (
                    <div className="mt-3">
                      <label className="mb-1.5 block text-xs font-medium text-ink-primary">Which half?</label>
                      <div className="flex gap-2">
                        {(["AM", "PM"] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setHalfDayPeriod(p)}
                            className={`flex-1 rounded-lg border py-1.5 text-sm font-medium transition-all ${
                              halfDayPeriod === p
                                ? "bg-primary text-white border-primary"
                                : "border-border text-ink-secondary hover:bg-muted"
                            }`}
                          >
                            {p === "AM" ? "First half (AM)" : "Second half (PM)"}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* On Duty duration (one is required) */}
              {isOnDuty && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-ink-primary">Duration *</label>
                    <div className="grid grid-cols-3 gap-2">
                      {([["full", "Full Day"], ["half", "Half Day"], ["time", "Time (From–To)"]] as const).map(([v, l]) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setOdMode(v)}
                          className={`rounded-lg border px-2 py-1.5 text-sm font-medium transition-all ${
                            odMode === v ? "bg-primary text-white border-primary" : "border-border text-ink-secondary hover:bg-muted"
                          }`}
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                    {!odMode && <p className="mt-1 text-[11px] text-destructive">Pick one to continue.</p>}
                  </div>
                  {odHalf && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-ink-primary">Which half?</label>
                      <div className="flex gap-2">
                        {(["AM", "PM"] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setHalfDayPeriod(p)}
                            className={`flex-1 rounded-lg border py-1.5 text-sm font-medium transition-all ${
                              halfDayPeriod === p ? "bg-primary text-white border-primary" : "border-border text-ink-secondary hover:bg-muted"
                            }`}
                          >
                            {p === "AM" ? "First half (AM)" : "Second half (PM)"}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {needsTime ? (
                <>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-primary">Date</label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-10" />
                    {startDate && !isValidDate(startDate) && (
                      <p className="mt-1 text-xs text-destructive">That month doesn't have this date.</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-ink-primary">Start Time</label>
                      <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-10" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-ink-primary">End Time</label>
                      <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="h-10" />
                    </div>
                  </div>
                  {odTime && (
                    <label className="-mt-1 flex items-center gap-2 text-sm text-ink-secondary">
                      <input type="checkbox" className="h-4 w-4 accent-primary"
                        checked={overnight} disabled={!!startTime && !!endTime && endTime < startTime}
                        onChange={(e) => setNextDay(e.target.checked)} />
                      End time is on the next day
                    </label>
                  )}
                  {startTime && endTime && (startTime < endTime || (!isPermission && (startTime !== endTime || overnight))) && (
                    <p className="text-[11px] text-ink-muted -mt-2">
                      You're requesting {isPermission ? "permission" : "on duty"} from {fmtTime(startTime)} to {fmtTime(endTime)}
                      {overnight ? " (next day)" : ""}
                      {startDate && isValidDate(startDate) && ` on ${format(new Date(startDate), "MMM d, yyyy")}`}
                      {" — "}<b>total {fmtMinutes(rangeMinutes(startTime, endTime, overnight))}</b>.
                    </p>
                  )}
                </>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-primary">
                      {singleDate ? "Date" : "Start Date"}
                    </label>
                    <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-10" />
                    {startDate && !isValidDate(startDate) && (
                      <p className="mt-1 text-xs text-destructive">That month doesn't have this date.</p>
                    )}
                  </div>
                  {!singleDate && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-ink-primary">End Date</label>
                      <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-10" />
                      {endDate && !isValidDate(endDate) && (
                        <p className="mt-1 text-xs text-destructive">That month doesn't have this date.</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {isCompOff && (
                <div className="rounded-lg border border-primary/30 bg-accent-light/40 p-3">
                  <label className="mb-1.5 block text-sm font-medium text-ink-primary">Comp Off for — the day you worked *</label>
                  <Input type="date" value={compOffFor} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setCompOffFor(e.target.value)} className="h-10" />
                  <p className="mt-1 text-[11px] text-ink-muted">The holiday / Sunday / extra day you worked. Each worked day can be used for one Comp Off.</p>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-sm font-medium text-ink-primary">Reason</label>
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Explain your reason..." />
              </div>
              <Button
                onClick={() => submit.mutate()}
                disabled={
                  submit.isPending ||
                  !startDate ||
                  !isValidDate(startDate) ||
                  (!!endDate && !isValidDate(endDate)) ||
                  !reason ||
                  (needsTime && (!startTime || !endTime)) ||
                  (isOnDuty && !odMode) ||
                  (isCompOff && !compOffFor)
                }
                className="w-full h-11"
              >
                {submit.isPending ? "Submitting..." : isPermission ? "Request Permission" : isWFH ? "Request WFH" : "Submit Request"}
              </Button>

            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
