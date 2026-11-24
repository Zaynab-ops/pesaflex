-- SFSP Phase Two, part two: group savings (chamas) and peer-to-peer loans, M-Pesa Daraja payments,
-- receipt scanning, category suggestions, alert channels and quiet hours, offline entries and
-- data-protection rights (consent, export, account deletion).

-- ---------------------------------------------------------------- students: consent, alert channels, quiet hours
ALTER TYPE user_status ADD VALUE IF NOT EXISTS 'deleted';
ALTER TABLE users ADD COLUMN IF NOT EXISTS consent_at timestamptz;           -- privacy notice accepted at sign-up
ALTER TABLE users ADD COLUMN IF NOT EXISTS alert_channels text[] NOT NULL DEFAULT '{in_app}';
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_start time;                 -- e.g. 22:00, Nairobi time
ALTER TABLE users ADD COLUMN IF NOT EXISTS quiet_end time;                   -- e.g. 07:00
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE users ADD CONSTRAINT users_alert_channels_valid
  CHECK (alert_channels <@ ARRAY['in_app', 'push', 'sms', 'email']::text[]);

-- ---------------------------------------------------------------- transactions: offline entries and receipts
-- an entry made offline carries a client-generated id, so retrying the upload can never record it twice
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS client_ref uuid;
CREATE UNIQUE INDEX IF NOT EXISTS transactions_user_client_ref ON transactions (user_id, client_ref) WHERE client_ref IS NOT NULL;
ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_source_check;
ALTER TABLE transactions ADD CONSTRAINT transactions_source_check
  CHECK (source IN ('manual', 'mpesa_sms', 'provider', 'receipt', 'offline'));

-- categories used by the new features
INSERT INTO categories (name, slug, icon, sort_order, kind) VALUES
  ('Chama contribution', 'chama-contribution', 'users', 80, 'essential'),
  ('Loan repayment', 'loan-repayment', 'repeat', 81, 'essential')
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------- M-Pesa (Daraja) payment requests
-- One row per STK Push or B2C request. Money only counts once Safaricom's callback confirms it.
CREATE TABLE IF NOT EXISTS payment_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                 text NOT NULL CHECK (kind IN ('contribution', 'repayment', 'loan_payout', 'group_payout')),
  user_id              uuid NOT NULL REFERENCES users(id),        -- who pays (STK) or who receives (B2C)
  group_id             uuid,
  loan_id              uuid,
  instalment_id        uuid,
  amount_cents         bigint NOT NULL CHECK (amount_cents > 0 AND amount_cents % 100 = 0), -- M-Pesa moves whole shillings
  phone                text NOT NULL,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
  provider_ref         text UNIQUE,         -- CheckoutRequestID (STK) or ConversationID (B2C)
  mpesa_receipt        text,
  result_code          integer,
  result_desc          text,
  simulated            boolean NOT NULL DEFAULT false,            -- true when DARAJA_MODE=simulate (no real money)
  transaction_id       uuid REFERENCES transactions(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  completed_at         timestamptz
);
CREATE INDEX IF NOT EXISTS payment_requests_user ON payment_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_requests_pending ON payment_requests (created_at) WHERE status = 'pending';

-- ---------------------------------------------------------------- savings groups (chamas)
CREATE TABLE IF NOT EXISTS savings_groups (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                 text NOT NULL,
  join_code            text NOT NULL UNIQUE,                      -- shared by the founder, e.g. "HB7K2Q"
  contribution_cents   bigint NOT NULL CHECK (contribution_cents >= 10000 AND contribution_cents % 100 = 0),
  frequency            text NOT NULL CHECK (frequency IN ('weekly', 'monthly')),
  loan_fee_percent     numeric(4, 1) NOT NULL DEFAULT 0 CHECK (loan_fee_percent BETWEEN 0 AND 10), -- flat fee, never compound interest
  starts_on            date NOT NULL,
  created_by           uuid NOT NULL REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz
);

CREATE TABLE IF NOT EXISTS group_members (
  group_id             uuid NOT NULL REFERENCES savings_groups(id),
  user_id              uuid NOT NULL REFERENCES users(id),
  role                 text NOT NULL DEFAULT 'member' CHECK (role IN ('chair', 'member')),
  payout_position      integer NOT NULL,                          -- order in the merry-go-round
  joined_at            timestamptz NOT NULL DEFAULT now(),
  left_at              timestamptz,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user ON group_members (user_id) WHERE left_at IS NULL;

-- the group's ledger: every shilling in or out of the pool, written only after M-Pesa confirms it
CREATE TABLE IF NOT EXISTS group_ledger (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id             uuid NOT NULL REFERENCES savings_groups(id),
  user_id              uuid NOT NULL REFERENCES users(id),
  kind                 text NOT NULL CHECK (kind IN ('contribution', 'loan_out', 'repayment', 'payout')),
  amount_cents         bigint NOT NULL CHECK (amount_cents > 0),  -- direction follows the kind
  cycle_no             integer,                                   -- contribution cycle (week or month number)
  payment_id           uuid NOT NULL UNIQUE REFERENCES payment_requests(id),
  loan_id              uuid,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS group_ledger_group ON group_ledger (group_id, created_at);
CREATE OR REPLACE FUNCTION group_ledger_append_only() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'the group ledger is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS group_ledger_append_only ON group_ledger;
CREATE TRIGGER group_ledger_append_only BEFORE UPDATE OR DELETE ON group_ledger
  FOR EACH ROW EXECUTE FUNCTION group_ledger_append_only();

-- ---------------------------------------------------------------- peer-to-peer loans
CREATE TABLE IF NOT EXISTS loans (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id             uuid NOT NULL REFERENCES savings_groups(id),
  borrower_id          uuid NOT NULL REFERENCES users(id),
  principal_cents      bigint NOT NULL CHECK (principal_cents > 0 AND principal_cents % 100 = 0),
  fee_cents            bigint NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  purpose              text NOT NULL CHECK (purpose IN ('RENT_GAP', 'COURSE_MATERIALS', 'MEDICAL', 'FOOD', 'OTHER')),
  status               text NOT NULL DEFAULT 'voting'
                       CHECK (status IN ('voting', 'approved', 'rejected', 'disbursing', 'disbursed', 'repaid', 'cancelled')),
  votes_needed         integer NOT NULL,
  requested_at         timestamptz NOT NULL DEFAULT now(),
  decided_at           timestamptz,
  disbursed_at         timestamptz,
  repaid_at            timestamptz
);
CREATE INDEX IF NOT EXISTS loans_group ON loans (group_id, requested_at DESC);
-- a member can have only one loan that is not finished
CREATE UNIQUE INDEX IF NOT EXISTS loans_one_open ON loans (group_id, borrower_id)
  WHERE status IN ('voting', 'approved', 'disbursing', 'disbursed');

CREATE TABLE IF NOT EXISTS loan_votes (
  loan_id              uuid NOT NULL REFERENCES loans(id),
  voter_id             uuid NOT NULL REFERENCES users(id),
  approve              boolean NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (loan_id, voter_id)
);

CREATE TABLE IF NOT EXISTS loan_instalments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id              uuid NOT NULL REFERENCES loans(id),
  seq                  integer NOT NULL,
  due_date             date NOT NULL,
  amount_cents         bigint NOT NULL CHECK (amount_cents > 0 AND amount_cents % 100 = 0),
  paid_at              timestamptz,
  essential_id         uuid REFERENCES plan_essentials(id),       -- the matching essential in the borrower's plan
  reminded_on          date,
  UNIQUE (loan_id, seq)
);

-- ---------------------------------------------------------------- receipts (images encrypted at rest)
CREATE TABLE IF NOT EXISTS receipts (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  image_enc            bytea NOT NULL,      -- AES-256-GCM ciphertext
  image_iv             bytea NOT NULL,
  image_tag            bytea NOT NULL,
  mime                 text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes                integer NOT NULL,
  ocr_provider         text NOT NULL,       -- 'mindee' or 'tesseract'
  merchant             text,
  total_cents          bigint,
  receipt_date         date,
  confidence           numeric(4, 3),
  transaction_id       uuid REFERENCES transactions(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS receipts_user ON receipts (user_id, created_at DESC);

-- ---------------------------------------------------------------- category suggestions and corrections
-- What the model suggested and what the student chose, kept to retrain the model (no amounts or names).
CREATE TABLE IF NOT EXISTS category_feedback (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text                 text NOT NULL,
  suggested_slug       text,
  chosen_slug          text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- alert delivery (push, SMS, e-mail)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint             text NOT NULL UNIQUE,
  p256dh               text NOT NULL,
  auth                 text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alert_deliveries (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id             uuid NOT NULL REFERENCES student_alerts(id) ON DELETE CASCADE,
  channel              text NOT NULL CHECK (channel IN ('push', 'sms', 'email')),
  status               text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'logged', 'skipped', 'failed')),
  send_after           timestamptz NOT NULL DEFAULT now(),   -- later than now when quiet hours apply
  detail               text,
  sent_at              timestamptz,
  UNIQUE (alert_id, channel)
);
CREATE INDEX IF NOT EXISTS alert_deliveries_due ON alert_deliveries (send_after) WHERE status = 'queued';

ALTER TABLE student_alerts DROP CONSTRAINT IF EXISTS student_alerts_type_check;
ALTER TABLE student_alerts ADD CONSTRAINT student_alerts_type_check
  CHECK (type IN ('RUNWAY_SHORT', 'OVERSPEND', 'ESSENTIAL_DUE', 'SUPPORT_SUGGESTION', 'LOAN_VOTE', 'LOAN_UPDATE', 'REPAYMENT_DUE', 'PAYMENT'));
-- group and loan alerts are not tied to a plan; one per subject per day
ALTER TABLE student_alerts ADD COLUMN IF NOT EXISTS subject_id uuid;
DROP INDEX IF EXISTS student_alerts_once_a_day;
CREATE UNIQUE INDEX IF NOT EXISTS student_alerts_once_a_day
  ON student_alerts (user_id, coalesce(plan_id, '00000000-0000-0000-0000-000000000000'::uuid), type, severity, day,
                     coalesce(subject_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- ---------------------------------------------------------------- background jobs (daily recalculation)
CREATE TABLE IF NOT EXISTS job_runs (
  job                  text NOT NULL,
  run_on               date NOT NULL,
  started_at           timestamptz NOT NULL DEFAULT now(),
  finished_at          timestamptz,
  detail               jsonb,
  PRIMARY KEY (job, run_on)
);
