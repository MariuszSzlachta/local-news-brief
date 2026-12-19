import assert from "node:assert/strict";
import test from "node:test";
import { accountInput } from "@/shared/core/forms/account-input/account-input.schema";

void test("accepts: normal case", () => {
  assert.equal(accountInput.email.parse(" Reader@Example.test "), "reader@example.test");
});
void test("handles: maximum password length", () => {
  assert.equal(accountInput.password.safeParse("x".repeat(128)).success, true);
  assert.equal(accountInput.password.safeParse("x".repeat(129)).success, false);
});
void test("rejects: non-ASCII before folding and trailing code characters", () => {
  assert.equal(accountInput.email.safeParse("K@example.test").success, false);
  assert.equal(accountInput.code.safeParse("12345678 ").success, false);
});
