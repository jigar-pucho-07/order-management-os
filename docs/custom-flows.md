# Custom flows — ORDER_INTAKE, CALL_RESULT, DELIVERY and TELEGRAM_ORDER (hand-written)

**DELIVERY is now built by `tools/build_order_flows.py` too** (30 Nov 2026: save before send, no step that continues on failure). It is
still in `os.yaml`'s `flows:` (the app calls it; its `contract.md` and `workflows/samples/DELIVERY.*.md` stay the kit's), so the kit's
`build_flows.py` would regenerate `DELIVERY.json` in the old shape: **do not regenerate it there — or re-run `python tools/build_order_flows.py`
right after** (the tests fail on the old shape).

**Failure model (new Pucho Studio).** No step has *Continue on failure* on (the new Studio draws it as a Success / Failure split whose
Failure side is empty and ends the run). Every http step has *Failure mode = Continue on all errors* (`failureMode: continue_all`,
`stopFlow: false`): any status is the step's output `{status, headers, body}` and the routers read it. Telegram sends are the last steps of
each path. Check both on import (each CHECKLIST, section "Failure handling").

**Channels (owner decision, 1 Dec 2026).** The confirmation call is the **Pucho AI Calling Agent** (`@puchoaistudio/tool-ai-voice-call`
^2.4.4 `voiceCall`, connectionDetails `{name, phone_number, order_id, call_id, items_summary, total_amount, language, callback_webhook}`) and
every message is **Telegram** (`@puchoaistudio/tool-telegram-bot` ^2.0.1 `send_text_message`, format **HTML**, every record value escaped in
CODE) to **two group chats** whose ids are flow constants (`telegram_owner_chat_id`, `telegram_kitchen_chat_id`). The team table is no longer
read for alert recipients. Both alerts or none: a placeholder / empty chat id means no alert and a Warning activity row naming it. Neither
piece has a failure-as-data option, so they are ordered: before the call only the order (New) is written — a failed call ends the run with
the order visible on the Overview as *Awaiting confirmation*; Telegram sends are last — a failed send only skips the later sends.

**DELIVERY: what Review_Sent means now.** The flow sends **no message to the customer** (Telegram cannot reach a phone number). After the
app accepts Delivered, the owner group gets *"Order <Order_ID> delivered by <Delivered_By> — please ask <Customer_Name> (<phone>) for a
review: <review_link>"*. **`Review_Sent = Yes` means the review request was handed to the owner** — it turns Yes only after that Telegram
note succeeded; if the note fails (or the owner chat id is not set) the order is Delivered and Review_Sent stays No.

ORDER_INTAKE and CALL_RESULT are **not** in `os.yaml`'s `flows:`. They are built by `tools/build_order_flows.py` from
`app/src/custom/flows/order-flow-lib.js` and tested by `tests/order_flows.test.mjs`. Because the app does not know them:
Settings does not list them among the flows holding the token, `build_deploy.py` does not fill their constants, and
`docs/security.md` (generated) does not mention them. This page is where they are documented. Per-flow Studio steps are in
`workflows/<FLOW>/<FLOW>.CHECKLIST.md`.

| Flow | Who calls it | How the caller is authenticated | What it may write through `/api/data` |
|---|---|---|---|
| ORDER_INTAKE | Website server, Zomato, Swiggy, **TELEGRAM_ORDER** (one webhook URL) | per-channel shared key: header `X-Order-Key` (or body `key`) = constant `intake_keys.<channel>` (incl. `telegram`); a placeholder key is closed | POST orders, calls, activity · PATCH orders |
| CALL_RESULT | the Pucho AI Calling Agent (posts to the `callback_webhook` it was given) | signed callback URL `?ch=<Channel>&ref=<Channel_Order_Ref>&t=<HMAC-SHA256(callback_secret, "Channel\|ref")>`, checked before any read and bound to the order it moves | GET orders · PATCH orders, calls · POST activity |
| TELEGRAM_ORDER | Telegram (the bot's webhook, set when the flow is activated) | the bot connection: only Telegram can reach the trigger; private chats only (group / bot / non-message updates are ignored, nothing written) | GET telegram_sessions, menu_items · POST / PATCH telegram_sessions · POST activity (the order goes to ORDER_INTAKE, not `/api/data/orders`) |

**TELEGRAM_ORDER (1 Dec 2026, `docs/telegram-ordering-spec.md`) — collect + hand off.** Customers order in the restaurant's Telegram bot
step by step (name, Share-phone or typed Indian mobile, items from the Menu, address, summary, Confirm). On **Confirm** the flow does **not**
save, number, call or alert: it **POSTs the order to ORDER_INTAKE's webhook** (`Channel: 'Telegram'`, the Telegram intake key in `X-Order-Key`),
and ORDER_INTAKE runs the one order process (save as New, number, de-duplicate, the AI call — the customer taps Confirm **and** is called,
owner-approved — and the kitchen + owner group alerts). ORDER_INTAKE returns `respond stop`, so its answer (incl. `Order_ID`) comes straight
back and the bot tells the customer. Rules: `app/src/custom/flows/telegram-order-lib.js` (its own library — `order-flow-lib.js` gains Telegram
as a 4th channel); tests: `tests/telegram_order.test.mjs`; Studio steps: `workflows/TELEGRAM_ORDER/TELEGRAM_ORDER.CHECKLIST.md`; shape and
design choices: `docs/workflow-analysis.md` section 4a. Secrets: `inbound_token` (use `INBOUND_TOKEN_TELEGRAM_ORDER`, for the session reads /
writes), `app_url`, `company_name`, **`order_intake_webhook_url`** (ORDER_INTAKE's webhook + `/sync`), **`intake_key_telegram`** (= ORDER_INTAKE's
`intake_keys.telegram`), plus the **bot connection** in the trigger and in every Telegram step. No group chat ids here any more (ORDER_INTAKE
alerts the groups). Activating the flow sets the bot's webhook — one bot, one webhook: use a bot no other flow listens to.

A wrong or missing key / token → `401 {ok: false, error: "unauthorised"}`. The http steps that would reach the app then carry
**no** inbound token (the app answers 403), so nothing is written (ORDER_INTAKE) or read and written (CALL_RESULT).
ORDER_INTAKE reads nothing before the key check (the team read is gone: alert recipients are the two Telegram group chat constants).

## Secrets to set (Studio → each flow's `step_constants`; never in `workflows/`, never in git)

| Constant | Flow | Value | Where else it lives |
|---|---|---|---|
| `inbound_token` | both | the flow's **own** token: the value of `INBOUND_TOKEN_ORDER_INTAKE` / `INBOUND_TOKEN_CALL_RESULT` | the app's environment (one variable per flow) |
| `intake_keys.website` / `.zomato` / `.swiggy` / `.telegram` | ORDER_INTAKE | 32+ random characters each (`openssl rand -hex 32`) | the website's **server** config; the Zomato / Swiggy integration (or the relay that adds the header); **`.telegram` = TELEGRAM_ORDER's `intake_key_telegram`** |
| `order_intake_webhook_url`, `intake_key_telegram` | TELEGRAM_ORDER | ORDER_INTAKE's webhook URL + `/sync`; the **same** value as ORDER_INTAKE's `intake_keys.telegram` | the hand-off target (ORDER_INTAKE) |
| `callback_secret` | ORDER_INTAKE + CALL_RESULT — **same** value | 32+ random characters | nowhere else (the AI Calling Agent only ever sees signed URLs) |
| `telegram_owner_chat_id`, `telegram_kitchen_chat_id` | ORDER_INTAKE + CALL_RESULT (DELIVERY: the owner chat id in its constants CODE) | the two group chat ids (`-100…`) | the Telegram groups; the bot must be a member |
| `callback_url`, `app_url` | as listed in the checklists | not secret | — |

Connections picked in Studio (portable `""` in the JSON): the **Telegram bot** in every Telegram step's auth box; the **Pucho AI Calling Agent** in `step_voice_call` / `step_voice_call_na` (its prompt is the confirmation script, and it must POST `{order_id, confirmed, transcript?, duration?}` to `callback_webhook` exactly as received).

## Per-flow inbound tokens (SA-07)

The app accepts any `INBOUND_TOKEN_<NAME>` set in its environment (`lib/settings.ts`), and the audit row names which one let a
call in. Give each custom flow its own:

1. Generate two values (`openssl rand -hex 32`).
2. In the deployment environment set `INBOUND_TOKEN_ORDER_INTAKE=<a>` and `INBOUND_TOKEN_CALL_RESULT=<b>`; restart the app.
3. Paste `<a>` into ORDER_INTAKE's `inbound_token`, `<b>` into CALL_RESULT's; publish both.
4. Both flows already send `X-Flow: ORDER_INTAKE` / `X-Flow: CALL_RESULT`.

Limit (kernel, reported in `docs/security-fixes.md`): a per-flow token is **not** bound to its X-Flow name or to an entity
allowlist — any accepted token opens every entity. Keep the Studio workspace small.

## Rotation

| What | Steps | If forgotten |
|---|---|---|
| `INBOUND_TOKEN_<FLOW>` | set the new value in the environment and restart; paste it in that flow the same hour | that flow gets 403: new orders are refused (ORDER_INTAKE) or call results are lost (CALL_RESULT) |
| shared `INBOUND_TOKEN` (if a flow still uses it) | Settings → rotate; paste the new value in **both** custom flows within 24 h (the old one is accepted 24 h) | after 24 h, as above |
| an intake key | new value in the constant and at that channel at the same time | that channel's orders get 401 |
| `callback_secret` | new value in **both** flows at once | callbacks for calls requested before the change get 401 — confirm those orders by hand |

## URLs

- ORDER_INTAKE: its Studio webhook URL (+ `/sync`) → given to each channel together with that channel's key only, **and to TELEGRAM_ORDER's `order_intake_webhook_url` constant** (with `intake_keys.telegram`).
- CALL_RESULT: its Studio webhook URL + `/sync` → ORDER_INTAKE's `callback_url` constant (ORDER_INTAKE appends the signed query and hands it to the AI Calling Agent as `callback_webhook`).
- TELEGRAM_ORDER: POSTs each confirmed order to `order_intake_webhook_url` (ORDER_INTAKE); it also calls `app_url` + `/api/data/telegram_sessions` / `menu_items` / `activity`.
- ORDER_INTAKE and CALL_RESULT call `app_url` + `/api/data/<entity>`.

## Tests

`node --test tests/order_flows.test.mjs` (all three flows run by the kit's `flow_sim` against a fake app that answers like the real one —
`{status, body}` for a continue_all http step, a thrown failure otherwise; fakes for Telegram send_text_message and AI voiceCall that
record what was sent and can throw — plus structural checks: no continueOnFailure, continue_all on every http step, every Telegram step
format HTML, no pucho-whatsapp / Sarvam left, every path ends in a Return) · `node --test tests/telegram_order.test.mjs` (the TELEGRAM_ORDER
conversation step by step, then the flow against fakes: reply, place 201 / 409 / 500, failed reads, no group chats, ignored updates, a whole
conversation; structure: trigger shape, continue_all, ≤ 14 steps, no router in a router, no two CODE in a row, Telegram after every write) ·
`python tools/build_order_flows.py` (rebuild all four + `validate_flow --contract` + a mutation that must be caught).
