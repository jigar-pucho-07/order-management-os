-- db/roles.sql — GENERATED. Run by scripts/db.mjs migrate (ignored, with a note, when the connected user cannot create roles).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app') THEN CREATE ROLE app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'studio_reader') THEN CREATE ROLE studio_reader NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO app, studio_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app;
GRANT SELECT ON "orders" ,"calls" ,"activity" ,"tasks" ,"team" ,"menu_items" ,"telegram_sessions" ,"audit_log" TO studio_reader;
-- studio_reader deliberately has NO grant on users, sessions, otp_codes, files, jobs, signin_attempts.
-- To use them: CREATE USER <app_login> WITH PASSWORD '…' IN ROLE app;  CREATE USER <studio_login> WITH PASSWORD '…' IN ROLE studio_reader;

-- ── v5.1.2 · pucho_seed: the role a seed load runs as (SET LOCAL ROLE in lib/seedSql.mjs runSeed) — Postgres itself refuses
-- anything else a seed file might try (42501): rows of the entity tables (encrypted columns and their _bidx excluded), their
-- sequences (setval), users(id, email, name) for lookups; NOTHING on sessions, codes, settings, roles, files, jobs, seed tables, audit.
-- Every statement below is tolerant (NOTICE, never an abort): the app grants above must land even when the seed role cannot.
DO $seed$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN CREATE ROLE pucho_seed NOLOGIN; END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed not created (%) — seed loads answer 503 until a role admin creates it (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT pucho_seed TO app;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT pucho_seed TO CURRENT_USER;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE ON SCHEMA public TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "orders" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), INSERT ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), UPDATE ("order_id", "placed_at", "channel", "channel_order_ref", "customer_name", "customer_phone", "items_summary", "total_inr", "delivery_address", "status", "confirmed_at", "delivered_at", "delivered_by", "review_sent", "cancel_reason", "notes", "telegram_chat_id", "_seq"), DELETE ON "orders" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "orders__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "calls" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), INSERT ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), UPDATE ("call_id", "requested_at", "order_id", "customer_name", "customer_phone", "language", "outcome", "completed_at", "duration_sec", "transcript", "_seq"), DELETE ON "calls" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "calls__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "activity" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), INSERT ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), UPDATE ("activity_id", "at", "order_id", "event", "detail", "source", "level", "_seq"), DELETE ON "activity" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "activity__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "tasks" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), INSERT ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), UPDATE ("task_id", "created_at", "title", "description", "assignee", "priority", "due_date", "order_id", "status", "_seq"), DELETE ON "tasks" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "tasks__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "team" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), INSERT ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), UPDATE ("member_id", "name", "role", "whatsapp", "order_alerts", "active", "_seq"), DELETE ON "team" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "team__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "menu_items" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), INSERT ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), UPDATE ("item_id", "name", "category", "price_inr", "available", "sort_order", "_seq"), DELETE ON "menu_items" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "menu_items__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON "telegram_sessions" FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), INSERT ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), UPDATE ("session_id", "chat_id", "telegram_name", "step", "customer_name", "customer_phone", "delivery_address", "cart", "updated_at", "order_id", "_seq"), DELETE ON "telegram_sessions" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT USAGE, SELECT, UPDATE ON SEQUENCE "telegram_sessions__seq_seq" TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON users FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
GRANT SELECT (id, email, name) ON users TO pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
DO $seed$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pucho_seed') THEN
REVOKE ALL ON app_roles, app_settings, files, jobs, otp_codes, seed_keys, seed_runs, sessions, signin_attempts, audit_log FROM pucho_seed;
END IF; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pucho_seed: % — skipped; seed loads may answer 503 (docs/SOP.md § 12)', SQLERRM; END $seed$;
