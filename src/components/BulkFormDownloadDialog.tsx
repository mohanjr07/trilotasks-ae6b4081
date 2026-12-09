// ─────────────────────────────────────────────────────────────────────────────
//  Bulk download of a numbered form (Material IN / OUT …): reserve N running
//  reference numbers in one go and download N copies:
//   • PDF  – the form's PDF (uploaded once) with each number printed after
//            "Ref No :" — one file, looks exactly like the original. Free.
//   • Word / Excel – one filled file per number, in a .zip.
//  PDF template + number position live in storage: production-forms/pdf-templates/<form id>.pdf / .json
//  Admins and Hari only (also checked in the database: reserve_production_form_numbers).
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from "react";
import { Loader2, Download, Upload } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { saveFile } from "@/lib/nativeFiles";
import { findRefSpot, stampNumbers, renderPdfPage, stampText, SPOT_VERSION, type RefSpot } from "@/lib/pdfStamp";
import {
  formatRefNumber, loadDocxZip, getXmlPart, setWordBookmarkText, loadWorkbook, setCellValue, workbookToBlob,
  type WordFieldLocator, type ExcelFieldLocator,
} from "@/lib/productionForms";
import type { ProductionForm } from "@/pages/ProductionFormsPage";

const MAX = 100;
const BUCKET = "production-forms";
const PREVIEW_W = 380;
const FONT_PATH = "pdf-templates/number-font.ttf";      // one font for all forms (e.g. Aptos.ttf), uploaded once
const PREVIEW_FONT = "BulkNumberFont";
const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, "-").trim();

export default function BulkFormDownloadDialog({ form, onClose, onDone }: { form: ProductionForm; onClose: () => void; onDone: () => void }) {
  const [count, setCount] = useState("10");
  const [busy, setBusy] = useState(false);
  const [fmt, setFmt] = useState<"pdf" | "file">("pdf");
  const [progress, setProgress] = useState("");
  const n = Math.max(0, Math.min(MAX, Math.floor(Number(count) || 0)));
  const first = formatRefNumber(form.ref_prefix, form.ref_padding, form.current_number + 1);
  const last = formatRefNumber(form.ref_prefix, form.ref_padding, form.current_number + n);
  const fileLabel = form.file_type === "word" ? "Word" : "Excel";

  // ── PDF template (uploaded once per form) + where the number goes ──
  const pdfPath = `pdf-templates/${form.id}.pdf`;
  const spotPath = `pdf-templates/${form.id}.json`;
  const [tplState, setTplState] = useState<"loading" | "missing" | "ready">("loading");
  const [pdf, setPdf] = useState<ArrayBuffer | null>(null);
  const [spot, setSpot] = useState<RefSpot | null>(null);
  const [page, setPage] = useState<{ width: number; height: number; scale: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [fontFile, setFontFile] = useState<ArrayBuffer | null>(null);
  const [fontBusy, setFontBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const fontRef = useRef<HTMLInputElement>(null);

  // the number font (same as in the form) — also used for the preview
  const useFont = async (buf: ArrayBuffer) => {
    try {
      const face = new FontFace(PREVIEW_FONT, buf.slice(0));
      await face.load();
      (document as any).fonts.add(face);
    } catch { /* preview falls back to the normal font */ }
    setFontFile(buf);
  };
  useEffect(() => {
    supabase.storage.from(BUCKET).download(FONT_PATH).then(async ({ data }) => { if (data) await useFont(await data.arrayBuffer()); }).catch(() => {});
  }, []);
  const uploadFont = async (file: File) => {
    if (!/\.(ttf|otf)$/i.test(file.name)) { toast.error("Choose a .ttf or .otf font file"); return; }
    setFontBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const { error } = await supabase.storage.from(BUCKET).upload(FONT_PATH, file, { upsert: true, contentType: "font/ttf" });
      if (error) throw error;
      await useFont(buf);
      toast.success(`Font saved — numbers will print in ${file.name.replace(/\.(ttf|otf)$/i, "")}`);
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't save the font");
    } finally {
      setFontBusy(false);
    }
  };

  useEffect(() => {
    let off = false;
    (async () => {
      const { data } = await supabase.storage.from(BUCKET).download(pdfPath);
      if (off) return;
      if (!data) { setTplState("missing"); return; }
      const buf = await data.arrayBuffer();
      let s: RefSpot | null = null;
      const { data: js } = await supabase.storage.from(BUCKET).download(spotPath);
      if (js) { try { s = JSON.parse(await js.text()); } catch { s = null; } }
      if (s && s.v !== SPOT_VERSION) s = null;          // saved by the older version: find it again
      if (!s) s = await findRefSpot(buf, form.ref_prefix).catch(() => null);
      if (off) return;
      setPdf(buf); setSpot(s); setTplState("ready");
    })().catch(() => !off && setTplState("missing"));
    return () => { off = true; };
  }, [pdfPath, spotPath]);

  // preview of the page with the number on it
  useEffect(() => {
    if (fmt !== "pdf" || !pdf || !canvasRef.current) return;
    renderPdfPage(pdf, spot?.page ?? 0, canvasRef.current, PREVIEW_W).then(setPage).catch(() => setPage(null));
  }, [fmt, pdf, spot?.page]);

  const saveSpot = async (s: RefSpot) => {
    await supabase.storage.from(BUCKET).upload(spotPath, new Blob([JSON.stringify(s)], { type: "application/json" }), { upsert: true, contentType: "application/json" });
  };

  const uploadPdf = async (file: File) => {
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") { toast.error("Choose a PDF file"); return; }
    setUploading(true);
    try {
      const buf = await file.arrayBuffer();
      const { error } = await supabase.storage.from(BUCKET).upload(pdfPath, file, { upsert: true, contentType: "application/pdf" });
      if (error) throw error;
      const s = await findRefSpot(buf, form.ref_prefix).catch(() => null);
      if (s) await saveSpot(s);
      else await supabase.storage.from(BUCKET).remove([spotPath]);
      setPdf(buf); setSpot(s); setTplState("ready");
      toast.success(s ? "PDF saved — check where the number goes" : 'PDF saved — tap the preview where the number should go');
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't save the PDF");
    } finally {
      setUploading(false);
    }
  };

  const placeAt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!page || busy) return;
    const r = e.currentTarget.getBoundingClientRect();
    const size = spot?.size ?? 11;
    const s: RefSpot = {
      v: SPOT_VERSION,
      cover: spot?.cover,
      font: spot?.font,
      before: spot?.before,
      after: spot?.after,                                   // the old printed number stays hidden
      page: spot?.page ?? 0,
      x: Math.max(0, (e.clientX - r.left) / page.scale),
      y: page.height - (e.clientY - r.top) / page.scale - size * 0.35,   // click = middle of the text
      size,
      label: "manual",
    };
    setSpot(s);
    saveSpot(s).catch(() => toast.error("Couldn't save the position"));
  };

  const run = async () => {
    if (n < 1) { toast.error("Enter how many copies (1–" + MAX + ")"); return; }
    const wantPdf = fmt === "pdf";
    if (wantPdf && (!pdf || !spot)) { toast.error(!pdf ? "Upload the PDF of this form first" : "Tap the preview where the number should go"); return; }
    if (!wantPdf && !form.field_locator) { toast.error("This form has no place set for the reference number — set it in Upload / Edit form first"); return; }
    setBusy(true);
    try {
      // 1. Word / Excel template (only for that option)
      let buffer: ArrayBuffer | null = null;
      if (!wantPdf) {
        const { data: tpl, error: dlErr } = await supabase.storage.from(BUCKET).download(form.storage_path);
        if (dlErr || !tpl) throw dlErr ?? new Error("Couldn't download the form template");
        buffer = await tpl.arrayBuffer();
      }
      // 2. reserve the numbers (all or nothing)
      setProgress("Reserving numbers…");
      const { data: refs, error } = await (supabase as any).rpc("reserve_production_form_numbers", { p_form_id: form.id, p_count: n });
      if (error) throw new Error(/does not exist|schema cache/i.test(error.message) ? "Run TRILO_bulk_form_numbers.sql in Supabase first" : error.message);
      const list = ((refs ?? []) as Array<{ reference_value: string } | string>).map((r) => (typeof r === "string" ? r : r.reference_value));
      if (!list.length) throw new Error("No numbers were reserved");
      const range = `${safe(list[0])} to ${safe(list[list.length - 1])}`;

      // 3a. PDF: one file, a copy per number
      if (wantPdf) {
        const blob = await stampNumbers(pdf!, list, spot!, (d) => setProgress(`Making PDF ${d} of ${list.length}…`), fontFile);
        await saveFile(blob, `${safe(form.title)} ${range}.pdf`);
        toast.success(`${list.length} copies in one PDF: ${list[0]} → ${list[list.length - 1]}`);
        onDone();
        onClose();
        return;
      }
      // 3b. Word / Excel: one filled file per number, in one zip
      const { default: JSZip } = await import("jszip");
      const out = new JSZip();
      const ext = form.file_type === "word" ? "docx" : "xlsx";
      for (const ref of list) {
        let blob: Blob;
        if (form.file_type === "word") {
          const loc = form.field_locator as WordFieldLocator;
          const part = loc.part || "word/document.xml";
          const zip = await loadDocxZip(buffer!.slice(0));
          zip.file(part, setWordBookmarkText(await getXmlPart(zip, part), loc.name, ref));
          blob = await zip.generateAsync({ type: "blob" });
        } else {
          const loc = form.field_locator as ExcelFieldLocator;
          const wb = await loadWorkbook(buffer!.slice(0));
          setCellValue(wb, loc.sheet, loc.cell, ref);
          blob = await workbookToBlob(wb);
        }
        out.file(`${safe(form.title)} - ${safe(ref)}.${ext}`, blob);
      }
      await saveFile(await out.generateAsync({ type: "blob" }), `${safe(form.title)} ${range}.zip`);
      toast.success(`${list.length} copies downloaded: ${list[0]} → ${list[list.length - 1]}`);
      onDone();
      onClose();
    } catch (e: any) {
      toast.error(e?.message ?? "Bulk download failed");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  const pdfReady = tplState === "ready" && !!pdf && !!spot;

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bulk download — {form.title}</DialogTitle>
          <DialogDescription>Each copy gets its own running number. The numbers are reserved straight away and show in View Log.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block text-sm font-medium text-ink-primary">How many copies? (1–{MAX})
            <Input type="number" min={1} max={MAX} value={count} onChange={(e) => setCount(e.target.value)} className="mt-1 h-10" />
          </label>

          <div>
            <p className="mb-1 text-sm font-medium text-ink-primary">Download as</p>
            <div className="grid grid-cols-2 gap-2">
              {([["pdf", "PDF", "One file, all copies — ready to print"], ["file", fileLabel, `One .${form.file_type === "word" ? "docx" : "xlsx"} per number (editable), in a .zip`]] as const).map(([k, l, d]) => (
                <button key={k} type="button" onClick={() => setFmt(k)} disabled={busy}
                  className={`rounded-lg border px-3 py-2 text-left ${fmt === k ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>
                  <span className={`block text-sm font-semibold ${fmt === k ? "text-primary" : "text-ink-primary"}`}>{l}</span>
                  <span className="block text-[11px] text-ink-muted">{d}</span>
                </button>
              ))}
            </div>
          </div>

          {fmt === "pdf" && (
            <div className="rounded-lg border border-border p-2 space-y-2">
              <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadPdf(f); }} />
              {tplState === "loading" && <p className="flex items-center gap-2 text-xs text-ink-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the form PDF…</p>}
              {tplState === "missing" && (
                <div className="space-y-2 text-center py-2">
                  <p className="text-xs text-ink-secondary">Upload this form as a PDF once (in Word: File → Save As → PDF). It's kept for next time.</p>
                  <Button size="sm" variant="outline" className="gap-1.5" disabled={uploading} onClick={() => fileRef.current?.click()}>
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload form PDF
                  </Button>
                </div>
              )}
              {tplState === "ready" && (
                <>
                  <p className="text-[11px] text-ink-muted">{spot ? "The number in the dashed box shows exactly how it prints. Tap the page to move it." : "Tap the page where the number should go."}</p>
                  <div className="relative mx-auto cursor-crosshair border border-border bg-white" style={{ width: PREVIEW_W }} onClick={placeAt}>
                    <canvas ref={canvasRef} className="block" />
                    {spot?.cover && page && (
                      <span className="pointer-events-none absolute bg-white"
                        style={{ left: spot.cover.x * page.scale, top: (page.height - spot.cover.y - spot.cover.h) * page.scale, width: spot.cover.w * page.scale, height: spot.cover.h * page.scale }} />
                    )}
                    {spot && page && (
                      <span className="pointer-events-none absolute whitespace-nowrap text-black leading-none outline outline-1 outline-dashed outline-sky-500 outline-offset-2"
                        style={{ left: spot.x * page.scale, top: (page.height - spot.y) * page.scale - spot.size * page.scale * 0.8, fontSize: spot.size * page.scale,
                          fontFamily: fontFile ? `${PREVIEW_FONT}, sans-serif` : "Helvetica, Arial, sans-serif" }}>
                        {stampText(spot, first)}
                      </span>
                    )}
                  </div>
                  <input ref={fontRef} type="file" accept=".ttf,.otf,font/ttf,font/otf" className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) uploadFont(f); }} />
                  <div className={`rounded-md px-2 py-1.5 text-[11px] ${fontFile ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-amber-500/10 text-amber-700 dark:text-amber-400"}`}>
                    {fontFile ? (
                      <>Number font set — same size{spot?.font ? ` as the ${spot.font} number in the form` : ""}, black. </>
                    ) : (
                      <>For the exact font{spot?.font ? ` (${spot.font})` : ""}, upload the .ttf once{/aptos/i.test(spot?.font ?? "") ? " — Aptos is free from Microsoft (search “Download Microsoft Aptos Fonts”), use Aptos.ttf" : ""}. Until then a similar standard font is used. </>
                    )}
                    <button type="button" className="underline font-medium" disabled={fontBusy || busy} onClick={() => fontRef.current?.click()}>
                      {fontBusy ? "Uploading…" : fontFile ? "Change font" : "Upload font"}
                    </button>
                  </div>
                  <button type="button" className="text-[11px] text-primary underline" disabled={uploading || busy} onClick={() => fileRef.current?.click()}>
                    {uploading ? "Uploading…" : "Replace form PDF"}
                  </button>
                </>
              )}
            </div>
          )}

          {n > 0 && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-ink-secondary">
              Numbers <span className="font-mono font-semibold text-ink-primary">{first}</span>
              {n > 1 && <> → <span className="font-mono font-semibold text-ink-primary">{last}</span></>}
              <span className="block text-xs text-ink-muted mt-0.5">{fmt === "pdf" ? "All copies in one PDF, one after another." : `One ${fileLabel} file per number, in one .zip.`}</span>
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={run} disabled={busy || n < 1 || (fmt === "pdf" && !pdfReady)} className="gap-1.5">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {busy ? progress || "Preparing…" : `Download ${n || ""} as ${fmt === "pdf" ? "PDF" : fileLabel}`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
