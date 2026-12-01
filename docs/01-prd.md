# 01 — PRD · Pucho Order OS
_Generated 2026-12-01 from os.yaml._

**Client:** Pucho Order OS  
**Outcome:** Every Website, Zomato and Swiggy order in one console — confirmed by an AI call before the kitchen cooks, and a review asked for after it is delivered.  
**Languages:** en, hi · **Volume:** ~2400 events/month · **Operating cost:** see `docs/estimate.md` (credits/month, workflow-wise)

## Pages
- **overview** `/` — Today's orders, what needs attention, and how the channels are doing
- **orders** `/orders` — Every order from Website, Zomato and Swiggy
- **kitchen** `/kitchen` — Confirmed orders to cook, oldest first
- **delivery** `/delivery` — Ready orders to take out
- **calls** `/calls` — Every AI confirmation call, its outcome and transcript
- **customers** `/customers` — Each customer's orders, spend and last order
- **menu** `/menu` — What the Telegram bot offers — item, category, price and whether it is available
- **tasks** `/tasks` — Kitchen and delivery to-dos, with owners and due dates
- **team** `/team` — Who works the outlet and who gets order alerts on WhatsApp
- **telegram** `/telegram` — Every customer conversation with the Telegram bot — current step, customer and last order
- **activity** `/activity` — Every automation event and failure, newest first
- **settings** `/settings` — Profile and password
- **users** `/users` — Everyone who can sign in, and what each role may open

## Workflows
- **DELIVERY** — trigger `webhook.catch_webhook`; writes orders, audit_log
  - `deliver` — model none, ~4s, ~7 credits; payload Order_ID, To, Delivered_By → result ok
  - `ready` — model none, ~2s, ~2 credits; payload Order_ID → result ok

## Rules in code
- ORDER_INTAKE (custom pipeline, tools/build_order_flows.py): one webhook per channel posts into one flow; a CODE node normalises the Website / Zomato / Swiggy payload (the n8n's three Code nodes, field paths ASSUMED for Zomato and Swiggy) into the order fields; the order is written through /api/data (idempotent on Channel + Channel_Order_Ref)
- ORDER_INTAKE: the Telegram texts (format HTML, every value escaped) to the owner and kitchen are fixed templates filled in CODE from the order; recipients are two Telegram group chats set as flow constants (telegram_owner_chat_id, telegram_kitchen_chat_id) — both or none, the team table is not read
- ORDER_INTAKE: the Pucho AI Calling Agent (tool-ai-voice-call voiceCall) is asked to call the customer (name, E.164 phone, order id, call id, items, total, language hi-IN, signed callback_webhook); then a calls row Requested is written, the order moves to Calling and one activity row summarises what happened — before the Telegram sends. A failed call ends the run with the order saved as New
- CALL_RESULT (custom pipeline): the AI Calling Agent posts order_id + confirmed (boolean) + transcript? + duration? to the signed callback_webhook; confirmed → order Confirmed - Preparing with Confirmed_At, call Confirmed, kitchen group Telegram 'Start preparing'; not confirmed → order Cancelled - Not Confirmed with the reason, call Not Confirmed, owner group Telegram; an activity row either way
- TELEGRAM_ORDER (custom pipeline, tools/build_order_flows.py; docs/telegram-ordering-spec.md): the Telegram bot trigger runs one message per run; a deterministic CODE state machine (no AI) walks the customer through name, phone (Share-phone button), items from the available menu_items, address and confirm, kept in telegram_sessions (one row per Chat_ID); on Confirm the order is written through /api/data with Channel Telegram, Status Confirmed - Preparing, Total_INR = sum of qty x menu price, Telegram_Chat_ID and Channel_Order_Ref TG-<chat_id>-<update> (a retry is a 409 = already placed); then the customer's Telegram confirmation, and the kitchen and owner groups are told — both or none, every send after every write
- Stage machine on orders: New → Calling → Confirmed - Preparing → Ready → Delivered; cancel only before Ready; Delivered needs Delivered_By; Cancelled needs Cancel_Reason

## Not in v1
- Live Zomato and Swiggy partner APIs — the payload shape needs signed partner access (gap G1); v1 normalises the n8n's assumed shape
- Telegram error alerts — replaced by the Activity page and the bell (R17); Telegram now carries only the order alerts and the owner's review note
- Messaging the customer on delivery — Telegram cannot reach a phone number; the owner group is asked to request the review instead (Review_Sent Yes = handed to the owner)
- Google Sheet order log — the OS's own database is the order register
- Inventory, payments, rider tracking, multi-outlet (the Menu is in v1 since 1 Dec 2026 — R20, for the Telegram bot)

## Success metric
No order is cooked before the customer confirms it; every delivered order gets a review request
