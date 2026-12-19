import assert from "node:assert/strict";
import test from "node:test";
import type { ReaderRequestOptions } from "@/backend/accounts/presentation/reader-request/reader-request-options.contract";
import { readReaderRequest } from "@/backend/accounts/presentation/reader-request/reader-request.middleware";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";

const settings: ReaderRequestOptions = {
  readSettings: (): ReturnType<ReaderRequestOptions["readSettings"]> => ({
    appOrigin: "https://example.test",
    publicRegistration: true,
    resolveTrustedSource: (headers: Headers) => readTrustedSource(headers.get("x-client"), "any-ip"),
  }),
};

const request = (origin: string, source?: string): Request => new Request("https://example.test/api/accounts/register", {
  method: "POST",
  headers: { origin, ...(source ? { "x-client": source } : {}) },
  body: new URLSearchParams({ email: "Reader@example.test" }),
});

void test("accepts: normal case", async () => {
  const input = await readReaderRequest(settings, request("https://example.test", "192.0.2.1"), "register");
  assert.deepEqual(input, {
    status: "accepted", command: { operation: "register", email: "reader@example.test" },
    trustedSource: "192.0.2.1", publicRegistration: true,
  });
});

void test("handles: missing source before consuming the form", async () => {
  const input = request("https://example.test");
  assert.deepEqual(await readReaderRequest(settings, input, "register"), {
    status: "rejected", intent: { kind: "empty", status: 403 },
  });
  assert.equal(input.bodyUsed, false);
});

void test("rejects: a different origin before decoding", async () => {
  const input = request("https://other.example", "192.0.2.1");
  assert.deepEqual(await readReaderRequest(settings, input, "register"), {
    status: "rejected", intent: { kind: "empty", status: 403 },
  });
  assert.equal(input.bodyUsed, false);
});
