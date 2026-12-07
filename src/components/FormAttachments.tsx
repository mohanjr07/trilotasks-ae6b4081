// Documents attached to a form request (DC, invoice, photos…) — stored in the
// private "form-attachments" bucket; the paths live in form_requests.data.attachments.
import { useState } from "react";
import { Paperclip, X, FileText, Loader2, ExternalLink, Upload, Camera, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { openFileLink, saveFile, saveFromUrl } from "@/lib/nativeFiles";
import { toast } from "sonner";

export type FormAttachment = { path: string; name: string; size?: number; table?: string; row?: number };

const BUCKET = "form-attachments";
const MAX_MB = 15;

export async function openAttachment(a: FormAttachment) {
  try {
    await openFileLink(async () => {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(a.path, 300);
      if (error) throw error;
      return data.signedUrl;
    });
  } catch (e: any) {
    toast.error("Could not open the document: " + (e?.message ?? ""));
  }
}

/** Save one attachment to the device (phone app: save/share sheet). */
export async function downloadAttachment(a: FormAttachment) {
  try {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(a.path, 300);
    if (error) throw error;
    await saveFromUrl(data.signedUrl, a.name || a.path.split("/").pop() || "file");
  } catch (e: any) {
    toast.error("Could not download: " + (e?.message ?? ""));
  }
}

/** All attachments in one .zip ("#3 - bill.pdf" keeps the row number). */
export async function downloadAllAttachments(list: FormAttachment[], zipName: string) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  for (const a of list) {
    const { data, error } = await supabase.storage.from(BUCKET).download(a.path);
    if (error || !data) { toast.error(`Skipped ${a.name}: ${error?.message ?? "not found"}`); continue; }
    let n = `${a.row ? `#${a.row} - ` : ""}${a.name || a.path.split("/").pop()}`.replace(/[\\/:*?"<>|]/g, "_");
    const base = n;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = base.replace(/(\.[^.]*)?$/, ` (${i})$1`);
    used.add(n.toLowerCase());
    zip.file(n, data);
  }
  if (!used.size) return;
  await saveFile(await zip.generateAsync({ type: "blob" }), zipName.endsWith(".zip") ? zipName : `${zipName}.zip`);
}

/** Upload / remove documents while filling the form. */
export function FormAttachmentsEditor({ value, onChange, max, label, userId, compact }: {
  value: FormAttachment[]; onChange: (v: FormAttachment[]) => void; max: number; label?: string; userId: string; compact?: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [fresh, setFresh] = useState<string[]>([]);   // uploaded in this session (safe to delete on remove)

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = max - value.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) toast.error(`You can attach up to ${max} documents`);
    setUploading(true);
    const added: FormAttachment[] = [];
    for (const f of list) {
      if (f.size > MAX_MB * 1024 * 1024) { toast.error(`${f.name} is larger than ${MAX_MB} MB`); continue; }
      const path = `${userId}/${Date.now()}_${f.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false });
      if (error) { toast.error(`Could not upload ${f.name}: ${error.message}`); continue; }
      added.push({ path, name: f.name, size: f.size });
    }
    setUploading(false);
    if (added.length) { onChange([...value, ...added]); setFresh((f) => [...f, ...added.map((a) => a.path)]); }
  };

  const remove = async (a: FormAttachment) => {
    onChange(value.filter((x) => x.path !== a.path));
    // tidy up only files uploaded in this session — saved ones stay until the form is resubmitted
    if (fresh.includes(a.path)) await supabase.storage.from(BUCKET).remove([a.path]).catch(() => {});
  };

  return (
    <div>
      <p className={compact ? "mb-1 text-[11px] font-medium text-ink-muted" : "mb-1.5 text-sm font-semibold text-ink-primary"}>
        {label ?? "Attachments"} <span className="font-normal text-ink-muted">({value.length}/{max})</span>
      </p>
      <div className="space-y-2">
        {value.map((a) => (
          <div key={a.path} className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
            <FileText className="h-4 w-4 shrink-0 text-ink-muted" />
            <button type="button" onClick={() => openAttachment(a)} className="min-w-0 flex-1 truncate text-left text-ink-primary hover:underline">{a.name}</button>
            <button type="button" onClick={() => remove(a)} className="rounded p-1 text-ink-muted hover:text-destructive hover:bg-destructive/10" aria-label={`Remove ${a.name}`}>
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
        {value.length < max && (
          <div className="flex gap-2">
            <label className={`flex min-w-0 flex-1 items-center gap-2 rounded-md border border-dashed border-border bg-background ${compact ? "px-2.5 py-2" : "px-3 py-3"} text-sm ${uploading ? "opacity-60" : "cursor-pointer hover:bg-muted/40"}`}>
              {uploading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-muted" /> : <Upload className="h-4 w-4 shrink-0 text-ink-muted" />}
              <span className="text-ink-secondary">{uploading ? "Uploading…" : "Upload photos, PDF or files"}</span>
              <input type="file" multiple accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv" className="hidden" disabled={uploading}
                onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
            </label>
            <label className={`flex shrink-0 items-center gap-2 rounded-md border border-dashed border-border bg-background ${compact ? "px-2.5 py-2" : "px-3 py-3"} text-sm ${uploading ? "opacity-60" : "cursor-pointer hover:bg-muted/40"}`}>
              <Camera className="h-4 w-4 text-ink-muted" />
              <span className="text-ink-secondary">Take photo</span>
              <input type="file" accept="image/*" capture="environment" className="hidden" disabled={uploading}
                onChange={(e) => { pick(e.target.files); e.target.value = ""; }} />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

/** Read-only list on the request viewer. */
export function FormAttachmentsList({ value, zipName = "attachments" }: { value?: FormAttachment[] | null; zipName?: string }) {
  const [zipping, setZipping] = useState(false);
  if (!value?.length) return null;
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink-primary">
          <Paperclip className="h-4 w-4" /> Attachments ({value.length})
        </p>
        {value.length > 1 && (
          <button type="button" disabled={zipping}
            onClick={async () => { setZipping(true); try { await downloadAllAttachments(value, zipName); } catch (e: any) { toast.error("Could not download: " + (e?.message ?? "")); } finally { setZipping(false); } }}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-muted disabled:opacity-60">
            {zipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} {zipping ? "Preparing…" : "Download all (.zip)"}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {value.map((a) => (
          <div key={a.path} className="inline-flex max-w-full items-stretch overflow-hidden rounded-md border border-border bg-muted/30 text-sm text-ink-primary">
            <button type="button" onClick={() => openAttachment(a)} title="Open"
              className="inline-flex min-w-0 items-center gap-1.5 px-3 py-1.5 hover:bg-muted">
              <FileText className="h-4 w-4 shrink-0 text-ink-muted" />
              <span className="truncate max-w-[200px]">{a.row ? `#${a.row} · ` : ""}{a.name}</span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            </button>
            <button type="button" onClick={() => downloadAttachment(a)} title="Download" aria-label={`Download ${a.name}`}
              className="border-l border-border px-2 text-ink-muted hover:bg-muted hover:text-ink-primary">
              <Download className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
