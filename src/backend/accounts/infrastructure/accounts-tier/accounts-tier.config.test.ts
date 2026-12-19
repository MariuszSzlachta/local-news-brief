import assert from "node:assert/strict";
import test from "node:test";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";

void test("accepts: recognized deployment tier", () => {
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: "local" }), { status: "ready", value: "local" });
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: "staging" }), { status: "ready", value: "staging" });
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: "production" }), { status: "ready", value: "production" });
});

void test("handles: absent tier is reported as missing", () => {
  assert.deepEqual(readAccountsTier({}), {
    status: "invalid",
    issue: { field: "ACCOUNTS_TIER", code: "missing" },
  });
});

void test("rejects: an unknown or whitespace variant is malformed", () => {
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: "" }), {
    status: "invalid",
    issue: { field: "ACCOUNTS_TIER", code: "blank" },
  });
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: "testing" }), {
    status: "invalid",
    issue: { field: "ACCOUNTS_TIER", code: "malformed" },
  });
  assert.deepEqual(readAccountsTier({ ACCOUNTS_TIER: " local " }), {
    status: "invalid",
    issue: { field: "ACCOUNTS_TIER", code: "malformed" },
  });
});
