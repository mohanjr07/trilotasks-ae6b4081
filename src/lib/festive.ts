// ─────────────────────────────────────────────────────────────────────────────
//  Christmas season (1 Dec – 6 Jan): Santa cap on the Trilo logos + falling snow.
//  Turns itself on and off by date; the snow can be switched off per device.
// ─────────────────────────────────────────────────────────────────────────────
/** today — or, for testing, the date saved under localStorage "taskflow-festive-date" (e.g. "2027-01-01") */
export const festiveToday = () => {
  try { const v = localStorage.getItem("taskflow-festive-date"); if (v) return new Date(v + "T12:00:00"); } catch { /* ignore */ }
  return new Date();
};
export const isFestive = (d = festiveToday()) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);

/** Christmas → New Year: 0 until 25 Dec, then grows a little every day (26 Dec ≈ 0.14 … 31 Dec ≈ 0.86), 1 from 1 Jan.
 *  Snow fades out as this grows, and fireworks / gold sparkles take over. */
export const newYearMix = (d = festiveToday()) => {
  if (d.getMonth() === 0) return 1;
  if (d.getMonth() !== 11 || d.getDate() <= 25) return 0;
  return (d.getDate() - 25) / 7;
};
/** the year that is coming (or has just started) */
export const newYear = (d = festiveToday()) => (d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear());

/** Santa cap on the logos: ON ALL THE TIME (not only in the season). Set to false to go back to the normal logos. */
export const SANTA_CAP_ALWAYS = true;
/** "logo-light-ui.png" → "logo-light-ui-xmas.png" (the logo with the Santa cap) */
export const festiveLogo = (file: string) => (SANTA_CAP_ALWAYS || isFestive() ? file.replace(/\.png$/, "-xmas.png") : file);

const KEY = "taskflow-snow-off";
export const snowOff = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
export const setSnowOff = (off: boolean) => { try { off ? localStorage.setItem(KEY, "1") : localStorage.removeItem(KEY); } catch { /* ignore */ } };

// ── Pongal week ────────────────────────────────────────────────────────────────
/** Thai Pongal day in January (Tamil Nadu panchang). 2027: Bhogi 14, Pongal 15, Mattu 16, Kaanum 17. */
const THAI_PONGAL: Record<number, number> = { 2027: 15, 2028: 15, 2029: 14, 2030: 14, 2031: 15 };
export const thaiPongalDay = (y: number) => THAI_PONGAL[y] ?? 14;
/** the Pongal week: 4 days before Thai Pongal → 2 days after Kaanum Pongal */
export const isPongalWeek = (d = festiveToday()) => {
  if (d.getMonth() !== 0) return false;
  const p = thaiPongalDay(d.getFullYear());
  return d.getDate() >= p - 4 && d.getDate() <= p + 3;
};
/** what to say today: countdown, then Bhogi / Pongal / Mattu / Kaanum */
export const pongalGreeting = (d = festiveToday()) => {
  const p = thaiPongalDay(d.getFullYear()), x = d.getDate() - p;
  if (x <= -2) return `🌾 ${-x} days to Pongal`;
  if (x === -1) return "🔥 Happy Bhogi!";
  if (x === 0) return "🍚 இனிய பொங்கல் நல்வாழ்த்துகள் · Happy Pongal!";
  if (x === 1) return "🐄 Happy Mattu Pongal!";
  if (x === 2) return "👨‍👩‍👧 Happy Kaanum Pongal!";
  return "🌾 Happy Pongal!";
};

