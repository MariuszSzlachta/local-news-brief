import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountsKey } from "@/backend/accounts/infrastructure/accounts-key/accounts-key.config";

void test("accepts: canonical 32-byte input", () => {
  const encoded = Buffer.alloc(32, 7).toString("base64url");
  const keys = decodeAccountsKey({ BETTER_AUTH_SECRET: encoded, ACCOUNTS_RATE_KEY: encoded });
  const auth = keys.authSecret;
  const rate = keys.rateKey;
  assert.equal(auth.status, "ready");
  assert.equal(rate.status, "ready");
  if (auth.status !== "ready" || rate.status !== "ready") {
    return;
  }
  assert.equal(auth.value, encoded);
  assert.equal(auth.value.length, 43);
  assert.equal(rate.value.byteLength, 32);
  assert.ok(Array.from(rate.value).every((byte) => byte === 7));
  assert.deepEqual(new Set(Object.keys(auth)), new Set(["comparisonKey", "status", "value"]));
  assert.deepEqual(new Set(Object.keys(rate)), new Set(["comparisonKey", "status", "value"]));
});

void test("handles: missing and blank are separate", () => {
  const expected = [
    { status: "invalid", issue: { field: "BETTER_AUTH_SECRET", code: "missing" } },
    { status: "invalid", issue: { field: "BETTER_AUTH_SECRET", code: "blank" } },
  ];
  assert.deepEqual(decodeAccountsKey({}).authSecret, expected[0]);
  assert.deepEqual(decodeAccountsKey({ BETTER_AUTH_SECRET: "" }).authSecret, expected[1]);
});

void test("rejects: noncanonical text cannot become key material", () => {
  const encoded = Buffer.alloc(32, 7).toString("base64url");
  const alternateTrailingBits = Buffer.alloc(32).toString("base64url").slice(0, -1) + "B";
  const malformed = ["not-a-secret", `${encoded}=`, ` ${encoded}`, alternateTrailingBits];
  for (const value of malformed) {
    const result = decodeAccountsKey({ BETTER_AUTH_SECRET: value }).authSecret;
    assert.deepEqual(result, { status: "invalid", issue: { field: "BETTER_AUTH_SECRET", code: "malformed" } });
    assert.doesNotMatch(JSON.stringify(result), /not-a-secret/);
  }
  assert.deepEqual(decodeAccountsKey({ ACCOUNTS_RATE_KEY: "invalid-rate-key" }).rateKey, {
    status: "invalid",
    issue: { field: "ACCOUNTS_RATE_KEY", code: "malformed" },
  });
});
