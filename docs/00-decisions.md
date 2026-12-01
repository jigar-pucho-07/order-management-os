# 00 — Decisions · Pucho Order OS
_Generated from os.yaml. The step-2 summary: roles and homes, journeys, entities, metrics, sections, actions, flows, overview, theme, tier, not in v1 (`method/os-decisions.md`)._

## D1 · Roles and homes
| role | lands on | pages | in their words |
|---|---|---|---|
| Owner | `/` | * | Runs the outlet — sees every order, call, customer and alert |
| Kitchen | `/kitchen` | kitchen, tasks, settings | Cooks confirmed orders and marks them ready |
| Delivery | `/delivery` | delivery, tasks, settings | Takes ready orders out and marks them delivered |

## D2 · Journeys
- **admin** · Clear what needs attention this morning — lands on `overview` · 3 steps: Overview opens on Needs attention → Open an order stuck in Calling → Confirm or cancel by hand
- **admin** · Check how a confirmation call went — lands on `overview` · 3 steps: Calls in the sidebar → Open the call → Read the transcript
- **kitchen** · Cook the next confirmed order — lands on `kitchen` · 3 steps: Kitchen queue opens on Preparing → Cook the oldest order → Mark ready
- **delivery** · Deliver a ready order — lands on `delivery` · 3 steps: Delivery queue opens on Ready → Take the order out → Mark delivered — review WhatsApp goes out

## D3 · Entities
| entity | title | subtitle | owner | due | contact | stages |
|---|---|---|---|---|---|---|
| orders | Customer_Name | Channel |  |  | phone=Customer_Phone, whatsapp=Customer_Phone | New → Calling → Confirmed - Preparing → Ready → Delivered → Cancelled - Not Confirmed |
| calls | Customer_Name | Order_ID, Outcome |  |  |  | Requested → Confirmed → Not Confirmed → Failed |
| activity | Event | Order_ID |  |  |  | Info → Warning → Error |
| tasks | Title | Assignee, Priority | Assignee | Due_Date |  | To Do → In Progress → Done |
| team | Name | Role |  |  | phone=WhatsApp, whatsapp=WhatsApp | Yes → No |
| menu_items | Name | Category |  |  |  | Yes → No |
| telegram_sessions | Customer_Name | Step |  |  |  | name → phone → items → address → confirm → done |
| audit_log |  |  |  |  |  |  |

Data: **PostgreSQL** (one database per client, single-tenant) · security: **§19 baseline** (`docs/security.md`)

## D4 · Metrics
| metric | label | entity | where | tone |
|---|---|---|---|---|
| `orders_today` | Orders today | orders | `Placed_At in last 1 days` | info |
| `awaiting` | Awaiting confirmation | orders | `Status in [New, Calling]` | warn |
| `preparing` | Preparing | orders | `Status=Confirmed - Preparing` | info |
| `ready` | Ready to go | orders | `Status=Ready` | info |
| `revenue_today` | Revenue today | orders | `Placed_At in last 1 days and Status not in [Cancelled - Not Confirmed]` · sum Total_INR | info |
| `cancelled_7d` | Cancelled this week | orders | `Status=Cancelled - Not Confirmed and Placed_At in last 7 days` | bad |
| `errors_open` | Automation errors | activity | `Level=Error and At in last 7 days` | bad |
| `tasks_open` | Open tasks | tasks | `Status not in [Done]` | info |

## D5 · Sections — the shape of each
| page | section | shape |
|---|---|---|
| Overview | Needs action | needs_action: awaiting · errors_open |
| Orders | kpis | kpis (strip) |
| Orders | orders | table; drawer per row |
| Kitchen | kpis | kpis (strip) |
| Kitchen | orders | cards / table; drawer per row |
| Delivery | kpis | kpis (strip) |
| Delivery | orders | cards / table; drawer per row |
| Confirmation calls | kpis | kpis (strip) |
| Confirmation calls | calls | table; drawer per row |
| Customers | orders | grouped / table; grouped by Customer_Name; drawer per row |
| Menu | menu_items | table; drawer per row |
| Tasks | tasks | kanban / table; drawer per row |
| Team & alerts | team | table; drawer per row |
| Telegram chats | telegram_sessions | table; drawer per row |
| Activity | activity | table; drawer per row |

## D6 · Actions
| page | action | shape |
|---|---|---|
| Overview | Confirm order by hand | status: 2 fields · direct |
| Orders | Confirm order by hand | status: 2 fields · direct |
| Orders | Cancel order | status: 2 fields · direct |
| Kitchen | Mark ready | status: 0 fields · DELIVERY |
| Delivery | Mark delivered | status: 1 field · DELIVERY |
| Menu | Add item | create: 5 fields · direct |
| Menu | Edit item | edit: 5 fields · direct |
| Tasks | New task | create: 7 fields · direct |
| Tasks | Edit task | edit: 4 fields · direct |
| Team & alerts | Add team member | create: 5 fields · direct |
| Team & alerts | Edit team member | edit: 4 fields · direct |

## D7 · Flows and AI
- **DELIVERY** — `webhook.catch_webhook`; actions deliver, ready; no model call
- Rules in code: ORDER_INTAKE (custom pipeline, tools/build_order_flows.py): one webhook per channel posts into one flow; a CODE node normalises the Website / Zomato / Swiggy payload (the n8n's three Code nodes, field paths ASSUMED for Zomato and Swiggy) into the order fields; the order is written through /api/data (idempotent on Channel + Channel_Order_Ref); ORDER_INTAKE: the Telegram texts (format HTML, every value escaped) to the owner and kitchen are fixed templates filled in CODE from the order; recipients are two Telegram group chats set as flow constants (telegram_owner_chat_id, telegram_kitchen_chat_id) — both or none, the team table is not read; ORDER_INTAKE: the Pucho AI Calling Agent (tool-ai-voice-call voiceCall) is asked to call the customer (name, E.164 phone, order id, call id, items, total, language hi-IN, signed callback_webhook); then a calls row Requested is written, the order moves to Calling and one activity row summarises what happened — before the Telegram sends. A failed call ends the run with the order saved as New; CALL_RESULT (custom pipeline): the AI Calling Agent posts order_id + confirmed (boolean) + transcript? + duration? to the signed callback_webhook; confirmed → order Confirmed - Preparing with Confirmed_At, call Confirmed, kitchen group Telegram 'Start preparing'; not confirmed → order Cancelled - Not Confirmed with the reason, call Not Confirmed, owner group Telegram; an activity row either way; TELEGRAM_ORDER (custom pipeline, tools/build_order_flows.py; docs/telegram-ordering-spec.md): the Telegram bot trigger runs one message per run; a deterministic CODE state machine (no AI) walks the customer through name, phone (Share-phone button), items from the available menu_items, address and confirm, kept in telegram_sessions (one row per Chat_ID); on Confirm the order is written through /api/data with Channel Telegram, Status Confirmed - Preparing, Total_INR = sum of qty x menu price, Telegram_Chat_ID and Channel_Order_Ref TG-<chat_id>-<update> (a retry is a 409 = already placed); then the customer's Telegram confirmation, and the kitchen and owner groups are told — both or none, every send after every write; Stage machine on orders: New → Calling → Confirmed - Preparing → Ready → Delivered; cancel only before Ready; Delivered needs Delivered_By; Cancelled needs Cancel_Reason

## D8 · Overview order
- Needs action (awaiting · errors_open) → KPI strip → charts: trend, breakdown → recent

## D9 · Shell & look
- Brand `#7C3AED` → primary **brand** (red is overdue / lost / destructive only); mark: monogram
- Shell: admin → sidebar
- Look: tone pucho · face geist (login stays IBM Plex) · edges pucho · canvas paper · radius pucho · density comfortable · labels mono · sidebar light

## D11 · Not in v1
- Live Zomato and Swiggy partner APIs — the payload shape needs signed partner access (gap G1); v1 normalises the n8n's assumed shape
- Telegram error alerts — replaced by the Activity page and the bell (R17); Telegram now carries only the order alerts and the owner's review note
- Messaging the customer on delivery — Telegram cannot reach a phone number; the owner group is asked to request the review instead (Review_Sent Yes = handed to the owner)
- Google Sheet order log — the OS's own database is the order register
- Inventory, payments, rider tracking, multi-outlet (the Menu is in v1 since 1 Dec 2026 — R20, for the Telegram bot)

## Footprint (lean frontend, v4.3)
- footprint: 11 pages in the nav (0 hidden) · 15 KPIs · 2 charts · 11 modals · 3 drawer tabs · for 22 requirements
- Budget: overview ≤ 4 KPIs · ≤ 2 charts · ≤ 3 queues; a page ≤ 4 KPIs · ≤ 6 modals · drawer ≤ 3 tabs; nav pages ≤ requirements. Pages marked `badge: Preview` stay off the nav until `os.show_preview: true`.
- Within budget.

## Definition of done
Tick against this page before step 3, and against the screenshots before step 4 (`method/os-decisions.md`).
