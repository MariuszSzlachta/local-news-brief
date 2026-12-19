import assert from "node:assert/strict";
import test from "node:test";
import { readerFields } from "@/backend/accounts/presentation/form-fields/reader-fields.schema";

void test("accepts: preserves leading zeroes", () => {
  assert.equal(readerFields.code.parse("00123456"), "00123456");
});
void test("handles: counts UTF-16 units without trimming", () => {
  const password = " " + "🌟".repeat(7);
  assert.equal(readerFields.password.parse(password), password);
});
void test("rejects: non-text and invalid fields", () => {
  assert.equal(readerFields.code.safeParse(12345678).success, false);
  assert.equal(readerFields.password.safeParse("🌟".repeat(7)).success, false);
});
