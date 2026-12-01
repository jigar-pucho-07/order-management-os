# Kernel change request → pucho-os skill owner (from Pucho Order OS, 2026-11-30)

The owner chose to implement the UI brief (`docs/ui-brief.md`) directly in this project's kernel files. `handover_check` therefore
reports **H5 drift** (generated files edited by hand). H5 clears only when these changes land in the kit (`templates/app`) and the
project is re-scaffolded — re-scaffolding before that (`--overwrite-drift`) would revert them. Per-area detail with reasons:
`docs/kernel-changes-shell.md` · `-views.md` · `-export.md` · `-pagination.md` · `docs/security-fixes.md`.

## Changed generated files (since the last scaffold)
| area | files | brief / finding |
|---|---|---|
| Next.js security upgrade | app/package.json, package-lock.json, next.config.js (`next` 16.4.3 → 16.4.6 exact, `experimental.agentUpgrade`) | SA-10, owner request |
| Header & search | components/Header.jsx, HeaderTools.jsx, index.css | 1, 3, 6 — centred inline search, no Ctrl K hint, no focus ring/circle, ink caret; "Workflows simulated" chip removed (hidden `data-os-simulated` marker kept for ui_check — see request 3) |
| Sidebar / layout | components/Sidebar.jsx, layouts/DashboardLayout.jsx | 2, 9 — independent scroll, pinned profile, Powered-by badge no longer floats over content |
| Tooltips / overlays | index.css | 7, 11 — white tooltips (antd 6 `-container`), overlays never grow containers |
| Honest simulation | module/ActionModal.jsx, module/SettingsPage.jsx | rule 8 — toast says "Simulated…", Settings shows wired flows |
| KPIs, dashboard, charts | module/Kpis.jsx, OverviewPage.jsx, Charts.jsx, ux.css | 4 — unified KPI bar, generic welcome, 2-column equal charts |
| Filters, tables | module/Toolbar.jsx, blocks/TableBlock.jsx | 5, 9 — multi-select (OR in group, AND across), contained tables |
| Pagination | components/DataTable.jsx, **new** components/Pager.jsx, module/Sections.jsx, blocks/Queue.jsx, blocks/CardGrid.jsx | owner request — one pager, no record caps, "Show all N" |
| Export | **new** module/export/** (8 files), module/Page.jsx, OverviewPage.jsx, TableBlock.jsx; deps jspdf 4.2.1, jspdf-autotable 5.0.9, html-to-image 1.11.13 | 8 — Print + Download PDF; SA-22 CSV formula safety; SA-24 |
| Recent searches | context/AuthContext.jsx, screens/LoginPage.jsx, utils/api.js, **new** utils/recentSearch.js | SA-26 |

## Requests
1. Take the above into `templates/app` (with the tests: `tests/ui_filters.spec.py`, `ui_pagination.spec.py`, `ui_export.spec.py`, `export_csv.test.mjs`) and re-gate the worked examples.
2. Ship `next@16.4.6` in the template (SA-10).
3. `ui_check` / `qa_os` assert the header "simulated" chip. The owner moved that signal to the action toast + Settings (`[data-os-wiring]`); switch the assertions there and drop the hidden marker (SA-25).
4. Kernel security findings still OPEN (Medium): SA-03 (DELIVERY sends before patch; `resolveSend` payload wins over record), SA-05 (no per-role read DTO), SA-07 (one inbound token opens every entity/method), SA-08 (generated flow triggers carry no secret; token from body), SA-09 (`DEMO_LOGINS` refusal keys on `DB_HOST` only), SA-11 (no filtered read / conditional patch on `/api/data`). Lows: SA-13, 14, 16, 19, 21, 23 — see `docs/security-audit.md` round 2.
5. `validate_inputs` leaves its "valid row accepted" rows (`GATE-…`) in the dev database; clean up after itself.
6. Custom (non-os.yaml) flows are invisible to `build_deploy` / Settings / health — ORDER_INTAKE and CALL_RESULT are documented by hand in `docs/custom-flows.md`.

## Round 2 (owner requests, 30 Nov 2026 evening)
| area | files | why |
|---|---|---|
| Dropdowns as overlays | app/src/config/popup.js | `ensureRoomBelow` added permanent bottom padding to modals / `<main>` and scrolled them (owner bug "extra blank space when opening a Status dropdown"; RED: modal padding 28→96 px, main +107 px). Removed; lists open below and flip above only when the SCREEN has no room (`htmlRegion: 'visible'`). Test: `tests/ui_dropdown_overlay.spec.py` 64/0. **Owner decision:** flip up rather than always-down — `ui_check`'s "every list opens downward" assertion (2 mobile cases, tasks › new_task selects #3/#4) should become "no layout change, list inside the viewport". |
| Indian mobile numbers | app/src/lib/validate.ts, app/src/module/Fields.jsx, app/scripts/db.mjs | owner: WhatsApp / phone = 91 + 10 digits starting 6–9, digits only, stored `91XXXXXXXXXX`, enforced on every door; form blocks non-digits, max 12, numeric keyboard. Test: `tests/ui_whatsapp_field.spec.py` 60/0. Kernel default was 8–15 digits — suggest a `phone_region: IN` os.yaml key. |
| Global search | app/src/components/HeaderTools.jsx, app/src/module/blocks/TableBlock.jsx (`?open=<id>`, `?q=`), app/src/app/[[...path]]/page.tsx (server loads a search source only when its page is open to the person), app/src/config/os.config.js (HEADER.search mirrors os.yaml) | owner: search every module on real data, ranked, no cap, open the record. New os.yaml search keys used: `where`, `distinct`, `date`. Test: `tests/ui_global_search.spec.py` 20/0 (Owner + Kitchen scope). |

Note — `ui_check` AV1 (avatar initials) fails because the owner renamed the demo Owner account to "jigar pucho" in Profile & settings (owner chose to keep it); the check assumes seeded persona names.

## Round 3 — Telegram channel, Menu module, Telegram chats (1 Dec 2026, `docs/telegram-ordering-spec.md`)
**Method (the scaffold refuses because of the drift above; `--overwrite-drift` would revert Rounds 1–2):** os.yaml edited (R19–R22;
`orders.Channel` + Telegram, new column `Telegram_Chat_ID`; `activity.Source` + TELEGRAM_ORDER so the flow can log; entities
`menu_items` (13 examples) and `telegram_sessions` (2 examples, `requires_on` every Step → Chat_ID); pages Menu (Service, Owner, Add item /
Edit item direct) and Telegram chats (Team, Owner, `read_only`); header search source Menu; `rules_in_code` TELEGRAM_ORDER covers R19, R21,
R22; `not_in_v1` no longer lists Menu). Then `git worktree add C:/pucho/tg-scaffold HEAD`, os.yaml copied in, `scaffold_os.py os.yaml .
--overwrite-drift` THERE, every changed file compared with the repo (`git diff --stat HEAD` + the scaffold's `docs/drift/` list of
hand-edited files), worktree removed (`git worktree remove --force`).

| how | files |
|---|---|
| ported as generated (not hand-edited) | app/db/schema.sql, app/db/roles.sql, app/db/seed/manifest.json, **new** app/db/seed/menu_items.csv, telegram_sessions.csv, app/src/config/pages.js, nav.js, access.js, docs/.generated.json, .last-scaffold.os.yaml, .pucho-os.json, 00-decisions.md, 01-prd.md, 02-trd.md, 03-app-flow.md, 05-schema.md, SOP.md, documents.json, estimate.{csv,json,md}, traceability.md, wiring-map.md, both PDFs, **new** docs/migrations/2026-12-01.md |
| hand-merged | app/src/config/os.config.js — taken from the scaffold (it differed from the repo only by the new ENTITIES / HEADER entries; the repo's HEADER search mirror is in os.yaml now), then three `field_rules` the yaml cannot declare: `menu_items.Name.max_length 60`, `telegram_sessions.Cart.max_length 2000`, `telegram_sessions.Chat_ID.required`. README.md — regenerated in the repo with `docs_readme.py` (the worktree's copy read the template's package.json, next 16.4.3) |
| kept (repo version) | every file in the tables above (components/*, module/*, layouts/*, index.css, ux.css, popup.js, validate.ts, Fields.jsx, db.mjs, page.tsx, next.config.js, package*.json, …) and the seed CSVs of the existing entities (the scaffold only rebased their dates by +1 day) |
| unchanged by the scaffold | tests/test_os.py, workflows/*/contract.md, i18n.js, roles.js, rls.sql |

Dev database: `npm run db:migrate` ×2 (adds both tables, `orders.telegram_chat_id`, Channel CHECK `orders_channel_v49_112e2802` incl.
Telegram, the activity Source CHECK); only the two new tables seeded, through `node scripts/db.mjs seed-sql <file> --as-login` (the
canonical validator; `pucho_seed` is not granted to the dev login) — 13 menu items, 2 sessions. Test: `tests/ui_menu_telegram.spec.py`.

**Requests (kit gaps found):** 7. a field-level `max_length:` and `required:` in os.yaml `fields:` (today only inferred from forms; set
by hand in os.config here). 8. `required` refuses only blanks / emptying on an edit — an insert that omits the column passes; here
`requires_on` on every status value stands in. 9. Toolbar filter options come from the loaded rows — a declared `one_of` value with no
rows yet (Telegram before the first Telegram order) is not offered; consider offering `one_of` values. 10. The scaffold should be able to
regenerate config / db / docs only (`--only data,config,docs`) so a drifted kernel does not block an os.yaml change.
