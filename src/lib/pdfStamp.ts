// Bulk numbered forms as PDF, free and exactly like the original: the form's
// PDF (saved once from Word) is copied once per number and the running number
// is printed right after the "Ref No :" label. pdf.js finds the label, pdf-lib
// writes the copies. Both load on demand from cdnjs (app bundle doesn't grow).
const loaded = new Map<string, Promise<void>>();
function loadScript(src: string) {
  if (!loaded.has(src)) {
    loaded.set(src, new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { loaded.delete(src); reject(new Error("Couldn't load the PDF tools — check the internet connection")); };
      document.head.appendChild(s);
    }));
  }
  return loaded.get(src)!;
}
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";
async function pdfjs(): Promise<any> {
  await loadScript(`${PDFJS}/pdf.min.js`);
  const lib = (window as any).pdfjsLib;
  lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.js`;
  return lib;
}
async function fontkit(): Promise<any> {
  await loadScript("https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js");
  return (window as any).fontkit;
}
async function pdfLib(): Promise<any> {
  await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js");
  return (window as any).PDFLib;
}

/** cover = an old number already printed in the PDF, blanked out before the new one is written. */
export type RefSpot = {
  v?: number; page: number; x: number; y: number; size: number; label: string;
  cover?: { x: number; y: number; w: number; h: number };
  font?: string;          // font of the number already in the PDF, e.g. "Aptos"
  before?: string;        // text printed together with the old number (e.g. " R0" in "TRILO/MOF/040 R0") — kept
  after?: string;
};

/** What actually gets printed for one copy. */
export function stampText(spot: RefSpot, ref: string): string {
  return spot.cover ? `${spot.before ?? ""}${ref}${spot.after ?? ""}` : ref;
}

/** "AAAAAG+Aptos-Bold" → "Aptos-Bold" */
async function fontOf(page: any, fontId: string): Promise<string | undefined> {
  try {
    await page.getOperatorList();                       // makes pdf.js load the page's fonts
    const f = page.commonObjs.get(fontId);
    const name: string | undefined = f?.name || f?.loadedName;
    return name ? name.replace(/^[A-Z]{6}\+/, "") : undefined;
  } catch {
    return undefined;
  }
}
export const SPOT_VERSION = 2;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the number goes: just after "Ref No :" (or "Ref. No.", "Serial No", "S.No" …) on the first page that has it. */
export async function findRefSpot(pdf: ArrayBuffer, prefix?: string): Promise<RefSpot> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(pdf.slice(0)) }).promise;
  // 1. a running number already printed (e.g. "TRILO/MIF/063") → print over it, same place, same size
  if (prefix && prefix.trim()) {
    const re = new RegExp(`${esc(prefix.trim())}\\s*\\d+`, "i");
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const items = ((await page.getTextContent()).items as any[]).filter((it) => typeof it.str === "string" && it.str.trim());
        const hit = items.find((it) => re.test(it.str));
        if (!hit) continue;
        const [a, , , d, x, y] = hit.transform as number[];
        const size = Math.abs(d) || Math.abs(a) || 10;
        const font = await fontOf(page, hit.fontName);
        const m = re.exec(hit.str)!;
        const before = hit.str.slice(0, m.index).trimStart();
        const after = hit.str.slice(m.index + m[0].length).trimEnd();
        return { v: SPOT_VERSION, page: p - 1, x, y, size, label: hit.str.trim(), font, before, after, cover: { x: x - 1, y: y - size * 0.3, w: hit.width + 2, h: size * 1.25 } };
      }
    } catch { /* fall through to labels */ }
  }
  // 2. otherwise just after a "Ref No :" style label
  const labels = [/\bRef(?:erence)?\.?\s*No\b\.?/i, /\bSerial\s*No\b\.?/i, /\bS\.?\s*No\b\.?/i, /\bForm\s*No\b\.?/i];
  try {
    for (const re of labels) {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const items = ((await page.getTextContent()).items as any[]).filter((it) => typeof it.str === "string" && it.str.trim());
        const hit = items.find((it) => re.test(it.str));
        if (!hit) continue;
        const [a, , , d, x, y] = hit.transform as number[];
        const size = Math.abs(d) || Math.abs(a) || 11;
        let end = x + hit.width;
        // a ":" right after the label (same line) — print after it
        const m = re.exec(hit.str)!;
        const restHasColon = /^\s*[:\-]/.test(hit.str.slice(m.index + m[0].length));
        if (!restHasColon) {
          const colon = items.find((it) => Math.abs(it.transform[5] - y) < 2 && it.transform[4] >= end - 1 && it.transform[4] - end < size * 1.5 && /^\s*[:\-]\s*$/.test(it.str));
          if (colon) end = colon.transform[4] + colon.width;
        }
        return { v: SPOT_VERSION, page: p - 1, x: end + size * 0.5, y, size, label: hit.str.trim() };
      }
    }
  } finally {
    doc.destroy?.();
  }
  throw new Error('Couldn\'t find "Ref No" on this PDF — the number is printed right after that label');
}

/** One copy of the whole PDF per number, all in one file. */
export async function stampNumbers(pdf: ArrayBuffer, refs: string[], spot: RefSpot, onProgress?: (done: number) => void, fontFile?: ArrayBuffer | null): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await pdfLib();
  const src = await PDFDocument.load(pdf.slice(0));
  const out = await PDFDocument.create();
  let font: any;
  if (fontFile) {
    out.registerFontkit(await fontkit());
    font = await out.embedFont(fontFile.slice(0), { subset: true });   // same font as the form (e.g. Aptos)
  } else {
    font = await out.embedFont(StandardFonts.Helvetica);
  }
  const idx = src.getPageIndices();
  for (let i = 0; i < refs.length; i++) {
    const pages = await out.copyPages(src, idx);
    pages.forEach((pg: any, k: number) => {
      out.addPage(pg);
      if (k === spot.page && spot.cover) {
        const c = spot.cover;
        pg.drawRectangle({ x: c.x, y: c.y, width: Math.max(c.w, font.widthOfTextAtSize(stampText(spot, refs[i]), spot.size) + 2), height: c.h, color: rgb(1, 1, 1) });
      }
      if (k === spot.page) pg.drawText(stampText(spot, refs[i]), { x: spot.x, y: spot.y, size: spot.size, font, color: rgb(0, 0, 0) });
    });
    onProgress?.(i + 1);
  }
  return new Blob([await out.save()], { type: "application/pdf" });
}

/** Draws one page into a canvas (for the "where does the number go" preview). Returns the page size in PDF points. */
export async function renderPdfPage(pdf: ArrayBuffer, pageIndex: number, canvas: HTMLCanvasElement, cssWidth: number): Promise<{ width: number; height: number; scale: number; pages: number }> {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(pdf.slice(0)) }).promise;
  try {
    const page = await doc.getPage(Math.min(pageIndex, doc.numPages - 1) + 1);
    const base = page.getViewport({ scale: 1 });
    const scale = cssWidth / base.width;
    const ratio = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * ratio });
    canvas.width = vp.width;
    canvas.height = vp.height;
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${base.height * scale}px`;
    await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
    return { width: base.width, height: base.height, scale, pages: doc.numPages };
  } finally {
    doc.destroy?.();
  }
}
