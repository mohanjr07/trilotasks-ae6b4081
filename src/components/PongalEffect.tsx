// Pongal week effect: marigold petals drifting down, a kolam border along the bottom, and a decorated
// Pongal pot boiling over (with sugarcane) in the corner. Original drawing; no clicks captured; stays
// still for people who prefer reduced motion; switched off with the same ❄ button as the snow.
import { useEffect, useRef, useState } from "react";
import { festiveToday, isPongalWeek, pongalGreeting, snowOff } from "@/lib/festive";

type Petal = { x: number; y: number; r: number; vy: number; vx: number; rot: number; vr: number; hue: string; phase: number };
type Bubble = { x: number; y: number; r: number; vy: number; life: number };
const PETAL_COLORS = ["#f59e0b", "#fb923c", "#facc15", "#f97316", "#ef4444", "#fde047"];

export function PongalEffect() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [off, setOff] = useState(snowOff());
  useEffect(() => {
    const h = () => setOff(snowOff());
    window.addEventListener("taskflow-snow", h);
    return () => window.removeEventListener("taskflow-snow", h);
  }, []);

  useEffect(() => {
    if (off || !isPongalWeek()) return;
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d"); if (!ctx) return;
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, raf = 0, petals: Petal[] = [];
    const bubbles: Bubble[] = [];
    const make = (y?: number): Petal => ({
      x: Math.random() * w, y: y ?? Math.random() * h, r: 3 + Math.random() * 4, vy: 0.4 + Math.random() * 0.7, vx: 0,
      rot: Math.random() * Math.PI * 2, vr: (Math.random() - 0.5) * 0.05, hue: PETAL_COLORS[Math.floor(Math.random() * PETAL_COLORS.length)], phase: Math.random() * 6.28,
    });
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + "px"; cv.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      petals = Array.from({ length: Math.min(70, Math.round((w * h) / 30000)) }, () => make());
    };
    const dark = () => document.documentElement.classList.contains("dark");

    // kolam: a dotted lattice with loops along the bottom edge
    const kolam = (isDark: boolean) => {
      const band = w < 768 ? 16 : 22, y0 = h - band, step = band;
      ctx.save();
      ctx.fillStyle = isDark ? "rgba(15,23,42,0.55)" : "rgba(255,247,237,0.9)";
      ctx.fillRect(0, y0, w, band);
      const ink = isDark ? "rgba(255,255,255,0.75)" : "rgba(190,24,93,0.6)";
      ctx.strokeStyle = ink; ctx.fillStyle = ink; ctx.lineWidth = 1.2;
      for (let x = step / 2; x < w; x += step) {
        const cy = y0 + band / 2;
        ctx.beginPath(); ctx.arc(x, cy, 1.4, 0, Math.PI * 2); ctx.fill();
        // loop around each dot, petals between dots
        ctx.beginPath(); ctx.ellipse(x, cy, step * 0.42, band * 0.34, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x + step * 0.42, cy); ctx.quadraticCurveTo(x + step / 2, cy - band * 0.45, x + step * 0.58, cy);
        ctx.quadraticCurveTo(x + step / 2, cy + band * 0.45, x + step * 0.42, cy); ctx.stroke();
      }
      ctx.restore();
    };

    // sugarcane stalk
    const cane = (x: number, base: number, height: number, lean: number) => {
      ctx.save(); ctx.translate(x, base); ctx.rotate(lean);
      const seg = height / 7;
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = i % 2 ? "#4d7c0f" : "#65a30d";
        ctx.fillRect(-3, -seg * (i + 1), 6, seg - 1.5);
        ctx.fillStyle = "#3f6212"; ctx.fillRect(-3.5, -seg * (i + 1) - 1.5, 7, 2);
      }
      ctx.strokeStyle = "#84cc16"; ctx.lineWidth = 2.2; ctx.lineCap = "round";
      for (const [dx, dy] of [[-14, -18], [12, -22], [-8, -26], [16, -10]]) {
        ctx.beginPath(); ctx.moveTo(0, -height); ctx.quadraticCurveTo(dx * 0.3, -height + dy, dx, -height + dy * 0.4); ctx.stroke();
      }
      ctx.restore();
    };

    // the Pongal pot boiling over
    const pot = (cx: number, base: number, s: number, t: number, isDark: boolean) => {
      // sugarcane behind
      cane(cx - 34 * s, base, 96 * s, -0.12); cane(cx + 34 * s, base, 92 * s, 0.12);
      ctx.save(); ctx.translate(cx, base); ctx.scale(s, s);
      // stones / fire glow under the pot
      const flick = 0.75 + 0.25 * Math.sin(t / 90) * Math.sin(t / 37);
      const glow = ctx.createRadialGradient(0, -4, 2, 0, -4, 26);
      glow.addColorStop(0, `rgba(251,146,60,${0.75 * flick})`); glow.addColorStop(1, "rgba(251,146,60,0)");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.ellipse(0, -4, 30, 12, 0, 0, Math.PI * 2); ctx.fill();
      for (let i = -1; i <= 1; i++) { ctx.fillStyle = "#57534e"; ctx.beginPath(); ctx.ellipse(i * 16, -3, 7, 4, 0, 0, Math.PI * 2); ctx.fill(); }
      // flames
      for (let i = -1; i <= 1; i++) {
        const fh = 10 + 5 * Math.sin(t / 70 + i * 2);
        ctx.fillStyle = "#f97316"; ctx.beginPath(); ctx.moveTo(i * 7 - 4, -6); ctx.quadraticCurveTo(i * 7, -6 - fh * 1.4, i * 7 + 4, -6); ctx.fill();
        ctx.fillStyle = "#fde047"; ctx.beginPath(); ctx.moveTo(i * 7 - 2, -6); ctx.quadraticCurveTo(i * 7, -6 - fh * 0.8, i * 7 + 2, -6); ctx.fill();
      }
      // pot body (terracotta)
      const body = ctx.createLinearGradient(-24, 0, 24, 0);
      body.addColorStop(0, "#9a3412"); body.addColorStop(0.45, "#ea580c"); body.addColorStop(1, "#7c2d12");
      ctx.fillStyle = body; ctx.beginPath(); ctx.ellipse(0, -30, 25, 22, 0, 0, Math.PI * 2); ctx.fill();
      // neck + rim
      ctx.fillStyle = "#9a3412"; ctx.fillRect(-13, -56, 26, 8);
      ctx.fillStyle = "#c2410c"; ctx.beginPath(); ctx.ellipse(0, -56, 16, 4.5, 0, 0, Math.PI * 2); ctx.fill();
      // white kolam stripes + red dots on the pot
      ctx.strokeStyle = "#fff7ed"; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(0, -30, 24, 6, 0, 0.1, Math.PI - 0.1); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, -36, 22, 5, 0, 0.15, Math.PI - 0.15); ctx.stroke();
      ctx.fillStyle = "#dc2626";
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.arc(i * 8, -24, 1.6, 0, Math.PI * 2); ctx.fill(); }
      // turmeric plant tied at the neck
      ctx.strokeStyle = "#16a34a"; ctx.lineWidth = 3; ctx.lineCap = "round";
      for (const a of [-0.9, -0.5, 0.5, 0.9]) { ctx.beginPath(); ctx.moveTo(0, -50); ctx.quadraticCurveTo(Math.sin(a) * 14, -64, Math.sin(a) * 26, -60 - Math.cos(a) * 8); ctx.stroke(); }
      ctx.fillStyle = "#facc15"; ctx.fillRect(-13, -51, 26, 3);
      // boiling over: foam on top + drips down the side
      const boil = Math.sin(t / 400) * 0.5 + 0.5;
      ctx.fillStyle = isDark ? "#ffffff" : "#fffbeb";
      for (let i = -3; i <= 3; i++) { ctx.beginPath(); ctx.arc(i * 4.5, -60 - Math.abs(Math.sin(t / 160 + i)) * 4 * boil, 5 + (i % 2 ? 1 : 0), 0, Math.PI * 2); ctx.fill(); }
      ctx.beginPath(); ctx.moveTo(-15, -58); ctx.quadraticCurveTo(-19, -50 + boil * 4, -17, -44 + boil * 10); ctx.quadraticCurveTo(-14, -48, -12, -56); ctx.fill();
      ctx.beginPath(); ctx.moveTo(13, -58); ctx.quadraticCurveTo(18, -52, 16, -46 + boil * 6); ctx.quadraticCurveTo(13, -50, 11, -56); ctx.fill();
      ctx.restore();
      // steam + bubbles rising from the pot
      if (!still && Math.random() < 0.25) bubbles.push({ x: cx + (Math.random() - 0.5) * 22 * s, y: base - 64 * s, r: (2 + Math.random() * 3) * s, vy: 0.4 + Math.random() * 0.6, life: 1 });
      for (let i = bubbles.length - 1; i >= 0; i--) {
        const b = bubbles[i]; b.y -= b.vy; b.x += Math.sin((b.y + t / 10) / 12) * 0.3; b.r *= 1.008; b.life -= 0.012;
        if (b.life <= 0) { bubbles.splice(i, 1); continue; }
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${isDark ? "255,255,255" : "148,163,184"},${b.life * 0.35})`; ctx.fill();
      }
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const isDark = dark();
      // soft warm sun glow, top right
      const sun = ctx.createRadialGradient(w - 80, 60, 10, w - 80, 60, 220);
      sun.addColorStop(0, isDark ? "rgba(251,191,36,0.10)" : "rgba(251,191,36,0.14)"); sun.addColorStop(1, "rgba(251,191,36,0)");
      ctx.fillStyle = sun; ctx.fillRect(w - 320, 0, 320, 300);
      // marigold petals
      for (const p of petals) {
        if (!still) {
          p.y += p.vy; p.x += Math.sin(t / 1300 + p.phase) * 0.5; p.rot += p.vr;
          if (p.y > h + 10) Object.assign(p, make(-10));
        }
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.fillStyle = p.hue; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      kolam(isDark);
      const s = w < 768 ? 0.8 : 1.1;
      pot(w - (w < 768 ? 70 : 120), h - (w < 768 ? 16 : 22), s, t, isDark);
    };
    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden && !still) raf = requestAnimationFrame(loop); };
    resize();
    if (still) draw(0); else raf = requestAnimationFrame(loop);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", vis); };
  }, [off]);

  if (off || !isPongalWeek()) return null;
  return (
    <>
      <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[45]" />
      <PongalBanner />
    </>
  );
}

function PongalBanner() {
  const d = festiveToday();
  const key = "taskflow-pongal-banner-" + d.toISOString().slice(0, 10);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  if (hidden) return null;
  return (
    <div className="fixed left-1/2 top-20 z-[46] flex -translate-x-1/2 items-center gap-2 rounded-full border border-orange-300/60 bg-gradient-to-r from-amber-50 via-orange-50 to-amber-50 px-4 py-1.5 text-sm font-semibold text-orange-700 shadow-lg dark:border-orange-400/30 dark:from-orange-950/80 dark:via-slate-900/90 dark:to-orange-950/80 dark:text-orange-300 md:top-[76px]">
      <span>{pongalGreeting(d)}</span>
      <button type="button" aria-label="Close" className="rounded-full px-1 text-orange-600/70 hover:text-orange-700 dark:text-orange-300/70"
        onClick={() => { setHidden(true); try { localStorage.setItem(key, "1"); } catch { /* ignore */ } }}>×</button>
    </div>
  );
}
