// ─────────────────────────────────────────────────────────────────────────────
//  Keeps what you type in ANY form (pop-up dialogs and <form>s) on this
//  device. Close the form, switch pages or refresh before saving → open it again
//  and the details are filled back in. Cleared when you submit / save, or press
//  Cancel / Clear. Kept for 7 days.
//  Works on text, numbers, dates, times, text areas, drop-downs (native) and
//  tick boxes. Never stores passwords, files, codes or search boxes.
//  Mounted once in AppLayout. A field / form can opt out with data-no-draft.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Draft = { at: number; fields: Record<string, string | boolean> };
type Box = { key: string; initial: Record<string, string | boolean>; submittedAt?: number; restored?: boolean };

const PREFIX = "tf-draft:";
const KEEP_MS = 7 * 24 * 3600 * 1000;
const SUBMIT_RE = /^(save|submit|assign|add|create|send|request|apply|update|upload|convert|confirm|approve|reject|done|ok|yes|post|book|record|pay|mark|raise|generate|download)\b/i;
const CANCEL_RE = /^(cancel|clear|discard|reset|close)\b/i;
const SKIP_TYPES = new Set(["password", "file", "hidden", "search", "submit", "button", "reset", "image", "range", "color"]);

const boxes = new WeakMap<Element, Box>();

const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

function eligible(el: Element): el is Field {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return false;
  if (el.closest("[data-no-draft]")) return false;
  if (el instanceof HTMLInputElement) {
    if (SKIP_TYPES.has(el.type)) return false;
    if (el.autocomplete === "one-time-code" || /otp|password|pin\b/i.test(el.name + el.id)) return false;
  }
  if ((el as HTMLInputElement).readOnly || el.disabled) return false;
  if (/search|find|filter/i.test((el as HTMLInputElement).placeholder ?? "") || el.getAttribute("role") === "combobox" && el instanceof HTMLInputElement && !el.closest("form")) return false;
  return true;
}

/** the form an input belongs to: a pop-up dialog, else a <form>. Page filters (dates, search …) are not drafts. */
function containerOf(el: Element): Element | null {
  return el.closest('[role="dialog"], [role="alertdialog"]') ?? el.closest("form");
}
function titleOf(box: Element): string {
  if (box.matches('[role="dialog"], [role="alertdialog"]')) return "dlg:" + clean(box.querySelector("h1, h2, h3, [id$='-title']")?.textContent);
  if (box.tagName === "FORM") return "form:" + clean(box.getAttribute("name") || box.id || box.querySelector("h1, h2, h3")?.textContent);
  return "other";
}
/** a stable name for a field: its label / placeholder / name, numbered if repeated */
function fieldsOf(box: Element): { el: Field; key: string }[] {
  const out: { el: Field; key: string }[] = [];
  const seen: Record<string, number> = {};
  for (const el of Array.from(box.querySelectorAll("input, textarea, select"))) {
    if (!eligible(el)) continue;
    if (containerOf(el) !== box) continue;   // a form inside a form keeps its own draft
    let label = "";
    if (el.id) label = clean(box.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent);
    if (!label) { const l = el.closest("label"); if (l) label = clean(Array.from(l.childNodes).filter((n) => n.nodeType === 3 || (n as Element).tagName === "SPAN").map((n) => n.textContent).join(" ")); }
    if (!label) { let p: Element | null = el.parentElement; for (let i = 0; i < 3 && p && !label; i++, p = p.parentElement) label = clean(p.querySelector(":scope > label")?.textContent); }
    const base = [el.tagName, (el as HTMLInputElement).type ?? "", el.getAttribute("name") ?? "", label, (el as HTMLInputElement).placeholder ?? ""].join("|");
    seen[base] = (seen[base] ?? 0) + 1;
    out.push({ el, key: `${base}#${seen[base]}` });
  }
  return out;
}
const valueOf = (el: Field): string | boolean => (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el.checked : el.value);

/** set a value the way typing would, so React's onChange runs */
function setValue(el: Field, v: string | boolean) {
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    if (el.checked !== v) el.click();
    return;
  }
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, String(v));
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

const read = (k: string): Draft | null => {
  try {
    const d = JSON.parse(localStorage.getItem(k) ?? "null") as Draft | null;
    if (!d || Date.now() - d.at > KEEP_MS) { localStorage.removeItem(k); return null; }
    return d;
  } catch { return null; }
};
const drop = (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } };

export default function FormDraftKeeper({ userId }: { userId?: string | null }) {
  const location = useLocation();

  useEffect(() => {
    if (!userId || /^\/(login|signup|reset|auth)/.test(location.pathname)) return;
    const path = location.pathname;
    let stopped = false;

    // first time we see a form: remember how it started (that's part of its name, so
    // "Edit lead: AMAZON" and "Edit lead: ABFRL" keep separate drafts), then fill a saved draft back in
    const attach = (box: Element) => {
      if (boxes.has(box)) return boxes.get(box)!;
      const fields = fieldsOf(box);
      const initial: Record<string, string | boolean> = {};
      for (const f of fields) initial[f.key] = valueOf(f.el);
      const sig = hash(JSON.stringify(initial));
      const info: Box = { key: `${PREFIX}${userId}:${path}:${titleOf(box)}:${sig}`, initial };
      boxes.set(box, info);
      const d = read(info.key);
      if (d) {
        let n = 0;
        const fill = () => {
          for (const f of fieldsOf(box)) {
            const v = d.fields[f.key];
            if (v === undefined || valueOf(f.el) === v) continue;
            if (info.initial[f.key] !== undefined && valueOf(f.el) !== info.initial[f.key]) continue;   // already changed by hand
            setValue(f.el, v); n++;
          }
        };
        fill();
        // fields that appear a moment later (loaded lists, sections that open)
        const mo = new MutationObserver(() => fill());
        mo.observe(box, { childList: true, subtree: true });
        setTimeout(() => mo.disconnect(), 4000);
        if (n > 0 && !info.restored) {
          info.restored = true;
          toast("Your unsaved details were filled back in", {
            action: { label: "Clear", onClick: () => { drop(info.key); for (const f of fieldsOf(box)) if (info.initial[f.key] !== undefined) setValue(f.el, info.initial[f.key]); } },
            duration: 6000,
          });
        }
      }
      return info;
    };

    const save = (box: Element) => {
      const info = attach(box);
      if (info.submittedAt && Date.now() - info.submittedAt < 15000) return;
      const fields: Record<string, string | boolean> = {};
      let changed = false;
      for (const f of fieldsOf(box)) {
        const v = valueOf(f.el);
        fields[f.key] = v;
        if (info.initial[f.key] === undefined ? v !== "" && v !== false : v !== info.initial[f.key]) changed = true;
      }
      try {
        if (changed) localStorage.setItem(info.key, JSON.stringify({ at: Date.now(), fields } satisfies Draft));
        else drop(info.key);
      } catch { /* storage full / private mode */ }
    };

    const onInput = (e: Event) => {
      const el = e.target as Element;
      if (!eligible(el)) return;
      const box = containerOf(el);
      if (box) save(box);
    };
    const onClick = (e: MouseEvent) => {
      const btn = (e.target as Element)?.closest?.('button, [role="button"], input[type="submit"]');
      if (!btn) return;
      const box = containerOf(btn);
      if (!box || !boxes.has(box)) return;
      const info = boxes.get(box)!;
      const text = clean(btn.textContent || (btn as HTMLInputElement).value || btn.getAttribute("aria-label"));
      if (CANCEL_RE.test(text)) { drop(info.key); info.submittedAt = Date.now(); return; }
      // a plain <button> is "submit" by default — only trust that inside a real <form>
      const formSubmit = btn instanceof HTMLButtonElement && btn.type === "submit" && !!btn.form;
      if (formSubmit || SUBMIT_RE.test(text)) {
        info.submittedAt = Date.now();
        // saved = the dialog closes or the form empties; if it stays (an error), keep the draft
        setTimeout(() => {
          if (!box.isConnected) { drop(info.key); return; }
          const back = fieldsOf(box).every((f) => info.initial[f.key] === undefined || valueOf(f.el) === info.initial[f.key]);
          if (back) drop(info.key);
          info.submittedAt = undefined;
        }, 2500);
      }
    };
    const onSubmit = (e: Event) => {
      const box = e.target as Element;
      if (boxes.has(box)) { const info = boxes.get(box)!; info.submittedAt = Date.now(); setTimeout(() => { if (!box.isConnected) drop(info.key); info.submittedAt = undefined; }, 2500); }
    };

    // forms that open (dialogs) or are already on the page
    const scan = () => {
      if (stopped) return;
      document.querySelectorAll('[role="dialog"], [role="alertdialog"], form').forEach((b) => {
        if (!boxes.has(b) && fieldsOf(b).length) attach(b);
      });
    };
    let t: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 250); });
    mo.observe(document.body, { childList: true, subtree: true });
    const first = setTimeout(scan, 600);

    document.addEventListener("input", onInput, true);
    document.addEventListener("change", onInput, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      stopped = true;
      mo.disconnect(); clearTimeout(t); clearTimeout(first);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("change", onInput, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [location.pathname, userId]);

  return null;
}
