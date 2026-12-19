import assert from "node:assert/strict";
import test from "node:test";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";

void test("accepts: normal case", () => {
  assert.deepEqual(readTrustedSource("198.51.100.27", "any-ip"), {
    status: "accepted", trustedSource: "198.51.100.27",
  });
});

void test("handles: boundary case", () => {
  assert.deepEqual(readTrustedSource(" 127.0.0.1 ", "loopback-only"), { status: "accepted", trustedSource: "127.0.0.1" });
  assert.deepEqual(readTrustedSource("::1", "loopback-only"), { status: "accepted", trustedSource: "::1" });
  assert.deepEqual(readTrustedSource("198.51.100.27", "loopback-only"), { status: "rejected" });
  assert.deepEqual(readTrustedSource("2001:db8::8", "any-ip"), { status: "accepted", trustedSource: "2001:db8::8" });
});

void test("rejects: invalid case", () => {
  for (const header of [null, "", "127.0.0.1, 198.51.100.27", "not-an-ip"]) {
    assert.deepEqual(readTrustedSource(header, "any-ip"), { status: "rejected" });
  }
});
