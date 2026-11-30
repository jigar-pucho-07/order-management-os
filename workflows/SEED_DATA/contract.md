# SEED_DATA (kernel flow — every OS, no os.yaml entry)
trigger: `webhook.catch_webhook` — the owner posts the file, not the app
payload: `{"sql": "string", "file_url": "string", "key": "string", "file_name": "string"}` (`sql` or `file_url`)
writes: through the app's POST /api/seed (one transaction); the app records a seed_runs row

Shape: trigger → `step_constants` (check the input) → `step_router` → file_url: `step_url_fetch` → `step_url_seed` → `step_url_report` → `step_url_done` · sql: `step_sql_seed` → `step_sql_report` → `step_sql_done` · refused: `step_refused` (Return, nothing sent).
Built by `scripts/build_flows.py` (flow/flowkit.py seed_flow); runs_per_month 1 (counted in docs/estimate.md). The CHECKLIST says how the owner sends a file.
