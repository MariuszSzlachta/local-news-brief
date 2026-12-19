BEGIN;

CREATE TABLE accounts.installation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  installation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  schema_version integer NOT NULL CHECK (schema_version > 0)
);

INSERT INTO accounts.installation (schema_version) VALUES (3);

-- Grant SELECT on this table to the maintenance role. Only the owner may change it.

COMMIT;
