# Kernel changes — pagination and record caps (2026-11-30)

Owner requirement: page-size selector, totals and next/previous work the same on every list; no hard record caps.
All are kernel files in app/src; each is a kernel request upstream (kit rule 11).

- components/Pager.jsx (new) — the one pager: page-size select, "Showing a to b of N entries", previous / next, n / m. Options are
  10 / 50 / 100 / 200 plus the list's own initial size (so a 5- or 12-row list shows its real value). Also exports `usePager(rows, size)`
  (slice + index + size; resets to page 1 when rows or size change, never past the end) and `ShowAll` (in-place "Show all N" toggle).
- components/DataTable.jsx — footer replaced by `<Pager>`; local PAGE_SIZE_OPTIONS and unused imports removed; page index resets on
  size change and is clamped if data shrinks. (Left uncommitted: another agent has edits in this file.)
- module/blocks/CardGrid.jsx — paged with the same Pager (default 12 per page, `card.page_size` overrides).
- module/Sections.jsx — drawer `related` (compact): no slice(0,8), standard pager (page size `limit ?? 5`); `list` and `timeline` sections keep a
  preview (`limit` ?? 5 / 20) with "Show all N" toggle instead of dropping rows.
- module/blocks/Queue.jsx — preview limit stays (8, or 3 in a panel); per group "Show all N" reveals every row in place; "View all" link kept; counts unchanged.

Not changed (config-driven previews, each with a link or a full view elsewhere): OverviewPage "Recent activity" (os.yaml recent.limit 6),
Feed block default 10 / `limit`, chart top-N (`chart.limit`), Calendar 2 items per day with "+n", global search 5 per group, tags `max`.
Grouped and Kanban views have no cap (verified: no slice/limit in Grouped.jsx, Kanban.jsx; table timeline view passes limit = all rows).
Test: tests/ui_pagination.spec.py -> evidence/ui-pagination.txt.
