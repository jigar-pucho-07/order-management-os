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
1. Import `ORDER_INTAKE.json`. Open each WhatsApp step (`step_owner_whatsapp`, `step_kitchen_whatsapp`): pick the account; re-check `to` and `message` (Studio can blank boxes when a dropdown changes).
2. Set the constants above. **Publish.**
3. Point every channel at the one webhook URL, each with **its own key** in the `X-Order-Key` header (or `key` in the body). Channel = `body.channel` (`website` / `zomato` / `swiggy`) or `?channel=` on the URL; without either the payload shape decides (Swiggy: `order_items` / `grand_total`; Zomato: a nested `order`; else Website). The key must be the one of that channel. A website must post **from its server**, never from the browser (the key would be public).
4. In the app's **Team** page: one active **Owner** and one active **Kitchen** member with *Gets new-order alerts = Yes* and a WhatsApp number — the flow never has numbers typed into it. Without them the alert is not sent and the activity row says why (Level Error).
5. Self-check: `step_prepare` and `step_outcome` start with `// @ts-nocheck`; the code after `// end lib` is under 15 lines.

## Behaviour to expect
- **No key, a wrong key, another channel's key, or a placeholder key → 401 `{ok: false, error: "unauthorised"}`**: the order insert carries no token (the app answers 403), nothing is written, sent or called. (The team table is read first — the alert recipients have to be picked in the same CODE step, and the 14-step budget leaves no room for a separate gate; nothing read leaves Studio.)
- No phone, no items, more than 30 items, a body over 16 KB, or a Zomato / Swiggy order without its order id → 400 `{ok: false, error}`, nothing written or sent.
- Caller text is made one line (newlines and control characters → a space) and capped: name 80, each item 60, address 200, channel ref 60.
- Only an **Indian mobile** (`+91` then 6–9 and 9 digits) is called. Any other number: the order is logged and alerted, the bridge is not asked (its step has no URL), the call row says Failed, the activity row is a Warning — confirm by hand.
- The bridge gets a **signed** callback URL: `callback_url?ch=<Channel>&ref=<Channel_Order_Ref>&t=<HMAC>`; CALL_RESULT refuses any callback without it.
- A retry of the same order (same Channel + Channel_Order_Ref) is a 409 from the app → Return `{ok: true, duplicate: true}`; nothing re-sent, no new call.
- A missing Website order id is generated (`WEB-` + timestamp) as the n8n did — such an order cannot be de-duplicated on a retry (Zomato / Swiggy orders without an id are refused).
- The bridge gets **our** Order_ID (`ORD-2026-nnnn`) as `order_id`; the call row is `CALL-<Order_ID>` so CALL_RESULT can update it without a table read.
- A failed WhatsApp or bridge call does not stop the flow: the activity row is Level Error and names the step; when the bridge failed the order stays New and the call row says Failed (confirm by hand from the Orders page).

## Test payloads (POST to the webhook URL + `/sync`, JSON)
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

## UNVERIFIED (not seen live)
- Zomato / Swiggy payload field paths — the n8n's ASSUMED partner shapes (os.yaml gap G1)
- pucho-whatsapp send_text_message output on success and on failure (continue-on-failure) — read defensively by stepOk()
- the http piece's output when a request fails under continue-on-failure (the 409 duplicate is matched on error / status / message containing 409; anything else unmatched = 'refused', nothing sent)
- the Sarvam bridge contract: endpoint, Bearer auth, answer shape; the bridge must echo our Order_ID as order_id on the callback
- trigger['queryParams'] as the path of ?channel= on catch_webhook; trigger['headers'] as the path of X-Order-Key (lower- or mixed-case keys both read)
- the http piece with an EMPTY url fails without sending anything (continue-on-failure) — how the bridge is skipped for a number we do not call
- Zomato / Swiggy can send a fixed header or body field (X-Order-Key / key); if a partner cannot, it posts through a relay that adds it
