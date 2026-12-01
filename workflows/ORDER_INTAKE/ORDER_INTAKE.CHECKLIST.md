# ORDER_INTAKE — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)

## Before import
- Never commit a real token: `SET_IN_STUDIO_INBOUND_TOKEN` stays a placeholder in `workflows/`. This flow is not in os.yaml's `flows:`, so
  `build_deploy.py` does **not** fill it — paste the values below in Studio's constants step after import.

## Studio-side values to set (step `step_constants`)
| constant | set to |
|---|---|
| `app_url` | the app's public URL, no trailing slash (Settings › App URL) |
| `inbound_token` | the app's INBOUND_TOKEN (same value as the app's env / Settings) |
| `company_name` | the restaurant's name (not used in the texts today; kept for the house shape) |
| `telegram_owner_chat_id` | the **owner group**'s Telegram chat id (e.g. `-1001234567890`). A placeholder or empty value = no alert (both or none) |
| `telegram_kitchen_chat_id` | the **kitchen group**'s Telegram chat id. A placeholder or empty value = no alert (both or none) |
| `callback_secret` | one random secret of 32+ characters (`openssl rand -hex 32`), the **same** value in ORDER_INTAKE and CALL_RESULT — it signs the callback URL. A placeholder or a value under 16 characters keeps the flow closed |

**Token per flow (SA-07).** Paste into `inbound_token` this flow's own token: the app accepts `INBOUND_TOKEN_<FLOW>` from its environment
(`INBOUND_TOKEN_ORDER_INTAKE`, `INBOUND_TOKEN_CALL_RESULT`), so a leaked value points at one flow and the audit row names it. The X-Flow header
already says the flow's name. **Rotation:** when that variable changes in the app's environment, paste the new value here the same hour
(the shared `INBOUND_TOKEN`, if you use it instead, stops working 24 h after a rotation in Settings — then new orders are refused with 403).
See `docs/custom-flows.md`.
| `callback_url` | CALL_RESULT's webhook URL **+ `/sync`** (import CALL_RESULT first, publish it, copy its URL) |
| `call_language` | `hi-IN` (the n8n's value) — `en-IN` / `mr-IN` are the other values the calls table accepts |
| `intake_keys.website` / `.zomato` / `.swiggy` | one random key per channel, 32+ characters (`openssl rand -hex 32`). Give each channel only its own key; it sends it as header `X-Order-Key` (or body field `key`). A placeholder keeps that channel closed |
| `intake_keys.telegram` | one random key, 32+ characters. **TELEGRAM_ORDER hands its order off with this key** — paste the SAME value into TELEGRAM_ORDER's `intake_key_telegram` constant. A placeholder keeps the Telegram hand-off closed (the bot tells the customer to retry) |

## Steps
1. Import `ORDER_INTAKE.json`. Telegram steps (`step_kitchen_telegram`, `step_owner_telegram`, `step_kitchen_telegram_nc`, `step_owner_telegram_nc`): see *Telegram* below.
2. **AI Calling Agent** (`step_voice_call`, `step_voice_call_na`) — VERIFY-ON-IMPORT:
   - pick the **Pucho AI Calling Agent** connection in the *AI Voice Call* dropdown (`aiVoiceCall`, `""` in the JSON). The agent's prompt is the
     confirmation script: greet `name`, read `items_summary` and `total_amount`, ask the customer to confirm (yes / no), in `language` (hi-IN);
   - check *Connection details* still holds the eight keys: `name`, `phone_number` (E.164 `+91…`), `order_id` (our Order_ID), `call_id`
     (`CALL-<Order_ID>`), `items_summary`, `total_amount`, `language`, `callback_webhook` (the signed CALL_RESULT URL);
   - **configure the agent to POST `{order_id, confirmed (true/false), transcript?, duration?}` to `callback_webhook` exactly as received**
     (query string `?ch=&ref=&t=` included), with `order_id` = the `order_id` it was given.
3. Set the constants above. **Publish.**
4. Point every channel at the one webhook URL, each with **its own key** in the `X-Order-Key` header (or `key` in the body). Channel = `body.channel` (`website` / `zomato` / `swiggy` / `telegram`) or `?channel=` on the URL; without either the payload shape decides (Swiggy: `order_items` / `grand_total`; Zomato: a nested `order`; else Website). The key must be the one of that channel. A website must post **from its server**, never from the browser (the key would be public). **Telegram** is the in-house hand-off: TELEGRAM_ORDER POSTs `{channel:'Telegram', …, items_summary, total_amount, telegram_chat_id, order_id}` with `intake_keys.telegram`; it is called and group-alerted exactly like the other channels (the order starts New).
5. Alerts go to the two Telegram **group chats** in the constants — the Team page is no longer read for recipients. Without **both** chat ids no alert is sent: the order and call go ahead, the activity row (Level Warning) names the missing constant.
6. Self-check: `step_prepare` and every `step_outcome*` start with `// @ts-nocheck`; the code after `// end lib` is under 15 lines.

## Behaviour to expect
- **No key, a wrong key, another channel's key, or a placeholder key → 401 `{ok: false, error: "unauthorised"}`**: the order insert carries no token (the app answers 403), nothing is written, sent or called. Nothing is read before the key check.
- No phone, no items, more than 30 items, a body over 16 KB, or a Zomato / Swiggy order without its order id → 400 `{ok: false, error}`, nothing written or sent.
- Caller text is made one line (newlines and control characters → a space) and capped: name 80, each item 60, address 200, channel ref 60; in Telegram every value is HTML-escaped.
- Only an **Indian mobile** (`+91` then 6–9 and 9 digits) is called, and only when `callback_secret` is set. Otherwise: the order is logged and alerted, no call, the call row says Failed, the activity row is a Warning — confirm by hand.
- The agent gets a **signed** `callback_webhook`: `callback_url?ch=<Channel>&ref=<Channel_Order_Ref>&t=<HMAC>`; CALL_RESULT refuses any callback without it.
- A retry of the same order (same Channel + Channel_Order_Ref) is a 409 from the app → Return `{ok: true, duplicate: true}`; nothing re-sent, no new call.
- A missing Website order id is generated (`WEB-` + timestamp) as the n8n did — such an order cannot be de-duplicated on a retry (Zomato / Swiggy orders without an id are refused).
- Order of work on a logged order: insert (Status New) → **AI call** → outcome → call row → order Calling → activity row → Telegram **kitchen** → Telegram **owner** → Return. Nothing that claims the call happened is written before the call.
- The app refuses the insert (401 / 403 / 5xx, anything but 2xx or 409): an Error activity row and **422** `{ok: false, status: <the app's status>}`; nothing sent, no call.

## Residual risks (no failure-as-data on voiceCall / Telegram — owner accepted)
- **voiceCall fails** (agent down, bad connection): the run ends at `step_voice_call`. The order is saved as **New** and shows on the Overview under *Awaiting confirmation*; no call row, no activity, no Telegram, no reply to the channel. Confirm by hand. The channel's retry is a 409 → duplicate (no second call).
- **Telegram kitchen send fails**: the run ends; order, call row, Calling and activity are saved; the owner is not told either. **Owner send fails**: the kitchen was told; everything else saved. The activity says "Telegram alerts follow" — it was written before the send.

## Test payloads (POST to the webhook URL + `/sync`, JSON)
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

### website
```json
{
  "channel": "website",
  "order_id": "WEB-1049",
  "customer_name": "Meera Iyer",
  "customer_phone": "98812 66540",
  "items": [
    {
      "name": "Paneer Tikka",
      "qty": 1
    },
    {
      "name": "Tandoori Roti",
      "qty": 2
    }
  ],
  "total_amount": 330,
  "delivery_address": "Royal Palms, Sus Road, Pune 411021"
}
```

### zomato
```json
{
  "channel": "zomato",
  "order": {
    "id": "7781204",
    "customer": {
      "name": "Rohan Deshpande",
      "mobile": "+91 98220 11245",
      "address": "Flat 302, Sai Heights, Baner Road, Pune 411045"
    },
    "items": [
      {
        "item_name": "Paneer Butter Masala",
        "quantity": 2
      },
      {
        "name": "Butter Naan",
        "quantity": 4
      }
    ],
    "order_total": "786"
  }
}
```

### swiggy
```json
{
  "order": {
    "order_id": "SWG-55120932",
    "customer": {
      "name": "Aditya Kale",
      "contact_number": "9765400318"
    },
    "order_items": [
      {
        "name": "Veg Thali",
        "quantity": 1
      },
      {
        "name": "Masala Chaas",
        "quantity": 1
      }
    ],
    "grand_total": 289,
    "delivery_address": "Office 5, Baner IT Park, Pune 411045"
  }
}
```

### telegram
```json
{
  "channel": "Telegram",
  "order_id": "TG-584120377-900000007",
  "customer_name": "Neha K",
  "customer_phone": "919822033456",
  "items_summary": "2x Paneer Butter Masala, 4x Butter Naan",
  "total_amount": 740,
  "delivery_address": "Flat 12, Baner Road, Pune 411045",
  "telegram_chat_id": "584120377"
}
```

Each sample needs its channel's key: header `X-Order-Key: <intake_keys.<channel>>` (or add `"key"` to the body). Send the Website sample twice: the second answer is `duplicate: true`. Send it once with no key: the answer is 401.

## UNVERIFIED / VERIFY-ON-IMPORT (not seen live)
- VERIFY-ON-IMPORT: every http step shows Failure mode = "Continue on all errors" (failureMode 'continue_all') and Stop flow unticked; no step has Continue on failure ticked, and the canvas shows NO Success / Failure split
- VERIFY-ON-IMPORT: under continue_all a 4xx / 5xx answer is the step's output {status, headers, body} (run a test that the app refuses and read the step's output); only the value 'continue_none' has been seen in a Studio export
- VERIFY-ON-IMPORT: the router operators NUMBER_IS_GREATER_THAN / NUMBER_IS_LESS_THAN on {{step_x['status']}} (2xx = >199 and <300; 409 = >408 and <410) — listed in workflow-rules 1.15, not yet seen in an export (exports show only TEXT_* operators)
- a request with NO HTTP answer at all (DNS failure, timeout) may still fail the step under continue_all and end the run
- VERIFY-ON-IMPORT: each Telegram step (tool-telegram-bot send_text_message, format HTML): attach the Telegram bot connection in its auth box (portable "" in the JSON); the bot must be a MEMBER of both group chats; re-check chat_id / message after the connection is picked
- VERIFY-ON-IMPORT: telegram_owner_chat_id / telegram_kitchen_chat_id are the GROUP chat ids (usually -100…); send one test message per group
- telegram send_text_message failure (bad chat id, bot not in the group, Telegram down): the step fails and the run ends — no failure-as-data option exists (custom_api_call's failsafe would put the bot token in the URL: not used). By design the sends are the last steps
- VERIFY-ON-IMPORT: pick the Pucho AI Calling Agent connection in step_voice_call / step_voice_call_na (aiVoiceCall dropdown; "" in the JSON); the agent's prompt is the order-confirmation script (name, items, total; ask yes / no)
- VERIFY-ON-IMPORT: configure the agent to POST {order_id, confirmed (true/false), transcript?, duration?} to connectionDetails.callback_webhook EXACTLY as received (query string ?ch=&ref=&t= included), order_id = the order_id it was given (our Order_ID)
- VERIFY-ON-IMPORT: connectionDetails is a DYNAMIC prop — after import open the step and check the eight keys (name, phone_number, order_id, call_id, items_summary, total_amount, language, callback_webhook) are still filled
- UNVERIFIED: the voiceCall answer's request id at apiResponse.data.requestId (recorded in the activity Detail when present; nothing depends on it)
- voiceCall failure: the step fails and the run ends — the order is saved as New (Overview: Awaiting confirmation), no call row, no activity, no Telegram; confirm by hand. A channel retry is a 409 → duplicate (no second call)
- Zomato / Swiggy payload field paths — the n8n's ASSUMED partner shapes (os.yaml gap G1)
- trigger['queryParams'] as the path of ?channel= on catch_webhook; trigger['headers'] as the path of X-Order-Key (lower- or mixed-case keys both read)
- Zomato / Swiggy can send a fixed header or body field (X-Order-Key / key); if a partner cannot, it posts through a relay that adds it
