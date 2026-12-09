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
      // 3. one filled copy per number, all in one zip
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
          {n > 0 && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm text-ink-secondary">
              Numbers <span className="font-mono font-semibold text-ink-primary">{first}</span>
              {n > 1 && <> → <span className="font-mono font-semibold text-ink-primary">{last}</span></>}
              <span className="block text-xs text-ink-muted mt-0.5">One {form.file_type === "word" ? "Word" : "Excel"} file per number, in one .zip.</span>
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={run} disabled={busy || n < 1} className="gap-1.5">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {busy ? "Preparing…" : `Download ${n || ""}`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
