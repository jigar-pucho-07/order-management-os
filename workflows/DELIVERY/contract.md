# DELIVERY
trigger: `webhook.catch_webhook` {}
constants: `{"review_link": "https://g.page/r/spice-route-kitchen-pune/review"}`
writes: orders, audit_log

Shape: trigger → `step_constants` → [`step_router` on action →] `step_<action>_ai` → `step_<action>_build` (parse + row, CODE) → `step_<action>_insert|update` (http → the app's /api/data, named fields under body.data) → `step_<action>_done` (Return: ok, id, row).
Built by `scripts/build_flows.py` (flow/flowkit.py); the JSON lands beside this file as `DELIVERY.json`; the CHECKLIST carries a test payload per action.

### `deliver`  (model: none, ~4s, ~7 credits, 2160 runs/month)
payload: `{"Order_ID": "string", "To": "string", "Delivered_By": "string"}`
result: `{"ok": "boolean"}`
rules: Status Delivered, Delivered_At now, Review_Sent Yes — only from Ready (stage machine); the only payload column written is Delivered_By; Template order_review_request: Hi, your order {{1}} has been delivered. We would love your feedback — please take 30 seconds to share a review: {{2}}. Thank you for ordering with us!
sends: pucho-whatsapp.send_template_message

### `ready`  (model: none, ~2s, ~2 credits, 2160 runs/month)
payload: `{"Order_ID": "string"}`
result: `{"ok": "boolean"}`
rules: Status Ready — only from Confirmed - Preparing (stage machine); no payload column is written (SA-04: the Kitchen role holds this action, not a patch of the order)
