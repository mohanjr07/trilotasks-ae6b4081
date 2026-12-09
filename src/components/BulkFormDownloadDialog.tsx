// ─────────────────────────────────────────────────────────────────────────────
//  Bulk download of a numbered form (Material IN / OUT …): reserve N running
//  reference numbers in one go and download N filled copies as one .zip.
//  Admins and Hari only (also checked in the database: reserve_production_form_numbers).
// ─────────────────────────────────────────────────────────────────────────────
import { useState } from "react";
import { Loader2, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { saveFile } from "@/lib/nativeFiles";
import { loadPdfTools } from "@/lib/formPdf";
import { renderAsync } from "docx-preview";
import {
  formatRefNumber, loadDocxZip, getXmlPart, setWordBookmarkText, loadWorkbook, setCellValue, workbookToBlob,
  type WordFieldLocator, type ExcelFieldLocator,
} from "@/lib/productionForms";
import type { ProductionForm } from "@/pages/ProductionFormsPage";

const MAX = 100;
const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, "-").trim();

export default function BulkFormDownloadDialog({ form, onClose, onDone }: { form: ProductionForm; onClose: () => void; onDone: () => void }) {
  const [count, setCount] = useState("10");
  const [busy, setBusy] = useState(false);
  const [fmt, setFmt] = useState<"pdf" | "word">(form.file_type === "word" ? "pdf" : "word");
  const [progress, setProgress] = useState("");
  const n = Math.max(0, Math.min(MAX, Math.floor(Number(count) || 0)));
  const first = formatRefNumber(form.ref_prefix, form.ref_padding, form.current_number + 1);
  const last = formatRefNumber(form.ref_prefix, form.ref_padding, form.current_number + n);

  const run = async () => {
    if (n < 1) { toast.error("Enter how many copies (1–" + MAX + ")"); return; }
    if (!form.field_locator) { toast.error("This form has no place set for the reference number — set it in Upload / Edit form first"); return; }
    setBusy(true);
    try {
      // 1. the template
      const { data: tpl, error: dlErr } = await supabase.storage.from("production-forms").download(form.storage_path);
      if (dlErr || !tpl) throw dlErr ?? new Error("Couldn't download the form template");
      const buffer = await tpl.arrayBuffer();
      // 2. reserve the numbers (all or nothing)
      const { data: refs, error } = await (supabase as any).rpc("reserve_production_form_numbers", { p_form_id: form.id, p_count: n });
      if (error) throw new Error(/does not exist|schema cache/i.test(error.message) ? "Run TRILO_bulk_form_numbers.sql in Supabase first" : error.message);
      const list = ((refs ?? []) as Array<{ reference_value: string } | string>).map((r) => (typeof r === "string" ? r : r.reference_value));
      if (!list.length) throw new Error("No numbers were reserved");
      // 3a. PDF: every copy rendered page by page into ONE PDF (ready to print)
      if (fmt === "pdf" && form.file_type === "word") {
        const loc = form.field_locator as WordFieldLocator;
        const part = loc.part || "word/document.xml";
        const { html2canvas, jsPDF } = await loadPdfTools();
        const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
        const host = document.createElement("div");
        host.style.cssText = "position:fixed;left:-20000px;top:0;width:900px;background:#fff;";
        document.body.appendChild(host);
        let pageNo = 0;
        try {
          for (let i = 0; i < list.length; i++) {
            setProgress(`Making PDF ${i + 1} of ${list.length}…`);
            const zip = await loadDocxZip(buffer.slice(0));
            zip.file(part, setWordBookmarkText(await getXmlPart(zip, part), loc.name, list[i]));
            const filled = await zip.generateAsync({ type: "arraybuffer" });
            host.innerHTML = "";
            await renderAsync(filled, host, host, { className: "docx-preview", inWrapper: false, ignoreHeight: false, breakPages: true });
            await new Promise((r) => setTimeout(r, 50));   // let fonts / images settle
            const pages = Array.from(host.querySelectorAll<HTMLElement>("section.docx-preview"));
            for (const pg of pages.length ? pages : [host]) {
              const c: HTMLCanvasElement = await html2canvas(pg, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
              if (pageNo++ > 0) pdf.addPage();
              const ratio = Math.min(210 / c.width, 297 / c.height);
              pdf.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", (210 - c.width * ratio) / 2, 0, c.width * ratio, c.height * ratio);
            }
          }
        } finally {
          host.remove();
        }
        await saveFile(pdf.output("blob"), `${safe(form.title)} ${safe(list[0])} to ${safe(list[list.length - 1])}.pdf`);
        toast.success(`${list.length} copies in one PDF: ${list[0]} → ${list[list.length - 1]}`);
        onDone();
        onClose();
        return;
      }
      // 3b. Word / Excel: one filled copy per number, all in one zip
      const { default: JSZip } = await import("jszip");
      const out = new JSZip();
      const ext = form.file_type === "word" ? "docx" : "xlsx";
      for (const ref of list) {
        let blob: Blob;
        if (form.file_type === "word") {
          const loc = form.field_locator as WordFieldLocator;
          const part = loc.part || "word/document.xml";
          const zip = await loadDocxZip(buffer.slice(0));
          zip.file(part, setWordBookmarkText(await getXmlPart(zip, part), loc.name, ref));
          blob = await zip.generateAsync({ type: "blob" });
        } else {
          const loc = form.field_locator as ExcelFieldLocator;
          const wb = await loadWorkbook(buffer.slice(0));
          setCellValue(wb, loc.sheet, loc.cell, ref);
          blob = await workbookToBlob(wb);
        }
        out.file(`${safe(form.title)} - ${safe(ref)}.${ext}`, blob);
      }
      const zipBlob = await out.generateAsync({ type: "blob" });
      await saveFile(zipBlob, `${safe(form.title)} ${safe(list[0])} to ${safe(list[list.length - 1])}.zip`);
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

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Bulk download — {form.title}</DialogTitle>
          <DialogDescription>Each copy gets its own running number. The numbers are reserved straight away and show in View Log.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block text-sm font-medium text-ink-primary">How many copies? (1–{MAX})
            <Input type="number" min={1} max={MAX} value={count} onChange={(e) => setCount(e.target.value)} className="mt-1 h-10" />
          </label>
          {form.file_type === "word" && (
            <div>
              <p className="mb-1 text-sm font-medium text-ink-primary">Download as</p>
              <div className="grid grid-cols-2 gap-2">
                {([["pdf", "PDF", "One file, all copies — ready to print"], ["word", "Word", "One .docx per number (editable), in a .zip"]] as const).map(([k, l, d]) => (
                  <button key={k} type="button" onClick={() => setFmt(k)} disabled={busy}
                    className={`rounded-lg border px-3 py-2 text-left ${fmt === k ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>
                    <span className={`block text-sm font-semibold ${fmt === k ? "text-primary" : "text-ink-primary"}`}>{l}</span>
                    <span className="block text-[11px] text-ink-muted">{d}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {n > 0 && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-ink-secondary">
              Numbers <span className="font-mono font-semibold text-ink-primary">{first}</span>
              {n > 1 && <> → <span className="font-mono font-semibold text-ink-primary">{last}</span></>}
              <span className="block text-xs text-ink-muted mt-0.5">{fmt === "pdf" && form.file_type === "word" ? "All copies in one PDF, one after another." : `One ${form.file_type === "word" ? "Word" : "Excel"} file per number, in one .zip.`}</span>
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={run} disabled={busy || n < 1} className="gap-1.5">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {busy ? progress || "Preparing…" : `Download ${n || ""} as ${fmt === "pdf" && form.file_type === "word" ? "PDF" : form.file_type === "word" ? "Word" : "Excel"}`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
