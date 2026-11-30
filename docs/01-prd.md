# 01 — PRD · Pucho Order OS
_Generated 2026-11-30 from os.yaml._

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
- **tasks** `/tasks` — Kitchen and delivery to-dos, with owners and due dates
- **team** `/team` — Who works the outlet and who gets order alerts on WhatsApp
- **activity** `/activity` — Every automation event and failure, newest first
- **settings** `/settings` — Profile and password
- **users** `/users` — Everyone who can sign in, and what each role may open

## Workflows
- **DELIVERY** — trigger `webhook.catch_webhook`; writes orders, audit_log
  - `deliver` — model none, ~4s, ~7 credits; payload Order_ID, To, Delivered_By → result ok
  - `ready` — model none, ~2s, ~2 credits; payload Order_ID → result ok

## Rules in code
- ORDER_INTAKE (custom pipeline, tools/build_order_flows.py): one webhook per channel posts into one flow; a CODE node normalises the Website / Zomato / Swiggy payload (the n8n's three Code nodes, field paths ASSUMED for Zomato and Swiggy) into the order fields; the order is written through /api/data (idempotent on Channel + Channel_Order_Ref)
- ORDER_INTAKE: the WhatsApp texts to the owner and kitchen are fixed templates filled in CODE from the order; recipients are the team rows with Role Owner / Kitchen, Active Yes and Order_Alerts Yes
- ORDER_INTAKE: the Sarvam bridge is asked to call the customer (order id, name, phone, items, total, language hi-IN, callback URL); a calls row Requested is written and the order moves to Calling; every step's result is summarised into one activity row (Error when a send or the bridge failed)
- CALL_RESULT (custom pipeline): the bridge posts order_id + confirmed (boolean) + transcript; confirmed → order Confirmed - Preparing with Confirmed_At, call Confirmed, kitchen WhatsApp 'Start preparing'; not confirmed → order Cancelled - Not Confirmed with the reason, call Not Confirmed, owner WhatsApp; an activity row either way
- Stage machine on orders: New → Calling → Confirmed - Preparing → Ready → Delivered; cancel only before Ready; Delivered needs Delivered_By; Cancelled needs Cancel_Reason

## Not in v1
- Live Zomato and Swiggy partner APIs — the payload shape needs signed partner access (gap G1); v1 normalises the n8n's assumed shape
- Telegram error alerts — replaced by the Activity page and the bell (R17)
- Google Sheet order log — the OS's own database is the order register
- Menu, inventory, payments, rider tracking, multi-outlet

## Success metric
No order is cooked before the customer confirms it; every delivered order gets a review request
