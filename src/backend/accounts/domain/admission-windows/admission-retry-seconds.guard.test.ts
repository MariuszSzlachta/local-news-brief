import assert from "node:assert/strict";
import test from "node:test";
import { isAdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.guard";

void test("accepts: whole seconds", () => { assert.equal(isAdmissionRetrySeconds(60), true); });
void test("handles: minimum retry", () => { assert.equal(isAdmissionRetrySeconds(1), true); });
void test("rejects: zero, fractional and unsafe delays", () => {
  assert.equal(isAdmissionRetrySeconds(0), false);
  assert.equal(isAdmissionRetrySeconds(1.5), false);
  assert.equal(isAdmissionRetrySeconds(Number.MAX_SAFE_INTEGER + 1), false);
});
