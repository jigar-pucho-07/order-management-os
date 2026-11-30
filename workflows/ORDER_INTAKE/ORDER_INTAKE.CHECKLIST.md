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
| `whatsapp_account_id` | the pucho-whatsapp sending account — pick it in each WhatsApp step's **Account** dropdown, then copy the value here (ƒ rule: the dropdown keeps a reference) |
| `callback_secret` | one random secret of 32+ characters (`openssl rand -hex 32`), the **same** value in ORDER_INTAKE and CALL_RESULT — it signs the callback URL. A placeholder or a value under 16 characters keeps the flow closed |

**Token per flow (SA-07).** Paste into `inbound_token` this flow's own token: the app accepts `INBOUND_TOKEN_<FLOW>` from its environment
(`INBOUND_TOKEN_ORDER_INTAKE`, `INBOUND_TOKEN_CALL_RESULT`), so a leaked value points at one flow and the audit row names it. The X-Flow header
already says the flow's name. **Rotation:** when that variable changes in the app's environment, paste the new value here the same hour
(the shared `INBOUND_TOKEN`, if you use it instead, stops working 24 h after a rotation in Settings — then new orders are refused with 403).
See `docs/custom-flows.md`.
| `sarvam_bridge_url` | the bridge's full endpoint, e.g. `https://<bridge>/api/sarvam/initiate-call` |
| `sarvam_bridge_token` | the bridge's Bearer token (the n8n used a Header Auth credential) — never commit it |
| `callback_url` | CALL_RESULT's webhook URL **+ `/sync`** (import CALL_RESULT first, publish it, copy its URL) |
| `call_language` | `hi-IN` (the n8n's value) — `en-IN` / `mr-IN` are the other values the calls table accepts |
| `intake_keys.website` / `.zomato` / `.swiggy` | one random key per channel, 32+ characters (`openssl rand -hex 32`). Give each channel only its own key; it sends it as header `X-Order-Key` (or body field `key`). A placeholder keeps that channel closed |

## Steps
1. Import `ORDER_INTAKE.json`. Open each WhatsApp step (`step_kitchen_whatsapp`, `step_owner_whatsapp`, `step_kitchen_whatsapp_nc`, `step_owner_whatsapp_nc`): pick the account; re-check `to` and `message` (Studio can blank boxes when a dropdown changes).
2. Set the constants above. **Publish.**
3. Point every channel at the one webhook URL, each with **its own key** in the `X-Order-Key` header (or `key` in the body). Channel = `body.channel` (`website` / `zomato` / `swiggy`) or `?channel=` on the URL; without either the payload shape decides (Swiggy: `order_items` / `grand_total`; Zomato: a nested `order`; else Website). The key must be the one of that channel. A website must post **from its server**, never from the browser (the key would be public).
4. In the app's **Team** page: one active **Owner** and one active **Kitchen** member with *Gets new-order alerts = Yes* and a WhatsApp number — the flow never has numbers typed into it. Without **both** no alert is sent (a send with an empty number would fail and end the run): the order and call go ahead, the activity row says who is missing (Level Warning).
5. Self-check: `step_prepare` and every `step_outcome*` start with `// @ts-nocheck`; the code after `// end lib` is under 15 lines.

## Behaviour to expect
- **No key, a wrong key, another channel's key, or a placeholder key → 401 `{ok: false, error: "unauthorised"}`**: the order insert carries no token (the app answers 403), nothing is written, sent or called. (The team table is read first — the alert recipients have to be picked in the same CODE step, and the 14-step budget leaves no room for a separate gate; nothing read leaves Studio.)
- No phone, no items, more than 30 items, a body over 16 KB, or a Zomato / Swiggy order without its order id → 400 `{ok: false, error}`, nothing written or sent.
- Caller text is made one line (newlines and control characters → a space) and capped: name 80, each item 60, address 200, channel ref 60.
- Only an **Indian mobile** (`+91` then 6–9 and 9 digits) is called. Any other number: the order is logged and alerted, the bridge is not asked (its step has no URL), the call row says Failed, the activity row is a Warning — confirm by hand.
- The bridge gets a **signed** callback URL: `callback_url?ch=<Channel>&ref=<Channel_Order_Ref>&t=<HMAC>`; CALL_RESULT refuses any callback without it.
- A retry of the same order (same Channel + Channel_Order_Ref) is a 409 from the app → Return `{ok: true, duplicate: true}`; nothing re-sent, no new call.
- A missing Website order id is generated (`WEB-` + timestamp) as the n8n did — such an order cannot be de-duplicated on a retry (Zomato / Swiggy orders without an id are refused).
- The bridge gets **our** Order_ID (`ORD-2026-nnnn`) as `order_id`; the call row is `CALL-<Order_ID>` so CALL_RESULT can update it without a table read.
- Order of work on a logged order: Sarvam bridge → call row → order Calling → activity row → WhatsApp **kitchen** → WhatsApp **owner** → Return. The activity says "WhatsApp alerts follow".
- The bridge answers non-2xx: the call row says Failed, the order stays New, the activity row is Level Error — and the WhatsApps still go out (confirm by hand from the Orders page).
- The team read answers non-2xx: no recipients, no WhatsApp; the activity row (Warning) says `team read failed (HTTP …)`.
- The app refuses the insert (401 / 403 / 5xx, anything but 2xx or 409): an Error activity row and **422** `{ok: false, status: <the app's status>}`; nothing sent, no call.
- A WhatsApp send fails: the run ends at that step (no reply); order, call row, status and activity are already saved. The channel's retry is a 409 → `duplicate`, nothing re-sent.

## Test payloads (POST to the webhook URL + `/sync`, JSON)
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

Each sample needs its channel's key: header `X-Order-Key: <intake_keys.<channel>>` (or add `"key"` to the body). Send the Website sample twice: the second answer is `duplicate: true`. Send it once with no key: the answer is 401.

## UNVERIFIED / VERIFY-ON-IMPORT (not seen live)
- VERIFY-ON-IMPORT: every http step shows Failure mode = "Continue on all errors" (failureMode 'continue_all') and Stop flow unticked; no step has Continue on failure ticked, and the canvas shows NO Success / Failure split
- VERIFY-ON-IMPORT: under continue_all a 4xx / 5xx answer is the step's output {status, headers, body} (run a test that the app refuses and read the step's output); only the value 'continue_none' has been seen in a Studio export
- VERIFY-ON-IMPORT: the router operators NUMBER_IS_GREATER_THAN / NUMBER_IS_LESS_THAN on {{step_x['status']}} (2xx = >199 and <300; 409 = >408 and <410) — listed in workflow-rules 1.15, not yet seen in an export (exports show only TEXT_* operators)
- a request with NO HTTP answer at all (DNS failure, timeout) may still fail the step under continue_all and end the run
- Zomato / Swiggy payload field paths — the n8n's ASSUMED partner shapes (os.yaml gap G1)
- pucho-whatsapp send_text_message failure: the step fails and the run ends (by design: the sends are the last steps, after every write)
- the Sarvam bridge contract: endpoint, Bearer auth, answer shape; the bridge must echo our Order_ID as order_id on the callback
- trigger['queryParams'] as the path of ?channel= on catch_webhook; trigger['headers'] as the path of X-Order-Key (lower- or mixed-case keys both read)
- Zomato / Swiggy can send a fixed header or body field (X-Order-Key / key); if a partner cannot, it posts through a relay that adds it
