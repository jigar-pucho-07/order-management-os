# Custom flows — ORDER_INTAKE, CALL_RESULT and DELIVERY (hand-written)

**DELIVERY is now built by `tools/build_order_flows.py` too** (30 Nov 2026: save before send, no step that continues on failure). It is
still in `os.yaml`'s `flows:` (the app calls it; its `contract.md` and `workflows/samples/DELIVERY.*.md` stay the kit's), so the kit's
`build_flows.py` would regenerate `DELIVERY.json` in the old shape: **do not regenerate it there — or re-run `python tools/build_order_flows.py`
right after** (the tests fail on the old shape).

**Failure model (new Pucho Studio).** No step has *Continue on failure* on (the new Studio draws it as a Success / Failure split whose
Failure side is empty and ends the run). Every http step has *Failure mode = Continue on all errors* (`failureMode: continue_all`,
`stopFlow: false`): any status is the step's output `{status, headers, body}` and the routers read it. WhatsApp sends are the last steps of
each path. Check both on import (each CHECKLIST, section "Failure handling").

ORDER_INTAKE and CALL_RESULT are **not** in `os.yaml`'s `flows:`. They are built by `tools/build_order_flows.py` from
`app/src/custom/flows/order-flow-lib.js` and tested by `tests/order_flows.test.mjs`. Because the app does not know them:
Settings does not list them among the flows holding the token, `build_deploy.py` does not fill their constants, and
`docs/security.md` (generated) does not mention them. This page is where they are documented. Per-flow Studio steps are in
`workflows/<FLOW>/<FLOW>.CHECKLIST.md`.

| Flow | Who calls it | How the caller is authenticated | What it may write through `/api/data` |
|---|---|---|---|
| ORDER_INTAKE | Website server, Zomato, Swiggy (one webhook URL) | per-channel shared key: header `X-Order-Key` (or body `key`) = constant `intake_keys.<channel>`; a placeholder key is closed | GET team · POST orders, calls, activity · PATCH orders |
| CALL_RESULT | the Sarvam bridge | signed callback URL `?ch=<Channel>&ref=<Channel_Order_Ref>&t=<HMAC-SHA256(callback_secret, "Channel\|ref")>`, checked before any read and bound to the order it moves | GET team, orders · PATCH orders, calls · POST activity |

A wrong or missing key / token → `401 {ok: false, error: "unauthorised"}`. The http steps that would reach the app then carry
**no** inbound token (the app answers 403), so nothing is written (ORDER_INTAKE) or read and written (CALL_RESULT).
ORDER_INTAKE reads the team table before the key check (the recipients are picked in the same CODE step and the 14-step budget
leaves no room for a separate gate); nothing it read leaves Studio.

## Secrets to set (Studio → each flow's `step_constants`; never in `workflows/`, never in git)

| Constant | Flow | Value | Where else it lives |
|---|---|---|---|
| `inbound_token` | both | the flow's **own** token: the value of `INBOUND_TOKEN_ORDER_INTAKE` / `INBOUND_TOKEN_CALL_RESULT` | the app's environment (one variable per flow) |
| `intake_keys.website` / `.zomato` / `.swiggy` | ORDER_INTAKE | 32+ random characters each (`openssl rand -hex 32`) | the website's **server** config; the Zomato / Swiggy integration (or the relay that adds the header) |
| `callback_secret` | both — **same** value | 32+ random characters | nowhere else (the bridge only ever sees signed URLs) |
| `sarvam_bridge_token` | ORDER_INTAKE | the bridge's Bearer token | the bridge operator |
| `sarvam_bridge_url`, `callback_url`, `app_url`, `whatsapp_account_id` | as listed in the checklists | not secret | — |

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

- ORDER_INTAKE: its Studio webhook URL (+ `/sync`) → given to each channel together with that channel's key only.
- CALL_RESULT: its Studio webhook URL + `/sync` → ORDER_INTAKE's `callback_url` constant (ORDER_INTAKE appends the signed query).
- Both flows call `app_url` + `/api/data/<entity>`.

## Tests

`node --test tests/order_flows.test.mjs` (all three flows run by the kit's `flow_sim` against a fake app that answers like the real one —
`{status, body}` for a continue_all http step, a thrown failure otherwise — plus structural checks: no continueOnFailure, continue_all on
every http step, every path ends in a Return) · `python tools/build_order_flows.py` (rebuild + `validate_flow --contract` + a mutation that must be caught).
