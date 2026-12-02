/** Time ranges that may cross midnight (e.g. On Duty 8:00 PM → 1:00 AM next day). */
const toMin = (t?: string | null) => {
  if (!t) return null;
  const [h, m] = String(t).split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : null;
};

/** Minutes between start and end; if end is earlier than start it's the next day. */
export function rangeMinutes(start?: string | null, end?: string | null): number | null {
  const s = toMin(start), e = toMin(end);
  if (s == null || e == null || s === e) return null;
  return e > s ? e - s : e + 24 * 60 - s;
}
export const endsNextDay = (start?: string | null, end?: string | null) => {
  const s = toMin(start), e = toMin(end);
  return s != null && e != null && e < s;
};
/** "5h", "1h 30m", "45m" */
export function fmtMinutes(m: number | null | undefined) {
  if (m == null) return "";
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? (mm ? `${h}h ${mm}m` : `${h}h`) : `${mm}m`;
}
/** "8:00 PM – 1:00 AM (next day) · 5h" */
export function rangeLabel(start?: string | null, end?: string | null) {
  if (!start || !end) return "";
  const f = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
  };
  const mins = rangeMinutes(start, end);
  return `${f(String(start))} – ${f(String(end))}${endsNextDay(start, end) ? " (next day)" : ""}${mins ? ` · ${fmtMinutes(mins)}` : ""}`;
}
