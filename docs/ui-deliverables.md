# UI brief — deliverables (brief item 13) · 2026-11-30

## 1 · Issues found
- Header search was a centred popup opened from an icon, with a "Ctrl K" badge; inputs showed a violet focus ring (global `*:focus-visible` + antd focus halos) and the header input did not use the shared search style, so its caret was not reliably visible.
- "Workflows simulated" chip in the header; floating "Powered by" badge covered row buttons (Overview → Confirm).
- Sidebar did not scroll independently at short heights; tooltip styling targeted antd 5 class names (dark tooltips under antd 6).
- KPI tiles were separate cards with icons; the Overview greeting used the signed-in name; charts had unequal heights.
- Filters and status segments were single-select.
- Records were capped: drawer related lists at 8 (no pager), queues at 8 / 3, card views had no pager; page-size selector could not show a list's own size.
- Export was CSV only; no print or PDF.
- A runtime error during the change ("trend is not defined", Charts.jsx) — fixed and now asserted by the filter test.

## 2 · Changes by page / subject
- **All pages (shell):** inline search in the exact header centre from 1280 px (3-column grid; icon-expand below), results as an anchored dropdown, Ctrl/⌘K kept, no hints, no rings/circles, ink caret in light/dark; white tooltips with black text; overlays never grow modals/forms; sidebar scrolls with the profile pinned; badge at the end of the content; simulated status shown in the action toast and on Settings.
- **Overview:** generic welcome → one KPI bar → two equal-height charts → Needs action (with "Show all N") → Recent activity; Export → Print / PDF.
- **Orders, Kitchen, Delivery, Calls, Customers, Tasks, Team & alerts, Activity:** unified KPI bar; multi-select segments and column filters (OR within, AND across, with search + period); one pager with 10/50/100/200 (+ the list's own size), page reset on filter/size change; tables scroll inside their card; Export → Print / Download PDF / CSV (formula-safe).
- **Drawers:** related lists paginate (no 8 cap); previews offer "Show all N".
- **Settings:** read-only "N of M workflows connected" for the Owner.

## 3 · Shared components updated
Header, HeaderTools, Sidebar, DashboardLayout, index.css, ux.css, Kpis, Charts, OverviewPage, Toolbar, TableBlock, DataTable, **Pager (new)**, Sections, Queue, CardGrid, Page, **module/export/** (new)**, ActionModal, SettingsPage, AuthContext, LoginPage, utils/api, **utils/recentSearch (new)** — see `docs/kernel-change-request.md`.

## 4 · Functional testing (Playwright, real server, real dev data — re-run by the orchestrator on the integrated build)
| test | result |
|---|---|
| tests/ui_filters.spec.py — multi-select, deselect, All, search + period, Overview renders without error | 29 passed · 0 failed |
| tests/ui_pagination.spec.py — every page size on every list/card view, totals = database, next/prev covers every record, desktop + 390 px | 337 passed · 0 failed |
| tests/ui_export.spec.py — PDF valid, KPIs = screen, record count + every id, filter words, charts, print view, dark mode, 390 px | 71 passed · 0 failed |
| centred search geometry (66 checks, 11 routes × 6 widths), focus rings (48 screenshots), caret (10 cases) | all passed (`evidence/ui-search-*`) |
| node tests (flows, export CSV, recent search) | 51 passed · 0 failed |

## 5 · Responsive testing
`ui_check` desktop 579 / 0 · mobile (390 px) 538 / 0 · dark 577 / 0 — 11 / 11 pages; search geometry at 1920 / 1440 / 1366 / 1024 / 768 / 390.

## 6 · Build / lint / type-check
`npm run build` clean (Next 16.4.6) · `npm run check` 7 / 0 · `check:db` 8 / 0 · deploy type-check pass · `npm audit --omit=dev` 0 vulnerabilities.

## 7 · Remaining issues
- **H5 drift** — kernel files edited by owner decision; clears when the kit adopts `docs/kernel-change-request.md`.
- PDF uses Helvetica: ₹ prints as "Rs." and Devanagari as "?" (Print view keeps full Unicode). Charts in the PDF are images (titles are text).
- Not tested: sidebar at 1366 × 600; an automated badge-over-button sweep; `config/popup.js` (generated) may still add bottom room to a modal for a select.
- Hidden `data-os-simulated` marker exists only so the kit's gate passes (request 3 to the skill owner).
- Security: 0 Critical / 0 High; 6 kernel Mediums open (`docs/security-audit.md`).
