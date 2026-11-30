# Wiring map · Pucho Order OS
_Generated 2026-11-30._

## Screen → flow.action
- Overview `/` → direct patch (Confirm order by hand)
- Orders `/orders` → direct patch (Confirm order by hand), direct patch (Cancel order)
- Kitchen `/kitchen` → direct patch (Mark ready)
- Delivery `/delivery` → `DELIVERY.deliver` (Mark delivered)
- Confirmation calls `/calls` → no workflow
- Customers `/customers` → no workflow
- Tasks `/tasks` → direct insert (New task), direct patch (Edit task)
- Team & alerts `/team` → direct insert (Add team member), direct patch (Edit team member)
- Activity `/activity` → no workflow
- Settings `/settings` → no workflow
- Users & roles `/users` → no workflow

## Flows
- **DELIVERY** — trigger `webhook.catch_webhook`; writes orders, audit_log
  - `deliver` — model none, ~4s, ~7 credits; payload Order_ID, Customer_Name, Customer_Phone, Delivered_By → result ok

## Credit estimate
| action | model | runs/month | credits/run | credits/month |
|---|---|---|---|---|
| `DELIVERY.deliver` | none | 2160 | 7 | 15,120 |
| **total** | | | | **15,120** credits ≈ ₹4,536 / month (declared; `docs/estimate.md` is the client page and is re-counted on the built flows at step 6) |

Credits are the only unit the client is quoted — no plan fit. Per-step base per `flow/credit-table.md`.
