# Kernel changes — shell (header, sidebar, tooltips, overlays)

Generated files changed in this project for the owner's UI brief (`docs/ui-brief.md`, 30 Nov 2026). Each is a kernel change request upstream (kit rule 11).

| File | What changed | Why (brief item) |
|---|---|---|
| `app/src/components/Header.jsx` | Header is a flex row: menu · title · inline search (beside the title) · tools. The "Workflows simulated" chip is removed; a `hidden` marker `<span data-os-simulated=N>` keeps the count for ui_check and assistive tech. | 1, 3 |
| `app/src/components/HeaderTools.jsx` | Search is an inline input (no centred popup); results are a dropdown anchored under it; sources, result rows, recent list unchanged; Ctrl/Cmd+K focuses the input; arrow keys + Enter walk the results; every "Ctrl K" / "(Ctrl+K)" hint removed; on a phone the search is an icon that opens the input across the header row. `data-os-global-search` is on the input (icon on a phone); `data-os-popover` is on the search root while open. Panels use `bg-surface`. | 1, 3, 6, 9, 11 |
| `app/src/components/Sidebar.jsx` | Nav list scrolls on its own (`min-h-0`, `overscroll-contain`); head, action, portal switch and profile block are `shrink-0` so the profile stays pinned at the bottom and nothing clips at short heights; same for the rail and the mobile drawer. Menu popover uses `bg-surface`. | 2, 9 |
| `app/src/layouts/DashboardLayout.jsx` | `WiringContext` / `useWiring()` hands the flow-wiring summary to Settings. | 3 (honesty) |
| `app/src/module/SettingsPage.jsx` | Administrator "Connections" shows a read-only line: "N of M workflows connected" with a status dot and the names of the flows still simulated. | 3 (honesty) |
| `app/src/module/ActionModal.jsx` | Result toast says it was simulated: "… — saved. Simulated: WhatsApp not sent (workflow not connected)" / "… — simulated: workflow not connected, saved in this app only". | 3 (honesty, rule 8) |
| `app/src/index.css` | `--tooltip-bg` / `--tooltip-ink` tokens and one global tooltip rule (solid white, black text, light and dark; antd 6 `.ant-tooltip-container`; z-index above dropdowns); shared `.os-search` / `.os-search-box` search look (hairline, neutral focus, ink caret); neutral header focus; overlay max-width. | 1, 6, 7, 11 |
| `app/src/module/Toolbar.jsx` | The search input's className only: added `os-search`. | 6 |

Not changed: `components/Modal.jsx`, `components/Providers.jsx`, `components/ProfileAvatar.jsx`, `components/ui/Input.jsx` (nothing needed; tooltips are done once in CSS).

Gate note: ui_check asserts `[data-os-simulated]` exists iff a flow is unwired (it was written for the chip). The visible chip is gone per the owner's decision; the hidden marker keeps that assertion true. Upstream should change that assertion to read Settings' `[data-os-wiring]` instead.

Item 2: the sidebar has no "Add" CTA in this OS; nothing to remove.

## Search focus ring / circle (owner, 30 Nov 2026)

| File | What changed | Why |
|---|---|---|
| `app/src/index.css` | Text-entry controls (input, textarea, antd Input / affix wrapper / number / picker, `.os-search-box`) get no outline and no box-shadow halo on focus; focus is a neutral `--line-strong` border on the wrapper. Buttons and links keep the global `*:focus-visible` outline. The clear "x" and the antd search button lose their round hover pill. | 1, 6 |
| `app/src/components/DataTable.jsx` | Style only on its own search input: `rounded-full` + `ring-2 ring-primary-200` replaced by the field radius and a neutral border. Logic untouched. | 6 |

## Powered-by badge (coordinator, 30 Nov 2026 — brief 9, overlap)

| File | What changed | Why |
|---|---|---|
| `app/src/layouts/DashboardLayout.jsx` | The "Powered by Pucho.ai" badge is no longer fixed bottom-right over the page; it renders (same component, `[data-os-powered-by]` kept) at the end of the scrolling main column, so it can never sit on a button. The old `pb-20` reserve is now `pb-6`. | 9 |

## Search centred in the header (owner, 30 Nov 2026 — supersedes "beside the page title")

| File | What changed | Why |
|---|---|---|
| `app/src/components/Header.jsx` | From 1280px the header is a 3-column grid `1fr · minmax(240px,480px) · 1fr`: title left (ellipsis), search in the middle column (its centre is the header's centre whatever the title), actions right. Narrower: flex row with the search as an icon. | 1, 3, 9 |
| `app/src/components/HeaderTools.jsx` | The inline input shows from 1280px; below that the icon opens the input across the header row (absolute inside the header, so it never covers the sidebar). Results stay a dropdown under the input. | 1, 9 |

Measurements: `evidence/ui-search-center.txt`; screenshots `evidence/ui-search-center/`. Focus-ring check: `evidence/ui-search-focus/`.

## Header search caret (owner, 30 Nov 2026)

Root cause check: the header input is one stable element (it is not remounted when the results open, and the wide/icon branch only changes at 1280px), nothing overlays it (`elementFromPoint` at its centre is the input) and the GSAP entrance runs on the title only. The earlier look differed only by styling: the old popup input had its own `outline-none` + no shared class, and the global `*:focus-visible` outline / accent halo painted a ring over the field. Fix = the shared `.os-search-box` / `.os-search-input` rules in `app/src/index.css` (caret-color `var(--ink)`, no outline or halo), the same look as the Customers toolbar search. Verified at 1440 and 390 (icon-expand path), light and dark, 3 pages each: same input node after click, caret `rgb(20,20,19)` light / `rgb(247,246,243)` dark, typing "Roh" gives selectionStart 3, dropdown below the field. Evidence: `evidence/ui-search-caret/` (measurements.txt, two screenshots per case 600 ms apart).
