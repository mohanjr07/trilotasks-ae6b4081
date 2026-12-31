// Christmas snow (season only, 1 Dec – 6 Jan):
//  • snow falls, stars twinkle, and the snow piles up along the bottom of the screen
//  • grab snow from the pile with the mouse (or a finger), it becomes a snowball — fling it and let go
// Never blocks normal clicks (the canvas ignores the mouse; we only take a press that lands on the snow
// pile and not on a button/link/field), pauses when the tab is hidden, and stays still for people who
// prefer reduced motion.
import { useEffect, useRef, useState } from "react";
import { Shovel, Snowflake } from "lucide-react";
import { toast } from "sonner";
import { festiveToday, isFestive, isPongalWeek, newYear, newYearMix, setSnowOff, snowOff } from "@/lib/festive";

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; star: boolean; tw: number; gold?: boolean };
type Rocket = { x: number; y: number; vy: number; ty: number; hue: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; decay: number; hue: number; r: number };
type Ball = { x: number; y: number; vx: number; vy: number; r: number; held: boolean; snow?: number; lastX?: number; trail: Array<{ x: number; y: number; t: number }> };
/** a snowman being built: up to 3 balls stacked at x (bottom first) */
type Stack = { x: number; balls: number[] };
type Cleaner = { x: number; carried: number; cleared: number; speed: number };
type Bit = { x: number; y: number; vx: number; vy: number; r: number; life: number };

/** how much snow: ~150 flakes on a full-HD screen (medium). Lower areaPerFlake = more snow. */
const SNOW = { areaPerFlake: 13000, max: 160, pileSpeed: 3 };   // pileSpeed: how fast snow builds up at the bottom
const COL = 4;                                    // pile column width (px)
const INTERACTIVE = "button, a, input, textarea, select, label, [role=button], [role=link], [role=tab], [role=menuitem], [contenteditable=true], [data-radix-popper-content-wrapper]";
const HINT_KEY = "taskflow-snowman-hint";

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
    const stacks: Stack[] = [];
    /** centre heights of each ball in a stack */
    const ballYs = (st: Stack) => { const ys: number[] = []; let top = h; st.balls.forEach((r, i) => { const y = i === 0 ? h - r : top - r * 0.72; ys.push(y); top = y - r; }); return ys; };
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
    const mix = newYearMix();
    let hinted = false; try { hinted = localStorage.getItem(HINT_KEY) === "1"; } catch { /* ignore */ }

    const make = (y?: number): Flake => {
      const star = Math.random() < 0.2 + 0.25 * mix;               // more stars, fewer flakes towards New Year
      return { gold: star && Math.random() < mix, x: Math.random() * w, y: y ?? Math.random() * h, r: star ? 0.6 + Math.random() * 0.9 : 1.2 + Math.random() * 2.3,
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
      const n = Math.min(SNOW.max, Math.round(((w * h) / SNOW.areaPerFlake) * (1 - 0.7 * mix)));   // medium snowfall, fading towards New Year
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
    // ── New Year fireworks (more of them every day after Christmas) ──
    const rockets: Rocket[] = []; let sparks: Spark[] = [];
    const fireworks = (isDark: boolean) => {
      if (still || mix <= 0) return;
      if (Math.random() < mix * 0.024 && rockets.length < 5)
        rockets.push({ x: w * (0.12 + Math.random() * 0.76), y: h, vy: -(7 + Math.random() * 3.5) * Math.sqrt(h / 900), ty: h * (0.1 + Math.random() * 0.35), hue: Math.floor(Math.random() * 360) });
      ctx.save();
      if (isDark) ctx.globalCompositeOperation = "lighter";
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.y += r.vy; r.vy += 0.06;
        ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x, r.y - r.vy * 3);
        ctx.strokeStyle = `hsla(${r.hue},90%,${isDark ? 75 : 50}%,0.9)`; ctx.lineWidth = 2; ctx.stroke();
        if (r.y <= r.ty || r.vy >= -0.8) {
          const n = 60 + Math.floor(Math.random() * 30), big = 2.2 + Math.random() * 2.2;
          for (let k = 0; k < n; k++) {
            const a = (k / n) * Math.PI * 2 + Math.random() * 0.2, sp = big * (0.6 + Math.random() * 0.6);
            sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, decay: 0.011 + Math.random() * 0.01, hue: (r.hue + (Math.random() < 0.25 ? 40 : 0)) % 360, r: 1.6 + Math.random() * 1.6 });
          }
          rockets.splice(i, 1);
        }
      }
      if (sparks.length > 700) sparks = sparks.slice(-700);
      sparks = sparks.filter((p) => p.life > 0);
      for (const p of sparks) {
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.035; p.x += p.vx; p.y += p.vy; p.life -= p.decay;
        if (isDark) {                                                   // soft glow around each spark
          ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${p.hue},95%,60%,${Math.max(0, p.life) * 0.12})`; ctx.fill();
        }
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `hsla(${p.hue},95%,${isDark ? 68 : 48}%,${Math.max(0, p.life)})`; ctx.fill();
      }
      ctx.restore();
    };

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
        ctx.beginPath(); ctx.arc(f.x, f.y, f.gold ? f.r + 0.4 : f.r, 0, Math.PI * 2);
        ctx.fillStyle = f.gold ? `rgba(251,191,36,${Math.min(1, a + 0.2)})` : `rgba(${col},${a})`; ctx.fill();
      }
      fireworks(isDark);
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
        for (let k = stacks.length - 1; k >= 0; k--) if (stacks[k].x < c.x + 40) { c.carried += stacks[k].balls.reduce((t, r) => t + r * r * 0.3, 0); stacks.splice(k, 1); }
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
        for (let k = stacks.length - 1; k >= 0 && !hit; k--) {
          const st = stacks[k], ys = ballYs(st), top = st.balls.length - 1;
          if (Math.hypot(b.x - st.x, b.y - ys[top]) < b.r + st.balls[top]) {
            hit = true; splat(st.x, ys[top], st.balls[top], b.vx, b.vy); st.balls.pop(); if (!st.balls.length) stacks.splice(k, 1);
          }
        }
        if (hit) { splat(b.x, b.y, b.r, b.vx, b.vy); flying.splice(i, 1); } else drawBall(b);
      }
      // snowmen
      for (const st of stacks) {
        const ys = ballYs(st);
        st.balls.forEach((r, i) => drawBall({ x: st.x, y: ys[i], r } as Ball));
        if (st.balls.length >= 2) {                                   // arms + buttons on the middle ball
          const mi = st.balls.length === 3 ? 1 : 0, mr = st.balls[mi], my = ys[mi];
          ctx.strokeStyle = "#78350f"; ctx.lineWidth = Math.max(2, mr * 0.08); ctx.lineCap = "round";
          for (const sgn of [-1, 1]) {
            ctx.beginPath(); ctx.moveTo(st.x + sgn * mr * 0.8, my - mr * 0.1); ctx.lineTo(st.x + sgn * mr * 1.7, my - mr * 0.7);
            ctx.moveTo(st.x + sgn * mr * 1.45, my - mr * 0.55); ctx.lineTo(st.x + sgn * mr * 1.6, my - mr * 0.95); ctx.stroke();
          }
          ctx.fillStyle = "#1f2937";
          for (let k = -1; k <= 1; k++) { ctx.beginPath(); ctx.arc(st.x, my + k * mr * 0.38, Math.max(1.5, mr * 0.08), 0, Math.PI * 2); ctx.fill(); }
        }
        if (st.balls.length === 3) {                                   // face, scarf and hat: it's a snowman!
          const r = st.balls[2], y = ys[2], x = st.x;
          ctx.fillStyle = "#111827";
          for (const sgn of [-1, 1]) { ctx.beginPath(); ctx.arc(x + sgn * r * 0.33, y - r * 0.22, Math.max(1.6, r * 0.11), 0, Math.PI * 2); ctx.fill(); }
          for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.arc(x + k * r * 0.17, y + r * 0.38 + Math.abs(k) * -r * 0.06, Math.max(1, r * 0.06), 0, Math.PI * 2); ctx.fill(); }
          ctx.fillStyle = "#f97316"; ctx.beginPath(); ctx.moveTo(x, y - r * 0.05); ctx.lineTo(x + r * 0.95, y + r * 0.08); ctx.lineTo(x, y + r * 0.18); ctx.closePath(); ctx.fill();
          ctx.fillStyle = "#dc2626"; ctx.fillRect(x - r * 0.95, y + r * 0.78, r * 1.9, r * 0.28);       // scarf
          ctx.fillRect(x + r * 0.35, y + r * 0.9, r * 0.3, r * 0.75);
          ctx.fillStyle = "#111827"; ctx.fillRect(x - r * 0.95, y - r * 0.95, r * 1.9, r * 0.16);         // hat brim
          ctx.fillRect(x - r * 0.6, y - r * 1.75, r * 1.2, r * 0.85);
          ctx.fillStyle = "#dc2626"; ctx.fillRect(x - r * 0.6, y - r * 1.1, r * 1.2, r * 0.14);
        }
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
        toast("❄️ Snow is piling up at the bottom", { description: "Drag along the bottom to roll a snowball. Fling it to throw — or let go gently to put it down, and stack 3 balls to build a snowman! ⛄ You can pick any ball up again and move it." });
      }
    };

    // ── grab & throw ──
    const onPile = (x: number, y: number) => pileAt(x) > 2 && y >= h - pileAt(x) - 10;
    /** roll the ball along the bottom to x: it picks up ALL the snow it passes over and grows */
    const roll = (b: Ball, x: number) => {
      const from = Math.min(b.lastX ?? x, x) - b.r * 0.8, to = Math.max(b.lastX ?? x, x) + b.r * 0.8;
      for (let i = colAt(from); i <= colAt(to); i++) { b.snow = (b.snow ?? 0) + pile[i]; pile[i] = 0; }
      b.r = Math.min(70, 6 + Math.sqrt(b.snow ?? 0) * 0.8);
      b.x = Math.max(b.r, Math.min(w - b.r, x)); b.y = h - b.r; b.lastX = x;     // keep the whole ball on screen
    };
    // not on buttons/links/fields, and not while a pop-up window is open
    const free = (el: EventTarget | null) => !(el instanceof Element && el.closest(INTERACTIVE)) && !document.querySelector("[role=dialog], [role=alertdialog]");
    /** a placed ball (snowman part) under the pointer → [stack index, ball index] */
    const placedAt = (x: number, y: number): [number, number] | null => {
      for (let k = stacks.length - 1; k >= 0; k--) {
        const ys = ballYs(stacks[k]);
        for (let i = stacks[k].balls.length - 1; i >= 0; i--) if (Math.hypot(x - stacks[k].x, y - ys[i]) <= stacks[k].balls[i] + 2) return [k, i];
      }
      return null;
    };
    const down = (e: PointerEvent) => {
      if (still || e.button > 0 || !free(e.target)) return;
      const hitBall = placedAt(e.clientX, e.clientY);
      if (hitBall) {
        // lift a placed ball: it comes off, and any balls above it drop down
        e.preventDefault(); e.stopPropagation();
        const [k, i] = hitBall, st = stacks[k], r = st.balls[i];
        st.balls.splice(i, 1); if (!st.balls.length) stacks.splice(k, 1);
        ball = { x: e.clientX, y: e.clientY, vx: 0, vy: 0, r, held: true, snow: Math.pow(Math.max(0, r - 6) / 0.8, 2), lastX: e.clientX, trail: [{ x: e.clientX, y: e.clientY, t: performance.now() }] };
        document.documentElement.style.cursor = "grabbing"; document.documentElement.style.userSelect = "none";
        return;
      }
      if (!onPile(e.clientX, e.clientY)) return;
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
        else { ball.x = e.clientX; ball.y = e.clientY; ball.lastX = e.clientX; }
        const now = performance.now();
        ball.trail.push({ x: e.clientX, y: e.clientY, t: now });
        ball.trail = ball.trail.filter((p) => now - p.t < 90);
        return;
      }
      const over = (onPile(e.clientX, e.clientY) || !!placedAt(e.clientX, e.clientY)) && free(e.target);
      document.documentElement.style.cursor = over ? "grab" : "";
    };
    const up = (e: PointerEvent) => {
      if (!ball) return;
      e.preventDefault(); e.stopPropagation();
      const now = performance.now();
      const tr = ball.trail.filter((p) => now - p.t < 90), a = tr[0], z = tr[tr.length - 1];
      const dt = Math.max(16, (z?.t ?? 0) - (a?.t ?? 0));
      ball.vx = a && z && tr.length > 1 ? ((z.x - a.x) / dt) * 16 : 0;
      ball.vy = a && z && tr.length > 1 ? ((z.y - a.y) / dt) * 16 : 0;
      const sp = Math.hypot(ball.vx, ball.vy), maxSp = 38;
      if (sp < 5) {
        // gently let go = put it down. On top of a snowman-in-progress it stacks; otherwise it's a new base.
        // dropped on a snowman: it goes in at the height you let go — on top, in the middle, or at the bottom
        const st = stacks.find((q) => q.balls.length < 3 && Math.abs(ball!.x - q.x) < Math.max(...q.balls, 24));
        if (st) { const ys = ballYs(st); st.balls.splice(ys.filter((y) => y > ball!.y).length, 0, ball.r); }
        else if (stacks.length < 6) stacks.push({ x: Math.max(ball.r, Math.min(w - ball.r, ball.x)), balls: [ball.r] });
        ball = null;
      } else {
        if (sp > maxSp) { ball.vx *= maxSp / sp; ball.vy *= maxSp / sp; }
        ball.held = false; flying.push(ball); ball = null;
      }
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
      <NewYearBanner />
      <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[45]" style={{ touchAction: "none" }} />
      {/* clean the snow: the snow cleaner runs across and takes the snow away */}
      <button type="button" onClick={() => window.dispatchEvent(new Event("taskflow-snow-clean"))}
        title="Clean the snow" aria-label="Clean the snow"
        className="fixed right-4 bottom-28 md:right-6 md:bottom-12 z-[46] flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-sky-600 shadow-lg transition-transform hover:scale-105 active:scale-95 dark:text-sky-300">
        <Shovel className="h-6 w-6" />
      </button>
    </>
  );
}

/** a small note at the top: "5 days to 2027" … "Happy New Year 2027!" (can be closed for the day) */
function NewYearBanner() {
  const d = festiveToday(), mix = newYearMix(d), y = newYear(d);
  const key = "taskflow-ny-banner-" + d.toISOString().slice(0, 10);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === "1"; } catch { return false; } });
  if (mix <= 0 || hidden) return null;
  const days = d.getMonth() === 11 ? 32 - d.getDate() : 0;
  const text = mix >= 1 ? `🎉 Happy New Year ${y}!` : days === 1 ? `🎆 New Year's Eve — ${y} is almost here!` : `🎆 ${days} days to ${y}`;
  return (
    <div className="fixed left-1/2 top-20 z-[46] flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-300/60 bg-gradient-to-r from-amber-50 via-white to-amber-50 px-4 py-1.5 text-sm font-semibold text-amber-700 shadow-lg dark:border-amber-400/30 dark:from-amber-950/80 dark:via-slate-900/90 dark:to-amber-950/80 dark:text-amber-300 md:top-[76px]">
      <span>{text}</span>
      <button type="button" aria-label="Close" className="rounded-full px-1 text-amber-600/70 hover:text-amber-700 dark:text-amber-300/70"
        onClick={() => { setHidden(true); try { localStorage.setItem(key, "1"); } catch { /* ignore */ } }}>×</button>
    </div>
  );
}

/** header button: snow on / off (saved on this device) — only shown in the season */
export function SnowToggle({ className = "" }: { className?: string }) {
  const [off, setOff] = useState(snowOff());
  if (!isFestive() && !isPongalWeek()) return null;
  return (
    <button type="button" title={off ? "Turn the snow on" : "Turn the snow off"} aria-label="Snow on or off"
      onClick={() => { setSnowOff(!off); setOff(!off); window.dispatchEvent(new Event("taskflow-snow")); }}
      className={`flex h-10 w-10 items-center justify-center rounded-full transition-colors hover:bg-muted ${off ? "text-ink-muted" : "text-sky-500"} ${className}`}>
      <Snowflake className="h-5 w-5" />
    </button>
  );
}
