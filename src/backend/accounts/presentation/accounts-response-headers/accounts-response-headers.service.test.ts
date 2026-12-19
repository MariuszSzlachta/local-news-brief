import assert from "node:assert/strict";
import test from "node:test";
import { buildAccountsResponseHeaders } from "@/backend/accounts/presentation/accounts-response-headers/accounts-response-headers.service";

void test("accepts: normal case", () => {
  assert.deepEqual(buildAccountsResponseHeaders({ allow: "POST" }), {
    allow: "POST", "cache-control": "private, no-store", "referrer-policy": "no-referrer",
  });
});
void test("handles: default response", () => {
  assert.deepEqual(buildAccountsResponseHeaders(), { "cache-control": "private, no-store", "referrer-policy": "no-referrer" });
});
void test("rejects: override of mandatory cache policy", () => {
  const fields = { location: "/account", "cache-control": "public" };
  assert.equal(new Headers(buildAccountsResponseHeaders(fields)).get("cache-control"), "private, no-store");
});
