import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountsKey } from "@/backend/accounts/infrastructure/accounts-key/accounts-key.config";
import { readAccountsOrigin } from "@/backend/accounts/infrastructure/accounts-origin/accounts-origin.config";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { readReaderIdentitySettings } from "@/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config";

const secret = Buffer.alloc(32, 1).toString("base64url");
const { authSecret } = decodeAccountsKey({ BETTER_AUTH_SECRET: secret });

void test("accepts: later tiers use secure cookies", () => {
  for (const tierName of ["staging", "production"] as const) {
    const tier = readAccountsTier({ ACCOUNTS_TIER: tierName });
    const origin = readAccountsOrigin("https://brief.example.test", tier);
    assert.deepEqual(readReaderIdentitySettings(authSecret, origin, tier), {
      status: "ready",
      settings: { appOrigin: "https://brief.example.test", authSecret: secret, useSecureCookies: true },
    });
  }
});

void test("handles: local cookies keep the current profile", () => {
  const tier = readAccountsTier({ ACCOUNTS_TIER: "local" });
  const origin = readAccountsOrigin("http://localhost:3000", tier);
  assert.deepEqual(readReaderIdentitySettings(authSecret, origin, tier), {
    status: "ready",
    settings: { appOrigin: "http://localhost:3000", authSecret: secret, useSecureCookies: false },
  });
});

void test("rejects: invalid secret returns only a field diagnostic", () => {
  const tier = readAccountsTier({ ACCOUNTS_TIER: "production" });
  const invalid = decodeAccountsKey({ BETTER_AUTH_SECRET: "auth-private-do-not-report" });
  const origin = readAccountsOrigin("https://brief.example.test", tier);
  assert.deepEqual(readReaderIdentitySettings(invalid.authSecret, origin, tier), {
    status: "invalid",
    issues: [{ field: "BETTER_AUTH_SECRET", code: "malformed" }],
  });
  const malformedOrigin = readAccountsOrigin("private malformed origin", tier);
  assert.deepEqual(readReaderIdentitySettings(invalid.authSecret, malformedOrigin, tier), {
    status: "invalid",
    issues: [
      { field: "ACCOUNTS_APP_ORIGIN", code: "malformed" },
      { field: "BETTER_AUTH_SECRET", code: "malformed" },
    ],
  });
});
