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
| `callback_secret` | one random secret of 32+ characters (`openssl rand -hex 32`), the **same** value in ORDER_INTAKE and CALL_RESULT — it signs the callback URL. A placeholder or a value under 16 characters keeps the flow closed |

**Token per flow (SA-07).** Paste into `inbound_token` this flow's own token: the app accepts `INBOUND_TOKEN_<FLOW>` from its environment
(`INBOUND_TOKEN_ORDER_INTAKE`, `INBOUND_TOKEN_CALL_RESULT`), so a leaked value points at one flow and the audit row names it. The X-Flow header
already says the flow's name. **Rotation:** when that variable changes in the app's environment, paste the new value here the same hour
(the shared `INBOUND_TOKEN`, if you use it instead, stops working 24 h after a rotation in Settings — then new orders are refused with 403).
See `docs/custom-flows.md`.

## Steps
1. Import `CALL_RESULT.json`. Open each WhatsApp step (`step_confirmed_whatsapp`, `step_cancelled_whatsapp`): pick the account; re-check `to` and `message`.
2. Set the constants above. **Publish.** Copy the webhook URL, add `/sync`, and paste it into ORDER_INTAKE's `callback_url` constant.
3. Give the Sarvam bridge the contract: POST JSON `{order_id, confirmed, transcript?, duration?}` **to the `callback_url` it received, exactly as received (query string included)**, where `order_id` is the `order_id` ORDER_INTAKE sent it (our Order_ID) and `confirmed` is `true`/`false` (or `"true"`/`"yes"`/`"false"`/`"no"`).
3a. Set `callback_secret` to the same value as in ORDER_INTAKE.
4. Self-check: `step_check`, `step_confirmed_note`, `step_cancelled_note` start with `// @ts-nocheck`.

## Behaviour to expect
- **No `t`, a wrong `t`, a placeholder secret, or a token signed for another order → 401 `{ok: false, error: "unauthorised"}`**; the reads carry no token (the app answers 403), nothing is read, written or sent.
- No order_id, or `confirmed` neither true nor false → 400 `{ok: false, error}`; nothing is written or sent (a malformed callback never cancels an order).
- The order is updated first; only when the app accepted the move is the kitchen (confirmed) or owner (not confirmed) told. An Order_ID the orders read did not return (unknown, or the read failed) → 404 `{ok:false, error:"unknown order"}`, an Error activity row, nothing patched or sent (SA-20, fail closed). A patch the app refuses → 422, an Error activity row, nothing sent.
- Only an order that is **New** or **Calling** is acted on. A late or duplicate callback (the order is already Confirmed - Preparing, Ready,
  Delivered or Cancelled — e.g. the owner confirmed by hand) does not touch the order and sends nothing: the call row gets the outcome +
  transcript, an activity row says "Late call result ignored — order already <Status>" (Level Warning), and the answer is `{ok: true, outcome: "stale"}` (the order's Status is not in the answer).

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

Post each sample to `<webhook URL>/sync?ch=Website&ref=WEB-1049&t=<t>` where `<t>` = HMAC-SHA256(callback_secret, `Website|WEB-1049`) in hex (`printf '%s' 'Website|WEB-1049' | openssl dgst -sha256 -hmac '<secret>'`) — or test end to end through ORDER_INTAKE. Without `t` the answer is 401.

## UNVERIFIED (not seen live)
- the Sarvam bridge callback body: order_id, confirmed (boolean or 'true'/'yes'), transcript, duration (seconds) — duration / transcript keys ASSUMED
- pucho-whatsapp send_text_message output on success and on failure (continue-on-failure)
- the http piece's output when a PATCH fails under continue-on-failure (a failed order patch routes to 'order not updated')
- GET /api/data/orders answers the whole table (the door has no filter): the staleness check reads every order — fine at today's volume, a filtered read is a kernel change (SA-11)
- the Sarvam bridge posts to callback_url VERBATIM, query string (?ch=&ref=&t=) included, and trigger['queryParams'] carries it
