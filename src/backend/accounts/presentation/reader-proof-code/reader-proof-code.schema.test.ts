import assert from "node:assert/strict";
import test from "node:test";
import { decodeReaderProofCode } from "@/backend/accounts/presentation/reader-proof-code/reader-proof-code.schema";

void test("accepts: normal case", () => {
  assert.deepEqual(decodeReaderProofCode("01234567"), { ok: true, value: "01234567" });
});
void test("handles: non-text input", () => {
  assert.deepEqual(decodeReaderProofCode(12345678), { ok: false, error: { code: "invalid_shape" } });
});
void test("rejects: non-ASCII digits", () => {
  assert.deepEqual(decodeReaderProofCode("１2345678"), { ok: false, error: { code: "malformed" } });
});
