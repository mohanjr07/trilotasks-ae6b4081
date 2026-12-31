// Santa in his sleigh with two reindeer, flying across near the logo (Christmas season only).
// Pure SVG + CSS: no clicks captured, stays still for people who prefer reduced motion.
import { isFestive, isPongalWeek, newYear, newYearMix } from "@/lib/festive";

const CSS = `
@keyframes santa-fly { 0% { transform: translateX(60%) translateY(0); opacity: 0 } 6% { opacity: 1 }
  50% { transform: translateX(-30%) translateY(-14px) } 94% { opacity: 1 } 100% { transform: translateX(-120%) translateY(6px); opacity: 0 } }
@keyframes santa-bob { 0%,100% { transform: translateY(0) rotate(-2deg) } 50% { transform: translateY(-5px) rotate(1deg) } }
@keyframes deer-gallop { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-3px) } }
@keyframes santa-twinkle { 0%,100% { opacity: .2 } 50% { opacity: 1 } }
.santa-fly { animation: santa-fly 11s linear infinite; }
.santa-bob { animation: santa-bob 1.6s ease-in-out infinite; transform-origin: 70% 60%; }
.santa-fly .deer { animation: deer-gallop .45s ease-in-out infinite; }
.santa-fly .deer2 { animation: deer-gallop .45s ease-in-out infinite .22s; }
.santa-fly .spark { animation: santa-twinkle .8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .santa-fly { animation: none; transform: translateX(-20%); } .santa-bob, .santa-fly .deer, .santa-fly .deer2 { animation: none; } }
`;

export default function SantaSleigh({ className = "" }: { className?: string }) {
  if (isPongalWeek()) {
    // Pongal week on the login page
    return (
      <div aria-hidden className={`pointer-events-none absolute inset-x-0 text-center ${className}`}>
        <style>{`@keyframes pg-shine { 0%,100% { background-position: 0% 50% } 50% { background-position: 100% 50% } }
          .pg-text { background: linear-gradient(90deg,#ea580c,#facc15,#16a34a,#f59e0b,#ea580c); background-size: 300% 100%;
            -webkit-background-clip: text; background-clip: text; color: transparent; animation: pg-shine 5s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) { .pg-text { animation: none; } }`}</style>
        <p className="pg-text font-heading text-xl font-extrabold tracking-wide">🌾 இனிய பொங்கல் நல்வாழ்த்துகள் 🌾</p>
        <p className="pg-text text-sm font-bold">Happy Pongal</p>
      </div>
    );
  }
  if (!isFestive()) return null;
  if (newYearMix() >= 1) {
    // 1–6 Jan: Santa has gone home — a sparkling "Happy New Year" instead
    return (
      <div aria-hidden className={`pointer-events-none absolute inset-x-0 text-center ${className}`}>
        <style>{`@keyframes ny-shine { 0%,100% { background-position: 0% 50% } 50% { background-position: 100% 50% } }
          @keyframes ny-pop { 0%,100% { transform: scale(1) } 50% { transform: scale(1.04) } }
          .ny-text { background: linear-gradient(90deg,#f59e0b,#fde68a,#d97706,#facc15,#f59e0b); background-size: 300% 100%;
            -webkit-background-clip: text; background-clip: text; color: transparent; animation: ny-shine 4s ease-in-out infinite, ny-pop 2.4s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) { .ny-text { animation: none; } }`}</style>
        <p className="ny-text font-heading text-2xl font-extrabold tracking-wide">✨ Happy New Year {newYear()} ✨</p>
      </div>
    );
  }
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-x-0 overflow-visible ${className}`}>
      <style>{CSS}</style>
      <div className="santa-fly w-full">
        <svg className="santa-bob ml-auto block w-[230px] max-w-[70%]" viewBox="0 0 300 100" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="santa-sl" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ef4444" /><stop offset="1" stopColor="#b91c1c" /></linearGradient>
            <linearGradient id="santa-rd" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#a16207" /><stop offset="1" stopColor="#78350f" /></linearGradient>
          </defs>
          <path d="M60 44 Q120 30 200 52" fill="none" stroke="#7c2d12" strokeWidth="1.4" />
          <path d="M118 46 Q160 40 200 55" fill="none" stroke="#7c2d12" strokeWidth="1.4" />
          <g className="deer">
            <ellipse cx="52" cy="50" rx="17" ry="8" fill="url(#santa-rd)" />
            <path d="M38 46 L30 36 L24 34" stroke="#78350f" strokeWidth="6" strokeLinecap="round" fill="none" />
            <ellipse cx="22" cy="33" rx="6" ry="4.2" fill="#92400e" />
            <circle cx="16.5" cy="33.5" r="2.3" fill="#ef4444" />
            <path d="M25 30 L27 20 M27 24 L32 21 M27 22 L23 17 M28 30 L33 21 M32 24 L37 22" stroke="#57534e" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M40 55 L30 62 M44 56 L38 66 M62 55 L72 60 M66 54 L78 56" stroke="#78350f" strokeWidth="3" strokeLinecap="round" />
            <path d="M68 47 L74 44" stroke="#78350f" strokeWidth="3" strokeLinecap="round" />
            <circle cx="38" cy="45" r="2" fill="#facc15" />
          </g>
          <g className="deer2">
            <ellipse cx="108" cy="52" rx="17" ry="8" fill="url(#santa-rd)" />
            <path d="M94 48 L86 38 L80 36" stroke="#78350f" strokeWidth="6" strokeLinecap="round" fill="none" />
            <ellipse cx="78" cy="35" rx="6" ry="4.2" fill="#92400e" />
            <circle cx="73" cy="35.5" r="1.8" fill="#1f2937" />
            <path d="M81 32 L83 22 M83 26 L88 23 M83 24 L79 19 M84 32 L89 23 M88 26 L93 24" stroke="#57534e" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M96 57 L86 64 M100 58 L94 68 M118 57 L128 62 M122 56 L134 58" stroke="#78350f" strokeWidth="3" strokeLinecap="round" />
            <circle cx="94" cy="47" r="2" fill="#facc15" />
          </g>
          <path d="M248 40 Q262 22 270 34 Q282 44 268 56 L244 56 Z" fill="#92400e" />
          <path d="M252 36 Q258 30 266 33" stroke="#facc15" strokeWidth="2" fill="none" />
          <rect x="214" y="30" width="22" height="24" rx="8" fill="#dc2626" />
          <circle cx="226" cy="24" r="8" fill="#fcd9b6" />
          <path d="M217 27 Q226 42 235 27 Z" fill="#ffffff" />
          <path d="M218 20 Q224 6 238 12 L234 19 Z" fill="#dc2626" />
          <circle cx="239" cy="12" r="3" fill="#ffffff" />
          <rect x="216" y="18" width="20" height="4" rx="2" fill="#ffffff" />
          <circle cx="223" cy="24" r="1" fill="#1f2937" />
          <path d="M214 38 Q206 40 202 50" stroke="#dc2626" strokeWidth="5" strokeLinecap="round" fill="none" />
          <path d="M196 46 Q200 64 220 66 L262 66 Q276 64 278 48 L272 54 Q266 58 258 58 L222 58 Q206 58 204 46 Z" fill="url(#santa-sl)" />
          <path d="M200 50 L276 50" stroke="#facc15" strokeWidth="2" />
          <path d="M190 74 L268 74 Q282 74 284 64" fill="none" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
          <path d="M190 74 Q184 74 184 68" fill="none" stroke="#facc15" strokeWidth="3" strokeLinecap="round" />
          <path d="M214 66 L210 74 M262 66 L262 74" stroke="#facc15" strokeWidth="2.4" />
          <g className="spark" fill="#fbbf24"><circle cx="292" cy="62" r="1.8" /><circle cx="298" cy="54" r="1.2" /><circle cx="296" cy="70" r="1" /></g>
        </svg>
      </div>
    </div>
  );
}
