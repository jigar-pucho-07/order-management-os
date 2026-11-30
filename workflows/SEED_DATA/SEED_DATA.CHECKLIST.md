# Studio checklist — Pucho Order OS - SEED_DATA

File: `SEED_DATA.json`. Do the steps in order. Tick each box.

## 1. Import
- [ ] Studio → Flows → Import → pick the file above.

## 2. Download the .sql file (file_url) (`step_url_fetch`, http)
- [ ] No connection to pick. Check each box below; paste the value if it is empty or different.
- [ ] A box that is a dropdown takes a `{{…}}` value only after you press its **ƒ** button. Press ƒ, then paste.
  - **method**: `GET`
  - **url**: `{{step_constants['file_url']}}`
  - **authType**: `NONE`
  - **response_is_binary**: `false`
  - **timeout**: `120`

## 3. Send the file to the app (POST /api/seed, one transaction) (`step_url_seed`, http)
- [ ] No connection to pick. Check each box below; paste the value if it is empty or different.
- [ ] A box that is a dropdown takes a `{{…}}` value only after you press its **ƒ** button. Press ƒ, then paste.
  - **method**: `POST`
  - **url**: `{{step_constants['app_url']}}/api/seed`
  - **headers**: `{"Content-Type": "application/json", "Authorization": "Bearer {{step_constants['inbound_token']}}", "X-Flow": "{{step_constants['flow']}}"}`
  - **authType**: `NONE`
  - **body_type**: `json`
  - **body**: `{"data": {"data": {"sql": "{{step_url_fetch['body']}}", "key": "{{step_constants['key']}}", "file_name": "{{step_constants['file_name']}}"}}}`
  - **timeout**: `300`

## 4. Send the file to the app (POST /api/seed, one transaction) (`step_sql_seed`, http)
- [ ] No connection to pick. Check each box below; paste the value if it is empty or different.
- [ ] A box that is a dropdown takes a `{{…}}` value only after you press its **ƒ** button. Press ƒ, then paste.
  - **method**: `POST`
  - **url**: `{{step_constants['app_url']}}/api/seed`
  - **headers**: `{"Content-Type": "application/json", "Authorization": "Bearer {{step_constants['inbound_token']}}", "X-Flow": "{{step_constants['flow']}}"}`
  - **authType**: `NONE`
  - **body_type**: `json`
  - **body**: `{"data": {"data": {"sql": "{{step_constants['sql']}}", "key": "{{step_constants['key']}}", "file_name": "{{step_constants['file_name']}}"}}}`
  - **timeout**: `300`

## 5. Constants · check the seed input (`step_constants`, code)
- [ ] Open the step's code and replace each placeholder with the real value, then save:
  - `SET_IN_STUDIO_APP_URL` → the app's public origin, e.g. `https://<client>-os.pucho.app` (no trailing slash)
  - `SET_IN_STUDIO_INBOUND_TOKEN` → this flow's own token: set `INBOUND_TOKEN_<FLOW>` in the app's environment and paste the same value here (one token per flow — a leak points at one flow and one flow can be cut off); the shared `INBOUND_TOKEN` also works (docs/security.md § Inbound tokens)

## 6. Publish
- [ ] Press **Publish**. Edits do nothing until Studio says the flow is published.
- [ ] Self-check: open **Read the app's report (CODE)**. Its code has **24 lines** and line 1 is `// @ts-nocheck`. If not, paste it again and publish.

## 7. Hand back
- [ ] Copy the webhook URL from the trigger step and send it to Claude.
- Claude adds `/sync` at the end when the app waits for the flow's answer. Do not add it yourself.

## SEED_DATA — loading a seed file (every OS)
This flow puts an administrator's bulk data (an `.sql` file of INSERT / UPDATE / DELETE / SELECT rows on this OS's own tables) into
the app's database. Studio never writes to the database: the flow sends the file to the app (`POST {app_url}/api/seed`, with the
inbound token), and the app checks every statement, runs the whole file in ONE transaction (all or nothing) and answers a report.

- [ ] In the app, an administrator opens **Settings → Allow a seed load** and copies the key it shows once. The key is valid
      30 minutes and works for one load; a file the app refuses (the problems list) does not use it.
- [ ] paste the one-time key from Settings → Allow a seed load as `key` in the body you send (below). Never save the key in this flow.
- [ ] Send the file to this flow's webhook URL with `/sync` at the end (then the reply is the app's report). Either the file text:
```json
{
  "sql": "-- the .sql file's text\nINSERT INTO <table> (<column>) VALUES ('<value>');\n",
  "key": "PASTE_THE_ONE_TIME_KEY_FROM_SETTINGS",
  "file_name": "seed.sql"
}
```
      or an https link the file can be downloaded from directly (a link ending in `.sql`, or give `"file_name": "<name>.sql"`).
      Pasting the file text as `sql` is the preferred way. A link must be https on port 443 with a public host name: the flow refuses
      (400, nothing fetched) a link with a user name or password (`@` before the host), another port, an IP address, `localhost`, a
      one-word name or a host ending `.local` / `.internal` / `.localhost` / `.lan` / `.corp` / `.intranet` / `.home.arpa`. The file a link downloads has no size cap in the flow
      (the http step has no response-size limit): the app's 413 at 10 MB is the only cap for `file_url`.
```json
{
  "file_url": "https://files.example.com/<name>.sql",
  "key": "PASTE_THE_ONE_TIME_KEY_FROM_SETTINGS"
}
```
- [ ] From a terminal (the file is read as text; nothing is printed but the report):
  - bash: `read -rs KEY; jq -Rs --arg key "$KEY" '{sql: ., key: $key, file_name: "seed.sql"}' seed.sql | curl -sS -X POST -H 'Content-Type: application/json' --data-binary @- '<webhook URL>/sync'`
  - PowerShell: `$s = Read-Host 'Seed key' -AsSecureString; $Key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); $b = @{ sql = (Get-Content -Raw -Encoding UTF8 seed.sql); key = $Key; file_name = 'seed.sql' } | ConvertTo-Json -Compress; Invoke-RestMethod -Method Post -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($b)) -Uri '<webhook URL>/sync'`
- Limits: 10 MB per file (split a larger dump into files of 10 MB or less, one key each); the flow waits up to 300 seconds (300 s) for the
  app's report. A `pg_dump --data-only` file works: dump only this OS's own tables, and on Windows write it with `-f seed.sql` (not `> seed.sql`).
- The reply: `200 {ok: true, run_id, statements, skipped, rows: {table: count}, skipped_statements}` · `400` the flow refused the input
  (nothing sent), or the app could not read the request body (`{data: {sql, key, file_name}}`) · `401` the flow's inbound
  token is not the app's · `403` no / unknown / used / expired key · `413` over 10 MB · `422` `{problems: [...]}` the app refused the file,
  nothing ran, the key is still good · `500 {error, statement, line}` rolled back · `502` the app or the file link did not answer · `503`
  `the seed role is missing or this login is not a member of it — a database role admin runs GRANT pucho_seed TO <app login>
  (db:migrate creates the role; docs/SOP.md § 12)`; nothing ran, the key is unused. Every load is listed in the app under Settings → latest seed loads (a refused attempt too: anyone with this webhook URL and
  a key-shaped value can add a 'refused' row — keep the URL private).
- Studio's run history of this flow shows the key (single use) and the inbound token (the same as in the other flows with the values
  written in) in the Constants step's output: limit who can open this flow's runs.
- [ ] UNVERIFIED until one test-panel run: Studio's output of a FAILED http step under *Continue on Failure* is not on record — the
      report step reads it defensively. Test once with a used key: the reply must be **403** with the app's message. If it is 502
      `the app did not answer with a report`, tell Claude what the `Send the file to the app` step's output shows.
- [ ] A large file can take longer than the time a caller waits for a `/sync` reply (Studio's synchronous reply window is not on
      record): if the reply does not come, do not send the file again — Settings → latest seed loads shows whether it ran.
- After the inbound token is rotated, rebuild the deploy folder and re-import this flow (it has the token written in).
