// Gentle falling snow (season only, 1 Dec – 6 Jan) + twinkling stars over the app during the Christmas season.
// Never blocks clicks (pointer-events: none), pauses when the tab is hidden,
// and stays still for people who prefer reduced motion.
import { useEffect, useRef, useState } from "react";
import { Snowflake } from "lucide-react";
import { isFestive, setSnowOff, snowOff } from "@/lib/festive";

type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; star: boolean; tw: number };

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
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let w = 0, h = 0, raf = 0, flakes: Flake[] = [];
    const make = (y?: number): Flake => {
      const star = Math.random() < 0.3;
      return { x: Math.random() * w, y: y ?? Math.random() * h, r: star ? 0.6 + Math.random() * 0.9 : 1 + Math.random() * 2.2,
        vy: star ? 0 : 0.25 + Math.random() * 0.6, sway: 0.3 + Math.random() * 0.8, phase: Math.random() * Math.PI * 2, star, tw: 0.5 + Math.random() * 1.5 };
    };
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + "px"; cv.style.height = h + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.min(90, Math.round((w * h) / 22000));
      flakes = Array.from({ length: n }, () => make());
    };
    const dark = () => document.documentElement.classList.contains("dark");
    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const col = dark() ? "255,255,255" : "148,163,184";      // white on dark, soft slate on light
      for (const f of flakes) {
        if (!still && !f.star) {
          f.y += f.vy; f.x += Math.sin(t / 1600 + f.phase) * f.sway * 0.35;
          if (f.y > h + 5) Object.assign(f, make(-5));
          if (f.x < -5) f.x = w + 5; else if (f.x > w + 5) f.x = -5;
        }
        const a = f.star ? (still ? 0.5 : 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(t / (600 * f.tw) + f.phase))) : 0.55;
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${col},${a})`; ctx.fill();
      }
    };
    const loop = (t: number) => { draw(t); raf = requestAnimationFrame(loop); };
    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden && !still) raf = requestAnimationFrame(loop); };
    resize();
    if (still) draw(0); else raf = requestAnimationFrame(loop);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", vis);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); document.removeEventListener("visibilitychange", vis); };
  }, [off]);

  if (off || !isFestive()) return null;
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[60]" />;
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
