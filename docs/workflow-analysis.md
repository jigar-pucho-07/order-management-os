# Workflow analysis — Pucho Order OS (1 Dec 2026: Pucho AI Calling Agent + Telegram; new-Studio failure model)

Source: the four Pucho Studio workflow files in `workflows/` (Studio schema 7). Every step, branch and data
reference was walked by a script (`{{step_x[...]}}` must point at a step that ran earlier on the same path).

| workflow | started by | steps | paths (each ends in a Return) | AI steps |
|---|---|---:|---:|---:|
| **ORDER_INTAKE** | Website / Zomato / Swiggy / **Telegram** POST an order | 34 | 8 | 1 per calling path (the AI Calling Agent phones; nothing routes on its output) |
| **CALL_RESULT** | the Pucho AI Calling Agent POSTs the call outcome | 31 | 9 | 0 |
| **DELIVERY** | the app (Delivery / Kitchen buttons) | 14 | 5 | 0 |
| **SEED_DATA** | the owner (load a `.sql` file of their own data) | 11 | 3 | 0 |
| **TELEGRAM_ORDER** | a customer's message to the restaurant's Telegram bot; on Confirm it **hands the order to ORDER_INTAKE** (section 4a) | 29 | 7 | 0 |

Step kinds: **TRIGGER** (webhook) · **CODE** (deterministic JavaScript — every rule) · **PIECE** (`http:send_request` = the app's
`/api/data` door; `ai-voice-call:voiceCall` = the Pucho AI Calling Agent; `telegram-bot:send_text_message` = Telegram, format HTML;
`webhook:return_response` = the answer) · **ROUTER** (branches).

**Owner decisions (1 Dec 2026).** The Sarvam call bridge is replaced by the **Pucho AI Calling Agent** (`@puchoaistudio/tool-ai-voice-call`
^2.4.4 `voiceCall`) and every WhatsApp send by **Telegram** (`@puchoaistudio/tool-telegram-bot` ^2.0.1 `send_text_message`), both in the
shape of the owner's real Studio export (LEAD_CAPTURE). Alerts go to **two Telegram group chats** whose ids are flow constants
(`telegram_owner_chat_id`, `telegram_kitchen_chat_id`) — the team table is no longer read. Both or none. DELIVERY no longer messages the
customer; the owner group gets a review note. **TELEGRAM_ORDER (1 Dec 2026)** only collects the order in the bot and **hands it to
ORDER_INTAKE** (a 4th channel): one order process, saved / called / alerted once in ORDER_INTAKE — the customer taps Confirm **and** is
called (owner-approved). The group chat ids live in ORDER_INTAKE / CALL_RESULT, not in TELEGRAM_ORDER any more.

---

## 1 · The big picture — how the four workflows and the app connect

```mermaid
flowchart LR
  subgraph Channels
    W[Website] & Z[Zomato] & S[Swiggy]
  end
  TB[Telegram bot] -->|/start … Confirm| TO[TELEGRAM_ORDER]
  TO -->|POST order, Channel Telegram + X-Order-Key| OI[ORDER_INTAKE]
  TO -->|Order_ID + a call is coming| TB
  W & Z & S -->|POST order + X-Order-Key| OI
  OI -->|POST /api/data orders, calls, activity · PATCH orders| APP[(Pucho Order OS app + PostgreSQL)]
  OI -->|voiceCall + signed callback_webhook| AG[Pucho AI Calling Agent]
  AG -->|AI voice call| CUS[Customer]
  AG -. POST result to callback_webhook .-> CR[CALL_RESULT]
  OI -->|Telegram: wait for Start Preparing| KG[Kitchen group chat]
  OI -->|Telegram: New order| OG[Owner group chat]
  CR -->|GET orders · PATCH orders, calls · POST activity| APP
  CR -->|confirmed: Start preparing| KG
  CR -->|not confirmed: Cancelled| OG
  APP -->|Mark ready / Mark delivered| DL[DELIVERY]
  DL -->|PATCH orders| APP
  DL -->|Telegram: ask the customer for a review| OG
  OWNER[Owner] -->|.sql + one-time key| SD[SEED_DATA] -->|POST /api/seed| APP
```

Execution order for one order: **ORDER_INTAKE** (seconds) → the AI call → **CALL_RESULT** (when the agent reports) → the kitchen marks it
Ready and the rider marks it Delivered in the app → **DELIVERY** (owner's review note). SEED_DATA is independent.

---

## 2 · ORDER_INTAKE — an order arrives

**Failure model (all three flows).** No step has *Continue on failure* on (the new Studio draws such a step as a Success / Failure split
whose Failure side is empty and ends the run). Every http step uses *Failure mode = Continue on all errors* (`failureMode: continue_all`,
`stopFlow: false`): a 409 / 401 / 403 / 400 / 5xx is the step's output `{status, headers, body}`, and the routers read
`{{step_x['status']}}` or a CODE output. **voiceCall and Telegram have no failure-as-data option** (Telegram's `custom_api_call` failsafe
would put the bot token in the URL — not used), so they are *ordered*: before the call only the order (Status New) is written; the
Telegram sends are the **last** steps, after every write. Routers cannot rejoin, so each continuing branch has its own short tail.

```mermaid
flowchart TD
  T([trigger · webhook]) --> C[step_constants · CODE]
  C --> P[step_prepare · CODE: key check FIRST, normalise, validate, both chat ids or none, call or not, signed callback]
  P --> OI2[step_order_insert · POST /api/data/orders · Status New · any answer is data]
  OI2 --> R{step_router}
  R -- verdict = unauthorised --> U[[Return 401]]
  R -- verdict = invalid --> I[[Return 400]]
  R -- status 409 --> D[[Return ok duplicate]]
  R -- 2xx + Order_ID, callable, both chat ids --> A1[step_voice_call · AI Calling Agent] --> A2[step_outcome · CODE + HTML texts] --> A3[step_call_insert · POST calls] --> A4[step_order_calling · PATCH Calling] --> A5[step_activity_insert · POST activity] --> A6[step_kitchen_telegram] --> A7[step_owner_telegram] --> A8[[step_done · Return ok]]
  R -- 2xx, callable, a chat id missing --> B1[step_voice_call_na] --> B2[step_outcome_na] --> B3[step_call_insert_na] --> B4[step_order_calling_na] --> B5[step_activity_insert_na · Warning: which constant] --> B6[[step_done_na]]
  R -- 2xx, not callable, both chat ids --> C1[step_outcome_nc] --> C2[step_call_insert_nc · Failed] --> C3[step_activity_insert_nc · Warning] --> C4[step_kitchen_telegram_nc] --> C5[step_owner_telegram_nc] --> C6[[step_done_nc]]
  R -- 2xx, not callable, a chat id missing --> E1[step_outcome_ncna] --> E2[step_call_insert_ncna] --> E3[step_activity_insert_ncna] --> E4[[step_done_ncna]]
  R -- otherwise: 401 / 403 / 5xx --> RA[step_refused_activity · POST activity Error] --> RD[[Return 422 refused + status]]
```

| # | node | kind | input | output / effect | on failure |
|---|---|---|---|---|---|
| 1 | trigger | webhook (no Studio auth) | the channel's JSON; `body.channel` or `?channel=`; key in `X-Order-Key` or `body.key` | the raw request | — |
| 2 | step_constants | CODE | — | app URL, inbound token, **telegram_owner_chat_id / telegram_kitchen_chat_id**, CALL_RESULT URL, callback secret, call language, one key per channel (`SET_IN_STUDIO_…` placeholders) | stop |
| 3 | step_prepare | CODE | body, query, headers, keys, token, chat ids, callback URL + secret | **verdict** `unauthorised` (key checked FIRST, nothing read before) · `invalid` · `ok` + the normalised row, `owner_chat` / `kitchen_chat`, **`alerts`** yes only when both chat ids are set (+ `alert_note` naming the missing constant), **`callable`** yes only for an Indian mobile and a set secret, signed `callback`, the inbound token **only when ok** | stop |
| 4 | step_order_insert | http POST `/api/data/orders` (continue_all) | the row (Status New); Bearer token (empty unless ok ⇒ the app answers 401/403 and writes nothing) | `{status: 201, body: [row with the app's Order_ID]}` · 409 on a repeat | its status is data — the router reads it |
| 5 | step_router | ROUTER | verdict, insert status + Order_ID, callable, alerts | 8 branches (below) | — |
| 6 | step_voice_call(_na) | ai-voice-call voiceCall | `connectionDetails`: name, phone_number (E.164 +91…), order_id (our Order_ID), call_id `CALL-<Order_ID>`, items_summary, total_amount, language hi-IN, **callback_webhook** (signed CALL_RESULT URL) | the agent's answer (request id believed at `apiResponse.data.requestId` — UNVERIFIED, recorded only) | **ends the run**: order saved as New, nothing else written |
| 7 | step_outcome(_na/_nc/_ncna) | CODE | the saved row, the call answer (or the no-call reason), alerts + note | Call_ID, Requested / Failed, Calling / New, activity Event + Detail (“AI call requested (request id …) · Telegram alerts follow”) + Level, **kitchen_html / owner_html** (escaped) | stop |
| 8 | step_call_insert* | http POST `/api/data/calls` | outcome | call row | continue_all |
| 9 | step_order_calling(_na) | http PATCH `/api/data/orders?Order_ID=eq.…` | status | Calling — only on the calling tails, only after the call was requested | continue_all |
| 10 | step_activity_insert* | http POST `/api/data/activity` | outcome | one activity row — written BEFORE any Telegram | continue_all |
| 11 | step_kitchen_telegram(_nc) | telegram-bot send_text_message, HTML | `kitchen_chat` (never empty on this branch), `kitchen_html` | message | **ends the run** (everything already saved; owner not told) |
| 12 | step_owner_telegram(_nc) | telegram-bot send_text_message, HTML | `owner_chat`, `owner_html` | message | ends the run (kitchen already told) |
| 13 | step_done* | return_response | — | `{ok, Order_ID, Status, Call_ID, telegram_kitchen, telegram_owner, call, level}` | — |

**Router branches (first match wins):**

| branch | condition | path (steps incl. trigger + Return) |
|---|---|---|
| unauthorised (401) | `step_prepare.verdict` = `unauthorised` | Return **401** — 6 |
| invalid order (400) | verdict = `invalid` | Return **400** with the reason — 6 |
| duplicate (409) | insert `status` > 408 and < 410 | Return ok `duplicate: true`, nothing re-sent, no call — 6 |
| logged + call | status 2xx and an Order_ID, `callable` yes, `alerts` yes | voiceCall → outcome → call → Calling → activity → kitchen → owner → Return — **13** |
| logged + call, no alerts | 2xx + Order_ID, callable yes | voiceCall → outcome → call → Calling → activity (Warning) → Return — 11 |
| logged, no call | 2xx + Order_ID, alerts yes | outcome → call (Failed) → activity (Warning) → kitchen → owner → Return — 11 |
| logged, no call, no alerts | 2xx + Order_ID | outcome → call (Failed) → activity → Return — 9 |
| refused (fallback) | anything else (403 bad token, 5xx, 2xx without an Order_ID) | activity Error → Return **422** `{ok:false, status}` — 7 |

Both alerts or none (owner decision): one chat id still a placeholder or empty means no alert at all and a Warning that names the missing
constant. Telegram texts keep the n8n wording, as HTML with a bold title; **every record value is HTML-escaped** (`esc`: `& < >`) in CODE —
a customer name or item line cannot add markup.

**Telegram — a 4th channel (1 Dec 2026).** `CHANNELS` gains `Telegram` (`REF_PREFIX.Telegram = 'TG-'`), `intake_keys` gains a `telegram`
key, and `step_prepare` normalises the hand-off body TELEGRAM_ORDER POSTs: `{customer_name, customer_phone (91XXXXXXXXXX), items_summary (a
string), total_amount, delivery_address, telegram_chat_id, order_id}`. The order row adds **`Telegram_Chat_ID`** to the single insert column
set — the chat id for a Telegram order, `''` (inert) for the others, so Website / Zomato / Swiggy are **unchanged in effect** (proven by a
field-by-field snapshot in `tests/order_flows.test.mjs`). Everything else is identical: a Telegram order is callable (an Indian mobile), gets
the AI call with the signed callback, a call row, order → Calling, activity, and both group alerts — the full process runs **once, here**.
`order_id` (`TG-<chat>-<update_id>`) is the bot's idempotency key, so a re-delivered Confirm is a 409 → `{ok:true, duplicate:true}`.

## 3 · CALL_RESULT — the customer answered (or did not)

The owner configures the AI Calling Agent to POST `{order_id, confirmed (true/false), transcript?, duration?}` to the `callback_webhook`
it received (VERIFY-ON-IMPORT). Same signed URL `?ch=&ref=&t=`, same checks and branches as before; the team read is gone.

```mermaid
flowchart TD
  T([trigger · webhook ?ch=&ref=&t=]) --> C[step_constants]
  C --> V[step_verify · CODE: HMAC token check BEFORE any read]
  V --> OR[step_order_read · GET orders · any answer is data]
  OR --> K[step_check · CODE: verdict + activity text + Telegram HTML]
  K --> R{step_router}
  R -- unauthorised --> U[[Return 401]]
  R -- invalid --> I[[Return 400]]
  R -- unknown order / non-2xx read --> UA[activity Error] --> UD[[Return 404]]
  R -- stale: order past New/Calling --> CS[PATCH call row only] --> SA[activity Warning] --> SD[[Return stale]]
  R -- valid --> OU[step_order_result · PATCH order · any answer is data]
  OU --> R2{step_result_router}
  R2 -- 2xx AND Confirmed AND kitchen chat --> C1[PATCH call Confirmed] --> A1[activity Info] --> W1[Telegram kitchen group LAST] --> D1[[Return confirmed]]
  R2 -- 2xx AND Confirmed, no kitchen chat --> C1n[PATCH call] --> A1n[activity Error] --> D1n[[Return, telegram not sent]]
  R2 -- 2xx AND Not Confirmed AND owner chat --> C2[PATCH call Not Confirmed] --> A2[activity Warning] --> W2[Telegram owner group LAST] --> D2[[Return not confirmed]]
  R2 -- 2xx AND Not Confirmed, no owner chat --> C2n[PATCH call] --> A2n[activity Error] --> D2n[[Return, telegram not sent]]
  R2 -- otherwise: 400 stage machine / 5xx --> A3[activity Error] --> D3[[Return 422 + status]]
```

| node | input | output / decision | on failure |
|---|---|---|---|
| step_verify (CODE) | `?ch`, `?ref`, `?t` (or `X-Callback-Token`), callback secret | `t` must equal HMAC-SHA256(secret, `ch|ref`) — else verdict `unauthorised` and **no inbound token** (no read can succeed) | stop |
| step_order_read | Bearer token from step_verify | `{status, body: rows}` — a non-2xx answer has no rows | continue_all |
| step_check (CODE) | body `{order_id, confirmed, transcript?, duration?}`, orders, verify answer, the two chat ids | `input` = `unauthorised` · `invalid` · `unknown` (not found, or the orders read was non-2xx — **fails closed**) · `stale` · `valid`; outcome, Call_ID, `alert_to` (kitchen chat when confirmed, owner chat when not), **`alert_html`** (escaped, from the order row), `act_event` / `act_detail` / `act_level` | stop |
| step_order_result | outcome | PATCH order → `Confirmed - Preparing` + Confirmed_At, or `Cancelled - Not Confirmed` + Cancel_Reason | continue_all → step_result_router reads its status |
| step_result_router | patch status (> 199 and < 300) + Order_ID + outcome + `alert_to` | Telegram only after the app **accepted** the status change, and only to a set chat id | — |
| step_call_* / step_*_activity* / step_*_telegram | — | call row result; the activity row (its Detail carries the call row's HTTP status); the n8n-worded message **last** | http: continue_all · Telegram: ends the run (order, call, activity already saved) |

Paths (incl. trigger + Return): unauthorised 7 · invalid 7 · unknown 8 · stale 9 · confirmed 12 · confirmed no chat 11 · not confirmed
12 · not confirmed no chat 11 · order not updated 10.

## 4 · DELIVERY — Ready and Delivered (called by the app)

Built by `tools/build_order_flows.py` (not by the kit's `build_flows.py`), same webhook contract: the app posts `{action, Order_ID, To?,
Delivered_By?}` plus `app_url`, `inbound_token`, `company_name`; the answer keeps `ok`, `action`, `Order_ID`, `updated`.

```mermaid
flowchart TD
  T([trigger · webhook, body.action]) --> C[step_constants · CODE: app_url, token, company from the call; owner chat id + review link; the patch; unknown action ⇒ no token]
  C --> P[step_order_patch · PATCH order FIRST · any answer is data]
  P --> DC[step_decide · CODE: route + owner note HTML from the patched row]
  DC --> R{step_router}
  R -- unknown action / no Order_ID --> X[[Return 400]]
  R -- deliver accepted, owner chat set --> S[step_review_telegram · owner group note] --> RS[step_review_sent · PATCH Review_Sent Yes] --> D[[Return deliver ok]]
  R -- deliver accepted, owner chat not set --> NA[activity Warning] --> ND[[Return ok, review_sent No]]
  R -- ready accepted --> RD[[Return ready ok]]
  R -- refused: 400 wrong stage / 404 / 5xx --> RA[activity Error · Source DELIVERY] --> RR[[Return ok false + status + reason]]
```

The patch names the same four fields for both actions: deliver → Status Delivered, Delivered_At now, Delivered_By, Review_Sent No;
ready → Status Ready, Delivered_At / Delivered_By blank, Review_Sent No. **No message goes to the customer** (Telegram cannot reach a phone
number). After the app accepted Delivered, the owner group gets *"Order <Order_ID> delivered by <Delivered_By> — please ask
<Customer_Name> (<phone>) for a review: <review_link>"* — name and phone from the patched order row the app returns (the call's `To`
is the fallback number). **Review_Sent = Yes now means "the review request was handed to the owner"** and turns Yes only after that
note succeeded. A refusal answers HTTP 200 `{ok:false, error, status, reason}` (the app's `flows.ts` drops the body of a non-2xx answer);
an unknown action stays HTTP 400. Paths: unknown 6 · delivered 8 · delivered, no owner chat 7 · ready 6 · refused 7.

## 4a · TELEGRAM_ORDER — a customer orders in the Telegram bot, then it is handed to ORDER_INTAKE (1 Dec 2026)

Spec: `docs/telegram-ordering-spec.md` (owner-approved). Built by `tools/build_order_flows.py` (`telegram_order()`), rules in
`app/src/custom/flows/telegram-order-lib.js` (inlined into the four CODE steps), tests `tests/telegram_order.test.mjs`. No AI: a state
machine over `telegram_sessions.Step` (name → phone → items → address → confirm → done).

**Collect + hand off (owner-approved 1 Dec 2026).** TELEGRAM_ORDER only **converses and relays**. On the customer's **Confirm** it does
**not** save, number, call or alert — it **hands the order to ORDER_INTAKE** (one webhook POST, `Channel: 'Telegram'`, the Telegram intake
key in `X-Order-Key`). ORDER_INTAKE then runs the full, single order process — save (Status **New**), number, de-duplicate, the **Pucho AI
Calling Agent** call (the owner reversed "no call for Telegram": the customer taps Confirm **and** is called), and the kitchen + owner group
alerts — exactly as for Website / Zomato / Swiggy. ORDER_INTAKE returns `respond stop`, so its answer (`{status, body}`, incl. the numbered
`Order_ID`) comes straight back to `step_handoff`; the bot tells the customer the number and that a call is coming. **No order insert, no
Status write and no group alert happen in this flow any more.** Trigger = the owner's TELEGRAM_AGENT export's trigger
(`@puchoaistudio/tool-telegram-bot` 2.0.1 `new_telegram_message`, auth `""`); its output is the raw Telegram Update, read as `{{trigger}}`.
Buttons are **reply keyboards** (a tap sends the label as text; *Share phone* = `request_contact`) — inline buttons are not used.

```mermaid
flowchart TD
  T([trigger · telegram-bot new_telegram_message · raw Update]) --> C[step_constants · CODE: app URL, token, restaurant name, ORDER_INTAKE webhook URL, Telegram intake key, limits]
  C --> SR[step_session_read · GET telegram_sessions · any answer is data]
  SR --> MR[step_menu_read · GET menu_items]
  MR --> V[step_converse · CODE: Update → message or skip; next step, session row, reply HTML + keyboard, or the order to hand off]
  V --> R1{step_router}
  R1 -- ignored: group / bot / not a message --> I[[Return ignored]]
  R1 -- unavailable: a read was non-2xx --> UA[activity Error] --> UT[Telegram customer: try again later] --> UD[[Return ok false]]
  R1 -- reply, new chat --> SI[POST telegram_sessions] --> RO1[step_reply_outcome_new · CODE] --> RA1[POST activity · token only if not saved] --> RT1[Telegram customer: next question + keyboard] --> RD1[[Return]]
  R1 -- reply, known chat --> SP[PATCH telegram_sessions by Session_ID] --> RO[step_reply_outcome · CODE] --> RA[POST activity · token only if not saved] --> RT[Telegram customer] --> RD[[Return]]
  R1 -- anything else --> O[[Return ignored]]
  R1 -- place: no child, falls through --> HO[step_handoff · POST ORDER_INTAKE webhook · Channel Telegram · X-Order-Key]
  HO --> HOC[step_handoff_outcome · CODE: read ORDER_INTAKE's answer → placed / duplicate / failed]
  HOC --> R2{step_order_router}
  R2 -- placed or already placed --> SD[session done + Order_ID] --> CT[Telegram customer: Order_ID + a call is coming / already placed, keyboard removed] --> PD[[Return ok]]
  R2 -- not accepted: 401 / 400 / 422 / 5xx / no answer --> FT[Telegram customer: could not place, tap Confirm again] --> FD[[Return ok false; session kept at confirm]]
```

**The hand-off path (TELEGRAM_ORDER → ORDER_INTAKE → CALL_RESULT).** `step_handoff` POSTs `body.data = {channel:'Telegram', key,
customer_name, customer_phone (91XXXXXXXXXX), items_summary (a string, built by the bot), total_amount, delivery_address, telegram_chat_id,
order_id: TG-<chat>-<update_id>}` to `order_intake_webhook_url` with `X-Order-Key = intake_key_telegram`. Inside **ORDER_INTAKE** the
Telegram channel is treated like any other (§2): key check first, normalise, call the customer, and alert the two groups. The AI call's
result flows back through **CALL_RESULT** (confirmed / not confirmed) like any order — nothing Telegram-specific there. `order_id` is the
bot's own idempotency key: a Telegram re-delivery of the same Confirm is a 409 inside ORDER_INTAKE → `{ok:true, duplicate:true}`, so the bot
says "already placed" and no second order or call happens.

**Design choice — place.** The order's outcome is known only after ORDER_INTAKE answers, and a router cannot sit inside a router. So the
*place* branch of `step_router` has **no child**: the run falls through to the router's own next step (`step_handoff` → `step_handoff_outcome`
→ `step_order_router`), a **sequential** router — the shape CALL_RESULT already uses. `step_handoff_outcome` reads `{status, body}`: 2xx with
`Order_ID` → **placed** (session done, "Order <id> placed. We'll call you shortly to confirm.", keyboard removed); 2xx `{duplicate:true}` →
**already placed** (session done, "already placed"); 401 / 400 / 422 / 5xx / no answer → **failed** (the customer is told to retry, the
**session stays at confirm** so a tap on Confirm retries, nothing is written here).

**Design choice — reply.** New chat → POST the session (Chat_ID unique), known chat → PATCH by Session_ID: two branches of `step_router`,
each linear. The Error activity on a refused session write cannot have a router of its own (that would be a router inside a router), so
`step_reply_activity*` always runs but carries the **inbound token only when the write failed**; on a normal message it carries none, the
app answers 403 and writes nothing (the house pattern of ORDER_INTAKE's key check). The customer then gets the next question, or
"something went wrong — send /start".

| step | kind | what it does |
|---|---|---|
| trigger | TRIGGER telegram-bot `new_telegram_message` | the raw Telegram Update (bot connection in Studio) |
| step_constants | CODE | app_url, inbound_token (session reads / writes), company_name, **order_intake_webhook_url**, **intake_key_telegram**, flow, limits |
| step_session_read / step_menu_read | http GET | the whole telegram_sessions / menu_items table (continue_all: a non-2xx is data → *unavailable*) |
| step_converse | CODE (lib) | the turn: `action` ignored / unavailable / reply / place, `session_mode`, `session`, `reply_html` + `reply_markup`, and `order` (the hand-off body) |
| step_router | ROUTER | ignored · unavailable · reply new chat · reply · place (falls through) · anything else |
| step_session_insert / step_session_patch | http POST / PATCH | the session: Step, name, phone (91XXXXXXXXXX), address, Cart JSON, Updated_At |
| step_reply_outcome(_new) | CODE (lib) | saved → reply; else apology + the token for the Error activity |
| step_reply_activity(_new) | http POST | Error activity — written only when the session was not saved |
| step_reply_telegram(_new), step_unavailable_telegram | telegram send (customer, reply_markup) | next question + keyboard / apology |
| step_unavailable_activity | http POST | Error activity: which read failed |
| **step_handoff** | **http POST ORDER_INTAKE webhook** | **`{channel:'Telegram', key, …, order_id: TG-<chat>-<update_id>}`; X-Order-Key header; ORDER_INTAKE saves, numbers, calls and alerts; its Return is this step's answer** |
| **step_handoff_outcome** | **CODE (lib)** | **read the answer → placed (Order_ID) / duplicate / failed; the customer HTML + keyboard, whether the chat is done** |
| step_order_router | ROUTER | placed or already placed (session done) · not accepted (keep confirm) |
| step_session_done | http PATCH | Step done (+ Order_ID when ORDER_INTAKE placed it) |
| step_customer_telegram, step_customer_telegram_fail | telegram send (customer, reply_markup) | Order_ID + "we'll call you shortly" / already placed (keyboard removed) · could not place (Confirm kept) |
| step_*_done | Return | every path ends here |

Paths (complexity.py): ignored 7 · unavailable 9 · reply new chat 11 · reply 11 · placed / already placed **12** · not accepted 10 ·
anything else 7. 29 steps, 0 breaches. Residual risk: a Telegram send has no failure-as-data option — a failed **customer** send ends the
run after the hand-off (ORDER_INTAKE still has the order, called and alerted; only the customer's confirmation message is lost).

## 5 · SEED_DATA — load the owner's own data (kernel flow)

`trigger → step_constants (checks the input: a file_url or inline sql, the one-time seed key) → router`: **file_url** → download the
`.sql` → POST `/api/seed` → read the app's report → Return · **sql** → POST `/api/seed` → report → Return · **otherwise** → Return the
refusal. The app runs the load in one transaction, only on the OS's own tables, only with a valid one-time key from Settings.

---

## 6 · Connection check — disconnected nodes, missing connections, residual risks

**Inside the workflows: none.** All 90 steps are reachable (every step hangs off the trigger through `nextAction` or a router branch),
no step name is duplicated, every `{{step_x}}` an input reads ran earlier on the same path, and every path ends in a Return
(`tests/order_flows.test.mjs` checks this, plus: no step has `continueOnFailure` true, every http step is `failureMode: continue_all`
with `stopFlow: false`, every Telegram step is format HTML in the export shape, no pucho-whatsapp / Sarvam left, every router condition
reads a CODE output or an http `status`). One branch is intentionally empty (`CALL_RESULT › valid`) — it falls through to the order
patch and the second router. No router reads the voiceCall output.

**Missing connections (outside the JSON — must be done before go-live):**

| # | missing link | effect until it is made |
|---|---|---|
| ⚠ 1 | ORDER_INTAKE → CALL_RESULT is joined **only** by the constant `callback_url` (= CALL_RESULT's Studio URL + `/sync`), the **same** `callback_secret` in both flows, and the AI Calling Agent configured to POST `{order_id, confirmed, transcript?, duration?}` to `callback_webhook` verbatim | no call result ever comes back; every order stays **Calling** until confirmed by hand |
| ⚠ 2 | Website / Zomato / Swiggy are not configured to POST to ORDER_INTAKE with their `X-Order-Key` (and Zomato / Swiggy field paths are the n8n's **assumed** shapes) | no orders arrive automatically |
| ⚠ 3 | The Pucho AI Calling Agent connection is not picked in `step_voice_call(_na)` (`aiVoiceCall` is `""` — portable) | the call step fails: the run ends with the order saved as **New** (Overview: Awaiting confirmation) |
| ⚠ 4 | The Telegram bot connection is not attached in the Telegram steps; the bot is not a member of both groups; `telegram_owner_chat_id` / `telegram_kitchen_chat_id` (ORDER_INTAKE, CALL_RESULT) and DELIVERY's owner chat placeholder not set | placeholders ⇒ no alerts (Warning / Error activity); a set id with no connection or no membership ⇒ the send fails and ends that run |
| ⚠ 5 | App → DELIVERY: `WEBHOOK_DELIVERY` is **deliberately unset** (security SA-03/SA-08) | Mark ready / delivered are **simulated** by the app (status changes, no owner note) |
| ⚠ 6 | `SET_IN_STUDIO_…` placeholders in ORDER_INTAKE, CALL_RESULT, DELIVERY and SEED_DATA | the steps that use them fail or stay closed |
| ⚠ 7 | ORDER_INTAKE, CALL_RESULT and DELIVERY are built by `tools/build_order_flows.py`, not from `os.yaml` | their wiring is checked by our tests, not the app's health page; DELIVERY must not be regenerated by `build_flows.py` |
| ⚠ 8 | VERIFY-ON-IMPORT: *Failure mode = Continue on all errors* on every http step and the number operators on `status` (not yet seen in a Studio export); voiceCall's `connectionDetails` (a DYNAMIC prop) keeps its eight keys | if the import drops them, a 4xx / 5xx fails the step and ends the run / the agent gets no details |

**Residual risks (owner accepted — voiceCall and Telegram have no failure-as-data option):**
- **voiceCall fails** (agent down, connection missing): the run ends at `step_voice_call`. The order is saved as **New** and is visible on
  the Overview under *Awaiting confirmation*; no call row, no activity row, no Telegram, no reply to the channel. Nothing claiming the call
  happened was written. Confirm by hand. The channel's retry is a 409 → duplicate (no second call).
- **ORDER_INTAKE Telegram kitchen send fails**: the run ends; order, call row, Calling and activity are saved, the owner is not told either.
  **Owner send fails**: the kitchen was told; everything else saved. The activity row (written first) says "Telegram alerts follow".
- **CALL_RESULT Telegram fails**: the result is applied (order, call row, activity saved); only the alert is lost; the agent gets no reply.
- **DELIVERY owner note fails**: the order is Delivered, **Review_Sent stays No** (truthful), the app gets no answer for that click.
- **A request with no HTTP answer at all** (DNS, timeout) may still fail an http step under continue_all and end the run (UNVERIFIED).

**Error handling:**
- **No step continues on failure.** An http answer of any status is data; the routers send 401 / 403 / 400 / 409 / 5xx to their own
  branches (duplicate, unauthorised, invalid, refused, order not updated).
- **Telegram last.** Every send comes after every write; a send is never reached with an empty chat id (its own branch, Warning / Error
  activity instead). Texts are HTML built in CODE with every value escaped.
- **DELIVERY saves before it sends** (SA-03 remainder): the owner note goes out only after the app accepted Delivered; Review_Sent Yes only
  after the note succeeded; a refused patch → Error activity, nothing sent.
- **No automatic retries** anywhere (`retryOnFailure: false`) — nothing is sent or called twice.
- **CALL_RESULT reads the whole orders table** and its stale check is read-then-write (two near-simultaneous callbacks could race — SA-11).
- Studio triggers carry **no Studio-level auth**; ORDER_INTAKE / CALL_RESULT protect themselves in their first CODE step (channel key,
  HMAC token); DELIVERY and SEED_DATA rely on the app (one-time seed key; DELIVERY kept unwired).

**Versus the original n8n:** the 3 webhooks became 1 (channel detected); Google Sheets → the app's PostgreSQL; the Sarvam bridge → the
Pucho AI Calling Agent; WhatsApp alerts → Telegram group chats; "Mark delivered" webhook → the app button + DELIVERY (owner review
note); added: channel keys, signed callbacks, duplicate (409) handling, late-callback protection, fail-closed unknown orders, a call history
table, HTML escaping.

---

## 7 · Real-world example — Rohan's Zomato order

1. **12:42:00** Zomato posts `{ order: { id: "7781203", customer: { name: "Rohan Deshpande", phone: "+91 98220 11245" }, items: [2× Paneer Butter Masala, 4× Butter Naan, 1× Jeera Rice], order_total: 786, delivery_address: "Flat 302, Sai Heights, Baner" } }` with its key.
2. **ORDER_INTAKE**: key ✓ → row `Channel Zomato · Channel_Order_Ref 7781203 · Customer_Phone +919822011245 · Total_INR 786 · Status New` →
   app saves **ORD-2026-0412** → the AI Calling Agent is asked to call +919822011245 in Hindi with the signed `callback_webhook` → call row
   **CALL-ORD-2026-0412 · Requested** → order **Calling** → activity Info ("AI call requested (request id …) · Telegram alerts follow") →
   kitchen group gets *"New Order Incoming … wait for Start Preparing message before cooking."* → owner group gets *"New Order Received …
   Calling customer now for order confirmation."* → returns `{ ok: true, Order_ID: "ORD-2026-0412" }`.
   (If Zomato retries the same post: 409 → "duplicate, already logged", nothing sent twice, no second call.)
3. **12:43:10** the agent posts `{ order_id: "ORD-2026-0412", confirmed: true, transcript: "…Haan, confirm hai…", duration: 48 }` to
   `…?ch=Zomato&ref=7781203&t=<hmac>`.
4. **CALL_RESULT**: token ✓ → order found, still Calling → valid → order **Confirmed - Preparing** (+ Confirmed_At) → call row
   Confirmed + transcript → activity → kitchen group gets *"Order Confirmed — Start Preparing Now · ORD-2026-0412 · 2x Paneer Butter Masala, …"*.
   (Had he said no: **Cancelled - Not Confirmed** + owner group Telegram. Had the owner already confirmed by hand: **stale** — call history
   updated, order untouched, nothing sent.)
5. Kitchen taps **Mark ready** → order **Ready** (DELIVERY `ready`, simulated today).
6. Imran taps **Mark delivered** → **DELIVERY** `deliver`: order **Delivered**, Delivered_By Imran Shaikh, Review_Sent No → owner group gets
   *"Order ORD-2026-0412 delivered by Imran Shaikh — please ask Rohan Deshpande (+919822011245) for a review: https://g.page/…"* →
   Review_Sent **Yes** (the request was handed to the owner; simulated today — WEBHOOK_DELIVERY unset).
