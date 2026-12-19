import assert from "node:assert/strict";
import test from "node:test";
import { formTransport } from "@/backend/accounts/presentation/bounded-form/form-transport.policy";

const media = "application/x-www-form-urlencoded";

void test("accepts: native form without a declared size", () => {
  assert.equal(formTransport.rejection(new Headers({ "content-type": media })), undefined);
});
void test("handles: exact limit and normalized charset", () => {
  const headers = new Headers({ "content-type": media + "; Charset=UTF-8", "content-length": "8192" });
  assert.equal(formTransport.rejection(headers), undefined);
  headers.set("content-length", "8193");
  assert.equal(formTransport.rejection(headers), "too-large");
});
void test("rejects: unsupported coding before malformed length", () => {
  const headers = new Headers({ "content-type": media, "content-length": "1e2", "content-encoding": "gzip" });
  assert.equal(formTransport.rejection(headers), "unsupported-media-type");
  headers.delete("content-encoding");
  assert.equal(formTransport.rejection(headers), "malformed");
});
