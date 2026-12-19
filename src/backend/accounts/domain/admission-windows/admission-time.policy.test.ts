import assert from "node:assert/strict";
import test from "node:test";
import { admissionTime } from "@/backend/accounts/domain/admission-windows/admission-time.policy";

void test("accepts: normal case", () => {
  assert.deepEqual(admissionTime(73.5, 60), { startSeconds: 60, retryAfterSeconds: 47 });
});
void test("handles: boundary case", () => {
  assert.deepEqual(admissionTime(900, 900), { startSeconds: 900, retryAfterSeconds: 900 });
});
void test("rejects: zero delay before rollover", () => {
  assert.equal(admissionTime(59.999, 60).retryAfterSeconds, 1);
});

void test("rejects: invalid window cannot yield a retry delay", () => {
  assert.throws(() => admissionTime(42, 0), RangeError);
  assert.throws(() => admissionTime(Number.NaN, 60), RangeError);
});
