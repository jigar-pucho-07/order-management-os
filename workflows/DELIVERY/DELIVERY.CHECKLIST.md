# DELIVERY — Studio checklist (pucho-os 5.1.2 custom flow, tools/build_order_flows.py)

Built by `tools/build_order_flows.py` (no longer by the kit's `build_flows.py` — do not regenerate it there, or re-run our builder after).
Called by the app (Delivery / Kitchen buttons) with `{action, Order_ID, To?, Delivered_By?}` plus `app_url`, `inbound_token`, `company_name`
(the app sets them on every call — nothing to paste for those). Answer keys the app reads: `ok`, `action`, `Order_ID`, `updated`.

## 1. Import
- [ ] Studio → Flows → Import → `DELIVERY.json`.

## 2. Constants (`step_constants`, CODE) — paste the two placeholders, save
- [ ] `SET_IN_STUDIO_WHATSAPP_ACCOUNT_ID` → open `step_review_whatsapp`, pick the account in its **WhatsApp Account** dropdown, copy the value, paste it here.
- [ ] `SET_IN_STUDIO_TEMPLATE_ID_DELIVER` → in the same step pick the template **order_review_request** (approved on whatsapp.pucho.ai; {{1}} = Order_ID, {{2}} = review link) in the **Template** dropdown, copy its id, paste it here.
- [ ] `review_link` is the restaurant's Google review link (`https://g.page/r/spice-route-kitchen-pune/review`); change it in the code if it moves.

## 3. Send WhatsApp template (`step_review_whatsapp`, pucho-whatsapp send_template_message)
- [ ] A dropdown box takes a `{{…}}` value only after you press its **ƒ** button. Press ƒ, then paste:
  - **account_id**: `{{step_constants['whatsapp_account_id']}}` · **to**: `{{step_constants['to_e164']}}`
  - **template_id**: `{{step_constants['whatsapp_templates']['deliver']}}`
  - **template_variables**: `{"1": "{{step_constants['variables']['1']}}", "2": "{{step_constants['variables']['2']}}"}`
- [ ] *Continue on failure* stays **off**: a failed send ends the run with the order already Delivered and Review_Sent No.

## Failure handling (new Studio) — VERIFY-ON-IMPORT
- [ ] The canvas shows **no** Success / Failure split under any step. No step has *Continue on failure* ticked (a ticked step is drawn
      with an empty Failure side that ends the run — the reason this flow was rebuilt).
- [ ] Every **http** step: *Failure mode* = **Continue on all errors** (`failureMode: continue_all`), *Stop flow* unticked. Then a 409 / 401 /
      403 / 400 / 5xx from the app is the step's output `{status, headers, body}` and the router reads `status`. If the dropdown shows
      another value after import, pick **Continue on all errors** by hand and publish.
- [ ] Run one test the app refuses (e.g. send the same order twice) and open the http step's output: it must show `status` (e.g. 409).
- [ ] Router conditions that read `{{step_x['status']}}` use *Number is greater than* / *Number is less than* (2xx = > 199 and < 300;
      409 = > 408 and < 410). If the import shows them blank, re-enter them.
- WhatsApp steps are the **last** steps of a path, after every write, with *Continue on failure* off: a failed send ends that run
  (no reply to the caller) but the rows and the activity are already saved. A request with no HTTP answer at all (timeout, DNS)
  may still fail an http step and end the run.

## Behaviour to expect
- Order of work: **save the order first** (`step_order_patch`: deliver → Status Delivered, Delivered_At, Delivered_By, Review_Sent No · ready → Status Ready),
  then decide (`step_decide`), then — deliver only — the review template, then Review_Sent **Yes** (`step_review_sent`) only after the send succeeded.
- The app refuses the patch (400 wrong stage, 404 unknown order, 5xx): an Error activity row (Source DELIVERY) and `{"ok": false, "error", "status", "reason"}`
  with HTTP 200 (the app shows `error` only from a 2xx answer); nothing sent.
- Deliver with no usable customer number: Delivered, no send, a Warning activity row, `review_sent: "No"`.
- An unknown action (or no Order_ID): the patch carries no token (the app answers 403, nothing written) → HTTP 400 `{"ok": false, "error": "unknown action"}`.
- `ready` sends Delivered_At / Delivered_By blank and Review_Sent No in the same patch (one step, named fields) — those columns are empty at that stage.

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
- pucho-whatsapp send_template_message failure: the step fails and the run ends — the order is Delivered, Review_Sent stays No, the app gets no answer
- the ready patch sends Delivered_At / Delivered_By blank and Review_Sent No (one patch step, named fields): the app stores a blank date as empty
- a refusal answers HTTP 200 {ok: false, error, status, reason}: the app's flows.ts drops the body of a non-2xx answer, so the reason would not reach the person
