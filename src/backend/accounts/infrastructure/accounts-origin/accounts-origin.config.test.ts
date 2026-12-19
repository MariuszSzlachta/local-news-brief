import assert from "node:assert/strict";
import test from "node:test";
import { readAccountsOrigin } from "@/backend/accounts/infrastructure/accounts-origin/accounts-origin.config";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";

const local = readAccountsTier({ ACCOUNTS_TIER: "local" });
const staging = readAccountsTier({ ACCOUNTS_TIER: "staging" });
const invalidTier = readAccountsTier({ ACCOUNTS_TIER: "local " });

void test("handles: canonical HTTPS is valid on every known tier", () => {
  for (const tier of [local, staging, readAccountsTier({ ACCOUNTS_TIER: "production" })]) {
    assert.deepEqual(readAccountsOrigin("https://brief.example.test", tier), {
      status: "ready",
      value: "https://brief.example.test",
    });
  }
});

void test("accepts: a canonical local origin", () => {
  for (const origin of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
    assert.deepEqual(readAccountsOrigin(origin, local), { status: "ready", value: origin });
  }
});

void test("rejects: independent syntax and dependent transport defects", () => {
  assert.deepEqual(readAccountsOrigin("http://localhost:3000", invalidTier), { status: "unavailable" });
  assert.deepEqual(readAccountsOrigin("https://brief.example.test", invalidTier), {
    status: "ready",
    value: "https://brief.example.test",
  });
  assert.deepEqual(readAccountsOrigin("http://localhost:3000", staging), {
    status: "invalid",
    issue: { field: "ACCOUNTS_APP_ORIGIN", code: "http-requires-local" },
  });
  for (const origin of [
    "http://brief.example.test",
    "https://brief.example.test/briefs",
    "https://brief.example.test/?preview=1",
    "https://user:pass@brief.example.test",
    "https://brief.example.test#fragment",
    "https://brief.example.test/",
  ]) {
    assert.equal(readAccountsOrigin(origin, local).status, "invalid");
  }
  assert.deepEqual(readAccountsOrigin("https://[", local), {
    status: "invalid",
    issue: { field: "ACCOUNTS_APP_ORIGIN", code: "malformed" },
  });
});
