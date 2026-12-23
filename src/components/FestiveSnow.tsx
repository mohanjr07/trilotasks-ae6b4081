// Christmas snow (season only, 1 Dec – 6 Jan):
//  • snow falls, stars twinkle, and the snow piles up along the bottom of the screen
//  • grab snow from the pile with the mouse (or a finger), it becomes a snowball — fling it and let go
// Never blocks normal clicks (the canvas ignores the mouse; we only take a press that lands on the snow
// pile and not on a button/link/field), pauses when the tab is hidden, and stays still for people who
// prefer reduced motion.
import { useEffect, useRef, useState } from "react";
import { Shovel, Snowflake } from "lucide-react";
import { toast } from "sonner";
import { isFestive, setSnowOff, snowOff } from "@/lib/festive";

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; star: boolean; tw: number };
type Ball = { x: number; y: number; vx: number; vy: number; r: number; held: boolean; snow?: number; lastX?: number; trail: Array<{ x: number; y: number; t: number }> };
type Cleaner = { x: number; carried: number; cleared: number; speed: number };
type Bit = { x: number; y: number; vx: number; vy: number; r: number; life: number };

/** how much snow: ~150 flakes on a full-HD screen (medium). Lower areaPerFlake = more snow. */
const SNOW = { areaPerFlake: 13000, max: 160, pileSpeed: 3 };   // pileSpeed: how fast snow builds up at the bottom
const COL = 4;                                    // pile column width (px)
const INTERACTIVE = "button, a, input, textarea, select, label, [role=button], [role=link], [role=tab], [role=menuitem], [contenteditable=true], [data-radix-popper-content-wrapper]";
const HINT_KEY = "taskflow-snowball-hint";

export function FestiveSnow() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [off, setOff] = useState(snowOff());
  useEffect(() => {
    const h = () => setOff(snowOff());
    window.addEventListener("taskflow-snow", h);
    return () => window.removeEventListener("taskflow-snow", h);
  }, []);

  useEffect(() => {
    if (off || !isFestive()) return;
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext("2d"); if (!ctx) return;
    const still = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, raf = 0, flakes: Flake[] = [], pile = new Float32Array(0), maxPile = 30;
    let ball: Ball | null = null; const flying: Ball[] = []; let bits: Bit[] = [];
    let cleaner: Cleaner | null = null;
    // the snow cleaner: runs left → right pushing the snow with his shovel, and leaves the screen with it
    const startCleaner = () => { if (!cleaner) cleaner = { x: -60, carried: 0, cleared: -1, speed: Math.max(4, w / 230) }; if (still) { pile.fill(0); draw(0); } };
    const drawCleaner = (c: Cleaner, isDark: boolean) => {
      const S = w < 768 ? 1.1 : 1.45, gy = h, x = c.x;
      const step = Math.sin(c.x / 9);
      // snow pushed ahead of the shovel
      const heap = Math.min(46, 4 + Math.sqrt(c.carried) * 0.9);
      const hx = x + 30 * S + heap * 0.7;
      ctx.beginPath(); ctx.ellipse(hx, gy, heap * 1.15, heap, 0, Math.PI, 0); ctx.closePath();
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.97)" : "#ffffff"; ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.6)" : "rgba(148,163,184,0.8)"; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.save(); ctx.translate(x, gy); ctx.scale(S, S); ctx.lineCap = "round"; ctx.lineJoin = "round";
      // legs (running)
      ctx.strokeStyle = "#1e3a8a"; ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(step * 7, -9); ctx.lineTo(step * 9, -1); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(-step * 7, -9); ctx.lineTo(-step * 9, -1); ctx.stroke();
      // boots
      ctx.fillStyle = "#111827";
      ctx.fillRect(step * 9 - 2, -3, 6, 3); ctx.fillRect(-step * 9 - 2, -3, 6, 3);
      // body (red jacket, leaning forward)
      ctx.fillStyle = "#dc2626";
      ctx.beginPath(); ctx.moveTo(-6, -17); ctx.lineTo(6, -17); ctx.lineTo(9, -34); ctx.lineTo(-3, -36); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#ffffff"; ctx.fillRect(-6, -19, 12, 3);                       // fur trim
      // shovel: handle + blade on the ground
      ctx.strokeStyle = "#92400e"; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(5, -30); ctx.lineTo(24, -6); ctx.stroke();
      ctx.fillStyle = "#94a3b8"; ctx.beginPath(); ctx.moveTo(22, -12); ctx.lineTo(30, -10); ctx.lineTo(30, 0); ctx.lineTo(21, 0); ctx.closePath(); ctx.fill();
      // arms holding the handle
      ctx.strokeStyle = "#b91c1c"; ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.moveTo(5, -31); ctx.lineTo(12, -22); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(3, -32); ctx.lineTo(17, -15); ctx.stroke();
      // head + Santa hat
      ctx.fillStyle = "#f1c27d"; ctx.beginPath(); ctx.arc(5, -41, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#dc2626"; ctx.beginPath(); ctx.moveTo(-1, -44); ctx.lineTo(10, -45); ctx.lineTo(-5, -55); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#ffffff"; ctx.fillRect(-1.5, -46, 12.5, 3);
      ctx.beginPath(); ctx.arc(-5, -55, 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    };
    let hinted = false; try { hinted = localStorage.getItem(HINT_KEY) === "1"; } catch { /* ignore */ }

    const make = (y?: number): Flake => {
      const star = Math.random() < 0.2;
      return { x: Math.random() * w, y: y ?? Math.random() * h, r: star ? 0.6 + Math.random() * 0.9 : 1.2 + Math.random() * 2.3,
        vy: star ? 0 : 0.3 + Math.random() * 0.7, sway: 0.3 + Math.random() * 0.8, phase: Math.random() * Math.PI * 2, star, tw: 0.5 + Math.random() * 1.5 };
    };
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const old = pile, oldW = w;
      w = window.innerWidth; h = window.innerHeight;
      cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + "px"; cv.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      maxPile = w < 768 ? 18 : 30;                                   // keep it low on phones (bottom bar)
      pile = new Float32Array(Math.ceil(w / COL) + 1);
      if (old.length && oldW) for (let i = 0; i < pile.length; i++) pile[i] = Math.min(maxPile, old[Math.min(old.length - 1, Math.floor((i * COL / w) * oldW / COL))] || 0);
      else {                                                         // start with a gentle snowy ground
        const p1 = Math.random() * 6, p2 = Math.random() * 6;
        for (let i = 0; i < pile.length; i++) pile[i] = maxPile * (0.32 + 0.12 * Math.sin(i / 23 + p1) + 0.08 * Math.sin(i / 7.3 + p2));
      }
      const n = Math.min(SNOW.max, Math.round((w * h) / SNOW.areaPerFlake));   // medium snowfall
      flakes = Array.from({ length: n }, () => make());
    };
    const colAt = (x: number) => Math.max(0, Math.min(pile.length - 1, Math.round(x / COL)));
    const pileAt = (x: number) => pile[colAt(x)] || 0;
    const addSnow = (x: number, amount: number, spread = 3) => {
      const c = colAt(x);
      for (let d = -spread; d <= spread; d++) {
        const i = c + d; if (i < 0 || i >= pile.length) continue;
        pile[i] = Math.min(maxPile, pile[i] + amount * (1 - Math.abs(d) / (spread + 1)));
      }
    };
    const smooth = () => {                                          // snow slides into gaps a little
      for (let i = 1; i < pile.length - 1; i++) {
        const avg = (pile[i - 1] + pile[i + 1]) / 2;
        if (pile[i] - avg > 2) pile[i] -= (pile[i] - avg) * 0.08;
      }
    };
    const splat = (x: number, y: number, r: number, vx = 0, vy = 0) => {
      for (let i = 0; i < 14 + r; i++) {
        const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 3.5;
        bits.push({ x, y, vx: Math.cos(a) * s + vx * 0.2, vy: Math.sin(a) * s - 1.5 + vy * 0.1, r: 0.8 + Math.random() * 1.8, life: 1 });
      }
    };
    const dark = () => document.documentElement.classList.contains("dark");

    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const isDark = dark();
      const col = isDark ? "255,255,255" : "148,163,184";
      // falling snow + stars
      for (const f of flakes) {
        if (!still && !f.star) {
          f.y += f.vy; f.x += Math.sin(t / 1600 + f.phase) * f.sway * 0.35;
          if (f.x < -5) f.x = w + 5; else if (f.x > w + 5) f.x = -5;
          if (f.y >= h - pileAt(f.x)) { addSnow(f.x, f.r * SNOW.pileSpeed); Object.assign(f, make(-5)); }
        }
        const a = f.star ? (still ? 0.5 : 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t / (600 * f.tw) + f.phase))) : 0.6;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${col},${a})`; ctx.fill();
      }
      if (!still) smooth();
      // the snow pile
      ctx.beginPath(); ctx.moveTo(0, h);
      for (let i = 0; i < pile.length; i++) ctx.lineTo(i * COL, h - pile[i]);
      ctx.lineTo(w, h); ctx.closePath();
      const g = ctx.createLinearGradient(0, h - maxPile, 0, h);
      if (isDark) { g.addColorStop(0, "rgba(255,255,255,0.95)"); g.addColorStop(1, "rgba(203,213,225,0.9)"); }
      else { g.addColorStop(0, "rgba(255,255,255,0.98)"); g.addColorStop(1, "rgba(226,232,240,0.95)"); }
      ctx.fillStyle = g; ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < pile.length; i++) i ? ctx.lineTo(i * COL, h - pile[i]) : ctx.moveTo(0, h - pile[0]);
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.6)" : "rgba(148,163,184,0.7)"; ctx.lineWidth = 1.2; ctx.stroke();
      // the snow cleaner at work
      if (cleaner && !still) {
        const c = cleaner;
        c.x += c.speed;
        const front = colAt(c.x + 34);
        for (let i = Math.max(0, c.cleared + 1); i <= front && i < pile.length; i++) { c.carried += pile[i]; pile[i] = 0; }
        for (let i = 0; i <= Math.min(front, pile.length - 1); i++) pile[i] = 0;   // keep it clean behind him
        c.cleared = Math.max(c.cleared, front);
        drawCleaner(c, isDark);
        if (c.x > w + 140) cleaner = null;                                         // gone, and the snow with him
      }
      // snowballs
      const drawBall = (b: Ball) => {
        const rg = ctx.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.2, b.x, b.y, b.r);
        rg.addColorStop(0, "#ffffff"); rg.addColorStop(1, isDark ? "#cbd5e1" : "#dbe3ee");
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fillStyle = rg; ctx.fill();
        ctx.strokeStyle = "rgba(100,116,139,0.45)"; ctx.lineWidth = 1; ctx.stroke();
      };
      for (let i = flying.length - 1; i >= 0; i--) {
        const b = flying[i];
        b.vy += 0.38; b.vx *= 0.995; b.x += b.vx; b.y += b.vy;
        let hit = false;
        if (b.x < b.r) { b.x = b.r; hit = Math.abs(b.vx) > 3; b.vx = -b.vx * 0.5; }
        if (b.x > w - b.r) { b.x = w - b.r; hit = Math.abs(b.vx) > 3; b.vx = -b.vx * 0.5; }
        if (b.y < b.r && b.vy < 0) { b.y = b.r; hit = true; }
        if (b.y + b.r >= h - pileAt(b.x)) { hit = true; addSnow(b.x, b.r * 0.9, 4); }
        if (hit) { splat(b.x, b.y, b.r, b.vx, b.vy); flying.splice(i, 1); } else drawBall(b);
      }
      if (ball) drawBall(ball);
      // splat bits
      bits = bits.filter((p) => p.life > 0);
      for (const p of bits) {
        p.vy += 0.25; p.x += p.vx; p.y += p.vy; p.life -= 0.025;
        if (p.y >= h - pileAt(p.x)) { addSnow(p.x, p.r * 0.3, 1); p.life = 0; continue; }
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fillStyle = `rgba(${isDark ? "255,255,255" : "203,213,225"},${Math.max(0, p.life)})`; ctx.fill();
      }
      // first time there's a real pile: tell people they can throw it
      if (!hinted && t > 4000) {
        hinted = true; try { localStorage.setItem(HINT_KEY, "1"); } catch { /* ignore */ }
        toast("❄️ Snow is piling up at the bottom", { description: "Grab some with your mouse, fling it and let go to throw a snowball." });
      }
    };

    // ── grab & throw ──
    const onPile = (x: number, y: number) => pileAt(x) > 5 && y >= h - pileAt(x) - 8;
    /** roll the ball along the bottom to x: it picks up ALL the snow it passes over and grows */
    const roll = (b: Ball, x: number) => {
      const from = Math.min(b.lastX ?? x, x) - b.r * 0.8, to = Math.max(b.lastX ?? x, x) + b.r * 0.8;
      for (let i = colAt(from); i <= colAt(to); i++) { b.snow = (b.snow ?? 0) + pile[i]; pile[i] = 0; }
      b.r = Math.min(70, 6 + Math.sqrt(b.snow ?? 0) * 0.8);
      b.x = Math.max(b.r, Math.min(w - b.r, x)); b.y = h - b.r; b.lastX = x;     // keep the whole ball on screen
    };
    const free = (el: EventTarget | null) => !(el instanceof Element && el.closest(INTERACTIVE));
    const down = (e: PointerEvent) => {
      if (still || e.button > 0 || !onPile(e.clientX, e.clientY) || !free(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      ball = { x: e.clientX, y: e.clientY - 6, vx: 0, vy: 0, r: 6, held: true, snow: 0, lastX: e.clientX, trail: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
      roll(ball, e.clientX);
      document.documentElement.style.cursor = "grabbing";
      document.documentElement.style.userSelect = "none";
    };
    const move = (e: PointerEvent) => {
      if (ball) {
        e.preventDefault();
        if (e.clientY >= h - maxPile - 70) roll(ball, e.clientX);      // low down: roll it along the ground
        else { ball.x = e.clientX; ball.y = e.clientY - 6; ball.lastX = e.clientX; }
        const now = performance.now();
        ball.trail.push({ x: e.clientX, y: e.clientY, t: now });
        ball.trail = ball.trail.filter((p) => now - p.t < 90);
        return;
      }
      const over = onPile(e.clientX, e.clientY) && free(e.target);
      document.documentElement.style.cursor = over ? "grab" : "";
    };
    const up = (e: PointerEvent) => {
      if (!ball) return;
      e.preventDefault(); e.stopPropagation();
      const tr = ball.trail, a = tr[0], z = tr[tr.length - 1];
      const dt = Math.max(16, (z?.t ?? 0) - (a?.t ?? 0));
      ball.vx = a && z ? ((z.x - a.x) / dt) * 16 : 0;
      ball.vy = a && z ? ((z.y - a.y) / dt) * 16 : 0;
      const sp = Math.hypot(ball.vx, ball.vy), maxSp = 38;
      if (sp > maxSp) { ball.vx *= maxSp / sp; ball.vy *= maxSp / sp; }
      ball.held = false; flying.push(ball); ball = null;
      swallow = true; setTimeout(() => { swallow = false; }, 0);
      document.documentElement.style.cursor = ""; document.documentElement.style.userSelect = "";
    };
    // a click that only grabbed snow must not also click the page
    let swallow = false;
    const swallowClick = (e: MouseEvent) => { if (swallow || ball) { e.preventDefault(); e.stopPropagation(); } };

    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden && !still) raf = requestAnimationFrame(loop); };
    resize();
    if (still) draw(0); else raf = requestAnimationFrame(loop);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("click", swallowClick, true);
    window.addEventListener("taskflow-snow-clean", startCleaner);
    return () => {
      window.removeEventListener("taskflow-snow-clean", startCleaner);
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("click", swallowClick, true);
      document.documentElement.style.cursor = ""; document.documentElement.style.userSelect = "";
    };
  }, [off]);

  if (off || !isFestive()) return null;
  return (
    <>
      <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[60]" style={{ touchAction: "none" }} />
      {/* clean the snow: the snow cleaner runs across and takes the snow away */}
      <button type="button" onClick={() => window.dispatchEvent(new Event("taskflow-snow-clean"))}
        title="Clean the snow" aria-label="Clean the snow"
        className="fixed right-4 bottom-28 md:right-6 md:bottom-12 z-[61] flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-sky-600 shadow-lg transition-transform hover:scale-105 active:scale-95 dark:text-sky-300">
        <Shovel className="h-6 w-6" />
      </button>
    </>
  );
}

/** header button: snow on / off (saved on this device) — only shown in the season */
export function SnowToggle({ className = "" }: { className?: string }) {
  const [off, setOff] = useState(snowOff());
  if (!isFestive()) return null;
  return (
    <button type="button" title={off ? "Turn the snow on" : "Turn the snow off"} aria-label="Snow on or off"
      onClick={() => { setSnowOff(!off); setOff(!off); window.dispatchEvent(new Event("taskflow-snow")); }}
      className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-muted ${off ? "text-ink-muted" : "text-sky-500"} ${className}`}>
      <Snowflake className="h-5 w-5" />
    </button>
  );
}
