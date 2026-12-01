# Wiring map · Pucho Order OS
_Generated 2026-12-01._

## Screen → flow.action
- Overview `/` → direct patch (Confirm order by hand)
- Orders `/orders` → direct patch (Confirm order by hand), direct patch (Cancel order)
- Kitchen `/kitchen` → `DELIVERY.ready` (Mark ready)
- Delivery `/delivery` → `DELIVERY.deliver` (Mark delivered)
- Confirmation calls `/calls` → no workflow
- Customers `/customers` → no workflow
- Menu `/menu` → direct insert (Add item), direct patch (Edit item)
- Tasks `/tasks` → direct insert (New task), direct patch (Edit task)
- Team & alerts `/team` → direct insert (Add team member), direct patch (Edit team member)
- Telegram chats `/telegram` → no workflow
- Activity `/activity` → no workflow
- Settings `/settings` → no workflow
- Users & roles `/users` → no workflow

## Flows
- **DELIVERY** — trigger `webhook.catch_webhook`; writes orders, audit_log
  - `deliver` — model none, ~4s, ~7 credits; payload Order_ID, To, Delivered_By → result ok
  - `ready` — model none, ~2s, ~2 credits; payload Order_ID → result ok

## Credit estimate
| action | model | runs/month | credits/run | credits/month |
|---|---|---|---|---|
| `DELIVERY.deliver` | none | 2160 | 7 | 15,120 |
| `DELIVERY.ready` | none | 2160 | 2 | 4,320 |
| **total** | | | | **19,440** credits ≈ ₹5,832 / month (declared; `docs/estimate.md` is the client page and is re-counted on the built flows at step 6) |

Credits are the only unit the client is quoted — no plan fit. Per-step base per `flow/credit-table.md`.
