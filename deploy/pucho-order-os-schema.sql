-- Pucho Order OS — database schema for the hosting portal (01 Dec 2026). NO data. Built by pucho-os scripts/build_deploy.py.
-- Load into the client's database: idempotent (apply, then apply again), one transaction, safe for a loader that is not a
-- superuser and cannot create roles (those steps are skipped with a notice). On a database that has never had an administrator
-- it creates the temporary one (admin@pucho.ai, must set a new email and password at the first sign-in — UPLOAD.md step 1).

BEGIN;
SET LOCAL standard_conforming_strings = on;

-- ═══ db/schema.sql ═══
-- db/schema.sql — GENERATED from os.yaml by pucho-os (2026-12-01). Idempotent: apply, then apply again.
-- Entity tables are named after os.yaml entities; columns are the declared names in lower case.

-- db/base.sql — the tables every Pucho OS has, whatever os.yaml says: people, sessions, one-time codes, files, jobs, settings, roles,
-- seed keys and seed runs.
-- Idempotent (standards §5): safe to apply twice. Entity tables follow in db/schema.sql, generated from os.yaml.
-- Roles (§19.1 least privilege) are created by scripts/db.mjs migrate when the connected user may create roles —
-- `app` (DML on every table), `studio_reader` (SELECT on entity tables only — never users, sessions, otp_codes, files).

CREATE TABLE IF NOT EXISTS users (
  id              text PRIMARY KEY,
  email           text NOT NULL UNIQUE,
  name            text NOT NULL,
  role            text NOT NULL,
  password_hash   text,                       -- $argon2id$… or NULL until the person sets one (one-time code sign-in still works)
  must_change_password boolean NOT NULL DEFAULT false,
  is_active       boolean NOT NULL DEFAULT true,
  deactivated_at  timestamptz,
  deactivated_by  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash      text PRIMARY KEY,           -- SHA-256 of the opaque cookie token; the token itself is never stored
  user_id         text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  user_agent      text
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS otp_codes (
  email           text NOT NULL,
  code_hash       text NOT NULL,              -- HMAC-SHA256(code, AUTH_PEPPER)
  expires_at      timestamptz NOT NULL,
  attempts        integer NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (email)
);

CREATE TABLE IF NOT EXISTS files (                -- uploads live in the database (D6), under the plan's storage cap
  id              text PRIMARY KEY,
  name            text NOT NULL,
  mime            text NOT NULL,
  size            bigint NOT NULL,
  data            bytea NOT NULL,
  entity          text,
  record_id       text,
  uploaded_by     text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (                 -- a flow that runs longer than the sync window (async: true) is tracked here
  id              text PRIMARY KEY,
  flow            text NOT NULL,
  action          text NOT NULL,
  status          text NOT NULL DEFAULT 'queued', -- queued · done · failed
  payload         jsonb,
  result          jsonb,
  requested_by    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);

CREATE TABLE IF NOT EXISTS signin_attempts (      -- sign-in rate limit per account and per address (§19.2)
  key             text PRIMARY KEY,
  count           integer NOT NULL DEFAULT 0,
  window_start    timestamptz NOT NULL DEFAULT now()
);

-- v5.1 · the app's own settings, edited by an administrator in Settings (app_url, inbound_token, inbound_token_prev,
-- inbound_token_prev_until, company_name, app_name, webhook:<FLOW>). A missing key falls back to the environment.
CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now(), updated_by text);

-- v5.1 · roles (Level 2): a role = label + description + pages, each page `view` or `edit`. base_role = the built-in role it
-- started from (record scope + home). The os.yaml roles are inserted by db/schema.sql (built_in = true), never overwritten.
CREATE TABLE IF NOT EXISTS app_roles (key text PRIMARY KEY, label text NOT NULL, description text NOT NULL DEFAULT '', base_role text NOT NULL,
  pages jsonb NOT NULL DEFAULT '{}', built_in boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text);

-- v5.1.2 · seed loads (G4): an administrator's one-time key ("Allow a seed load" in Settings) — 32+ random characters shown
-- once, stored here only as its SHA-256, valid 30 minutes, used by the first attempt that passes validation. No live key = no
-- loads (/api/seed refuses). Both tables are refused by the seed validator in any position (src/lib/seedSql.mjs REFUSED_TABLES).
CREATE TABLE IF NOT EXISTS seed_keys (id text PRIMARY KEY, key_hash text NOT NULL, armed_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS seed_keys_hash_uq ON seed_keys(key_hash);
-- every seed load attempt that presented the inbound token, whatever its outcome (ok · failed = rolled back · refused = nothing ran)
CREATE TABLE IF NOT EXISTS seed_runs (id text PRIMARY KEY, key_id text, armed_by text, run_at timestamptz NOT NULL DEFAULT now(), file_sha256 text,
  bytes int, statements int, skipped int, rows jsonb, status text NOT NULL CHECK (status IN ('ok', 'failed', 'refused')), error text,
  error_statement int, file_name text);
CREATE INDEX IF NOT EXISTS seed_runs_run_at_idx ON seed_runs(run_at);

-- ALTERs below every CREATE (§5): a column added after the first release lands here, never above its table.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_email boolean NOT NULL DEFAULT false;   -- v5.1 temporary admin (G8)


CREATE TABLE IF NOT EXISTS "orders" (
  "order_id" text PRIMARY KEY,
  "placed_at" timestamptz,
  "channel" text,
  "channel_order_ref" text,
  "customer_name" text,
  "customer_phone" text,
  "items_summary" text,
  "total_inr" numeric,
  "delivery_address" text,
  "status" text,
  "confirmed_at" timestamptz,
  "delivered_at" timestamptz,
  "delivered_by" text,
  "review_sent" text,
  "cancel_reason" text,
  "notes" text,
  "telegram_chat_id" text,
  _seq bigserial
);
CREATE UNIQUE INDEX IF NOT EXISTS "orders_channel_channel_order_ref_uq" ON "orders" ("channel", "channel_order_ref");
CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "orders" ("status");
CREATE INDEX IF NOT EXISTS "orders_placed_at_idx" ON "orders" ("placed_at");

CREATE TABLE IF NOT EXISTS "calls" (
  "call_id" text PRIMARY KEY,
  "requested_at" timestamptz,
  "order_id" text,
  "customer_name" text,
  "customer_phone" text,
  "language" text,
  "outcome" text,
  "completed_at" timestamptz,
  "duration_sec" numeric,
  "transcript" text,
  _seq bigserial
);
CREATE INDEX IF NOT EXISTS "calls_outcome_idx" ON "calls" ("outcome");
CREATE INDEX IF NOT EXISTS "calls_requested_at_idx" ON "calls" ("requested_at");

CREATE TABLE IF NOT EXISTS "activity" (
  "activity_id" text PRIMARY KEY,
  "at" timestamptz,
  "order_id" text,
  "event" text,
  "detail" text,
  "source" text,
  "level" text,
  _seq bigserial
);
CREATE INDEX IF NOT EXISTS "activity_level_idx" ON "activity" ("level");
CREATE INDEX IF NOT EXISTS "activity_at_idx" ON "activity" ("at");

CREATE TABLE IF NOT EXISTS "tasks" (
  "task_id" text PRIMARY KEY,
  "created_at" timestamptz,
  "title" text,
  "description" text,
  "assignee" text,
  "priority" text,
  "due_date" date,
  "order_id" text,
  "status" text,
  _seq bigserial
);
CREATE INDEX IF NOT EXISTS "tasks_status_idx" ON "tasks" ("status");
CREATE INDEX IF NOT EXISTS "tasks_created_at_idx" ON "tasks" ("created_at");

CREATE TABLE IF NOT EXISTS "team" (
  "member_id" text PRIMARY KEY,
  "name" text,
  "role" text,
  "whatsapp" text,
  "order_alerts" text,
  "active" text,
  _seq bigserial
);
CREATE INDEX IF NOT EXISTS "team_active_idx" ON "team" ("active");

CREATE TABLE IF NOT EXISTS "menu_items" (
  "item_id" text PRIMARY KEY,
  "name" text,
  "category" text,
  "price_inr" numeric,
  "available" text,
  "sort_order" numeric,
  _seq bigserial
);
CREATE UNIQUE INDEX IF NOT EXISTS "menu_items_name_uq" ON "menu_items" ("name");
CREATE INDEX IF NOT EXISTS "menu_items_available_idx" ON "menu_items" ("available");

CREATE TABLE IF NOT EXISTS "telegram_sessions" (
  "session_id" text PRIMARY KEY,
  "chat_id" text,
  "telegram_name" text,
  "step" text,
  "customer_name" text,
  "customer_phone" text,
  "delivery_address" text,
  "cart" text,
  "updated_at" timestamptz,
  "order_id" text,
  _seq bigserial
);
CREATE UNIQUE INDEX IF NOT EXISTS "telegram_sessions_chat_id_uq" ON "telegram_sessions" ("chat_id");
CREATE INDEX IF NOT EXISTS "telegram_sessions_step_idx" ON "telegram_sessions" ("step");

CREATE TABLE IF NOT EXISTS "audit_log" (
  "audit_id" text PRIMARY KEY,
  "at" timestamptz,
  "who" text,
  "flow" text,
  "action" text,
  "entity" text,
  "record_id" text,
  "summary" text,
  _seq bigserial
);
CREATE INDEX IF NOT EXISTS "audit_log_at_idx" ON "audit_log" ("at");

-- ── migrations: every ALTER below every CREATE (§5). A column added to os.yaml after go-live is added here on re-apply;
-- a renamed or removed column is a docs/migrations/<date>.md step (diff_os.py), never done silently.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "placed_at" timestamptz;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "channel" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "channel_order_ref" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "customer_name" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "customer_phone" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "items_summary" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "total_inr" numeric;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "delivery_address" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "status" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "confirmed_at" timestamptz;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "delivered_at" timestamptz;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "delivered_by" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "review_sent" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cancel_reason" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "notes" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "telegram_chat_id" text;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND left(conname, 19) = 'orders_channel_v49_' AND conname <> 'orders_channel_v49_112e2802' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'orders', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND conname = 'orders_channel_v49_112e2802') THEN
    ALTER TABLE "orders" ADD CONSTRAINT "orders_channel_v49_112e2802" CHECK (("channel" IN ('Website', 'Zomato', 'Swiggy', 'Telegram') OR "channel" = '')) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND left(conname, 21) = 'orders_total_inr_v49_' AND conname <> 'orders_total_inr_v49_9e2703c6' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'orders', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND conname = 'orders_total_inr_v49_9e2703c6') THEN
    ALTER TABLE "orders" ADD CONSTRAINT "orders_total_inr_v49_9e2703c6" CHECK ("total_inr" >= 0) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND left(conname, 23) = 'orders_review_sent_v49_' AND conname <> 'orders_review_sent_v49_5a7c6170' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'orders', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"orders"'::regclass AND conname = 'orders_review_sent_v49_5a7c6170') THEN
    ALTER TABLE "orders" ADD CONSTRAINT "orders_review_sent_v49_5a7c6170" CHECK (("review_sent" IN ('Yes', 'No') OR "review_sent" = '')) NOT VALID; END IF;
END $$;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "requested_at" timestamptz;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "order_id" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "customer_name" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "customer_phone" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "language" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "outcome" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "completed_at" timestamptz;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "duration_sec" numeric;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "transcript" text;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"calls"'::regclass AND left(conname, 19) = 'calls_language_v49_' AND conname <> 'calls_language_v49_151ad2f4' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'calls', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"calls"'::regclass AND conname = 'calls_language_v49_151ad2f4') THEN
    ALTER TABLE "calls" ADD CONSTRAINT "calls_language_v49_151ad2f4" CHECK (("language" IN ('hi-IN', 'en-IN', 'mr-IN') OR "language" = '')) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"calls"'::regclass AND left(conname, 23) = 'calls_duration_sec_v49_' AND conname <> 'calls_duration_sec_v49_ce554b78' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'calls', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"calls"'::regclass AND conname = 'calls_duration_sec_v49_ce554b78') THEN
    ALTER TABLE "calls" ADD CONSTRAINT "calls_duration_sec_v49_ce554b78" CHECK ("duration_sec" >= 0) NOT VALID; END IF;
END $$;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "at" timestamptz;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "order_id" text;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "event" text;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "detail" text;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "source" text;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS "level" text;
ALTER TABLE "activity" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"activity"'::regclass AND left(conname, 20) = 'activity_source_v49_' AND conname <> 'activity_source_v49_bdd0cd2d' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'activity', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"activity"'::regclass AND conname = 'activity_source_v49_bdd0cd2d') THEN
    ALTER TABLE "activity" ADD CONSTRAINT "activity_source_v49_bdd0cd2d" CHECK (("source" IN ('ORDER_INTAKE', 'CALL_RESULT', 'DELIVERY', 'TELEGRAM_ORDER', 'App') OR "source" = '')) NOT VALID; END IF;
END $$;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "created_at" timestamptz;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "title" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "description" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "assignee" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "priority" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_date" date;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "order_id" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "status" text;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"tasks"'::regclass AND left(conname, 19) = 'tasks_priority_v49_' AND conname <> 'tasks_priority_v49_ede261f6' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'tasks', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"tasks"'::regclass AND conname = 'tasks_priority_v49_ede261f6') THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_priority_v49_ede261f6" CHECK (("priority" IN ('Low', 'Medium', 'High') OR "priority" = '')) NOT VALID; END IF;
END $$;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS "name" text;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS "role" text;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS "whatsapp" text;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS "order_alerts" text;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS "active" text;
ALTER TABLE "team" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"team"'::regclass AND left(conname, 14) = 'team_role_v49_' AND conname <> 'team_role_v49_089e5231' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'team', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"team"'::regclass AND conname = 'team_role_v49_089e5231') THEN
    ALTER TABLE "team" ADD CONSTRAINT "team_role_v49_089e5231" CHECK (("role" IN ('Owner', 'Kitchen', 'Delivery', 'Manager') OR "role" = '')) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"team"'::regclass AND left(conname, 22) = 'team_order_alerts_v49_' AND conname <> 'team_order_alerts_v49_ecccabcd' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'team', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"team"'::regclass AND conname = 'team_order_alerts_v49_ecccabcd') THEN
    ALTER TABLE "team" ADD CONSTRAINT "team_order_alerts_v49_ecccabcd" CHECK (("order_alerts" IN ('Yes', 'No') OR "order_alerts" = '')) NOT VALID; END IF;
END $$;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "name" text;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "category" text;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "price_inr" numeric;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "available" text;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "sort_order" numeric;
ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND left(conname, 24) = 'menu_items_category_v49_' AND conname <> 'menu_items_category_v49_8fa50a0b' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'menu_items', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND conname = 'menu_items_category_v49_8fa50a0b') THEN
    ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_category_v49_8fa50a0b" CHECK (("category" IN ('Mains', 'Breads', 'Rice', 'Starters', 'Sides', 'Desserts', 'Drinks') OR "category" = '')) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND left(conname, 25) = 'menu_items_price_inr_v49_' AND conname <> 'menu_items_price_inr_v49_7f81c374' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'menu_items', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND conname = 'menu_items_price_inr_v49_7f81c374') THEN
    ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_inr_v49_7f81c374" CHECK ("price_inr" > 0) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND left(conname, 25) = 'menu_items_available_v49_' AND conname <> 'menu_items_available_v49_0a4b8ca8' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'menu_items', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND conname = 'menu_items_available_v49_0a4b8ca8') THEN
    ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_available_v49_0a4b8ca8" CHECK (("available" IN ('Yes', 'No') OR "available" = '')) NOT VALID; END IF;
END $$;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND left(conname, 26) = 'menu_items_sort_order_v49_' AND conname <> 'menu_items_sort_order_v49_5c4913bc' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'menu_items', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"menu_items"'::regclass AND conname = 'menu_items_sort_order_v49_5c4913bc') THEN
    ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_sort_order_v49_5c4913bc" CHECK ("sort_order" >= 0) NOT VALID; END IF;
END $$;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "chat_id" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "telegram_name" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "step" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "customer_name" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "customer_phone" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "delivery_address" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "cart" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS "order_id" text;
ALTER TABLE "telegram_sessions" ADD COLUMN IF NOT EXISTS _seq bigserial;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = '"telegram_sessions"'::regclass AND left(conname, 27) = 'telegram_sessions_step_v49_' AND conname <> 'telegram_sessions_step_v49_464c97a0' LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', 'telegram_sessions', r.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"telegram_sessions"'::regclass AND conname = 'telegram_sessions_step_v49_464c97a0') THEN
    ALTER TABLE "telegram_sessions" ADD CONSTRAINT "telegram_sessions_step_v49_464c97a0" CHECK (("step" IN ('name', 'phone', 'items', 'address', 'confirm', 'done') OR "step" = '')) NOT VALID; END IF;
END $$;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "at" timestamptz;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "who" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "flow" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "action" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "entity" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "record_id" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS "summary" text;
ALTER TABLE "audit_log" ADD COLUMN IF NOT EXISTS _seq bigserial;

-- ── v5.1 built-in roles (os.yaml roles[]): inserted when missing and not deleted by an administrator (app_settings
-- deleted_role:<key>), never overwritten — the Users & roles page edits them
INSERT INTO app_roles (key, label, description, base_role, pages, built_in) SELECT 'admin', 'Owner', 'Runs the outlet — sees every order, call, customer and alert', 'admin', '{"*": "edit"}'::jsonb, true WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'deleted_role:admin') ON CONFLICT (key) DO NOTHING;
INSERT INTO app_roles (key, label, description, base_role, pages, built_in) SELECT 'kitchen', 'Kitchen', 'Cooks confirmed orders and marks them ready', 'kitchen', '{"kitchen": "edit", "tasks": "edit", "settings": "edit"}'::jsonb, true WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'deleted_role:kitchen') ON CONFLICT (key) DO NOTHING;
INSERT INTO app_roles (key, label, description, base_role, pages, built_in) SELECT 'delivery', 'Delivery', 'Takes ready orders out and marks them delivered', 'delivery', '{"delivery": "edit", "tasks": "edit", "settings": "edit"}'::jsonb, true WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'deleted_role:delivery') ON CONFLICT (key) DO NOTHING;

-- ── v5.1 temporary administrator: only on a database that has NEVER had an administrator (no role = 'admin' row at all)
DO $pucho_admin$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin') THEN
    INSERT INTO users (id, email, name, role, password_hash, must_change_password, must_change_email)
    VALUES ('USR-TEMP-ADMIN', 'admin@pucho.ai', 'Temporary administrator', 'admin', '$argon2id$v=19$m=19456,t=2,p=1$FYacKA5TRCvPnHuDBocMtw$qaGjWVON05qvdIy7B+wpTE7WteZ+KbzUYqUQC8Aoiyc', true, true) ON CONFLICT DO NOTHING;
  END IF;
  -- a real administrator has finished its setup: the pending temporary admin is retired on every apply (never claimable later)
  UPDATE users SET is_active = false, deactivated_at = now(), deactivated_by = 'schema.sql', updated_at = now()
   WHERE email = 'admin@pucho.ai' AND must_change_email AND is_active
     AND EXISTS (SELECT 1 FROM users a WHERE a.role = 'admin' AND a.is_active AND NOT a.must_change_email AND a.email <> 'admin@pucho.ai');
END $pucho_admin$;

-- ═══ db/roles.sql (tolerant: skipped with a notice when the loader cannot create roles) ═══
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN CREATE ROLE app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN CREATE ROLE studio_reader NOLOGIN; END IF;
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'roles app / studio_reader not created — the loading user cannot create roles';
END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN CREATE ROLE pucho_seed NOLOGIN; END IF;   -- v5.1.2 seed loads (roles.sql)
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'role pucho_seed not created (%) — seed loads answer 503 until a role admin creates it', SQLERRM;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN EXECUTE $q$GRANT USAGE ON SCHEMA public TO app, studio_reader$q$; END IF; EXCEPTION WHEN insufficient_privilege OR undefined_object OR invalid_grant_operation THEN RAISE NOTICE 'grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN EXECUTE $q$GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app$q$; END IF; EXCEPTION WHEN insufficient_privilege OR undefined_object OR invalid_grant_operation THEN RAISE NOTICE 'grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN EXECUTE $q$GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app$q$; END IF; EXCEPTION WHEN insufficient_privilege OR undefined_object OR invalid_grant_operation THEN RAISE NOTICE 'grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN EXECUTE $q$GRANT SELECT ON "orders" ,"calls" ,"activity" ,"tasks" ,"team" ,"menu_items" ,"telegram_sessions" ,"audit_log" TO studio_reader$q$; END IF; EXCEPTION WHEN insufficient_privilege OR undefined_object OR invalid_grant_operation THEN RAISE NOTICE 'grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT pucho_seed TO app$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT pucho_seed TO CURRENT_USER$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE ON SCHEMA public TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "orders" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), INSERT ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), UPDATE ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), DELETE ON "orders" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "orders__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "calls" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), INSERT ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), UPDATE ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), DELETE ON "calls" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "calls__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "activity" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), INSERT ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), UPDATE ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), DELETE ON "activity" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "activity__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "tasks" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), INSERT ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), UPDATE ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), DELETE ON "tasks" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "tasks__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "team" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), INSERT ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), UPDATE ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), DELETE ON "team" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "team__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "menu_items" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), INSERT ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), UPDATE ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), DELETE ON "menu_items" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "menu_items__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON "telegram_sessions" FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), INSERT ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), UPDATE ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), DELETE ON "telegram_sessions" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT USAGE, SELECT, UPDATE ON SEQUENCE "telegram_sessions__seq_seq" TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON users FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$GRANT SELECT (id, email, name) ON users TO pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN EXECUTE $q$REVOKE ALL ON app_roles, app_settings, files, jobs, otp_codes, seed_keys, seed_runs, sessions, signin_attempts, audit_log FROM pucho_seed$q$; END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed grant skipped (%)', SQLERRM; END $$;

-- ═══ db/rls.sql (tolerant; FORCE only for a superuser / BYPASSRLS loader or a member of app) ═══
-- (this OS declares no per-person scope — no row-level security policies)

COMMIT;
