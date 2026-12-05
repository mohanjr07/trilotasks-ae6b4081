import { supabase } from "@/integrations/supabase/client";
import { saveFromUrl } from "@/lib/nativeFiles";

// Where a payment's bill file lives.
// Bills from an approved expense claim stay in the forms' storage: "form-attachments:<path>".
// "nobill/…" = a cash expense with no bill; "imported/…" = a line from a bank statement.
const FORM_BILL = "form-attachments:";
export const billLocation = (path: string) =>
  path.startsWith(FORM_BILL) ? { bucket: "form-attachments", path: path.slice(FORM_BILL.length) } : { bucket: "payment-bills", path };
/** Save a bill / payment receipt to the device (browser download; phone app: save/share sheet). */
export async function downloadBillFile(path: string, name?: string | null) {
  const loc = billLocation(path);
  const { data, error } = await supabase.storage.from(loc.bucket).createSignedUrl(loc.path, 300);
  if (error) throw error;
  const base = (loc.path.split("/").pop() || "file").replace(/^\d{10,}[-_]/, "");
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".")) : "";
  let fileName = (name || base).trim();
  if (ext && !fileName.toLowerCase().endsWith(ext.toLowerCase())) fileName += ext;
  await saveFromUrl(data.signedUrl, fileName);
}
export const hasBillFile = (path?: string | null) => !!path && !path.startsWith("imported/") && !path.startsWith("nobill/");
