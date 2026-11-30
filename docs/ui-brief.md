# UI brief (owner, 2026-11-30) — verbatim requirements, numbered as given

Decisions taken with the owner the same day:
- Implement directly in this project's kernel files (app/src/components, app/src/module, app/src/layouts, CSS). Log every changed
  generated file in docs/kernel-changes-<area>.md for the skill owner (kit rule 11 — the change is a kernel request upstream).
- "Workflows simulated": remove the header chip, but stay honest (kit rule 8): an action that ran simulated still says so in its result
  toast ("Simulated — WhatsApp not sent" style), and Settings / health still show which flows are wired.
- Item 2's "Add Lead" button does not exist in this OS (no leads); the sidebar has no CTA — nothing to remove, note it.

1. GLOBAL SEARCH UI & FUNCTIONALITY — inline search input in the top header beside the page title (no centered popup / modal);
   proper width/height/placeholder; no blue/purple focus rings or circular decorations around the icon; no visible Ctrl+K hint
   anywhere (keep the shortcut working); keep results, suggestions and navigation; caret clearly visible, not clipped, good contrast
   light + dark; same styling for every search input.
2. SIDEBAR — independently scrollable; user profile fixed at the bottom; no clipping/overlap; works desktop/tablet/mobile; routes and
   permissions unchanged.
3. HEADER — remove simulation indicators (see decision above); clean alignment; spacing between title, search, actions, theme toggle,
   notifications.
4. DASHBOARD LAYOUT — generic welcome message below the header divider WITHOUT the user's name; KPI cards directly below; single row on
   desktop; one unified horizontal container with equal sections and subtle vertical separators (no separate rounded cards, no icons,
   no individual borders/shadows) — on every page; charts directly below KPIs in a balanced two-column layout with equal heights;
   responsive. Real data; keep calculations; keep currency/percent formatting.
5. FILTERS — multi-select where logical (statuses/segments, priorities, sources/channels, roles…): OR within a group, AND across
   groups; clicking a selected value deselects; All/Reset works; counts and selected states kept; works with search and date filters.
   View toggles and date presets stay single-select.
6. SEARCH INPUT DESIGN — consistent across pages; visibility, width, height, alignment; no coloured outlines/circles; consistent hover
   and focus; desktop + mobile; search logic unchanged.
7. TOOLTIPS — real hover tooltips (theme toggle, notifications, everywhere): solid white background in light AND dark mode, clearly
   visible black text, proper positioning/stacking; don't change icons, theme behaviour or badge colours.
8. EXPORT → Print / Download PDF on every relevant page: actual data of the current page respecting filters, search and date range; all
   matching records (not only visible rows) with relevant details; page KPI summary; insights computed from the records (never
   invented — say "not enough data" when so); every chart shown on the page included with its real data, colours, labels, legends;
   title, generation date, date range, section headings; professional tables, page breaks, headers/footers, pagination; concise, no
   duplicates; Print opens a print layout; Download PDF produces a real .pdf file; large datasets paginate.
9. MOBILE / TABLET / DESKTOP — pages, nav, tables (controlled horizontal scroll or cards, never page overflow), forms, buttons, action
   menus, cards, charts, modals, dropdowns, search/filters. Fix letter-by-letter text breaking, overlaps, horizontal overflow, clipping,
   misalignment, wrong widths/heights, extra spacing, broken tables, sidebar visibility.
10. CONSISTENCY — keep the design language, colours (tokens), typography; no redesign; no feature/business-logic removal; keep APIs,
   routes, DB, auth, permissions; reuse shared components and tokens; fix globally.
11. QA — inspect → root cause → implement → reuse → verify desktop/tablet/mobile → test buttons, filters, search, nav, tooltips,
   print, PDF → build, check, type-check → regression. Dropdowns/selects open as overlays: never expand parent containers, modals or
   forms; no blank space, layout shift or unwanted scroll.
12. RULES — no duplicate components, no mock data, no CSS hacks, no placeholders, no claims without verification.
13. DELIVERABLES — issues found · changes by page/subject · shared components updated · functional tests · responsive tests ·
   build/lint/type-check · remaining issues.

## Owner change to item 1 (30 Nov 2026)
Move the global search bar to the exact horizontal centre of the top header on every page: still an inline input (no popup / modal), results dropdown anchored under it, same search functionality, no overlap with the title or the header actions, responsive and consistently positioned whatever the title length.
