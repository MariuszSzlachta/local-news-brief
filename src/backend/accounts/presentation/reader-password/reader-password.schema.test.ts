import assert from "node:assert/strict";
import test from "node:test";
import { decodeReaderPassword } from "@/backend/accounts/presentation/reader-password/reader-password.schema";

void test("accepts: normal case", () => {
  const value = "  fifteen characters  ";
  assert.deepEqual(decodeReaderPassword(value), { ok: true, value });
});
void test("handles: surrogate pairs count as two code units", () => {
  assert.equal(decodeReaderPassword("1234567890123🌟").ok, true);
});
void test("rejects: control characters without trimming them", () => {
  assert.deepEqual(decodeReaderPassword("123456789012345\n"), { ok: false, error: { code: "malformed" } });
});
