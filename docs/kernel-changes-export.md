# Kernel changes — Export: Print + Download PDF (UI brief item 8)

Kernel request upstream (kit rule 11): these generated files were changed in place.

| File | What | Why |
|---|---|---|
| app/package.json, app/package-lock.json | Added exact `jspdf@4.2.1`, `jspdf-autotable@5.0.9`, `html-to-image@1.11.13` (bundled, loaded only on click; no CDN, no network call) | real client-side .pdf; chart capture |
| app/src/module/Page.jsx | The "Export" button is now `ExportMenu` (Print · Download PDF · Download CSV — the old CSV export kept as the third item) | 8 |
| app/src/module/OverviewPage.jsx | `ExportMenu` beside the trend-period switch | 8 |
| app/src/module/blocks/TableBlock.jsx | One line: `useExportTable(...)` publishes the filtered rows/filters/search/period to the export (no filter logic changed) | 8 |
| app/src/module/export/** (new) | registry, describe (filters/period in words, cell text, columns), insights (deterministic), capture (KPI bar, chart PNGs, light tokens), report (model), pdf (jsPDF), print (A4 print layer), ExportMenu | 8 |
| app/src/components/DataTable.jsx | Not changed by this step. It still carries the shell agent's uncommitted search-className edit; left uncommitted for the shell agent. | - |

Notes: PDF text uses Helvetica, so the rupee sign is written "Rs." and non-Latin characters print as "?" (the Print view keeps full Unicode). Charts are PNG captures of the on-screen chart bodies (taken in light theme, behind a "Preparing report..." cover when the app is in dark mode).
Tests: tests/ui_export.spec.py -> evidence/ui-export.txt, sample PDFs in evidence/ui-export/.
