-- Staff tiers for the admin portal. 'admin' already exists; the old single admin role keeps working.
-- Kept in its own file: Postgres cannot use a new enum value in the transaction that adds it.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'super_admin';
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'support';
