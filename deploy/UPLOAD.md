# Pucho Order OS — portal upload (30 Nov 2026)

> **Never paste the env file, or any value in it, into a chat, a ticket, an email or a screenshot.** It holds live secrets. If one
> leaked, rotate it (below) — and treat the old value as public.

| Portal field | File | Size |
|---|---|---|
| **App Zip File** | `deploy-ready.zip` — the ONLY zip to upload; it passed `--check-zip` (rule 13). Never `npm run package`, never a zip you made | 792 KB |
| **Env File** | `pucho-order-os.env` | 0 KB |
| **Flow Files (JSON)** | all 2 files in `flows/` | 29 KB, 27 KB |
| **DB (SQL) File** | `pucho-order-os-schema.sql` — **a real client** (no data) | 32 KB |
| | `pucho-order-os-DEMO-ONLY-db.sql` — **demo / staging only** | 72 KB |

## First step after go-live — the temporary administrator
1. Wait until `https://<domain>/api/health` answers ok, then open the app and sign in with **`admin@pucho.ai`** / **`admin@123`**.
2. The app opens **Set up your admin account**: enter the client administrator's own name, email and a new password (10+ characters).
   Nothing else works until this is saved; afterwards `admin@123` never signs in again.
3. The temporary administrator exists only on a database that has never had an administrator (`pucho-order-os-schema.sql` creates it once).

Fallback — no temporary administrator (an older database) or a second administrator, run inside the container (it prompts; nothing to edit):
- bash / sh: `printf 'Admin email: '; read EMAIL; printf 'Admin name: '; read NAME; node scripts/db.mjs user "$EMAIL" "$NAME" admin`
- PowerShell: `$Email = Read-Host 'Admin email'; $Name = Read-Host 'Admin name'; node scripts/db.mjs user $Email $Name admin`

It prints a one-time temporary password the person changes at the first sign-in. Creating an administrator this way also retires
the temporary administrator (`admin@pucho.ai` is deactivated while its setup is still pending), so `admin@123` can no longer be claimed.

## Environment variables
The env file holds `KEY=value` lines only (checked before this folder was written: no comment, no duplicate key, `PORT=80`, every
required key set). What each key is:

| Key | Comes from | Required | What it is |
|---|---|---|---|
| `NODE_ENV` | fixed | yes | production mode |
| `PORT` | fixed | yes | the port the app listens on — the Dockerfile's `EXPOSE 80`; the portal maps its own port to it |
| `HOSTNAME` | fixed | yes | listen on every interface inside the container |
| `APP_ORIGIN` | **set by you** | yes | the app's public https address, no path, no trailing slash — secure cookies and the CSRF origin check. A domain move = change it here AND the App URL in Settings |
| `TRUST_PROXY_HOPS` | fixed | yes | one reverse proxy (the portal) in front: sign-in rate limits key on the real client address |
| `DATABASE_URL` | optional | no | leave empty when the portal injects `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` (they win); otherwise `postgres://<app_login>:<password>@<host>:5432/<db>` for a login IN ROLE app |
| `DB_TIMEZONE` | optional | no | the zone timestamps are reported in; empty = Asia/Kolkata |
| `AUTH_PEPPER` | generated | yes | keys the one-time sign-in codes (HMAC); fresh on every build |
| `INBOUND_TOKEN` | generated | yes | the token the flows present on `/api/data`: written into the flows the app does NOT call (the app sends the current one to every flow it calls). Rotate it in Settings |
| `COMPANY_NAME` | from os.yaml (`os.client`) | yes | the client's company name everywhere in the app (login, header, letterheads, AI prompts); the administrator can change it in Settings |
| `APP_NAME` | from os.yaml (`os.name`) | yes | the product title (browser title, home-screen name); editable in Settings |
| `DEMO_LOGINS` | optional | no | empty for a client. `portal-demo` only on a demo deployment holding demo data (lists the demo logins) |
| `WEBHOOK_DELIVERY` | from Studio after import | no | the Studio webhook URL of flow DELIVERY; empty = the app simulates it. The Flow webhook URLs in Settings override it |
| `WEBHOOK_AUTH_OTP` | from Studio (optional) | no | the flow that emails one-time sign-in codes; empty = password sign-in only |
| `DB_HOST` | from the panel (injected — not in this file) | yes | the database host; when it is set the DB_* block is used and DATABASE_URL is ignored |
| `DB_PORT` | from the panel (injected — not in this file) | yes | the database port (5432) |
| `DB_NAME` | from the panel (injected — not in this file) | yes | the database name |
| `DB_USER` | from the panel (injected — not in this file) | yes | a least-privilege login IN ROLE app (docs/db-setup.md) |
| `DB_PASSWORD` | from the panel (injected — not in this file) | yes | that login's password |
| `DB_SSL_CA` | set by you when needed | only when the database is not Amazon RDS (ap-south-1) | the PEM of the database's CA. Empty = the image verifies TLS against Amazon RDS's ap-south-1 bundle (`/app/db-ca.pem`); any other database needs its own CA here |

## What each file is

**App zip.** Source plus a `Dockerfile`; the platform builds the image (deploy-ready pattern).
- Listens on **port 80** (`EXPOSE 80`, `PORT=80` in the Dockerfile and the env file), runs as the non-root `node` user.
- Health check: configure the platform's own check on `/api/ping` (expects `{"ok":true}`). The image has no HEALTHCHECK on purpose (Docker Swarm 502).
- The start-up guards run before the server (`node scripts/db.mjs preflight`): a refused configuration stops with a message in the runtime log before "Ready".
- Contains no `node_modules`, `.next`, `dist`, `.env`, key or `.npmrc` file; type-checked before it was zipped (pass); `docker build`: not run (docker is not on PATH).
- The image deletes any `.env*` file (but `.env.example`) and `db/seed/users.json` again, whatever the zip carried. This was a `--demo` build: the zip carries `db/seed/users.json`, but the image removes it, so no persona picker.

**Env file.** Fresh production secrets, not the development ones: AUTH_PEPPER, INBOUND_TOKEN.
- **Set `APP_ORIGIN`** to the app's public https address (it is a placeholder now).
- The database comes from the portal's injected `DB_*` variables; if it does not inject them, set `DATABASE_URL`.
- Upload it **together with the flow files**: the flows that carry the token share `INBOUND_TOKEN` with it.

**DB files.**
- `pucho-order-os-schema.sql` — every table, index, role, grant and row-level-security policy, the built-in roles and the temporary administrator,
  **no data**. Idempotent, one transaction; a loader that cannot create roles gets notices, not errors — **read them**: without the
  `app` role the per-person row-level policies are not created; ask the database owner to create `app` and `studio_reader` and load it again.
- `pucho-order-os-DEMO-ONLY-db.sql` — the same schema plus 93 demo rows, **rows only — no demo logins**. **Demo or staging only — never a client's
  production database.** Sign in with the temporary administrator (first step above).

**Flow files.** The 2 Studio workflows (schemaVersion 7), named `Pucho Order OS - <FLOW>` in Studio.
- Called by the app (1): `Pucho Order OS - DELIVERY.json` — they read `app_url`, `inbound_token` and `company_name` from every call, so a change in Settings reaches them at once.
- With the values written in (1): `Pucho Order OS - SEED_DATA.json` — `inbound_token` = the env file's, `company_name` = `COMPANY_NAME`. After a change in Settings, rebuild and re-import these (Settings lists them).
- Still to set in Studio: `SET_IN_STUDIO_APP_URL`, `SET_IN_STUDIO_TEMPLATE_ID_DELIVER`, `SET_IN_STUDIO_WHATSAPP_ACCOUNT_ID` (each flow's CHECKLIST says where), and attach the connections.
- `Pucho Order OS - SEED_DATA.json` (every OS): the owner's seed load — an administrator clicks **Allow a seed load** in Settings for a one-time key (30 minutes, one load); the owner sends the `.sql` file and the key to this flow (its CHECKLIST says how); the app runs the file in one transaction and the reply is its report.

**Client documents** (`deploy/docs/`, not uploaded to the portal — hand them to the client): `README.md`, `pucho-order-os-user-guide.pdf`
(for the staff) and `pucho-order-os-credit-report.pdf` (for the owner). Rebuilt by every kit step; a document Playwright could not
render is recorded NOT BUILT in the repository's `docs/documents.json` with the reason.

## After it is live
1. Wait for `https://<domain>/api/health` — the database reachable and `inbound: true` — then **hard-reload** the browser (Ctrl+Shift+R):
   right after a redeploy the old page asks for files the new build no longer has, which looks like broken images.
2. Sign in with the temporary administrator and set up the client's admin account (first step above).
3. Import the flows; paste each flow's webhook URL into Settings → Flow webhook URLs (or the env file as `WEBHOOK_<FLOW>`) — the header chip turns from "Workflows simulated" to "wired".

**If something is wrong**
- **502 — even on `/api/ping`**: the app process is not running. Read the platform's **runtime log** first (a refused start says
  why in its first lines: `REFUSING TO START: …`), not the build log.
- Studio says *Succeeded* but nothing changed: a write-back answered 4xx — check the row in the database / the audit log.
- A database that is not Amazon RDS and uses TLS needs `DB_SSL_CA` (its CA's PEM): the image verifies against the RDS bundle only, so without it the connection is refused.

## Rotating a secret
- `INBOUND_TOKEN` — Settings → Inbound token → *Generate new*, **or** a new value in the env file and a redeploy: the latest change
  wins (a newer env value replaces the one saved in Settings) and the old token keeps working for 24 hours either way. Rebuild and
  re-import the flows that have it written in before then (Settings lists them) with `--inbound-token <the new token>` — a rebuild
  without it generates a different token. The app sends the new one to every flow it calls at once.
- `APP_ORIGIN` (the address flows write back to) — Settings → App URL, **or** the env file and a redeploy: the latest change wins.
  The env value is also the app's own sign-in origin, so change it there when the domain moves. Every instance that uses the same
  database must run with the same `APP_ORIGIN` and `INBOUND_TOKEN` (a copy started with other values counts as a newer change),
  and a token replaced twice within 24 hours ends the oldest one's overlap at once.
- `AUTH_PEPPER` — a new value in the env file and a restart; one-time codes already sent stop working, passwords and sessions do not.
- `FIELD_ENC_KEYS` / `BLIND_INDEX_KEY` — never replace them on a live database (the encrypted columns become unreadable); every
  rebuild keeps them (`--rotate-keys` only before the first go-live).
- A webhook URL (`WEBHOOK_<FLOW>`) — republish the flow in Studio and paste its new URL into Settings.
- The database password — in the portal; the app reads it at the next start.

Rebuild after any change: `py scripts/build_deploy.py pucho-order-os` (or `python3` / `python`; a new AUTH_PEPPER every run, a new
INBOUND_TOKEN unless you pass the current one — the one the flows were set up with, or the token shown once in Settings after a
rotation — as `--inbound-token <token>`; upload env and flows together; encryption keys are kept unless `--rotate-keys`);
`--zip-only` rebuilds just the app zip. A token typed on the command line lands in the shell history: read it into a variable
first (bash `read -rs TOKEN` then `--inbound-token "$TOKEN"`; PowerShell `$Token = Read-Host 'Inbound token'` then
`--inbound-token $Token`), or clear the history entry afterwards.
