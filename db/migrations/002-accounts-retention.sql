BEGIN;

CREATE TABLE accounts.pending_retention_cursor (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  cutoff timestamptz,
  upper_at timestamptz,
  upper_id uuid,
  after_at timestamptz,
  after_id uuid,
  CHECK ((cutoff IS NULL AND upper_at IS NULL AND upper_id IS NULL AND after_at IS NULL AND after_id IS NULL)
    OR (cutoff IS NOT NULL AND upper_at IS NOT NULL AND upper_id IS NOT NULL
      AND ((after_at IS NULL AND after_id IS NULL) OR (after_at IS NOT NULL AND after_id IS NOT NULL))
      AND upper_at < cutoff
      AND (after_at IS NULL OR (after_at, after_id) <= (upper_at, upper_id))))
);

INSERT INTO accounts.pending_retention_cursor DEFAULT VALUES;

-- Grant the configured maintenance role SELECT and UPDATE on this table.
-- The web role does not use this table.

COMMIT;
