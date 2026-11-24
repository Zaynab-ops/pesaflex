-- PesaFlex admin portal: sessions, password resets, transaction statuses and reversals,
-- support tickets, staff notifications, runtime settings and a hash-chained audit log.

-- ---------------------------------------------------------------- users
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone text;                      -- optional, Kenyan format
ALTER TABLE users ADD COLUMN IF NOT EXISTS flagged_by uuid REFERENCES users(id);
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES users(id); -- staff who created a staff account
CREATE INDEX IF NOT EXISTS users_role_created ON users (role, created_at DESC);
CREATE INDEX IF NOT EXISTS users_phone ON users (phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_flagged ON users (flagged_at) WHERE flagged_at IS NOT NULL;

-- ---------------------------------------------------------------- sessions (opaque, server-side, revocable)
CREATE TABLE IF NOT EXISTS sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  token_hash      text NOT NULL UNIQUE,            -- sha256 of the cookie value; the raw token is never stored
  kind            text NOT NULL CHECK (kind IN ('student', 'staff')),
  ip              inet,
  user_agent      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,            -- absolute lifetime; the idle limit is checked against last_seen_at
  revoked_at      timestamptz,
  revoked_reason  text
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id) WHERE revoked_at IS NULL;

-- one row per user per day they used the app: drives "active users" without keeping request logs
CREATE TABLE IF NOT EXISTS user_activity_days (
  user_id  uuid NOT NULL REFERENCES users(id),
  day      date NOT NULL,
  PRIMARY KEY (day, user_id)
);

-- ---------------------------------------------------------------- password resets (single use, 30 minutes)
CREATE TABLE IF NOT EXISTS password_resets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  token_hash    text NOT NULL UNIQUE,
  purpose       text NOT NULL DEFAULT 'reset' CHECK (purpose IN ('reset', 'invite')),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  requested_ip  inet,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- transactions: status, reference, reversals
DO $$ BEGIN
  CREATE TYPE txn_status AS ENUM ('successful', 'pending', 'failed', 'reversed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS status txn_status NOT NULL DEFAULT 'successful';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reference text;
-- where the record came from: a student typing it, an M-Pesa SMS they pasted, or (future) a payment provider callback
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual'
  CHECK (source IN ('manual', 'mpesa_sms', 'provider'));
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS failure_reason text;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS status_changed_at timestamptz;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES users(id);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reversal_reason text;
UPDATE transactions SET source = 'mpesa_sms' WHERE mpesa_code IS NOT NULL AND source = 'manual';
UPDATE transactions SET reference = 'PF' || upper(substr(md5(id::text), 1, 10)) WHERE reference IS NULL;
ALTER TABLE transactions ALTER COLUMN reference SET DEFAULT 'PF' || upper(substr(md5(gen_random_uuid()::text), 1, 10));
ALTER TABLE transactions ALTER COLUMN reference SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_reference ON transactions (reference);
CREATE INDEX IF NOT EXISTS transactions_time ON transactions (occurred_at DESC);
CREATE INDEX IF NOT EXISTS transactions_status_time ON transactions (status, occurred_at DESC);
CREATE INDEX IF NOT EXISTS transactions_category_time ON transactions (category_id, occurred_at);

-- Financial records are immutable. Amounts, owner, type, date and reference can never change,
-- rows can never be deleted, and status only moves forward:
--   pending -> successful | failed,   successful -> reversed (with a reason and the staff member who did it).
CREATE OR REPLACE FUNCTION transactions_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'transactions cannot be deleted; reverse them instead';
  END IF;
  IF NEW.amount_cents IS DISTINCT FROM OLD.amount_cents OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.type IS DISTINCT FROM OLD.type OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
     OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.mpesa_code IS DISTINCT FROM OLD.mpesa_code OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.source IS DISTINCT FROM OLD.source THEN
    RAISE EXCEPTION 'transaction % is immutable; use a reversal', OLD.reference;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT ((OLD.status = 'pending' AND NEW.status IN ('successful', 'failed'))
         OR (OLD.status = 'successful' AND NEW.status = 'reversed')) THEN
      RAISE EXCEPTION 'transaction % cannot move from % to %', OLD.reference, OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'reversed' AND (NEW.reversed_by IS NULL OR coalesce(NEW.reversal_reason, '') = '') THEN
      RAISE EXCEPTION 'a reversal needs the staff member and a reason';
    END IF;
    NEW.status_changed_at := now();
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS transactions_guard ON transactions;
CREATE TRIGGER transactions_guard BEFORE UPDATE OR DELETE ON transactions
  FOR EACH ROW EXECUTE FUNCTION transactions_guard();

-- ---------------------------------------------------------------- support
CREATE TABLE IF NOT EXISTS support_tickets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference    text NOT NULL UNIQUE DEFAULT 'T-' || upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  user_id      uuid NOT NULL REFERENCES users(id),
  subject      text NOT NULL,
  category     text NOT NULL CHECK (category IN ('account', 'transactions', 'budgeting', 'technical', 'complaint', 'other')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'waiting_on_student', 'resolved', 'closed')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assigned_to  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz
);
CREATE INDEX IF NOT EXISTS support_tickets_status ON support_tickets (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS support_tickets_user ON support_tickets (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id   uuid NOT NULL REFERENCES support_tickets(id),
  author_id   uuid NOT NULL REFERENCES users(id),
  from_staff  boolean NOT NULL,
  internal    boolean NOT NULL DEFAULT false,   -- staff-only note, never returned to the student
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT internal OR from_staff)
);
CREATE INDEX IF NOT EXISTS support_messages_ticket ON support_messages (ticket_id, created_at);

-- ---------------------------------------------------------------- staff notifications
CREATE TABLE IF NOT EXISTS admin_notifications (
  id           bigserial PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('new_user', 'failed_transaction', 'suspicious_activity', 'system_error', 'admin_event', 'support_ticket')),
  severity     text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  title        text NOT NULL,
  body         text NOT NULL DEFAULT '',
  target_type  text,
  target_id    text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_notifications_time ON admin_notifications (created_at DESC);
CREATE TABLE IF NOT EXISTS admin_notification_reads (
  notification_id  bigint NOT NULL REFERENCES admin_notifications(id),
  staff_id         uuid NOT NULL REFERENCES users(id),
  read_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, notification_id)
);
CREATE TABLE IF NOT EXISTS admin_notification_prefs (
  staff_id  uuid NOT NULL REFERENCES users(id),
  kind      text NOT NULL,
  in_app    boolean NOT NULL DEFAULT true,
  email     boolean NOT NULL DEFAULT false,
  PRIMARY KEY (staff_id, kind)
);

-- ---------------------------------------------------------------- runtime settings
CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES users(id)
);

-- ---------------------------------------------------------------- audit log: result, actor snapshot, hash chain
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS result text NOT NULL DEFAULT 'success'
  CHECK (result IN ('success', 'failure', 'denied'));
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_email text;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_role text;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prev_hash text;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS hash text;
CREATE INDEX IF NOT EXISTS audit_logs_action ON audit_logs (action, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_target ON audit_logs (target_type, target_id);
CREATE INDEX IF NOT EXISTS audit_logs_actor ON audit_logs (actor_id, created_at DESC);

-- The hash covers every field plus the previous row's hash, so editing, deleting or
-- re-ordering any row (even directly in the database) breaks the chain from that row on.
CREATE OR REPLACE FUNCTION audit_row_hash(prev text, r audit_logs) RETURNS text AS $$
  SELECT encode(digest(concat_ws('|', prev, r.id::text, coalesce(r.actor_id::text, ''), coalesce(r.actor_email, ''),
    coalesce(r.actor_role, ''), r.action, coalesce(r.target_type, ''), coalesce(r.target_id, ''), r.result,
    r.metadata::text, coalesce(host(r.ip), ''), to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'sha256'), 'hex')
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION audit_logs_chain() RETURNS trigger AS $$
DECLARE prev text;
BEGIN
  PERFORM pg_advisory_xact_lock(7340211);   -- one writer at a time so the chain stays linear
  SELECT hash INTO prev FROM audit_logs ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := coalesce(prev, 'GENESIS');
  NEW.hash := audit_row_hash(NEW.prev_hash, NEW);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- backfill the chain for rows written before this migration (append-only trigger paused for this one-off)
DO $$
DECLARE r audit_logs; prev text := 'GENESIS';
BEGIN
  IF EXISTS (SELECT 1 FROM audit_logs WHERE hash IS NULL) THEN
    ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only;
    FOR r IN SELECT * FROM audit_logs ORDER BY id LOOP
      IF r.hash IS NULL THEN
        UPDATE audit_logs SET prev_hash = prev, hash = audit_row_hash(prev, r) WHERE id = r.id;
        prev := audit_row_hash(prev, r);
      ELSE
        prev := r.hash;
      END IF;
    END LOOP;
    ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only;
  END IF;
END $$;

DROP TRIGGER IF EXISTS audit_logs_chain ON audit_logs;
CREATE TRIGGER audit_logs_chain BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_chain();
-- TRUNCATE bypasses row triggers, so block it too
CREATE OR REPLACE FUNCTION audit_logs_no_truncate() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs;
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs EXECUTE FUNCTION audit_logs_no_truncate();
