import assert from "node:assert/strict";
import test from "node:test";
import { rootCertificates } from "node:tls";
import { readReaderSettings } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";

const trustedCa = rootCertificates[0];
assert.ok(trustedCa);
const authSecret = Buffer.alloc(32, 1).toString("base64url");
const rateKey = Buffer.alloc(32, 2).toString("base64url");
type ReaderEnvironment = NonNullable<Parameters<typeof readReaderSettings>[0]>;

const input = (overrides: ReaderEnvironment = {}): ReaderEnvironment => ({
  ACCOUNTS_TIER: "local",
  ACCOUNTS_APP_ORIGIN: "http://localhost:3000",
  ACCOUNTS_PUBLIC_REGISTRATION: "true",
  ACCOUNTS_DATABASE_URL: "postgresql://reader:reader@127.0.0.1:5432/brief",
  ACCOUNTS_DATABASE_CA: "",
  BETTER_AUTH_SECRET: authSecret,
  ACCOUNTS_RATE_KEY: rateKey,
  ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X-Verified-Client-IP",
  ACCOUNTS_SMTP_HOST: "127.0.0.1",
  ACCOUNTS_SMTP_PORT: "1025",
  ACCOUNTS_SMTP_USER: "",
  ACCOUNTS_SMTP_SECRET: "",
  ACCOUNTS_SMTP_SENDER: "brief@example.test",
  ACCOUNTS_DAILY_MAIL_CAP: "50",
  ...overrides,
});

void test("accepts: healthy local settings expose minimal available projections", () => {
  const result = readReaderSettings(input());
  assert.deepEqual(Object.keys(result).toSorted(), [
    "admission", "commandIngress", "database", "delivery", "enrollment", "identity", "issues", "registration",
  ]);
  assert.equal(result.enrollment, "open");
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.identity, { appOrigin: "http://localhost:3000", authSecret, useSecureCookies: false });
  assert.equal(result.database.status, "valid");
  assert.equal(result.database.settings.target.roleName, "reader");
  assert.equal(result.database.settings.ssl, false);
  assert.deepEqual(result.commandIngress, {
    tier: "local",
    appOrigin: "http://localhost:3000",
    publicRegistration: true,
    trustedClientIpHeader: "X-Verified-Client-IP",
  });
  assert.ok(result.admission);
  assert.deepEqual([...result.admission.rateKey], Array(32).fill(2));
  assert.equal(result.admission.dailyMailCap, 50);
  assert.equal(result.registration, "requested");
  assert.equal(result.delivery.status, "valid");
  assert.equal(result.delivery.settings.tlsMode, "opportunistic");
});

void test("handles: SMTP misconfiguration does not remove identity or database settings", () => {
  const missingSender = { ACCOUNTS_SMTP_SENDER: undefined };
  const withoutSmtp = readReaderSettings(input(missingSender));
  assert.equal(withoutSmtp.enrollment, "unavailable");
  assert.equal(withoutSmtp.database.status, "valid");
  assert.ok(withoutSmtp.identity);
  assert.deepEqual(withoutSmtp.delivery, {
    status: "invalid", issues: [{ field: "ACCOUNTS_SMTP_SENDER", code: "missing" }],
  });
  const closed = readReaderSettings(input({ ...missingSender, ACCOUNTS_PUBLIC_REGISTRATION: "false" }));
  assert.equal(closed.enrollment, "closed");
  assert.equal(closed.registration, "closed");
  assert.ok(closed.admission);
  assert.equal(closed.commandIngress?.publicRegistration, false);

  const malformedCap = readReaderSettings(input({ ACCOUNTS_DAILY_MAIL_CAP: "1e3" }));
  assert.equal(malformedCap.enrollment, "unavailable");
  assert.deepEqual(malformedCap.issues, [{ field: "ACCOUNTS_DAILY_MAIL_CAP", code: "malformed" }]);
  assert.ok(malformedCap.identity && malformedCap.commandIngress);
  assert.equal(malformedCap.admission, undefined);

  const malformedHeader = readReaderSettings(input({ ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "Bad Header" }));
  assert.deepEqual(malformedHeader.issues, [{ field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER", code: "malformed" }]);
  assert.equal(malformedHeader.commandIngress, undefined);
  assert.equal(malformedHeader.registration, "requested");
  assert.equal(malformedHeader.admission?.dailyMailCap, 50);
  assert.equal(malformedHeader.admission?.rateKey.byteLength, 32);
  assert.equal(malformedHeader.enrollment, "unavailable");
  const closedWithoutHeader = readReaderSettings(input({
    ACCOUNTS_PUBLIC_REGISTRATION: "false", ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "Bad Header",
  }));
  assert.equal(closedWithoutHeader.enrollment, "closed");
  assert.ok(closedWithoutHeader.admission);

  const malformedRegistration = readReaderSettings(input({ ACCOUNTS_PUBLIC_REGISTRATION: "TRUE" }));
  assert.equal(malformedRegistration.registration, "unavailable");
  assert.equal(malformedRegistration.commandIngress, undefined);
  assert.equal(malformedRegistration.admission?.dailyMailCap, 50);

  const deployed = readReaderSettings(input({
    ACCOUNTS_TIER: "staging",
    ACCOUNTS_APP_ORIGIN: "https://brief.example.test",
    ACCOUNTS_DATABASE_URL: "postgresql://reader:reader@db.example.test:5432/brief",
    ACCOUNTS_DATABASE_CA: trustedCa,
    ACCOUNTS_SMTP_HOST: "smtp.example.test",
    ACCOUNTS_SMTP_PORT: "587",
  }));
  assert.equal(deployed.enrollment, "closed");
  assert.deepEqual(deployed.issues, []);
  assert.equal(deployed.identity?.useSecureCookies, true);
  assert.equal(deployed.database.status, "valid");
  assert.deepEqual(deployed.database.settings.ssl, { ca: trustedCa.trim(), rejectUnauthorized: true });
  assert.equal(deployed.delivery.status, "valid");
  assert.equal(deployed.delivery.settings.tlsMode, "starttls-required");
});

void test("rejects: unrelated invalid fields and equal-key errors remain observable", () => {
  const invalid = readReaderSettings(input({
    ACCOUNTS_TIER: "oops",
    ACCOUNTS_APP_ORIGIN: "private-invalid-origin",
    ACCOUNTS_RATE_KEY: authSecret,
    ACCOUNTS_DATABASE_URL: "private-invalid-database-url",
    ACCOUNTS_DAILY_MAIL_CAP: "1e3",
    ACCOUNTS_SMTP_SENDER: "private-invalid-sender",
  }));
  assert.deepEqual(invalid.issues, [
    { field: "ACCOUNTS_TIER", code: "malformed" },
    { field: "ACCOUNTS_APP_ORIGIN", code: "malformed" },
    { field: "ACCOUNTS_RATE_KEY", code: "matches-auth-secret" },
    { field: "ACCOUNTS_DAILY_MAIL_CAP", code: "malformed" },
    { field: "ACCOUNTS_DATABASE_URL", code: "malformed" },
    { field: "ACCOUNTS_SMTP_SENDER", code: "malformed" },
  ]);
  assert.equal(invalid.enrollment, "unavailable");
  assert.equal(invalid.identity, undefined);
  assert.equal(invalid.admission, undefined);
  assert.doesNotMatch(JSON.stringify(invalid), /private-invalid/);

  const sharedInvalidInput = readReaderSettings(input({
    BETTER_AUTH_SECRET: "invalid-opaque-input",
    ACCOUNTS_RATE_KEY: "invalid-opaque-input",
  }));
  assert.deepEqual(sharedInvalidInput.issues, [
    { field: "BETTER_AUTH_SECRET", code: "malformed" },
    { field: "ACCOUNTS_RATE_KEY", code: "malformed" },
  ]);
  assert.equal(sharedInvalidInput.enrollment, "unavailable");
  assert.doesNotMatch(JSON.stringify(sharedInvalidInput.issues), /invalid-opaque-input/);

  for (const query of ["host=remote.example.test", "port=5433", "options=-c%20search_path%3Dpublic", "sslmode=disable", "query_timeout=0", "statement_timeout=0"]) {
    const result = readReaderSettings(input({
      ACCOUNTS_DATABASE_URL: `postgresql://reader:reader@127.0.0.1:5432/brief?${query}`,
    }));
    assert.deepEqual(result.database, {
      status: "invalid", issues: [{ field: "ACCOUNTS_DATABASE_URL", code: "malformed" }],
    });
  }
  assert.deepEqual(readReaderSettings(input({ ACCOUNTS_APP_ORIGIN: "http://localhost:3000/" })).issues, [
    { field: "ACCOUNTS_APP_ORIGIN", code: "not-canonical" },
  ]);
  assert.deepEqual(readReaderSettings(input({ ACCOUNTS_TIER: "local " })).issues, [
    { field: "ACCOUNTS_TIER", code: "malformed" },
  ]);
  assert.deepEqual(readReaderSettings(input({ ACCOUNTS_SMTP_HOST: "smtp.example.test" })).issues, [
    { field: "ACCOUNTS_SMTP_HOST", code: "loopback-required" },
  ]);
});
