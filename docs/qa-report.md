# QA round · Pucho Order OS
_http://localhost:3400 · 2026-11-30T16:02 · 87 passed · 4 failed_

## Failures
- Q1 workflows wired 0/1 — the rest are SIMULATED by the app (WEBHOOK_<FLOW> unset); step 7 is not done
- Q1 admin: the header says workflows are SIMULATED — WEBHOOK_<FLOW> not set on this deployment
- Q1 kitchen: the header says workflows are SIMULATED — WEBHOOK_<FLOW> not set on this deployment
- Q1 delivery: the header says workflows are SIMULATED — WEBHOOK_<FLOW> not set on this deployment

## Test records left in the client's data (tagged, remove after sign-off)
- none written

## Notes
- none

## Webhook response times
- no flow fired

## What this round did not check
- WhatsApp / email delivery to a real recipient (never fired here)
- a second account's row-level isolation (do by hand: sign in as a non-admin and look for another person's records)
- performance under the client's real volume
