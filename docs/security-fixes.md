# Security fixes — Pucho Order OS · round 1 · 2026-11-30 · stage demo

Input: `docs/security-audit.md` (round 1, C0 H4 M7 L8). The fixer does not re-grade: a fresh auditor checks this.
Commits: `1fb080e` (custom flows), `8426892` + `18122ee` (kit re-scaffold / build_flows from os.yaml), `d40d0d7` (config test),
`e511b8e` (SA-15), `d0fefcc` (docs/custom-flows.md), this file. RED/GREEN evidence: `evidence/security-r1-*.txt`.

| ID | Sev | Disposition | What changed (files) · how verified |
|----|-----|-------------|--------------------------------------|
| SA-01 | High | **FIXED** (one deviation, below) | `order-flow-lib.js` `prepareIntake` / `safeEqual` / `configured`; `tools/build_order_flows.py`; `workflows/ORDER_INTAKE/*`. Per-channel key (`X-Order-Key` header or body `key`) vs constants `intake_keys.{website,zomato,swiggy}` (SET_IN_STUDIO placeholders; a placeholder or < 16 chars = closed), compared without early exit, checked first in `step_prepare`. Mismatch → the insert gets **no inbound token** (app 403, nothing written), router → `401 {ok:false,error:"unauthorised"}`, nothing sent, no call. Only `^(\+?91)?[6-9]\d{9}$` is called — else `bridge_url` is empty (nothing sent), order logged New, call row Failed, activity Warning. Zomato/Swiggy without an order id → 400. Tests: `order_flows.test.mjs` "SA-01 …" (4 tests). **Deviation:** `step_team_read` still runs before the key check — the recipients must be picked in the same CODE step and a separate gate router takes the path to 15 steps (budget 14). Nothing read leaves Studio; the run log already holds the token that can read `team`. Not added: burst cap (needs a filtered read — SA-11). |
| SA-02 | High | **FIXED** (one deviation) | lib `sha256Hex` / `hmacSha256Hex` (pure JS; Studio CODE has no `node:crypto`; tested against node:crypto) / `callbackToken` / `verifyCallback` / `callResult(…, auth)`. ORDER_INTAKE gives the bridge `callback_url?ch=&ref=&t=HMAC(callback_secret, Channel\|Channel_Order_Ref)`; CALL_RESULT `step_verify` checks it **before any read** (reads carry no token otherwise → 403), `step_check` binds it to the order (another order's token → 401). Stale answer no longer carries `Status`. **Deviation:** HMAC over Channel\|ref, not Order_ID — Order_ID is numbered by the app at insert and signing it needs a CODE step between insert and bridge (15 steps). Channel+ref is unique per order (`unique_together`). Tests: "SA-02 …" (3 tests) + stale tests assert no Status. |
| SA-03 | High | **FIXED in os.yaml** · **KERNEL** remainder | `os.yaml` DELIVERY.deliver: `pass: [Order_ID]`; `sends.to: {entity: orders, match: Order_ID, by: Order_ID, column: Customer_Phone}` (resolveSend fills `To` server-side, deletes a browser `To`); template variables `{{Order_ID}}`, `{{constants.review_link}}` only (Customer_Name dropped — resolveSend lets the payload win, so it cannot be trusted); `effect.only: [Delivered_By]`. Template text is now "Hi, your order {{1}} … {{2}}". Verified: `tests/security_config.test.mjs` (RED 0/4 → GREEN 4/4). Kernel: send-before-patch in DELIVERY, payload-wins in resolveSend, no Ready/Review_Sent check before the webhook. |
| SA-04 | High | **FIXED** | `os.yaml`: new flow action `DELIVERY.ready` (`payload {Order_ID}`, `effect {patch: orders, only: [], fill: {Status: Ready}}`); kitchen modal `flow: DELIVERY, action: ready, pass: [Order_ID]`. Generated `access.js`: kitchen = `direct:insert:tasks, direct:patch:tasks, flow:DELIVERY.ready` — no `direct:patch:orders`; only admin keeps it (confirm/cancel). Wired DELIVERY `step_ready_update` body writes only `Status`. Verified: config test; ui_check desktop + mobile exercise the modal. Note: once DELIVERY is wired, `ready` is a Studio run (estimate now 19,445 credits/month). |
| SA-05 | Med | **KERNEL** | Per-role column/row DTO belongs in `lib/dal.ts` / `page.tsx` (generated). |
| SA-06 | Med | **FIXED** | lib `clean()`: control chars, newlines, U+2028/9 → space; caps name 80, item 60, address 200, ref 60; > 30 items and body > 16 KB refused. Tests: "SA-06 lib …", "SA-06 ORDER_INTAKE …". |
| SA-07 | Med | **FIXED (docs)** · **KERNEL** remainder | App already accepts any `INBOUND_TOKEN_<NAME>` (`lib/settings.ts`); both flows already send `X-Flow: ORDER_INTAKE / CALL_RESULT`. Per-flow tokens documented in both CHECKLISTs and `docs/custom-flows.md`. Kernel: token not bound to X-Flow; no per-flow entity allowlist; `mode=replace` / `audit_log` writes open to any token. |
| SA-08 | Med | **KERNEL** · OWNER | DELIVERY trigger has no header secret; `app_url` / token in the call body; send before patch. Owner: leave `WEBHOOK_DELIVERY` unset (simulated) until fixed. |
| SA-09 | Med | **KERNEL** · OWNER | `DEMO_LOGINS` refusal looks only at `DB_HOST`. Owner action 4. |
| SA-10 | Med | **KERNEL** · OWNER | `app/package.json` is generated; `next` 16.4.3 → 16.4.6 must come from the kit template. |
| SA-11 | Med | **KERNEL** | `/api/data` GET has no filter, PATCH no condition (`route.ts`, `dal.ts listRows/patchRow`). Stale check kept. |
| SA-12 | Low | **FIXED** | No phone / no items / Zomato-Swiggy without id → 400, nothing written. Test "SA-12 …". |
| SA-13 | Low | **KERNEL** | `LoginPage.jsx` open redirect (generated). |
| SA-14 | Low | **KERNEL** · OWNER | SEED_DATA: import only when loading, unpublish after. |
| SA-15 | Low | **FIXED** · ACCEPTED-FOR-DEMO · OWNER | `scripts-local/create_dev_role.sql` untracked (`git rm --cached`, `.gitignore`); file stays on disk; value remains in git history → rotate. Persona passwords in `os.yaml`/`users.json`: the kit's demo design, accepted for the local demo only. |
| SA-16 | Low | **KERNEL** | Nonce CSP, `microphone=()` — `next.config.js` generated. |
| SA-17 | Low | **OWNER** | DPDP decisions (retention, erasure, call notice). Partly reduced: caps on stored text. |
| SA-18 | Low | **FIXED (docs)** · KERNEL | `docs/custom-flows.md` + rotation in both CHECKLISTs. Settings' flow list is generated (`flowsWithValuesWrittenIn`). |
| SA-19 | Low | **KERNEL** | `uploadFile` / file & job reads (generated). |

## Kernel defects for the skill owner
(`C:\pucho\k512` not edited. Evidence is the generated code at the commit above.)
1. **SA-03** `templates/app/src/app/actions.ts resolveSend`: `if (body[k] === undefined && row …) body[k] = row[k]` — payload wins over the record for template variables; must read the row and overwrite. DELIVERY build: `step_deliver_send` runs before `step_deliver_update` (send, then a patch the stage machine may refuse); no Ready / `Review_Sent` check before `runFlowAction`.
2. **SA-05** `lib/dal.ts listRows` / `page.tsx loadEntities` / `readEntity`: whole table per entity, no per-role columns or rows.
3. **SA-07** `lib/auth.ts inboundToken` accepts every `INBOUND_TOKEN_*` for every entity and method; no X-Flow binding, no allowlist, `?mode=replace` open.
4. **SA-08** `build_flows.py` DELIVERY: `catch_webhook authType none`, constants from the request body, send-before-patch; scanner still reports W1 (Low) on all four flows.
5. **SA-09** `instrumentation-node.ts`: refuse `DEMO_LOGINS=true` whenever `APP_ORIGIN` is not localhost, not only on `DB_HOST`.
6. **SA-10** `templates/app/package.json` pins `next` 16.4.3 (`npm audit`: 1 moderate, 7 advisories ≤ 16.4.4); build prints the upgrade warning.
7. **SA-11** `/api/data` needs `?<col>=eq.` filters on GET and a conditional PATCH (`&Status=in.(…)` → 409).
8. **SA-13** `LoginPage.jsx:136` `?next=` unchecked. **SA-14** SEED_DATA downloads `file_url` before the key is judged. **SA-16** `script-src 'unsafe-inline'`. **SA-19** `uploadFile` for every role; files/jobs readable by id by any signed-in user.
9. `build_flows.py` wired patch CODE ignores `effect.only` (it builds `patch` from every payload column; the http body's named fields are what limits it today).
10. The scaffold prints "SKILL MODIFIED — 8 file(s) differ from the packed v5.1.2" (SKILL.md edited, `project details/*` added) — reinstall the skill.

## Owner actions
1. Before publishing ORDER_INTAKE / CALL_RESULT: generate three intake keys and one callback secret (`openssl rand -hex 32`); set them in Studio's `step_constants` only (callback secret identical in both); give each channel only its own key, sent as `X-Order-Key` from a server.
2. Set `INBOUND_TOKEN_ORDER_INTAKE` and `INBOUND_TOKEN_CALL_RESULT` in the deployment environment; paste each into its flow; follow the rotation table in `docs/custom-flows.md`.
3. Sarvam bridge operator: confirm it calls `callback_url` verbatim with its query string, and https + Bearer auth on its side.
4. Get the template `order_review_request` approved with the new wording ("Hi, your order {{1}} … {{2}}").
5. Keep `WEBHOOK_DELIVERY` unset (simulated) until SA-03/SA-08 kernel fixes land; import SEED_DATA only for a load.
6. Rotate the dev database role password from `create_dev_role.sql` (it stays in git history); never reuse persona passwords; pilot: `DEMO_LOGINS` unset, no `users.json` seed.
7. Upgrade `next` via the kit (SA-10); DPDP decisions (SA-17); Studio workspace membership + run-log retention (audit owner actions 7–8).

## Gates after the fixes (2026-11-30)
`npm run build` exit 0 (Next 16.4.3 advisory warning) · `npm run check` 7 passed, 0 failed · `npm run check:db` 8 passed, 0 failed (A2–A4 HTTP part not run: no `CHECK_BASE_URL`) · `ui_check` desktop 580/0, mobile 539/0 (11/11 pages) · `node --test tests/` 41/41 (order_flows 37, security_config 4) · `validate_flow --contract` PASS ×4 (1 rule-zero warning each, pre-existing) · `flow_sim workflows --fakes` 4 runs, 0 failures (custom flows covered by the node tests) · `complexity` 0 breaches (ORDER_INTAKE 14, CALL_RESULT 14) · `security_scan --stage demo` 0 C · 0 H · 0 M · 4 L (W1 pattern on every trigger).
