# CALL_RESULT — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)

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

## Steps
1. Import `CALL_RESULT.json`. Telegram steps (`step_confirmed_telegram` → kitchen group, `step_cancelled_telegram` → owner group): see *Telegram* below.
2. Set the constants above. **Publish.** Copy the webhook URL, add `/sync`, and paste it into ORDER_INTAKE's `callback_url` constant.
3. **VERIFY-ON-IMPORT — the AI Calling Agent's callback:** in the agent's configuration, POST JSON `{order_id, confirmed, transcript?, duration?}`
   **to the `callback_webhook` it received in connectionDetails, exactly as received (query string `?ch=&ref=&t=` included)**, where `order_id`
   is the `order_id` ORDER_INTAKE sent it (our Order_ID) and `confirmed` is `true`/`false` (or `"true"`/`"yes"`/`"false"`/`"no"`).
3a. Set `callback_secret` to the same value as in ORDER_INTAKE.
4. Self-check: `step_verify` and `step_check` start with `// @ts-nocheck`.

## Behaviour to expect
- **No `t`, a wrong `t`, a placeholder secret, or a token signed for another order → 401 `{ok: false, error: "unauthorised"}`**; the read carries no token (the app answers 403), nothing is read, written or sent.
- No order_id, or `confirmed` neither true nor false → 400 `{ok: false, error}`; nothing is written or sent (a malformed callback never cancels an order).
- The order is updated first; only when the app accepted the move is the kitchen group (confirmed) or owner group (not confirmed) told on Telegram. An Order_ID the orders read did not return (unknown, or the read failed) → 404 `{ok:false, error:"unknown order"}`, an Error activity row, nothing patched or sent (SA-20, fail closed). A patch the app refuses (400 stage machine, 5xx — any non-2xx) → 422 `{ok: false, status}`, an Error activity row, call row untouched, nothing sent.
- Order of work on a valid result: order patch → call row → activity row → Telegram (kitchen or owner) **last** → Return. The relevant chat id still a placeholder → no send, activity Level Error, `telegram: "not sent"`.
- Only an order that is **New** or **Calling** is acted on. A late or duplicate callback (the order is already Confirmed - Preparing, Ready,
  Delivered or Cancelled — e.g. the owner confirmed by hand) does not touch the order and sends nothing: the call row gets the outcome +
  transcript, an activity row says "Late call result ignored — order already <Status>" (Level Warning), and the answer is `{ok: true, outcome: "stale"}` (the order's Status is not in the answer).

## Residual risks (no failure-as-data on Telegram — owner accepted)
- **Telegram send fails** (bad chat id, bot not in the group, Telegram down): the run ends at the send with no reply to the agent; the order, call row and activity are already saved, so the result is applied — only the alert is lost. The activity says "Telegram … follows" (written before the send).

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

### confirmed
```json
{
  "order_id": "ORD-2026-0413",
  "customer_name": "Meera Iyer",
  "customer_phone": "+919881266540",
  "items_summary": "1x Paneer Tikka, 2x Tandoori Roti",
  "confirmed": true,
  "transcript": "AI: Namaste Meera ji … confirm kar dein?\nCustomer: Haan, confirm hai.",
  "duration": 41
}
```

### not_confirmed
```json
{
  "order_id": "ORD-2026-0413",
  "customer_name": "Meera Iyer",
  "confirmed": "false",
  "transcript": "Call not answered after 2 attempts.",
  "duration": 0
}
```

### invalid
```json
{
  "customer_name": "Meera Iyer",
  "confirmed": true
}
```

Post each sample to `<webhook URL>/sync?ch=Website&ref=WEB-1049&t=<t>` where `<t>` = HMAC-SHA256(callback_secret, `Website|WEB-1049`) in hex (`printf '%s' 'Website|WEB-1049' | openssl dgst -sha256 -hmac '<secret>'`) — or test end to end through ORDER_INTAKE. Without `t` the answer is 401.

## UNVERIFIED / VERIFY-ON-IMPORT (not seen live)
- VERIFY-ON-IMPORT: every http step shows Failure mode = "Continue on all errors" (failureMode 'continue_all') and Stop flow unticked; no step has Continue on failure ticked, and the canvas shows NO Success / Failure split
- VERIFY-ON-IMPORT: under continue_all a 4xx / 5xx answer is the step's output {status, headers, body} (run a test that the app refuses and read the step's output); only the value 'continue_none' has been seen in a Studio export
- VERIFY-ON-IMPORT: the router operators NUMBER_IS_GREATER_THAN / NUMBER_IS_LESS_THAN on {{step_x['status']}} (2xx = >199 and <300; 409 = >408 and <410) — listed in workflow-rules 1.15, not yet seen in an export (exports show only TEXT_* operators)
- a request with NO HTTP answer at all (DNS failure, timeout) may still fail the step under continue_all and end the run
- VERIFY-ON-IMPORT: each Telegram step (tool-telegram-bot send_text_message, format HTML): attach the Telegram bot connection in its auth box (portable "" in the JSON); the bot must be a MEMBER of both group chats; re-check chat_id / message after the connection is picked
- VERIFY-ON-IMPORT: telegram_owner_chat_id / telegram_kitchen_chat_id are the GROUP chat ids (usually -100…); send one test message per group
- telegram send_text_message failure (bad chat id, bot not in the group, Telegram down): the step fails and the run ends — no failure-as-data option exists (custom_api_call's failsafe would put the bot token in the URL: not used). By design the sends are the last steps
- VERIFY-ON-IMPORT: the AI Calling Agent's callback body: order_id, confirmed (boolean or 'true'/'yes'), transcript, duration (seconds) — configured by the owner on the agent; duration / transcript keys ASSUMED
- VERIFY-ON-IMPORT: the agent posts to callback_webhook VERBATIM, query string (?ch=&ref=&t=) included, and trigger['queryParams'] carries it
- GET /api/data/orders answers the whole table (the door has no filter): the staleness check reads every order — fine at today's volume, a filtered read is a kernel change (SA-11)
