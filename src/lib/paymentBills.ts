// Where a payment's bill file lives.
// Bills from an approved expense claim stay in the forms' storage: "form-attachments:<path>".
// "nobill/…" = a cash expense with no bill; "imported/…" = a line from a bank statement.
const FORM_BILL = "form-attachments:";
export const billLocation = (path: string) =>
  path.startsWith(FORM_BILL) ? { bucket: "form-attachments", path: path.slice(FORM_BILL.length) } : { bucket: "payment-bills", path };
export const hasBillFile = (path?: string | null) => !!path && !path.startsWith("imported/") && !path.startsWith("nobill/");
