-- Survival planning from the SFSP mobile app, brought into PesaFlex:
-- funding events, survival plans with protected essentials, savings goals,
-- in-app alerts for students and the support-resource directory.

-- ---------------------------------------------------------------- categories: essential or day-to-day
ALTER TABLE categories ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'flexible'
  CHECK (kind IN ('essential', 'flexible'));
UPDATE categories SET kind = 'essential'
 WHERE slug IN ('hostel-rent', 'fare-matatu', 'groceries', 'airtime-bundles', 'academic-printing', 'tuition-fees', 'loan-repayment', 'utilities');

-- ---------------------------------------------------------------- funding events (money received for a period)
CREATE TABLE IF NOT EXISTS funding_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source        text NOT NULL CHECK (source IN ('HELB_LOAN', 'BURSARY', 'FAMILY', 'SCHOLARSHIP', 'PART_TIME_JOB', 'OTHER')),
  amount_cents  bigint NOT NULL CHECK (amount_cents > 0),
  received_on   date NOT NULL,
  period_end    date NOT NULL,
  note          text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end > received_on)
);
CREATE INDEX IF NOT EXISTS funding_events_user ON funding_events (user_id, created_at DESC);

-- ---------------------------------------------------------------- survival plans
-- The figures are fixed when the plan is created: X = F - E - B - G, daily limit = X / days.
-- Weekly envelopes are derived from these figures, so they are not stored.
CREATE TABLE IF NOT EXISTS survival_plans (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  funding_event_id   uuid NOT NULL REFERENCES funding_events(id),
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  start_date         date NOT NULL,
  end_date           date NOT NULL,
  funding_cents      bigint NOT NULL CHECK (funding_cents > 0),
  essentials_cents   bigint NOT NULL CHECK (essentials_cents >= 0),
  buffer_cents       bigint NOT NULL CHECK (buffer_cents >= 0),
  goals_cents        bigint NOT NULL CHECK (goals_cents >= 0),
  flexible_cents     bigint NOT NULL CHECK (flexible_cents >= 0),
  daily_limit_cents  bigint NOT NULL CHECK (daily_limit_cents >= 0),
  buffer_percent     integer NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  closed_at          timestamptz,
  CHECK (end_date >= start_date),
  CHECK (funding_cents = essentials_cents + buffer_cents + goals_cents + flexible_cents)
);
-- one active plan per student
CREATE UNIQUE INDEX IF NOT EXISTS survival_plans_one_active ON survival_plans (user_id) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS plan_essentials (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id       uuid NOT NULL REFERENCES survival_plans(id) ON DELETE CASCADE,
  name          text NOT NULL,
  amount_cents  bigint NOT NULL CHECK (amount_cents > 0),
  category_id   uuid REFERENCES categories(id),
  due_date      date,
  is_paid       boolean NOT NULL DEFAULT false,
  paid_at       timestamptz,
  sort_order    integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS plan_essentials_plan ON plan_essentials (plan_id, sort_order);

-- ---------------------------------------------------------------- savings goals
CREATE TABLE IF NOT EXISTS savings_goals (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          text NOT NULL,
  target_cents  bigint NOT NULL CHECK (target_cents > 0),
  deadline      date,
  created_at    timestamptz NOT NULL DEFAULT now(),
  archived_at   timestamptz            -- "deleted" goals are archived so the money saved stays on record
);
CREATE INDEX IF NOT EXISTS savings_goals_user ON savings_goals (user_id) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS goal_deposits (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id       uuid NOT NULL REFERENCES savings_goals(id) ON DELETE CASCADE,
  amount_cents  bigint NOT NULL CHECK (amount_cents > 0),
  source        text NOT NULL DEFAULT 'deposit' CHECK (source IN ('deposit', 'plan')),
  plan_id       uuid REFERENCES survival_plans(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goal_deposits_goal ON goal_deposits (goal_id);

-- ---------------------------------------------------------------- in-app alerts for students
CREATE TABLE IF NOT EXISTS student_alerts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id     uuid REFERENCES survival_plans(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('RUNWAY_SHORT', 'OVERSPEND', 'ESSENTIAL_DUE', 'SUPPORT_SUGGESTION')),
  severity    text NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  message     text NOT NULL,
  is_read     boolean NOT NULL DEFAULT false,
  day         date NOT NULL,          -- Nairobi day it was raised: at most one of each kind per plan per day
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS student_alerts_once_a_day ON student_alerts (user_id, plan_id, type, severity, day);
CREATE INDEX IF NOT EXISTS student_alerts_user ON student_alerts (user_id, created_at DESC);

-- ---------------------------------------------------------------- support directory
CREATE TABLE IF NOT EXISTS support_resources (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  type         text NOT NULL CHECK (type IN ('FINANCIAL_AID', 'FOOD_SUPPORT', 'COUNSELLING', 'EMERGENCY')),
  institution  text NOT NULL,
  contact      text,
  latitude     numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude    numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  is_active    boolean NOT NULL DEFAULT true,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS support_resources_name ON support_resources (lower(name));

-- ---------------------------------------------------------------- students may undo their own entries
-- A student removing a mistaken entry is recorded as a reversal by that student, so the
-- record and its history stay in place. The existing guard already requires who and why.
