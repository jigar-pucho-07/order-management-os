-- Local dev only: a login for the Pucho Order OS *_dev database. Run once as the postgres superuser.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'pucho_dev') THEN
    ALTER ROLE pucho_dev LOGIN CREATEDB CREATEROLE PASSWORD 'pucho_dev_local';
  ELSE
    CREATE ROLE pucho_dev LOGIN CREATEDB CREATEROLE PASSWORD 'pucho_dev_local';
  END IF;
END $$;
SELECT rolname, rolcanlogin, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'pucho_dev';
