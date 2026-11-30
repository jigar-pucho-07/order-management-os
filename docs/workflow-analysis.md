# Workflow analysis — Pucho Order OS (read-only, 30 Nov 2026)

Source: the four Pucho Studio workflow files in `workflows/` (Studio schema 7). Nothing was modified. Every step, branch and data
reference was walked by a script (`{{step_x[...]}}` must point at a step that ran earlier on the same path).

| workflow | started by | steps | paths (each ends in a Return) | AI steps |
|---|---|---:|---:|---:|
| **ORDER_INTAKE** | Website / Zomato / Swiggy POST an order | 19 | 5 | 0 |
| **CALL_RESULT** | the Sarvam call bridge POSTs the call outcome | 28 | 7 | 0 |
| **DELIVERY** | the app (Delivery / Kitchen buttons) | 12 | 3 | 0 |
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

```mermaid
flowchart TD
  T([trigger · webhook]) --> C[step_constants · CODE]
  C --> TR[step_team_read · GET /api/data/team]
  TR --> P[step_prepare · CODE: key check, normalise, validate, recipients, signed callback]
  P --> OI2[step_order_insert · POST /api/data/orders]
  OI2 --> R{step_router}
  R -- verdict = unauthorised --> U[[Return 401]]
  R -- verdict = invalid --> I[[Return 400]]
  R -- insert returned an Order_ID --> L[continue]
  R -- insert said 409 --> D[[Return duplicate, already logged]]
  R -- otherwise --> RA[step_refused_activity · POST activity Error] --> RD[[Return refused]]
  L --> OW[step_owner_whatsapp · WhatsApp owner]
  OW --> KW[step_kitchen_whatsapp · WhatsApp kitchen]
  KW --> BC[step_bridge_call · POST Sarvam bridge]
  BC --> O[step_outcome · CODE: what happened]
  O --> CI[step_call_insert · POST calls]
  CI --> OC[step_order_calling · PATCH order → Calling]
  OC --> AI[step_activity_insert · POST activity]
  AI --> DONE[[step_done · Return ok]]
```

| # | node | kind | input | output / effect | on error |
|---|---|---|---|---|---|
| 1 | trigger | webhook (no Studio auth) | the channel's JSON; `body.channel` or `?channel=`; key in `X-Order-Key` or `body.key` | the raw request | — |
| 2 | step_constants | CODE | — | app URL, inbound token, WhatsApp account, Sarvam bridge URL + token, CALL_RESULT URL, callback secret, one key per channel (all `SET_IN_STUDIO_…` placeholders) | stop |
| 3 | step_team_read | http GET `/api/data/team` | constants | team rows (who gets alerts) | **continue** — no team ⇒ no recipients |
| 4 | step_prepare | CODE | body, query, headers, team, keys, token, bridge URL, callback URL + secret | **verdict** `unauthorised` (wrong / missing channel key — checked FIRST) · `invalid` (no phone, no items, Zomato/Swiggy without order id, oversized) · `ok` + the normalised order row (Channel, Channel_Order_Ref, Customer_Name, Customer_Phone, Items_Summary ≤30 items, Total_INR, Delivery_Address, Status New), `owner_to`, `kitchen_to` (first active Owner / Kitchen with alerts on), `bridge_url` + signed `callback` (only for an Indian mobile and a set secret), the inbound token **only when ok** | stop |
| 5 | step_order_insert | http POST `/api/data/orders` | the row; Bearer token (empty unless ok ⇒ the app answers 401/403 and writes nothing) | the saved row with the **Order_ID the app numbered** · 409 on a repeat (Channel + Channel_Order_Ref unique) | **continue** — the router reads the outcome |
| 6 | step_router | ROUTER | verdict, insert response | 5 branches (below) | — |
| 7 | step_owner_whatsapp | pucho-whatsapp send_text | `owner_to`, n8n wording filled from the saved row | message id | **continue** (failure → Error in the activity row) |
| 8 | step_kitchen_whatsapp | pucho-whatsapp send_text | `kitchen_to` | message id | continue |
| 9 | step_bridge_call | http POST Sarvam bridge | order_id, name, phone, items, total, language hi-IN, signed callback_url | bridge answer | continue; URL blank ⇒ nothing sent |
| 10 | step_outcome | CODE | insert, both sends, bridge answer | Call_ID `CALL-<Order_ID>`, call outcome Requested / Failed, order status Calling / New, activity text + Level Info / Warning / Error | stop |
| 11 | step_call_insert | http POST `/api/data/calls` | outcome | call row | continue |
| 12 | step_order_calling | http PATCH `/api/data/orders?Order_ID=eq.…` | status | order → Calling (stays New if the bridge failed) | continue |
| 13 | step_activity_insert | http POST `/api/data/activity` | outcome | one activity row (shown on Overview / Activity / bell) | continue |
| 14 | step_done | return_response | — | `{ ok, Order_ID, status, call, whatsapp }` | — |

**Router branches (true / false):**

| branch | condition | what happens |
|---|---|---|
| unauthorised | `step_prepare.verdict` = `unauthorised` | Return **401** — nothing read from the app beyond the team, nothing written or sent |
| invalid | verdict = `invalid` | Return **400** with the reason |
| logged | the insert returned an `Order_ID` | empty branch → **continues** to the WhatsApp / call steps |
| duplicate | the insert's error / status contains `409` | Return ok `duplicate: true` — no second WhatsApp, no second call (safe retries) |
| refused (fallback) | anything else (app down, 403, 500) | activity row Level Error, Return `refused` |

## 3 · CALL_RESULT — the customer answered (or did not)

```mermaid
flowchart TD
  T([trigger · webhook ?ch=&ref=&t=]) --> C[step_constants]
  C --> V[step_verify · CODE: HMAC token check BEFORE any read]
  V --> TR[step_team_read · GET team]
  TR --> OR[step_order_read · GET orders]
  OR --> K[step_check · CODE]
  K --> R{step_router}
  R -- unauthorised --> U[[Return 401]]
  R -- invalid --> I[[Return 400]]
  R -- unknown order --> UA[activity Error] --> UD[[Return 404]]
  R -- stale: order past New/Calling --> CS[PATCH call row only] --> SA[activity Warning] --> SD[[Return stale]]
  R -- valid --> OU[step_order_result · PATCH order]
  OU --> R2{step_result_router}
  R2 -- patched AND Confirmed --> C1[PATCH call Confirmed] --> W1[WhatsApp kitchen: Start Preparing Now] --> N1[CODE note] --> A1[activity] --> D1[[Return confirmed]]
  R2 -- patched AND Not Confirmed --> C2[PATCH call Not Confirmed] --> W2[WhatsApp owner: Not Confirmed] --> N2[CODE note] --> A2[activity] --> D2[[Return not confirmed]]
  R2 -- otherwise --> A3[activity Error] --> D3[[Return 422]]
```

| node | input | output / decision | on error |
|---|---|---|---|
| step_verify (CODE) | `?ch`, `?ref`, `?t` (or `X-Callback-Token`), callback secret | `t` must equal HMAC-SHA256(secret, `ch|ref`) — else verdict `unauthorised` and **no inbound token** (so no read can succeed) | stop |
| step_team_read / step_order_read | Bearer token from step_verify | team rows / order rows | continue |
| step_check (CODE) | body `{order_id, confirmed, transcript?, duration?}`, team, orders, verify answer | `input` = `unauthorised` (token for another order) · `invalid` (no order_id, or `confirmed` not true/false — a malformed callback never cancels) · `unknown` (order not found / read failed — **fails closed**) · `stale` (order already past New / Calling) · `valid` + outcome Confirmed / Not Confirmed, Call_ID, kitchen_to, owner_to | stop |
| step_order_result | outcome | PATCH order → `Confirmed - Preparing` + Confirmed_At, or `Cancelled - Not Confirmed` + Cancel_Reason | continue → the second router checks it really applied |
| step_result_router | patch answer + outcome | WhatsApp only after the app **accepted** the status change | — |
| step_call_* / step_*_whatsapp / step_*_note / step_*_activity | — | call row result, the n8n-worded message, an activity row (Info / Warning / Error if the send failed) | sends and writes continue; CODE stops |

## 4 · DELIVERY — Ready and Delivered (called by the app)

```mermaid
flowchart TD
  T([trigger · webhook, body.action]) --> C[step_constants · app_url, token, company from the call]
  C --> R{step_router: action}
  R -- deliver --> M[step_deliver_message · CODE: template variables + E.164 number] --> S[step_deliver_send · WhatsApp template order_review_request] --> B[step_deliver_build · CODE patch] --> UP[step_deliver_update · PATCH order Delivered, Delivered_At, Delivered_By, Review_Sent] --> D[[Return deliver]]
  R -- ready --> RB[step_ready_build] --> RU[step_ready_update · PATCH order Ready] --> RD[[Return ready]]
  R -- otherwise --> X[[Return 400 unknown action]]
```

The app resolves the customer's number **from the stored order** (never typed) and sends it with the call; the template's words live
on whatsapp.pucho.ai, the flow fills the variables (Order_ID, review link).

## 5 · SEED_DATA — load the owner's own data (kernel flow)

`trigger → step_constants (checks the input: a file_url or inline sql, the one-time seed key) → router`: **file_url** → download the
`.sql` → POST `/api/seed` → read the app's report → Return · **sql** → POST `/api/seed` → report → Return · **otherwise** → Return the
refusal. The app runs the load in one transaction, only on the OS's own tables, only with a valid one-time key from Settings.

---

## 6 · Connection check — disconnected nodes and missing connections

**Inside the workflows: none.** All 70 steps are reachable (every step hangs off the trigger through `nextAction` or a router branch),
no step name is duplicated, every `{{step_x}}` an input reads ran earlier on the same path, and every path ends in a Return.
Two branches are intentionally empty (`ORDER_INTAKE › logged`, `CALL_RESULT › valid`) — they fall through to the steps after the router.

**Missing connections (outside the JSON — must be done before go-live):**

| # | missing link | effect until it is made |
|---|---|---|
| ⚠ 1 | ORDER_INTAKE → CALL_RESULT is joined **only** by the constant `call_result_webhook_url` (= CALL_RESULT's Studio URL) and the **same** `callback_secret` in both flows | no call result ever comes back; every order stays **Calling** until confirmed by hand |
| ⚠ 2 | Website / Zomato / Swiggy are not configured to POST to ORDER_INTAKE with their `X-Order-Key` (and Zomato / Swiggy field paths are the n8n's **assumed** shapes) | no orders arrive automatically |
| ⚠ 3 | Sarvam bridge URL + token not set | no calls; orders stay **New** (activity Warning/Error) |
| ⚠ 4 | App → DELIVERY: `WEBHOOK_DELIVERY` is **deliberately unset** (security SA-03/SA-08) | Mark ready / delivered are **simulated** by the app (status changes, no review WhatsApp) |
| ⚠ 5 | 13 `SET_IN_STUDIO_…` placeholders in ORDER_INTAKE, 7 in CALL_RESULT, 2 in DELIVERY, 2 in SEED_DATA (app URL, inbound token, WhatsApp account, template id, keys, secrets) | the steps that use them fail |
| ⚠ 6 | ORDER_INTAKE and CALL_RESULT are hand-built (not in `os.yaml`), so the app's Settings / health page does not list them | their wiring must be checked by hand (`docs/custom-flows.md`) |

**Error-handling gaps found (documented, not changed):**
- **DELIVERY sends before it saves** and both steps stop on failure with no error Return: a failed WhatsApp leaves the order Ready with
  no answer to the app; a failed save happens after the message already went out (kernel finding SA-03).
- **No automatic retries** anywhere (`retryOnFailure: false`): a transient WhatsApp or bridge failure is recorded (activity Error,
  call Failed, order stays New) and needs a person — by design, so nothing is sent twice.
- **Team read failure** (ORDER_INTAKE, CALL_RESULT) continues with no recipients: the WhatsApp steps fail and the activity row says so.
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
   app saves **ORD-2026-0412** → owner gets *"New Order Received … Calling customer now for order confirmation."* → kitchen gets
   *"New Order Incoming … wait for Start Preparing message before cooking."* → bridge asked to call in Hindi with the signed callback →
   call row **CALL-ORD-2026-0412 · Requested** → order **Calling** → activity Info → returns `{ ok: true, Order_ID: "ORD-2026-0412" }`.
   (If Zomato retries the same post: 409 → "duplicate, already logged", nothing sent twice.)
3. **12:43:10** the bridge posts `{ order_id: "ORD-2026-0412", confirmed: true, transcript: "…Haan, confirm hai…", duration: 48 }` to
   `…?ch=Zomato&ref=7781203&t=<hmac>`.
4. **CALL_RESULT**: token ✓ → order found, still Calling → valid → order **Confirmed - Preparing** (+ Confirmed_At) → call row
   Confirmed + transcript → kitchen gets *"Order Confirmed — Start Preparing Now · ORD-2026-0412 · 2x Paneer Butter Masala, …"* → activity.
   (Had he said no: **Cancelled - Not Confirmed** + owner WhatsApp. Had the owner already confirmed by hand: **stale** — call history
   updated, order untouched, nothing sent.)
5. Kitchen taps **Mark ready** → order **Ready** (DELIVERY `ready`, simulated today).
6. Imran taps **Mark delivered** → **DELIVERY** `deliver`: review template to 919822011245 → order **Delivered**, Delivered_By Imran
   Shaikh, Review_Sent Yes (simulated today — WEBHOOK_DELIVERY unset).
