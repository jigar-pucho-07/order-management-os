# DELIVERY — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)

Built by `tools/build_order_flows.py` (no longer by the kit's `build_flows.py` — do not regenerate it there, or re-run our builder after).
Called by the app (Delivery / Kitchen buttons) with `{action, Order_ID, To?, Delivered_By?}` plus `app_url`, `inbound_token`, `company_name`
(the app sets them on every call — nothing to paste for those). Answer keys the app reads: `ok`, `action`, `Order_ID`, `updated`.

**The customer is not messaged** (Telegram cannot reach a phone number). After the app accepts Delivered, the **owner group** gets:
`Order <Order_ID> delivered by <Delivered_By> — please ask <Customer_Name> (<phone>) for a review: <review_link>` (name and phone from the
order row the app returns; the app still passes `To` = the customer's number as a fallback). **Review_Sent = Yes means the review request
was handed to the owner** — it turns Yes only after that Telegram note succeeded.

## 1. Import
- [ ] Studio → Flows → Import → `DELIVERY.json`.

## 2. Constants (`step_constants`, CODE) — paste the placeholder, save
- [ ] `SET_IN_STUDIO_TELEGRAM_OWNER_CHAT_ID` → the **owner group**'s Telegram chat id (e.g. `-1001234567890`, the same value as ORDER_INTAKE's `telegram_owner_chat_id`). Left as a placeholder: delivered, no note, a Warning activity row, Review_Sent No.
- [ ] `review_link` is the restaurant's Google review link (`https://g.page/r/spice-route-kitchen-pune/review`); change it in the code if it moves.

## 3. Telegram note (`step_review_telegram`, tool-telegram-bot send_text_message)
- [ ] Pick the Telegram bot connection in **auth** (`""` in the JSON). The bot must be a member of the owner group.
- [ ] **chat_id**: `{{step_constants['owner_chat']}}` · **message**: `{{step_decide['note_html']}}` · Format **HTML** · Web page preview off.
- [ ] *Continue on failure* stays **off**: a failed send ends the run with the order already Delivered and Review_Sent No.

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
- Order of work: **save the order first** (`step_order_patch`: deliver → Status Delivered, Delivered_At, Delivered_By, Review_Sent No · ready → Status Ready),
  then decide (`step_decide`, builds the escaped note from the patched row), then — deliver only — the Telegram note to the owner group, then
  Review_Sent **Yes** (`step_review_sent`) only after the send succeeded. Ready: no message at all (unchanged).
- The app refuses the patch (400 wrong stage, 404 unknown order, 5xx): an Error activity row (Source DELIVERY) and `{"ok": false, "error", "status", "reason"}`
  with HTTP 200 (the app shows `error` only from a 2xx answer); nothing sent.
- An unknown action (or no Order_ID): the patch carries no token (the app answers 403, nothing written) → HTTP 400 `{"ok": false, "error": "unknown action"}`.
- `ready` sends Delivered_At / Delivered_By blank and Review_Sent No in the same patch (one step, named fields) — those columns are empty at that stage.

## Residual risk (no failure-as-data on Telegram — owner accepted)
- **The owner note fails**: the run ends at `step_review_telegram`; the order is Delivered, Review_Sent stays **No** (truthful: the request was
  not handed over), the app gets no answer for that click. The Orders page shows Review_Sent No — ask for the review by hand.

## Test payloads (Studio test, or the app's own call)
**deliver**
```json
{
  "action": "deliver",
  "Order_ID": "ORD-2026-0412",
  "To": "+919822011245",
  "Delivered_By": "Imran Shaikh",
  "app_url": "<the app URL>",
  "inbound_token": "<INBOUND_TOKEN_DELIVERY or INBOUND_TOKEN>",
  "company_name": "<company>"
}
```
**ready**
```json
{
  "action": "ready",
  "Order_ID": "ORD-2026-0412",
  "app_url": "<the app URL>",
  "inbound_token": "<token>",
  "company_name": "<company>"
}
```

## Hand back
- [ ] Publish, copy the webhook URL (+ `/sync`) into the app's Settings › `webhook:DELIVERY` (or `WEBHOOK_DELIVERY`) only when the owner decides to wire it (SA-03/SA-08: kept unwired today).

## UNVERIFIED / VERIFY-ON-IMPORT (not seen live)
- VERIFY-ON-IMPORT: every http step shows Failure mode = "Continue on all errors" (failureMode 'continue_all') and Stop flow unticked; no step has Continue on failure ticked, and the canvas shows NO Success / Failure split
- VERIFY-ON-IMPORT: under continue_all a 4xx / 5xx answer is the step's output {status, headers, body} (run a test that the app refuses and read the step's output); only the value 'continue_none' has been seen in a Studio export
- VERIFY-ON-IMPORT: the router operators NUMBER_IS_GREATER_THAN / NUMBER_IS_LESS_THAN on {{step_x['status']}} (2xx = >199 and <300; 409 = >408 and <410) — listed in workflow-rules 1.15, not yet seen in an export (exports show only TEXT_* operators)
- a request with NO HTTP answer at all (DNS failure, timeout) may still fail the step under continue_all and end the run
- VERIFY-ON-IMPORT: each Telegram step (tool-telegram-bot send_text_message, format HTML): attach the Telegram bot connection in its auth box (portable "" in the JSON); the bot must be a MEMBER of both group chats; re-check chat_id / message after the connection is picked
- VERIFY-ON-IMPORT: telegram_owner_chat_id / telegram_kitchen_chat_id are the GROUP chat ids (usually -100…); send one test message per group
- telegram send_text_message failure (bad chat id, bot not in the group, Telegram down): the step fails and the run ends — no failure-as-data option exists (custom_api_call's failsafe would put the bot token in the URL: not used). By design the sends are the last steps
- the owner Telegram note fails: the run ends — the order is Delivered, Review_Sent stays No, the app gets no answer
- Review_Sent Yes now means: the review request was handed to the owner on Telegram (the customer is not messaged by the flow)
- the ready patch sends Delivered_At / Delivered_By blank and Review_Sent No (one patch step, named fields): the app stores a blank date as empty
- a refusal answers HTTP 200 {ok: false, error, status, reason}: the app's flows.ts drops the body of a non-2xx answer, so the reason would not reach the person
