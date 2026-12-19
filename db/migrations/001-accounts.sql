BEGIN;

CREATE SCHEMA accounts;

CREATE TABLE accounts."user" (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX accounts_pending_activity_idx ON accounts."user" ("updatedAt", id)
  WHERE NOT "emailVerified";

CREATE TABLE accounts.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "expiresAt" timestamptz NOT NULL,
  token text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid NOT NULL REFERENCES accounts."user" (id) ON DELETE CASCADE
);
CREATE INDEX session_userId_idx ON accounts.session ("userId");
CREATE INDEX accounts_session_expiry_idx ON accounts.session ("expiresAt", id);

CREATE TABLE accounts.account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES accounts."user" (id) ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX account_userId_idx ON accounts.account ("userId");

CREATE TABLE accounts.verification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL UNIQUE,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX accounts_verification_expiry_idx ON accounts.verification ("expiresAt", id);

CREATE TABLE accounts.admission_bucket (
  scope text NOT NULL,
  pseudonymous_key bytea NOT NULL CHECK (octet_length(pseudonymous_key) = 32),
  bucket_start timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > bucket_start),
  count integer NOT NULL CHECK (count BETWEEN 1 AND 1000000),
  PRIMARY KEY (scope, pseudonymous_key, bucket_start)
);
CREATE INDEX accounts_admission_expiry_idx ON accounts.admission_bucket (expires_at);

CREATE TABLE accounts.mailbox_operation (
  mailbox_key bytea PRIMARY KEY CHECK (octet_length(mailbox_key) = 32),
  operation_id uuid NOT NULL UNIQUE,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

COMMIT;
