# Workflow analysis — Pucho Order OS (30 Nov 2026; sections 2–4 and 6 updated for the new-Studio failure model)

Source: the four Pucho Studio workflow files in `workflows/` (Studio schema 7). Every step, branch and data
reference was walked by a script (`{{step_x[...]}}` must point at a step that ran earlier on the same path).

| workflow | started by | steps | paths (each ends in a Return) | AI steps |
|---|---|---:|---:|---:|
| **ORDER_INTAKE** | Website / Zomato / Swiggy POST an order | 35 | 8 | 0 |
| **CALL_RESULT** | the Sarvam call bridge POSTs the call outcome | 32 | 9 | 0 |
| **DELIVERY** | the app (Delivery / Kitchen buttons) | 14 | 5 | 0 |
| **SEED_DATA** | the owner (load a `.sql` file of their own data) | 11 | 3 | 0 |

Step kinds: **TRIGGER** (webhook) · **CODE** (deterministic JavaScript — every rule, no AI) · **PIECE** (`http:send_request` = the
app's `/api/data` door or the Sarvam bridge; `pucho-whatsapp` = WhatsApp; `webhook:return_response` = the answer) · **ROUTER** (branches).

---

## 1 · The big picture — how the four workflows and the app connect

```mermaid
flowchart LR
  subgraph Channels
    W[Website] & Z[Zomato] & S[Swiggy]
  end
  W & Z & S -->|POST order + X-Order-Key| OI[ORDER_INTAKE]
  OI -->|POST /api/data orders, calls, activity| APP[(Pucho Order OS app + PostgreSQL)]
  OI -->|GET /api/data/team| APP
  OI -->|WhatsApp: New order| OWN[Owner phone]
  OI -->|WhatsApp: wait for Start Preparing| KIT[Kitchen phone]
  OI -->|POST initiate-call + signed callback URL| SB[Sarvam call bridge]
  SB -->|AI voice call| CUS[Customer]
  SB -. POST result to callback URL .-> CR[CALL_RESULT]
  CR -->|GET team, orders · PATCH orders, calls · POST activity| APP
  CR -->|confirmed: Start preparing| KIT
  CR -->|not confirmed: Cancelled| OWN
  APP -->|Mark ready / Mark delivered| DL[DELIVERY]
  DL -->|WhatsApp review template| CUS
  DL -->|PATCH orders| APP
  OWNER[Owner] -->|.sql + one-time key| SD[SEED_DATA] -->|POST /api/seed| APP
```

Execution order for one order: **ORDER_INTAKE** (seconds) → the customer's call → **CALL_RESULT** (when the bridge reports) → the
kitchen marks it Ready and the rider marks it Delivered in the app → **DELIVERY** (review WhatsApp). SEED_DATA is independent.

---

## 2 · ORDER_INTAKE — an order arrives

**Failure model (all three flows, rebuilt 30 Nov 2026 for the new Studio).** No step has *Continue on failure* on (the new Studio draws
such a step as a Success / Failure split whose Failure side is empty and ends the run). Every http step uses *Failure mode = Continue on
all errors* (`failureMode: continue_all`, `stopFlow: false`): a 409 / 401 / 403 / 400 / 5xx is the step's output `{status, headers, body}`,
and the routers read `{{step_x['status']}}` or a CODE output. WhatsApp sends are the **last** steps, after every write: a failed send ends
that run, but the rows and the activity are already saved (a channel retry is then a 409 → duplicate). Routers cannot rejoin, so each
continuing branch has its own short tail.

```mermaid
flowchart TD
  T([trigger · webhook]) --> C[step_constants · CODE]
  C --> TR[step_team_read · GET /api/data/team · any answer is data]
  TR --> P[step_prepare · CODE: key check FIRST, normalise, validate, recipients, call or not, signed callback]
  P --> OI2[step_order_insert · POST /api/data/orders · any answer is data]
  OI2 --> R{step_router}
  R -- verdict = unauthorised --> U[[Return 401]]
  R -- verdict = invalid --> I[[Return 400]]
  R -- status 409 --> D[[Return ok duplicate]]
  R -- 2xx + Order_ID, callable, both recipients --> A1[step_bridge_call · POST Sarvam bridge] --> A2[step_outcome · CODE] --> A3[step_call_insert · POST calls] --> A4[step_order_calling · PATCH Calling / stays New] --> A5[step_activity_insert · POST activity] --> A6[step_kitchen_whatsapp] --> A7[step_owner_whatsapp] --> A8[[step_done · Return ok]]
  R -- 2xx, callable, a recipient missing --> B1[step_bridge_call_na] --> B2[step_outcome_na] --> B3[step_call_insert_na] --> B4[step_order_calling_na] --> B5[step_activity_insert_na · Warning: who is missing] --> B6[[step_done_na]]
  R -- 2xx, not callable, both recipients --> C1[step_outcome_nc] --> C2[step_call_insert_nc · Failed] --> C3[step_activity_insert_nc · Warning] --> C4[step_kitchen_whatsapp_nc] --> C5[step_owner_whatsapp_nc] --> C6[[step_done_nc]]
  R -- 2xx, not callable, a recipient missing --> E1[step_outcome_ncna] --> E2[step_call_insert_ncna] --> E3[step_activity_insert_ncna] --> E4[[step_done_ncna]]
  R -- otherwise: 401 / 403 / 5xx --> RA[step_refused_activity · POST activity Error] --> RD[[Return 422 refused + status]]
```

| # | node | kind | input | output / effect | on failure |
|---|---|---|---|---|---|
| 1 | trigger | webhook (no Studio auth) | the channel's JSON; `body.channel` or `?channel=`; key in `X-Order-Key` or `body.key` | the raw request | — |
| 2 | step_constants | CODE | — | app URL, inbound token, WhatsApp account, Sarvam bridge URL + token, CALL_RESULT URL, callback secret, one key per channel (`SET_IN_STUDIO_…` placeholders) | stop |
| 3 | step_team_read | http GET `/api/data/team` (continue_all) | constants | `{status, body: team rows}` | a non-2xx answer = no rows ⇒ no recipients (noted) |
| 4 | step_prepare | CODE | body, query, headers, team answer, keys, token, bridge URL, callback URL + secret | **verdict** `unauthorised` (key checked FIRST) · `invalid` · `ok` + the normalised row, `kitchen_to`, `owner_to`, **`alerts`** yes only when both exist (+ `alert_note`: who is missing / `team read failed (HTTP …)`), **`callable`** yes only for an Indian mobile and a set secret, signed `callback`, the inbound token **only when ok** | stop |
| 5 | step_order_insert | http POST `/api/data/orders` (continue_all) | the row; Bearer token (empty unless ok ⇒ the app answers 401/403 and writes nothing) | `{status: 201, body: [row with the app's Order_ID]}` · 409 on a repeat | its status is data — the router reads it |
| 6 | step_router | ROUTER | verdict, insert status + Order_ID, callable, alerts | 8 branches (below) | — |
| 7 | step_bridge_call(_na) | http POST Sarvam bridge (continue_all) | order_id, name, phone, items, total, hi-IN, signed callback_url | `{status, body}` | non-2xx ⇒ call Failed, order stays New, Level Error |
| 8 | step_outcome(_na/_nc/_ncna) | CODE | the saved row, bridge answer (or the no-call reason), alerts + note | Call_ID `CALL-<Order_ID>`, Requested / Failed, Calling / New, activity Event + Detail (“WhatsApp alerts follow” / “not sent — …”) + Level | stop |
| 9 | step_call_insert* | http POST `/api/data/calls` | outcome | call row | continue_all |
| 10 | step_order_calling(_na) | http PATCH `/api/data/orders?Order_ID=eq.…` | status | Calling (stays New if the bridge failed); not in the no-call branches | continue_all |
| 11 | step_activity_insert* | http POST `/api/data/activity` | outcome | one activity row — written BEFORE any WhatsApp | continue_all |
| 12 | step_kitchen_whatsapp(_nc) | pucho-whatsapp send_text | `kitchen_to` (never empty on this branch) | message id | **ends the run** (everything already saved) |
| 13 | step_owner_whatsapp(_nc) | pucho-whatsapp send_text | `owner_to` | message id | ends the run |
| 14 | step_done* | return_response | — | `{ok, Order_ID, Status, Call_ID, whatsapp_kitchen, whatsapp_owner, bridge, level}` | — |

**Router branches (first match wins):**

| branch | condition | path (steps incl. trigger + Return) |
|---|---|---|
| unauthorised (401) | `step_prepare.verdict` = `unauthorised` | Return **401** — 7 |
| invalid order (400) | verdict = `invalid` | Return **400** with the reason — 7 |
| duplicate (409) | insert `status` > 408 and < 410 | Return ok `duplicate: true`, nothing re-sent — 7 |
| logged + call | status 2xx and an Order_ID, `callable` yes, `alerts` yes | bridge → outcome → call → Calling → activity → kitchen → owner → Return — **14** |
| logged + call, no alerts | 2xx + Order_ID, callable yes | bridge → outcome → call → Calling → activity (Warning) → Return — 12 |
| logged, no call | 2xx + Order_ID, alerts yes | outcome → call (Failed) → activity (Warning) → kitchen → owner → Return — 12 |
| logged, no call, no alerts | 2xx + Order_ID | outcome → call (Failed) → activity → Return — 10 |
| refused (fallback) | anything else (403 bad token, 5xx, 2xx without an Order_ID) | activity Error → Return **422** `{ok:false, status}` — 8 |

Both alerts or none: a send with an empty number would fail and end the run, and the n8n never substituted one recipient for the
other, so one missing recipient means no alert at all and a Warning that names who is missing.

## 3 · CALL_RESULT — the customer answered (or did not)

```mermaid
flowchart TD
  T([trigger · webhook ?ch=&ref=&t=]) --> C[step_constants]
  C --> V[step_verify · CODE: HMAC token check BEFORE any read]
  V --> TR[step_team_read · GET team · any answer is data]
  TR --> OR[step_order_read · GET orders · any answer is data]
  OR --> K[step_check · CODE: verdict + activity text]
  K --> R{step_router}
  R -- unauthorised --> U[[Return 401]]
  R -- invalid --> I[[Return 400]]
  R -- unknown order / non-2xx read --> UA[activity Error] --> UD[[Return 404]]
  R -- stale: order past New/Calling --> CS[PATCH call row only] --> SA[activity Warning] --> SD[[Return stale]]
  R -- valid --> OU[step_order_result · PATCH order · any answer is data]
  OU --> R2{step_result_router}
  R2 -- 2xx AND Confirmed AND kitchen --> C1[PATCH call Confirmed] --> A1[activity Info] --> W1[WhatsApp kitchen LAST] --> D1[[Return confirmed]]
  R2 -- 2xx AND Confirmed, no kitchen --> C1n[PATCH call] --> A1n[activity Error] --> D1n[[Return, whatsapp not sent]]
  R2 -- 2xx AND Not Confirmed AND owner --> C2[PATCH call Not Confirmed] --> A2[activity Warning] --> W2[WhatsApp owner LAST] --> D2[[Return not confirmed]]
  R2 -- 2xx AND Not Confirmed, no owner --> C2n[PATCH call] --> A2n[activity Error] --> D2n[[Return, whatsapp not sent]]
  R2 -- otherwise: 400 stage machine / 5xx --> A3[activity Error] --> D3[[Return 422 + status]]
```

| node | input | output / decision | on failure |
|---|---|---|---|
| step_verify (CODE) | `?ch`, `?ref`, `?t` (or `X-Callback-Token`), callback secret | `t` must equal HMAC-SHA256(secret, `ch|ref`) — else verdict `unauthorised` and **no inbound token** (no read can succeed) | stop |
| step_team_read / step_order_read | Bearer token from step_verify | `{status, body: rows}` — a non-2xx answer has no rows | continue_all |
| step_check (CODE) | body `{order_id, confirmed, transcript?, duration?}`, team, orders, verify answer | `input` = `unauthorised` · `invalid` · `unknown` (not found, or the orders read was non-2xx — **fails closed**) · `stale` · `valid`; outcome, Call_ID, `alert_to` (kitchen when confirmed, owner when not), `act_event` / `act_detail` / `act_level` for the activity row written before the send | stop |
| step_order_result | outcome | PATCH order → `Confirmed - Preparing` + Confirmed_At, or `Cancelled - Not Confirmed` + Cancel_Reason | continue_all → step_result_router reads its status |
| step_result_router | patch status (> 199 and < 300) + Order_ID + outcome + `alert_to` | WhatsApp only after the app **accepted** the status change, and only to a real number | — |
| step_call_* / step_*_activity* / step_*_whatsapp | — | call row result; the activity row (its Detail carries the call row's HTTP status); the n8n-worded message **last** | http: continue_all · WhatsApp: ends the run (order, call, activity already saved) |

Paths (incl. trigger + Return): unauthorised 8 · invalid 8 · unknown 9 · stale 10 · confirmed 13 · confirmed no recipient 12 · not
confirmed 13 · not confirmed no recipient 12 · order not updated 11. The two post-send note CODE steps are gone.

## 4 · DELIVERY — Ready and Delivered (called by the app)

Now built by `tools/build_order_flows.py` (not by the kit's `build_flows.py`), same webhook contract: the app posts `{action, Order_ID,
To?, Delivered_By?}` plus `app_url`, `inbound_token`, `company_name`; the answer keeps `ok`, `action`, `Order_ID`, `updated`.

```mermaid
flowchart TD
  T([trigger · webhook, body.action]) --> C[step_constants · CODE: app_url, token, company from the call; patch, template variables, E.164 number; unknown action ⇒ no token]
  C --> P[step_order_patch · PATCH order FIRST · any answer is data]
  P --> DC[step_decide · CODE]
  DC --> R{step_router}
  R -- unknown action / no Order_ID --> X[[Return 400]]
  R -- deliver accepted, number --> S[step_review_whatsapp · template order_review_request] --> RS[step_review_sent · PATCH Review_Sent Yes] --> D[[Return deliver ok]]
  R -- deliver accepted, no number --> NA[activity Warning] --> ND[[Return ok, review_sent No]]
  R -- ready accepted --> RD[[Return ready ok]]
  R -- refused: 400 wrong stage / 404 / 5xx --> RA[activity Error · Source DELIVERY] --> RR[[Return ok false + status + reason]]
```

The patch names the same four fields for both actions: deliver → Status Delivered, Delivered_At now, Delivered_By, Review_Sent No;
ready → Status Ready, Delivered_At / Delivered_By blank (empty at that stage), Review_Sent No. **Save before send** (SA-03 remainder):
the review template goes out only after the app accepted Delivered, and Review_Sent becomes Yes only after the send succeeded — a failed
send ends the run with the order Delivered and Review_Sent No. A refusal answers HTTP 200 `{ok:false, error, status, reason}` because the
app's `flows.ts` drops the body of a non-2xx answer; an unknown action stays HTTP 400 (its patch carried no token: the app answered 403).
Paths: unknown 6 · delivered 8 · delivered no number 7 · ready 6 · refused 7.

The app resolves the customer's number **from the stored order** (never typed) and sends it with the call; the template's words live
on whatsapp.pucho.ai, the flow fills the variables (Order_ID, review link).

## 5 · SEED_DATA — load the owner's own data (kernel flow)

`trigger → step_constants (checks the input: a file_url or inline sql, the one-time seed key) → router`: **file_url** → download the
`.sql` → POST `/api/seed` → read the app's report → Return · **sql** → POST `/api/seed` → report → Return · **otherwise** → Return the
refusal. The app runs the load in one transaction, only on the OS's own tables, only with a valid one-time key from Settings.

---

## 6 · Connection check — disconnected nodes and missing connections

**Inside the workflows: none.** All 92 steps are reachable (every step hangs off the trigger through `nextAction` or a router branch),
no step name is duplicated, every `{{step_x}}` an input reads ran earlier on the same path, and every path ends in a Return
(`tests/order_flows.test.mjs` checks this, plus: no step has `continueOnFailure` true, every http step is `failureMode: continue_all`
with `stopFlow: false`, every router condition reads a CODE output or an http `status`). One branch is intentionally empty
(`CALL_RESULT › valid`) — it falls through to the order patch and the second router. In the new Studio no step is drawn with a
Success / Failure split.

**Missing connections (outside the JSON — must be done before go-live):**

| # | missing link | effect until it is made |
|---|---|---|
| ⚠ 1 | ORDER_INTAKE → CALL_RESULT is joined **only** by the constant `callback_url` (= CALL_RESULT's Studio URL + `/sync`) and the **same** `callback_secret` in both flows | no call result ever comes back; every order stays **Calling** until confirmed by hand |
| ⚠ 2 | Website / Zomato / Swiggy are not configured to POST to ORDER_INTAKE with their `X-Order-Key` (and Zomato / Swiggy field paths are the n8n's **assumed** shapes) | no orders arrive automatically |
| ⚠ 3 | Sarvam bridge URL + token not set | the bridge answers non-2xx (or not at all): call Failed, order stays **New**, activity Error |
| ⚠ 4 | App → DELIVERY: `WEBHOOK_DELIVERY` is **deliberately unset** (security SA-03/SA-08) | Mark ready / delivered are **simulated** by the app (status changes, no review WhatsApp) |
| ⚠ 5 | `SET_IN_STUDIO_…` placeholders in ORDER_INTAKE, CALL_RESULT, DELIVERY (template id, WhatsApp account) and SEED_DATA | the steps that use them fail |
| ⚠ 6 | ORDER_INTAKE, CALL_RESULT and (now) DELIVERY are built by `tools/build_order_flows.py`, not from `os.yaml` | their wiring is checked by our tests, not the app's health page; DELIVERY must not be regenerated by `build_flows.py` |
| ⚠ 7 | VERIFY-ON-IMPORT: *Failure mode = Continue on all errors* on every http step and the number operators on `status` (not yet seen in a Studio export) | if the import drops them, a 4xx / 5xx fails the step and ends the run |

**Error handling (after the 30 Nov rebuild):**
- **No step continues on failure.** An http answer of any status is data; the routers send 401 / 403 / 400 / 409 / 5xx to their own
  branches (duplicate, unauthorised, invalid, refused, order not updated).
- **WhatsApp last.** Every send comes after every write; a failed send ends the run (no reply to the caller) with the order, call,
  status and activity already saved. ORDER_INTAKE's channel retry then hits 409 → duplicate (idempotent). A send is never reached
  with an empty number (its own branch, Warning / Error activity instead).
- **DELIVERY saves before it sends** (SA-03 remainder fixed): the review goes out only after the app accepted Delivered; Review_Sent
  Yes only after the send succeeded; a refused patch → Error activity, nothing sent.
- **No automatic retries** anywhere (`retryOnFailure: false`) — nothing is sent twice.
- **A request with no HTTP answer at all** (DNS, timeout) may still fail an http step under continue_all and end the run (UNVERIFIED).
- **CALL_RESULT reads whole tables** and its stale check is read-then-write (two near-simultaneous callbacks could race — SA-11).
- Studio triggers carry **no Studio-level auth**; ORDER_INTAKE / CALL_RESULT protect themselves in their first CODE step (channel key,
  HMAC token); DELIVERY and SEED_DATA rely on the app (one-time seed key; DELIVERY kept unwired).

**Versus the original n8n:** the 3 webhooks became 1 (channel detected); Google Sheets → the app's PostgreSQL; the Telegram error
node → activity rows + the header bell; "Mark delivered" webhook → the app button + DELIVERY; added: channel keys, signed callbacks,
duplicate (409) handling, late-callback protection, fail-closed unknown orders, a call history table.

---

## 7 · Real-world example — Rohan's Zomato order

1. **12:42:00** Zomato posts `{ order: { id: "7781203", customer: { name: "Rohan Deshpande", phone: "+91 98220 11245" }, items: [2× Paneer Butter Masala, 4× Butter Naan, 1× Jeera Rice], order_total: 786, delivery_address: "Flat 302, Sai Heights, Baner" } }` with its key.
2. **ORDER_INTAKE**: key ✓ → row `Channel Zomato · Channel_Order_Ref 7781203 · Customer_Phone 919822011245 · Total_INR 786 · Status New` →
   app saves **ORD-2026-0412** → bridge asked to call in Hindi with the signed callback → call row **CALL-ORD-2026-0412 · Requested** →
   order **Calling** → activity Info ("WhatsApp alerts follow") → kitchen gets *"New Order Incoming … wait for Start Preparing message
   before cooking."* → owner gets *"New Order Received … Calling customer now for order confirmation."* → returns `{ ok: true, Order_ID: "ORD-2026-0412" }`.
   (If Zomato retries the same post: 409 → "duplicate, already logged", nothing sent twice.)
3. **12:43:10** the bridge posts `{ order_id: "ORD-2026-0412", confirmed: true, transcript: "…Haan, confirm hai…", duration: 48 }` to
   `…?ch=Zomato&ref=7781203&t=<hmac>`.
4. **CALL_RESULT**: token ✓ → order found, still Calling → valid → order **Confirmed - Preparing** (+ Confirmed_At) → call row
   Confirmed + transcript → activity → kitchen gets *"Order Confirmed — Start Preparing Now · ORD-2026-0412 · 2x Paneer Butter Masala, …"*.
   (Had he said no: **Cancelled - Not Confirmed** + owner WhatsApp. Had the owner already confirmed by hand: **stale** — call history
   updated, order untouched, nothing sent.)
5. Kitchen taps **Mark ready** → order **Ready** (DELIVERY `ready`, simulated today).
6. Imran taps **Mark delivered** → **DELIVERY** `deliver`: order **Delivered**, Delivered_By Imran Shaikh, Review_Sent No → review template
   to +919822011245 → Review_Sent **Yes** (simulated today — WEBHOOK_DELIVERY unset).
