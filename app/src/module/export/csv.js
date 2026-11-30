// CSV export (SA-22) — the same table the PDF prints: the page's columns plus the detail columns reportColumns adds, for the rows
// the table is showing (its `where`, segments, period, search and filters applied). Never every column or every row of the entity.
// Every cell is neutralised against spreadsheet formula injection (OWASP): a value starting with = + - @ tab or CR gets a leading '.
import { reportColumns, cellText } from './describe';

export const FORMULA_START = /^[=+\-@\t\r]/;
/** One quoted CSV cell; a would-be formula is prefixed with ' so Excel / Sheets show it as text. */
export function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
/** Header + rows for one export snapshot (TableBlock's useExportTable), over `rows` (the filtered rows, or the selected ones). */
export function tableCsv(s, rows, t) {
  const cols = reportColumns(s, t);
  const value = (c, r) => (c.type === 'due' ? cellText(c, r, s.ent, t) : r[c.key]);
  return [cols.map((c) => csvCell(c.header)).join(','), ...(rows ?? []).map((r) => cols.map((c) => csvCell(value(c, r))).join(','))].join('\n');
}
/** The page CSV: every table on the page, each as on screen; two or more tables are separated by a blank line and their title. */
export function pageCsv(snaps, t) {
  const list = snaps ?? [];
  if (list.length === 1) return tableCsv(list[0], list[0].rows, t);
  return list.map((s) => `${csvCell(t(s.label ?? ''))}\n${tableCsv(s, s.rows, t)}`).join('\n\n');
}
/** Hand the viewer a .csv (UTF-8 with BOM so Excel reads ₹ and Indic text). */
export function saveCsv(text, name) {
  const blob = new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name}_${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
