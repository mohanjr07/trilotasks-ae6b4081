// ─────────────────────────────────────────────────────────────────────────────
//  attendanceExport.ts
//  Downloads whatever the Attendance page is showing as an .xlsx file.
// ─────────────────────────────────────────────────────────────────────────────
import ExcelJS from "exceljs";
import { saveFile } from "@/lib/nativeFiles";

export type ExportColumn = { header: string; key: string; width?: number };

export async function exportRowsToExcel(
  fileName: string,
  sheetName: string,
  title: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName.slice(0, 31));

  // Title row
  ws.mergeCells(1, 1, 1, columns.length);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14 };
  titleCell.alignment = { horizontal: "center" };

  // Header row
  const header = ws.getRow(2);
  columns.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    ws.getColumn(i + 1).width = c.width ?? 16;
  });
  header.height = 20;

  // Data rows
  rows.forEach((r, idx) => {
    const row = ws.getRow(idx + 3);
    columns.forEach((c, i) => {
      const v = r[c.key];
      row.getCell(i + 1).value = v === null || v === undefined ? "" : (v as ExcelJS.CellValue);
    });
  });

  // Borders
  for (let r = 2; r <= rows.length + 2; r++) {
    for (let c = 1; c <= columns.length; c++) {
      ws.getCell(r, c).border = {
        top: { style: "thin" }, left: { style: "thin" },
        bottom: { style: "thin" }, right: { style: "thin" },
      };
    }
  }
  ws.views = [{ state: "frozen", ySplit: 2 }];

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  await saveFile(blob, fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`);
}

// ── Workbook with several sheets (e.g. a Summary + one sheet per employee) ──────
export type ExportSheet = {
  name: string;                         // sheet tab name (cleaned + made unique here)
  title: string;                        // big title on row 1
  subtitle?: string;                    // small line on row 2
  columns: ExportColumn[];
  rows: Record<string, unknown>[];      // a row may carry _fill: "red" | "green" | "grey" | "amber" | "blue" and _link: sheet name
  totals?: Record<string, unknown>;     // bold row at the bottom
};

const FILLS: Record<string, string> = {
  red: "FFFDE2E2", green: "FFDCFCE7", grey: "FFF1F5F9", amber: "FFFEF3C7", blue: "FFDBEAFE",
};

export function sheetSafeName(name: string, used: Set<string>) {
  const base = (name.replace(/[[\]:*?/\\']/g, " ").replace(/\s+/g, " ").trim() || "Sheet").slice(0, 31);
  let n = base, i = 2;
  while (used.has(n.toLowerCase())) { const s = ` (${i++})`; n = base.slice(0, 31 - s.length) + s; }
  used.add(n.toLowerCase());
  return n;
}

export async function exportWorkbook(fileName: string, sheets: ExportSheet[]) {
  const wb = new ExcelJS.Workbook();
  const thin = { style: "thin" as const, color: { argb: "FFCBD5E1" } };
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31));
    const n = s.columns.length;
    ws.mergeCells(1, 1, 1, n);
    const t = ws.getCell(1, 1);
    t.value = s.title; t.font = { bold: true, size: 14 }; t.alignment = { horizontal: "left" };
    ws.getRow(1).height = 22;
    ws.mergeCells(2, 1, 2, n);
    const st = ws.getCell(2, 1);
    st.value = s.subtitle ?? ""; st.font = { italic: true, size: 10, color: { argb: "FF64748B" } };

    const header = ws.getRow(3);
    s.columns.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2563EB" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = { top: thin, left: thin, bottom: thin, right: thin };
      ws.getColumn(i + 1).width = c.width ?? 14;
    });
    header.height = 22;

    const all = s.totals ? [...s.rows, { ...s.totals, _total: true }] : s.rows;
    all.forEach((r, idx) => {
      const row = ws.getRow(idx + 4);
      s.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        const v = r[c.key];
        if (i === 0 && typeof r._link === "string") {
          cell.value = { text: String(v ?? ""), hyperlink: `#'${r._link}'!A1` } as ExcelJS.CellValue;
          cell.font = { color: { argb: "FF2563EB" }, underline: true };
        } else {
          cell.value = v === null || v === undefined ? "" : (v as ExcelJS.CellValue);
        }
        cell.border = { top: thin, left: thin, bottom: thin, right: thin };
        cell.alignment = { vertical: "middle", horizontal: i < 2 ? "left" : "center" };
        const fill = r._total ? "FFE2E8F0" : typeof r._fill === "string" ? FILLS[r._fill] : undefined;
        if (fill) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
        if (r._total) cell.font = { bold: true };
      });
    });
    ws.views = [{ state: "frozen", ySplit: 3 }];
    ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  await saveFile(blob, fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`);
}
