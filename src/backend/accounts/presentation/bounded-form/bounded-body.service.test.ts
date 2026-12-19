import assert from "node:assert/strict";
import test from "node:test";
import { readBoundedBody } from "@/backend/accounts/presentation/bounded-form/bounded-body.service";

const request = (body: string): Request => new Request("https://example.test", { method: "POST", body });

void test("accepts: returns only the bytes read", async () => {
  assert.deepEqual(await readBoundedBody(request("a")), { status: "complete", bytes: Uint8Array.of(97) });
});
void test("handles: a multi-byte character exactly at the limit", async () => {
  const input = request("ą".repeat(4096));
  assert.deepEqual(await readBoundedBody(input), {
    status: "complete", bytes: new TextEncoder().encode("ą".repeat(4096)),
  });
  assert.equal(input.body?.locked, false);
});
void test("rejects: excess bytes and releases the reader", async () => {
  const input = request("ą".repeat(4096) + "a");
  assert.deepEqual(await readBoundedBody(input), { status: "too-large" });
  assert.equal(input.body?.locked, false);
});
