import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createReaderRuntimeOwner } from "@/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition";

type LifetimeEvent = "core-close" | "delivery-close" | "partial-close";

await test("accepts: concurrent requests acquire at most one of each resource", async () => {
  const gate = Promise.withResolvers<void>();
  const record = mock.fn((_event: LifetimeEvent) => {});
  const acquireCore = mock.fn(async (resources: AsyncDisposableStack) => {
    resources.defer(() => record("core-close"));
    await gate.promise;
    return "core";
  });
  const acquireDelivery = mock.fn(async (resources: AsyncDisposableStack) => {
    resources.defer(() => record("delivery-close"));
    await gate.promise;
    return "delivery";
  });
  const runtime = createReaderRuntimeOwner({ acquireCore, acquireDelivery });
  const core = Promise.all(Array.from({ length: 32 }, () => runtime.core()));
  gate.resolve();
  assert.ok((await core).every((result) => result.status === "ready" && result.value === "core"));
  assert.equal(acquireDelivery.mock.callCount(), 0, "core acquisition never requests delivery");
  const delivery = Promise.all(Array.from({ length: 32 }, () => runtime.delivery()));
  assert.ok((await delivery).every((result) => result.status === "ready" && result.value === "delivery"));
  assert.equal(acquireCore.mock.callCount(), 1);
  assert.equal(acquireDelivery.mock.callCount(), 1);
  assert.deepEqual(await runtime.close(), { status: "closed" });
  assert.deepEqual(record.mock.calls.map((call) => call.arguments[0]), ["delivery-close", "core-close"]);
});

await test("handles: closing is idempotent and safe before first use", async () => {
  const unusedCore = mock.fn(() => "never used");
  const unused = createReaderRuntimeOwner({ acquireCore: unusedCore, acquireDelivery: unusedCore });
  assert.deepEqual(await unused.close(), { status: "closed" });
  assert.deepEqual(await unused.core(), { status: "unavailable" });
  assert.equal(unusedCore.mock.callCount(), 0);

  const queued = createReaderRuntimeOwner({ acquireCore: unusedCore, acquireDelivery: unusedCore });
  const queuedRequest = queued.core();
  const closeQueued = queued.close();
  assert.deepEqual(await queuedRequest, { status: "unavailable" });
  assert.deepEqual(await closeQueued, { status: "closed" });
  assert.equal(unusedCore.mock.callCount(), 0);

  const coreStarted = Promise.withResolvers<void>();
  const running = Promise.withResolvers<void>();
  const record = mock.fn((_event: LifetimeEvent) => {});
  const owner = createReaderRuntimeOwner({
    acquireCore: async (resources) => {
      resources.defer(() => record("core-close"));
      coreStarted.resolve();
      await running.promise;
      return "core";
    },
    acquireDelivery: (resources) => {
      resources.defer(() => {
        record("delivery-close");
        throw new Error("private synthetic transport failure");
      });
      return "delivery";
    },
  });
  await owner.delivery();
  const pendingRequest = owner.core();
  await coreStarted.promise;
  const closing = owner.close();
  assert.equal(owner.close(), closing);
  assert.deepEqual(await owner.core(), { status: "unavailable" });
  running.resolve();
  assert.deepEqual(await pendingRequest, { status: "unavailable" });
  assert.deepEqual(await closing, { status: "failed" });
  assert.deepEqual(record.mock.calls.map((call) => call.arguments[0]), ["delivery-close", "core-close"]);
  assert.deepEqual(await owner.delivery(), { status: "unavailable" });
});

await test("rejects: late construction failure unwinds before retry", async () => {
  const cleanup = Promise.withResolvers<void>();
  const record = mock.fn((_event: LifetimeEvent) => {});
  const acquireDelivery = mock.fn((resources: AsyncDisposableStack) => {
    resources.defer(async () => {
      await cleanup.promise;
      record("partial-close");
    });
    throw new Error("private synthetic construction failure");
  });
  const runtime = createReaderRuntimeOwner({ acquireCore: () => "core", acquireDelivery });
  const first = runtime.delivery();
  const competing = runtime.delivery();
  assert.deepEqual(await runtime.core(), { status: "ready", value: "core" });
  assert.equal(acquireDelivery.mock.callCount(), 1);
  assert.equal(record.mock.callCount(), 0);
  cleanup.resolve();
  assert.deepEqual(await Promise.all([first, competing]), [
    { status: "unavailable" }, { status: "unavailable" },
  ]);
  assert.equal(record.mock.callCount(), 1);
  assert.deepEqual(await runtime.delivery(), { status: "unavailable" });
  assert.equal(acquireDelivery.mock.callCount(), 2);

  const uncertain = mock.fn((resources: AsyncDisposableStack) => {
    resources.defer(() => { throw new Error("private synthetic cleanup failure"); });
    throw new Error("private synthetic setup failure");
  });
  const guarded = createReaderRuntimeOwner({ acquireCore: () => "core", acquireDelivery: uncertain });
  assert.deepEqual(await guarded.delivery(), { status: "unavailable" });
  assert.deepEqual(await guarded.delivery(), { status: "unavailable" });
  assert.equal(uncertain.mock.callCount(), 1);
  assert.deepEqual(await guarded.close(), { status: "failed" });
});
