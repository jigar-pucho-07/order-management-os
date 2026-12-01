# TELEGRAM_ORDER — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)

Customers order in the restaurant's Telegram bot, step by step (docs/telegram-ordering-spec.md): `/start` → name → phone (**Share phone**
button or a typed Indian mobile) → items from the menu (tap an item = +1, `2 x Butter Naan`, `3 4` = item 3 × 4; **Done** / **Clear** /
**Cancel**) → address → summary with the total (code: Σ qty × menu price) → **Confirm** / **Cancel**. This flow only CONVERSES and RELAYS:
on **Confirm** it **hands the order to ORDER_INTAKE** (one webhook POST, Channel Telegram). ORDER_INTAKE saves it (Status New), numbers it,
de-duplicates it, asks the **Pucho AI Calling Agent** to call the customer (owner-approved 1 Dec 2026) and alerts the kitchen + owner groups.
No order is written, no Status is set and no group is alerted here — the bot just tells the customer the Order_ID and that a call is coming.

## Before import
- Never commit a real token: `SET_IN_STUDIO_INBOUND_TOKEN` and `SET_IN_STUDIO_INTAKE_KEY_TELEGRAM` stay placeholders in `workflows/`. This
  flow is not in os.yaml's `flows:`, so `build_deploy.py` does **not** fill them — paste the values below in Studio's constants step after import.
- The app must have the **menu_items** and **telegram_sessions** tables and the orders column **Telegram_Chat_ID** / Channel **Telegram**
  (os.yaml R19–R22). Fill the Menu page first: the bot offers only items with Available = Yes.
- **Import and publish ORDER_INTAKE first**, and add `telegram` to its `intake_keys` — this flow hands every order to it.

## Studio-side values to set (step `step_constants`)
| constant | set to |
|---|---|
| `app_url` | the app's public URL, no trailing slash (Settings › App URL) — used for the session reads / writes |
| `inbound_token` | this flow's token: `INBOUND_TOKEN_TELEGRAM_ORDER` from the app's environment (or the shared INBOUND_TOKEN) — for the session reads / writes |
| `company_name` | the restaurant's name — the bot's welcome line says "Welcome to <name>!" (a placeholder = no name) |
| `order_intake_webhook_url` | **ORDER_INTAKE's webhook URL + `/sync`** (import + publish ORDER_INTAKE, copy its URL). The hand-off POSTs here |
| `intake_key_telegram` | the **same** value as ORDER_INTAKE's `intake_keys.telegram` (32+ random characters). A placeholder keeps the hand-off closed — ORDER_INTAKE answers 401 and the customer is told to retry |
| `limits` | `lines` 20 · `qty` 20 · `name` 80 · `address` 200 (the spec's limits; lower them if you like, do not raise `lines` past 20 — the Cart column holds 2000 characters) |

## Steps
1. Import `TELEGRAM_ORDER.json`.
2. **Bot connection — in the trigger AND in every Telegram step.** The trigger (`New Telegram message`) and the five send steps
   (`step_unavailable_telegram`, `step_reply_telegram_new`, `step_reply_telegram`, `step_customer_telegram`, `step_customer_telegram_fail`)
   each have an **auth** box: pick the same bot connection (the JSON carries `""` — portable). Re-check `chat_id`, `message` and
   `reply_markup` after picking it. (There is no kitchen / owner send in this flow any more — ORDER_INTAKE alerts the groups.)
3. Set the constants above — especially `order_intake_webhook_url` (+ `/sync`) and `intake_key_telegram` (= ORDER_INTAKE's `intake_keys.telegram`).
4. **Activate (publish) the flow — that sets the bot's webhook.** Telegram delivers a bot's messages to ONE webhook: if another flow
   (e.g. TELEGRAM_AGENT) uses the same bot, it stops receiving. Use a dedicated ordering bot.
5. Test: open the bot in Telegram, send `/start`, walk through to **Confirm**; the bot replies with the Order_ID and "we'll call you
   shortly to confirm", the order shows on Orders / Kitchen (Channel Telegram, New → Calling), and the Pucho AI Calling Agent calls.
6. Self-check: `step_converse`, `step_reply_outcome_new`, `step_reply_outcome`, `step_handoff_outcome` start with `// @ts-nocheck`; the code after `// end lib` is under 10 lines.

## Telegram (every Telegram step)
- [ ] Create the bot with @BotFather; add it to **both** group chats (owner group, kitchen group) and let it post there.
- [ ] Each Telegram step's **auth** box: pick the Telegram bot connection (the JSON carries `""` — portable). Then re-check `chat_id`
      and `message` (Studio can blank boxes when a dropdown changes): they must read `{{…['…chat…']}}` and `{{…['…html']}}` / `note_html`.
- [ ] *Format* stays **HTML**, *Web page preview* off. Every record value in the text is HTML-escaped in CODE (`esc`), so a customer
      name or item line cannot add markup.
- [ ] Get each group's chat id (e.g. add @RawDataBot briefly, or read `getUpdates`): a group id is negative, usually `-100…`.

## Failure handling (new Studio) — VERIFY-ON-IMPORT
- [ ] The canvas shows **no** Success / Failure split under any step. No step has *Continue on failure* ticked (a ticked step is drawn
      with an empty Failure side that ends the run — the reason these flows were rebuilt).
- [ ] Every **http** step: *Failure mode* = **Continue on all errors** (`failureMode: continue_all`), *Stop flow* unticked. Then a 409 / 401 /
      403 / 400 / 5xx from the app is the step's output `{status, headers, body}` and the router reads `status`. If the dropdown shows
      another value after import, pick **Continue on all errors** by hand and publish.
- [ ] Run one test the app refuses (e.g. send the same order twice) and open the http step's output: it must show `status` (e.g. 409).
- [ ] Router conditions that read `{{step_x['status']}}` use *Number is greater than* / *Number is less than* (2xx = > 199 and < 300;
      409 = > 408 and < 410). If the import shows them blank, re-enter them.
- **Telegram** (`send_text_message`) and the **AI Calling Agent** (`voiceCall`) have no "failure as data" option, so they are *ordered*:
  Telegram steps are the **last** steps of a path, after every write — a failed send ends that run (no reply to the caller) and skips
  only the later sends; the rows and the activity are already saved. A request with no HTTP answer at all (timeout, DNS) may still fail
  an http step and end the run.

## Behaviour to expect
- **Order of work.** Reply: read session + menu → converse → save the session (new chat: insert; known chat: PATCH by Session_ID) → the
  next question on Telegram with its keyboard → Return. Place: **hand off** (POST ORDER_INTAKE's webhook) → (router on ORDER_INTAKE's answer)
  session done (Order_ID) → tell the customer (keyboard removed) → Return. Every Telegram send is after every write.
- **Ignored** (nothing written or sent): a group / channel message, a message from a bot, any update that is not a message.
- **Cancel / `/cancel`** at any step: cart emptied, Step done, "Send /start to order again". **`/start`** at any step: a fresh order (the
  name used last time is offered as a button). Anything unexpected: the current question again.
- **Limits:** ≤ 20 lines, 1–20 of each item, name ≤ 80, address ≤ 200; only Available items (an item switched off after it was added is
  removed at the summary / Confirm and the customer is told). Every customer value in a message is HTML-escaped.
- **Session read or menu read fails** (non-2xx): an Error activity row and "Sorry, we cannot take orders right now — try again"; the session is not touched.
- **Session write refused:** an Error activity row and "Sorry, something went wrong — send /start".
- **Hand-off placed** (ORDER_INTAKE 2xx with an Order_ID): session → done (Order_ID); the customer is told "Order <id> placed. We'll call
  you shortly to confirm." ORDER_INTAKE calls the customer and alerts the groups.
- **Hand-off duplicate** (ORDER_INTAKE answered `{ok:true, duplicate:true}` — Telegram re-delivered the same Confirm, `order_id` = `TG-<chat>-<update_id>`):
  session → done; the customer is told "Your order is already placed." Nothing re-sent, no second call.
- **Hand-off not accepted** (401 wrong / unset key, 400 invalid, 422 refused, 5xx, or no answer): the customer is told "we couldn't place
  your order — please try /start again or call us"; the **session stays at confirm** so a tap on **Confirm** retries. Nothing is written here.

## Residual risks (no failure-as-data on Telegram — owner accepted)
- **A customer send fails** (bot blocked by the customer, bad chat id, Telegram down): the run ends at that send; everything before it is
  saved. ORDER_INTAKE still has the order (it saved, called and alerted) — only the customer's confirmation message is lost.

## Test updates (what the trigger delivers — paste into a Studio test, or `node --test tests/telegram_order.test.mjs`)
### start
```json
{
  "update_id": 900000001,
  "message": {
    "message_id": 11,
    "date": 1796000000,
    "chat": {
      "id": 584120377,
      "type": "private",
      "first_name": "Neha"
    },
    "from": {
      "id": 584120377,
      "is_bot": false,
      "first_name": "Neha",
      "last_name": "K"
    },
    "text": "/start"
  }
}
```

### share_phone
```json
{
  "update_id": 900000003,
  "message": {
    "message_id": 13,
    "date": 1796000040,
    "chat": {
      "id": 584120377,
      "type": "private",
      "first_name": "Neha"
    },
    "from": {
      "id": 584120377,
      "is_bot": false,
      "first_name": "Neha"
    },
    "contact": {
      "phone_number": "919822033456",
      "first_name": "Neha",
      "user_id": 584120377
    }
  }
}
```

### add_item
```json
{
  "update_id": 900000004,
  "message": {
    "message_id": 14,
    "date": 1796000060,
    "chat": {
      "id": 584120377,
      "type": "private"
    },
    "from": {
      "id": 584120377,
      "is_bot": false,
      "first_name": "Neha"
    },
    "text": "2 x Butter Naan"
  }
}
```

### confirm
```json
{
  "update_id": 900000007,
  "message": {
    "message_id": 17,
    "date": 1796000120,
    "chat": {
      "id": 584120377,
      "type": "private"
    },
    "from": {
      "id": 584120377,
      "is_bot": false,
      "first_name": "Neha"
    },
    "text": "Confirm"
  }
}
```

### group_message_ignored
```json
{
  "update_id": 900000099,
  "message": {
    "message_id": 99,
    "date": 1796000200,
    "chat": {
      "id": -1001234567890,
      "type": "supergroup",
      "title": "Kitchen"
    },
    "from": {
      "id": 584120377,
      "is_bot": false,
      "first_name": "Neha"
    },
    "text": "hello"
  }
}
```

## UNVERIFIED / VERIFY-ON-IMPORT (not seen live)
- VERIFY-ON-IMPORT: every http step shows Failure mode = "Continue on all errors" (failureMode 'continue_all') and Stop flow unticked; no step has Continue on failure ticked, and the canvas shows NO Success / Failure split
- VERIFY-ON-IMPORT: under continue_all a 4xx / 5xx answer is the step's output {status, headers, body} (run a test that the app refuses and read the step's output); only the value 'continue_none' has been seen in a Studio export
- VERIFY-ON-IMPORT: the router operators NUMBER_IS_GREATER_THAN / NUMBER_IS_LESS_THAN on {{step_x['status']}} (2xx = >199 and <300; 409 = >408 and <410) — listed in workflow-rules 1.15, not yet seen in an export (exports show only TEXT_* operators)
- a request with NO HTTP answer at all (DNS failure, timeout) may still fail the step under continue_all and end the run
- VERIFY-ON-IMPORT: each Telegram step (tool-telegram-bot send_text_message, format HTML): attach the Telegram bot connection in its auth box (portable "" in the JSON); the bot must be a MEMBER of both group chats; re-check chat_id / message after the connection is picked
- VERIFY-ON-IMPORT: telegram_owner_chat_id / telegram_kitchen_chat_id are the GROUP chat ids (usually -100…); send one test message per group
- telegram send_text_message failure (bad chat id, bot not in the group, Telegram down): the step fails and the run ends — no failure-as-data option exists (custom_api_call's failsafe would put the bot token in the URL: not used). By design the sends are the last steps
- VERIFY-ON-IMPORT: the trigger (tool-telegram-bot new_telegram_message): pick the bot connection in its auth box ("" in the JSON) and ACTIVATE the flow — activation registers the bot's webhook with Telegram (a bot has ONE webhook: another flow using the same bot stops receiving)
- VERIFY-ON-IMPORT: the trigger output is the raw Telegram Update (update_id, message{chat, from, text, contact}) as in the owner's TELEGRAM_AGENT export; step_converse reads {{trigger}} and also accepts a {body: Update} wrapper and edited_message
- VERIFY-ON-IMPORT: send_text_message reply_markup (JSON prop) accepts the object step_converse builds (ReplyKeyboardMarkup {keyboard, resize_keyboard, one_time_keyboard} / {remove_keyboard: true}); if Studio wants a JSON string, the keyboards do not show — check the first reply
- VERIFY-ON-IMPORT: a tapped reply-keyboard button arrives as an ordinary message whose text is the label; Share phone (request_contact) arrives as message.contact.phone_number (no text)
- VERIFY-ON-IMPORT: step_handoff POSTs to ORDER_INTAKE's webhook (order_intake_webhook_url + /sync) with X-Order-Key = the Telegram intake key; the body is body.data = {channel:'Telegram', key, customer_name, customer_phone, items_summary, total_amount, delivery_address, telegram_chat_id, order_id}. ORDER_INTAKE returns respond stop, so its Return {status, body} is step_handoff's output — step_handoff_outcome reads body.Order_ID / body.duplicate
- VERIFY-ON-IMPORT: set order_intake_webhook_url to ORDER_INTAKE's webhook URL + /sync (import + publish ORDER_INTAKE first) and intake_key_telegram to the SAME value as ORDER_INTAKE's intake_keys.telegram; a placeholder keeps the handoff closed (401 → the customer is told to retry)
- VERIFY-ON-IMPORT: the customer message box (step_customer_telegram / step_customer_telegram_fail) is a single CODE reference {{step_handoff_outcome['html']}} (the Order_ID is baked in by the CODE step) — re-check after import; there is no kitchen / owner send in this flow any more
- step_reply_activity* carries the inbound token only when the session write failed; on every normal message it sends none and the app answers 403 (nothing written) — that 403 in the run log is expected
- GET /api/data/telegram_sessions and /menu_items answer the whole table (the door has no filter) — fine at today's volume
- Two messages of one NEW chat in the same second: the second session insert answers 409 and the customer is asked to send /start (Error activity)
