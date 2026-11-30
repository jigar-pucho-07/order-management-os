# Kernel changes — data views (UI brief items 4, 5, 9)

Kernel request upstream (kit rule 11): these generated files were changed in place.

| File | What | Why (brief item) |
|---|---|---|
| app/src/module/Kpis.jsx | Strip and tiles replaced by one `KpiBar`: single container, equal sections, hairline separators, no icons, no per-item border/shadow; tone colour on the value, formatting, progress/sub and click-opens-list kept; GlassStatCard no longer used by KPIs | 4 |
| app/src/module/OverviewPage.jsx | Generic "Welcome back." + config greeting (no user name); order: KPIs, charts, Needs action, blocks, Recent | 4 |
| app/src/module/Charts.jsx | Balanced two-column grid, equal card heights per row, plot centred in a flex body; odd last chart spans full width | 4 |
| app/src/module/Toolbar.jsx | Column filters are `mode="multiple"` selects (value = array, shows "Label · n") | 5 |
| app/src/module/blocks/TableBlock.jsx | Segments are an array (OR); column filters arrays (OR within, AND across), AND with search and period; own filter memo replaces `useSearch` (hook untouched, now unused); `?where=` KPI links unchanged | 5 |
| app/src/ux.css | `.os-kpibar*`, `.os-sticky-first` (was referenced but undefined), table containment, multi-select token style, mobile toolbar padding | 4, 5, 9 |

Not changed: Page.jsx (filter state for KPI/`where=` links stays there), DataTable.jsx (already scrolls inside its own container), GlassStatCard.jsx, StatusBadge.jsx.
Tests: tests/ui_filters.spec.py → evidence/ui-filters.txt.
