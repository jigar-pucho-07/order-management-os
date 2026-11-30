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
| `whatsapp_account_id` | the pucho-whatsapp sending account — pick it in each WhatsApp step's **Account** dropdown, then copy the value here (ƒ rule: the dropdown keeps a reference) |

## Steps
1. Import `CALL_RESULT.json`. Open each WhatsApp step (`step_confirmed_whatsapp`, `step_cancelled_whatsapp`): pick the account; re-check `to` and `message`.
2. Set the constants above. **Publish.** Copy the webhook URL, add `/sync`, and paste it into ORDER_INTAKE's `callback_url` constant.
3. Give the Sarvam bridge the contract: POST JSON `{order_id, confirmed, transcript?, duration?}` where `order_id` is the `order_id` ORDER_INTAKE sent it (our Order_ID) and `confirmed` is `true`/`false` (or `"true"`/`"yes"`/`"false"`/`"no"`).
4. Self-check: `step_check`, `step_confirmed_note`, `step_cancelled_note` start with `// @ts-nocheck`.

## Behaviour to expect
- No order_id, or `confirmed` neither true nor false → 400 `{ok: false, error}`; nothing is written or sent (a malformed callback never cancels an order).
- The order is updated first; only when the app accepted the move is the kitchen (confirmed) or owner (not confirmed) told. An unknown Order_ID or a stage the order cannot move from (e.g. already Ready) → 422, an Error activity row, nothing sent.
- Only an order that is **New** or **Calling** is acted on. A late or duplicate callback (the order is already Confirmed - Preparing, Ready,
  Delivered or Cancelled — e.g. the owner confirmed by hand) does not touch the order and sends nothing: the call row gets the outcome +
  transcript, an activity row says "Late call result ignored — order already <Status>" (Level Warning), and the answer is `{ok: true, outcome: "stale"}`.

## Test payloads (POST to the webhook URL + `/sync`, JSON)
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

## UNVERIFIED (not seen live)
- the Sarvam bridge callback body: order_id, confirmed (boolean or 'true'/'yes'), transcript, duration (seconds) — duration / transcript keys ASSUMED
- pucho-whatsapp send_text_message output on success and on failure (continue-on-failure)
- the http piece's output when a PATCH fails under continue-on-failure (a failed order patch routes to 'order not updated')
- GET /api/data/orders answers the whole table (the door has no filter): the staleness check reads every order — fine at today's volume, a filtered read is an app change
