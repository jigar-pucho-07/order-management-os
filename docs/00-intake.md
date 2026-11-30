# 00 · Intake — Pucho Order OS

Kit: pucho-os 5.1.2 · Date: 2026-11-30 · Mode: **product** (`os.mode: product`)

## Sources read
| source | what it gave |
|---|---|
| `../Order Management System.json` (n8n, 25 nodes) | the automation: 3 order webhooks (Website / Zomato / Swiggy) → normalise → log → WhatsApp owner + kitchen → Sarvam confirmation call → callback: confirmed → kitchen "Start preparing" / not confirmed → owner "Cancelled" → "Mark delivered" → customer review WhatsApp; Telegram error alerts |
| `../order_management_crm.html` ("THE PASS — Operations Console") | the screens: Dashboard (KPIs, Orders last 7 days, Orders by channel, Needs attention, Recent activity, Team), Orders (channel / date filters, detail drawer, Mark delivered), Customers (sort by recent / spend / orders, order history), Confirmation calls (transcript), Tasks (board To Do / In Progress / Done, title, description, assignee, priority, due date, linked order), Settings (business name, owner & kitchen WhatsApp, review link, kitchen address, notification toggles, staff) |

## Intake answers (AskUserQuestion, 2026-11-30)
| # | question | answer |
|---|---|---|
| 3 | Data home | **The OS's own PostgreSQL.** Google Sheet dropped; flows write back through `/api/data`. |
| 2 | Who signs in | **Owner + kitchen + delivery.** Owner = admin (everything); kitchen = confirmed orders to prepare; delivery = mark delivered. Customers never sign in (WhatsApp + call only). |
| 5 | Stage | **Clickable demo on sample data.** |
| 6 | For whom | **Pucho product for restaurants / cloud kitchens** — invented demo business, product brand, reusable per buyer (one deployment + one DB per buyer). |
| 7 | Look | Not asked — default: Pucho Design System look, keeping the reference console's **layout and interactions** (KPI row, channel filters, detail drawer, task board, call transcript). |

## Hard locks found
- n8n + Google Sheets + Telegram → replaced by Next.js + PostgreSQL + Pucho Studio flows (answered: OS database).
- Local tools: **no PostgreSQL** on this machine (`psql` missing) and **Playwright Chromium** not installed — both needed for the step 3 gates. Windows long paths off → the OS lives in a short sub-folder `pucho-order-os/`.

## Build brief
**Build.** *Pucho Order OS* — one console where a restaurant / cloud kitchen sees every order from its website, Zomato and Swiggy in one list,
gets each order confirmed by an AI phone call before the kitchen cooks, and asks every delivered customer for a review — without anyone typing a message.
- **Outcome:** no order is cooked before the customer confirms it; owner and kitchen hear about every order in seconds; every delivered order gets a review request.
- **Roles:** Owner (admin, all pages, settings, users), Kitchen (prep queue: confirmed orders → mark ready; tasks), Delivery (ready orders → mark delivered).
- **Data home:** the OS's PostgreSQL — Orders, Order items (as a summary line in v1), Customers, Confirmation calls, Tasks, Activity/audit, Settings.
- **Automatic:** order capture (3 doors), owner + kitchen WhatsApp, AI confirmation call trigger, confirmation callback → status, kitchen "start preparing" / owner "cancelled" WhatsApp, delivered → customer review WhatsApp.
- **Human:** marking ready / delivered, re-calling or manually confirming / cancelling an order, tasks, settings.
- **Stage:** clickable demo, local, sample data; flows built, gated and simulated (`flow_sim`), not imported.

**Not in v1** (with reason)
- Live Zomato / Swiggy partner APIs — payload shape needs signed partner access; v1 captures through the same webhook with the n8n's assumed fields, marked UNVERIFIED.
- Google Sheet mirror — the user chose the OS database.
- Telegram error alerts — flow failures land in the app's activity log / notifications; Telegram can be added as a `sends` later.
- Payments, menu / inventory, rider tracking, multi-outlet — not in either source.

**Samples needed** (for a pilot, not this demo): one real Website order JSON, one Zomato and one Swiggy partner payload, one Sarvam bridge callback, the WhatsApp templates the buyer has approved.

**Business rules to confirm**
- Status machine: New → Calling → Confirmed - Preparing → Ready → Delivered; New/Calling → Cancelled - Not Confirmed. ("Ready" and "Calling" are new — the n8n jumped straight from confirmed to delivered.)
- Order id: keep the channel's own id when given, else `WEB-/ZOM-/SWG-` + number (app-numbered, idempotent on retry).
- Amounts in ₹, whole rupees, ≥ 0. Phone: Indian 10-digit or 91-prefixed.
- Owner and kitchen recipients come from Settings; the customer's from the order (rule 10 — nobody types a number).

**Outputs that leave the app**
- WhatsApp to owner, kitchen, customer — via `pucho-whatsapp`; the customer review message is outside the 24-hour window → needs an **approved template** in a pilot.
- Outbound AI call — via the buyer's Sarvam bridge endpoint (HTTP), result returned to the app's flow door.

**Simulated / unverified in this build** — WhatsApp sends, the Sarvam call, Zomato / Swiggy payloads, Studio import, CP Portal deploy: all **SIMULATED** (the app simulates an unwired flow from the action's declared effect and says so in the header).

**Risks (kit known gaps touched):** `body.data` on the http write unproven until the first Studio import; Studio webhooks accept unauthenticated calls (keep URLs private); counted credits typically 3–5× declared.

## Project plan (model harness, `method/model-routing.md`)
Tier: **Max** (Fable available) → fan-out allowed. Orchestrator = main session. Agents written to `.claude/agents/`.

| step | work | owner agent · model | gate / evidence |
|---|---|---|---|
| 0 | intake, brief | orchestrator | this file + "yes" |
| 1 | product brief, R-lines, volumes, estimate | orchestrator | `docs/00-product-brief.md`, `estimate_os.py --inputs volumes.yaml` |
| 2 | decide the OS (D1–D11) → `os.yaml`; best-of-N on shape if needed | orchestrator + `architect` (Fable) review | `fidelity_check.py --mode product` PASS, traceability no empty row |
| 3 | scaffold, DB migrate ×2, seed, build | orchestrator | `npm run check`, `ui_check` desktop / mobile / dark |
| 4 | custom UI (dashboard charts, transcript view) in `src/custom/**` | `frontend` (Sonnet) ∥ step 6 | `ui_check` 0 failures; `reviewer` (Opus) on the diff |
| 6 | Studio flows: ORDER_CAPTURE, ORDER_CONFIRM (call + callback), ORDER_NOTIFY / REVIEW | `workflow` (Opus) ∥ step 4 | `validate_flow --contract`, `flow_sim` 0 failures, `complexity.py` |
| 8 | testing: `test_os.py`, `validate_inputs.py`, test cases | `qaqc` (Sonnet) | all green, raw output in `evidence/` |
| 8b | security audit: Auditor → Fixer → re-audit (≤ 3 rounds) | `architect` (Fable) audit · `database` (Opus) fix | `security_scan.py --stage demo` 0 Critical |
| 9 | QA round on the local standalone server | `qaqc` | `qa_os.py` 0 failures → `docs/qa-report.md` |
| 10 | UX review + handover | `reviewer` (Opus) | `handover_check.py --stage demo` READY |

Step 5 (client sign-off) and step 7 (integration on a real DB / CP Portal) are the owner's and are out of scope for a demo.
