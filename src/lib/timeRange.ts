/** Time ranges that may cross midnight (e.g. On Duty 8:00 PM → 1:00 AM next day). */
const toMin = (t?: string | null) => {
  if (!t) return null;
  const [h, m] = String(t).split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};

/** Minutes between start and end. The end is the next day when it is earlier than the start,
 *  or when `nextDay` is set (e.g. On Duty 5:22 AM → 2:15 PM the next day). */
export function rangeMinutes(start?: string | null, end?: string | null, nextDay = false): number | null {
  const s = toMin(start), e = toMin(end);
  if (s == null || e == null || (s === e && !nextDay)) return null;
  return e > s && !nextDay ? e - s : e + 24 * 60 - s;
}
export const endsNextDay = (start?: string | null, end?: string | null, nextDay = false) => {
  const s = toMin(start), e = toMin(end);
  return s != null && e != null && (nextDay || e < s);
};
/** a saved leave: its end date is after its start date */
export const savedNextDay = (r: { start_date?: string | null; end_date?: string | null }) =>
  !!r.start_date && !!r.end_date && r.end_date > r.start_date;
/** "2026-12-10" → "2026-12-11" */
export function nextDate(d: string): string {
  const x = new Date(d + "T00:00:00");
  x.setDate(x.getDate() + 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
/** "5h", "1h 30m", "45m" */
export function fmtMinutes(m: number | null | undefined) {
  if (m == null) return "";
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? (mm ? `${h}h ${mm}m` : `${h}h`) : `${mm}m`;
}
/** "8:00 PM – 1:00 AM (next day) · 5h" */
export function rangeLabel(start?: string | null, end?: string | null, nextDay = false) {
  if (!start || !end) return "";
  const f = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
  };
  const mins = rangeMinutes(start, end, nextDay);
  return `${f(String(start))} – ${f(String(end))}${endsNextDay(start, end, nextDay) ? " (next day)" : ""}${mins ? ` · ${fmtMinutes(mins)}` : ""}`;
}
