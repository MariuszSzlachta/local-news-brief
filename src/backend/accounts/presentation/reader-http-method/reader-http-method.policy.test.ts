import assert from "node:assert/strict";
import test from "node:test";
import { readerHttpMethods } from "@/backend/accounts/presentation/reader-http-method/reader-http-method.policy";

const requestWithMethod = (method: string | number | null): Readonly<{ method: string | number | null }> => ({ method });

void test("accepts: normal case", () => {
  for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
    assert.deepEqual(readerHttpMethods.parse(requestWithMethod(method)), { status: "accepted", method });
  }
  assert.equal(readerHttpMethods.post, "POST");
});

void test("handles: boundary case", () => {
  assert.deepEqual(readerHttpMethods.parse({ method: "POST" }), { status: "accepted", method: "POST" });
});

void test("rejects: invalid case", () => {
  for (const method of ["get", "post", "TRACE", "", null, 1]) {
    assert.deepEqual(readerHttpMethods.parse(requestWithMethod(method)), { status: "rejected" });
  }
});
