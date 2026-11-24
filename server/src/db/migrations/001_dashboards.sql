-- PesaFlex: tables used by the student Plan section and the admin panel.
-- Money is integer cents (KES x 100). All timestamps are timestamptz (stored UTC, shown in Africa/Nairobi).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('student', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'suspended');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE txn_type AS ENUM ('income', 'expense');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL UNIQUE,
  password_hash   text NOT NULL,                 -- argon2id; never selected by any API query
  full_name       text NOT NULL,
  university      text,
  role            user_role NOT NULL DEFAULT 'student',
  status          user_status NOT NULL DEFAULT 'active',
  token_version   integer NOT NULL DEFAULT 0,     -- bump to revoke every session of the user
  flagged_at      timestamptz,
  flag_reason     text,
  failed_logins   integer NOT NULL DEFAULT 0,
  locked_until    timestamptz,
  last_login_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text NOT NULL UNIQUE,
  icon        text,
  sort_order  integer NOT NULL DEFAULT 100,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS budget_allocations (
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month         char(7) NOT NULL,                  -- 'YYYY-MM'
  category_id   uuid NOT NULL REFERENCES categories(id),
  amount_cents  bigint NOT NULL CHECK (amount_cents >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, month, category_id)
);

CREATE TABLE IF NOT EXISTS transactions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type          txn_type NOT NULL,
  amount_cents  bigint NOT NULL CHECK (amount_cents > 0),
  category_id   uuid REFERENCES categories(id),
  tag           text NOT NULL DEFAULT 'MANUAL',
  note          text NOT NULL DEFAULT '',
  mpesa_code    text,
  occurred_at   timestamptz NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK ((type = 'expense') = (category_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS transactions_user_time ON transactions (user_id, occurred_at);
-- an M-Pesa code can only be recorded once per student (stops double-counting imports)
CREATE UNIQUE INDEX IF NOT EXISTS transactions_user_mpesa ON transactions (user_id, mpesa_code) WHERE mpesa_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS savings (
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount_cents  bigint NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  PRIMARY KEY (user_id)
);

CREATE TABLE IF NOT EXISTS tips (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL,
  body          text NOT NULL,
  is_published  boolean NOT NULL DEFAULT false,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- append-only audit trail of admin and security events
CREATE TABLE IF NOT EXISTS audit_logs (
  id           bigserial PRIMARY KEY,
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  action       text NOT NULL,
  target_type  text,
  target_id    text,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_time ON audit_logs (created_at DESC);
CREATE OR REPLACE FUNCTION audit_logs_no_change() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_logs_append_only ON audit_logs;
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_no_change();
