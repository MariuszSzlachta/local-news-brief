import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { readBoundedForm } from "@/backend/accounts/presentation/bounded-form/bounded-form.middleware";

const endpoint = "http://accounts.example.test/api/accounts/register";
type BodyChunk = Uint8Array<ArrayBuffer>;
const defaultHeaders = {
  "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  "Content-Encoding": "identity",
};

const formRequest = (body: BodyInit, overrides: HeadersInit = {}): Request => {
  const headers = new Headers(defaultHeaders);
  new Headers(overrides).forEach((value, name) => headers.set(name, value));
  return new Request(endpoint, { method: "POST", headers, body });
};

const streamedFormRequest = (
  source: UnderlyingSource<BodyChunk>,
  signal?: AbortSignal,
): Request => {
  const options: RequestInit & { readonly duplex: "half" } = {
    method: "POST",
    headers: defaultHeaders,
    body: new ReadableStream<BodyChunk>(source),
    duplex: "half",
    ...(signal === undefined ? {} : { signal }),
  };
  return new Request(endpoint, options);
};

const byteChunks = (bytes: BodyChunk): BodyChunk[] =>
  Array.from({ length: bytes.byteLength }, (_, index) => bytes.subarray(index, index + 1));

const enqueueChunks = (chunks: readonly BodyChunk[]): UnderlyingSource<BodyChunk> => ({
  start(controller) {
    chunks.forEach((chunk) => controller.enqueue(chunk));
    controller.close();
  },
});

void test("accepts: exact byte limit across independent chunk boundaries", async () => {
  const exactBody = `${"a".repeat(8190)}é`;
  const exactBytes = new TextEncoder().encode(exactBody);
  const oneChunkRequest = streamedFormRequest(enqueueChunks([exactBytes]));
  const singleByteRequest = streamedFormRequest(enqueueChunks(byteChunks(exactBytes)));
  const splitUtf8Request = streamedFormRequest(
    enqueueChunks([exactBytes.subarray(0, 8191), exactBytes.subarray(8191)]),
  );
  const plainRequest = formRequest("email=reader%40example.test&source=Krak%C3%B3w", {
    "Content-Length": "46",
  });

  assert.deepEqual(await readBoundedForm(plainRequest), {
    status: "accepted",
    body: "email=reader%40example.test&source=Krak%C3%B3w",
    bytes: 46,
  });
  assert.deepEqual(await readBoundedForm(oneChunkRequest), {
    status: "accepted",
    body: exactBody,
    bytes: 8192,
  });
  assert.deepEqual(await readBoundedForm(singleByteRequest), {
    status: "accepted",
    body: exactBody,
    bytes: 8192,
  });
  assert.deepEqual(await readBoundedForm(splitUtf8Request), {
    status: "accepted",
    body: exactBody,
    bytes: 8192,
  });
  assert.equal(plainRequest.body?.locked, false);
  assert.equal(oneChunkRequest.body?.locked, false);
  assert.equal(singleByteRequest.body?.locked, false);
  assert.equal(splitUtf8Request.body?.locked, false);
});

void test("handles: aborted and failed reads release the reader", async () => {
  const abortController = new AbortController();
  const abortCancellation = new AbortController();
  const abortedRequest = streamedFormRequest(
    {
      start(controller) {
        controller.enqueue(new Uint8Array([0x61]));
      },
      pull() {
        return new Promise<void>(() => undefined);
      },
      cancel() {
        abortCancellation.abort();
        return new Promise<void>(() => undefined);
      },
    },
    abortController.signal,
  );
  const abortStarted = Date.now();
  const abortPromise = readBoundedForm(abortedRequest);
  setTimeout(() => abortController.abort(), 10);
  const abortedOutcome = await abortPromise;

  const failedCancellation = new AbortController();
  const failedRequest = streamedFormRequest({
    start(controller) {
      controller.error(new Error("producer failure"));
    },
    cancel() {
      failedCancellation.abort();
    },
  });
  const failedOutcome = await readBoundedForm(failedRequest);

  assert.deepEqual(abortedOutcome, { status: "malformed" });
  assert.ok(Date.now() - abortStarted < 500);
  assert.equal(abortCancellation.signal.aborted, true);
  assert.equal(abortedRequest.body?.locked, false);
  assert.deepEqual(failedOutcome, { status: "malformed" });
  assert.equal(failedCancellation.signal.aborted, false);
  assert.equal(failedRequest.body?.locked, false);
});

class MisreportedByteView extends Uint8Array<ArrayBuffer> {
  override get byteLength(): number { return 1; }
}

const assertNativeByteLength = async (): Promise<void> => {
  const valid = streamedFormRequest({
    start(controller) {
      controller.enqueue(new MisreportedByteView(Uint8Array.from([0x61, 0x62]).buffer));
      controller.close();
    },
  });
  assert.deepEqual(await readBoundedForm(valid), { status: "accepted", body: "ab", bytes: 2 });
  assert.equal(valid.body?.locked, false);

  const cancellation = new AbortController();
  const oversized = streamedFormRequest({
    start(controller) {
      controller.enqueue(new MisreportedByteView(new ArrayBuffer(8193)));
    },
    cancel() {
      cancellation.abort();
    },
  });
  assert.deepEqual(await readBoundedForm(oversized), { status: "too-large" });
  assert.equal(cancellation.signal.aborted, true);
  assert.equal(oversized.body?.locked, false);
};

const assertSharedChunkCancels = async (): Promise<void> => {
  const cancellation = new AbortController();
  const body = new ReadableStream<Uint8Array<SharedArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(new SharedArrayBuffer(1)));
    },
    cancel() {
      cancellation.abort();
    },
  });
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    duplex: "half",
  } as const;
  const request = new Request("http://fixture.test/api/accounts/register", init);
  assert.deepEqual(await readBoundedForm(request), { status: "malformed" });
  assert.equal(cancellation.signal.aborted, true);
  assert.equal(request.body?.locked, false);
};

const assertNonByteStreamCancels = async (): Promise<void> => {
  const cancellation = new AbortController();
  const body = new ReadableStream<string>({
    start(controller) {
      controller.enqueue("not a byte chunk");
    },
    cancel() {
      cancellation.abort();
    },
  });
  const init = {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    duplex: "half",
  } as const;
  const request = new Request("http://fixture.test/api/accounts/register", init);
  assert.deepEqual(await readBoundedForm(request), { status: "malformed" });
  assert.equal(cancellation.signal.aborted, true);
  assert.equal(request.body?.locked, false);
};

const assertElapsedDeadlineCancels = async (): Promise<void> => {
  const elapsedWhileReading = new AbortController();
  const elapsedCancellation = new AbortController();
  const now = mock.method(performance, "now", () => elapsedWhileReading.signal.aborted ? 2_500 : 0);
  try {
    const elapsedRequest = streamedFormRequest({
      pull(controller) {
        elapsedWhileReading.abort();
        controller.enqueue(new Uint8Array([0x61]));
      },
      cancel() {
        elapsedCancellation.abort();
      },
    });
    assert.deepEqual(await readBoundedForm(elapsedRequest), { status: "malformed" });
    assert.equal(elapsedCancellation.signal.aborted, true, "an elapsed deadline cancels even before the timer callback");
    assert.equal(elapsedRequest.body?.locked, false);
  } finally {
    now.mock.restore();
  }

};

void test("rejects: excess bytes, empty chunks and malformed UTF-8 within fixed budgets", async () => {
  const oversizedCancellation = new AbortController();
  const oversizedRequest = streamedFormRequest({
    start(controller) {
      controller.enqueue(new Uint8Array(8193));
    },
    cancel() {
      oversizedCancellation.abort();
    },
  });
  const splitOversizedCancellation = new AbortController();
  const splitOversizedRequest = streamedFormRequest({
    start(controller) {
      controller.enqueue(new Uint8Array(8192));
      controller.enqueue(new Uint8Array([0x61]));
    },
    cancel() {
      splitOversizedCancellation.abort();
    },
  });
  const emptyChunkCancellation = new AbortController();
  const emptyChunkRequest = streamedFormRequest({
    start(controller) {
      Array.from({ length: 33 }, () => new Uint8Array(0)).forEach((chunk) => controller.enqueue(chunk));
    },
    cancel() {
      emptyChunkCancellation.abort();
    },
  });
  const allowedEmptyChunkRequest = streamedFormRequest({
    start(controller) {
      Array.from({ length: 32 }, () => new Uint8Array(0)).forEach((chunk) => controller.enqueue(chunk));
      controller.enqueue(new Uint8Array([0x61]));
      controller.close();
    },
  });
  const invalidUtf8Request = formRequest(new Uint8Array([0xc3, 0x28]));
  const unsupportedMediaTypeRequest = formRequest("email=reader", { "Content-Type": "application/json" });
  const unsupportedEncodingRequest = formRequest("email=reader", { "Content-Encoding": "gzip" });
  const nondecimalLengthRequest = formRequest("email=reader", { "Content-Length": "12x" });
  const unsafeLengthRequest = formRequest("email=reader", { "Content-Length": "9007199254740992" });
  const declaredOversizedRequest = formRequest("email=reader", { "Content-Length": "8193" });
  const pendingCancellation = new AbortController();
  const pendingChunks = {
    async *source(): AsyncGenerator<BodyChunk> {
      yield new Uint8Array([0x61]);
      await new Promise<void>((resolve) => setTimeout(resolve, 1100));
      yield new Uint8Array([0x62]);
      await new Promise<void>(() => undefined);
    },
  }.source();
  const pendingRequest = streamedFormRequest({
    async pull(controller) {
      const next = await pendingChunks.next();
      if (next.done) {
        controller.close();
        return;
      }
      controller.enqueue(next.value);
    },
    cancel() {
      pendingCancellation.abort();
      return new Promise<void>(() => undefined);
    },
  });

  assert.deepEqual(await readBoundedForm(oversizedRequest), { status: "too-large" });
  assert.equal(oversizedCancellation.signal.aborted, true);
  assert.deepEqual(await readBoundedForm(splitOversizedRequest), { status: "too-large" });
  assert.equal(splitOversizedCancellation.signal.aborted, true);
  assert.deepEqual(await readBoundedForm(emptyChunkRequest), { status: "malformed" });
  assert.equal(emptyChunkCancellation.signal.aborted, true);
  assert.deepEqual(await readBoundedForm(allowedEmptyChunkRequest), {
    status: "accepted",
    body: "a",
    bytes: 1,
  });
  assert.deepEqual(await readBoundedForm(invalidUtf8Request), { status: "malformed" });
  assert.deepEqual(await readBoundedForm(unsupportedMediaTypeRequest), { status: "unsupported-media-type" });
  assert.deepEqual(await readBoundedForm(unsupportedEncodingRequest), { status: "unsupported-media-type" });
  assert.deepEqual(await readBoundedForm(nondecimalLengthRequest), { status: "malformed" });
  assert.deepEqual(await readBoundedForm(unsafeLengthRequest), { status: "malformed" });
  assert.deepEqual(await readBoundedForm(declaredOversizedRequest), { status: "too-large" });
  const pendingStarted = Date.now();
  assert.deepEqual(await readBoundedForm(pendingRequest), { status: "malformed" });
  assert.ok(Date.now() - pendingStarted < 2500);
  assert.equal(pendingCancellation.signal.aborted, true);
  assert.equal(pendingRequest.body?.locked, false);

  await assertElapsedDeadlineCancels();
  await assertNonByteStreamCancels();
  await assertNativeByteLength();
  await assertSharedChunkCancels();
  assert.equal(allowedEmptyChunkRequest.body?.locked, false);
  assert.equal(oversizedRequest.body?.locked, false);
  assert.equal(splitOversizedRequest.body?.locked, false);
  assert.equal(emptyChunkRequest.body?.locked, false);
  assert.equal(declaredOversizedRequest.body?.locked, false);
});
