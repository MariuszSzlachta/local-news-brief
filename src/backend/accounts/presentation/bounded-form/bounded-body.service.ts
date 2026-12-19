import { formTransport } from "@/backend/accounts/presentation/bounded-form/form-transport.policy";
import { types } from "node:util";
import { z } from "zod";

type BoundedBodyOutcome =
  | Readonly<{ status: "complete"; bytes: Uint8Array }>
  | Readonly<{ status: "malformed" }>
  | Readonly<{ status: "too-large" }>;
type ChunkAppendOutcome = "stored" | "too-large" | "malformed";
type MeasuredBodyChunk = Readonly<{ buffer: Uint8Array; byteLength: number }>;

const maximumEmptyChunkCount = 32;
const formBodyReadDeadlineMilliseconds = 2_000;

export const readBoundedBody = async (request: Request): Promise<BoundedBodyOutcome> => {
  const opened = openReader(request);
  if (opened.status === "malformed") {
    return opened;
  }
  if (opened.status === "empty") {
    return { status: "complete", bytes: new Uint8Array(0) };
  }

  const bodyDeadline = performance.now() + formBodyReadDeadlineMilliseconds;
  const bodySignal = AbortSignal.any([request.signal, AbortSignal.timeout(formBodyReadDeadlineMilliseconds)]);
  const cancelOnAbort = (): void => cancelReaderWithoutWaiting(opened.reader);
  bodySignal.addEventListener("abort", cancelOnAbort, { once: true });
  if (bodySignal.aborted) {
    cancelOnAbort();
  }

  try {
    const outcome = await consume(opened.reader, bodySignal, bodyDeadline);
    if (outcome.status === "complete" && (bodySignal.aborted || performance.now() >= bodyDeadline)) {
      return { status: "malformed" };
    }
    return outcome;
  } catch {
    return { status: "malformed" };
  } finally {
    bodySignal.removeEventListener("abort", cancelOnAbort);
    opened.reader.releaseLock();
  }
};

const consume = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  bodySignal: AbortSignal,
  bodyDeadline: number,
): Promise<BoundedBodyOutcome> => {
  const accumulator = new BoundedBodyAccumulator();
  while (true) {
    const chunk = await readWithDeadline(reader, bodySignal, bodyDeadline);
    if (chunk.done) {
      return accumulator.complete();
    }
    const status = accumulator.append(chunk.value);
    if (status !== "stored") {
      cancelReaderWithoutWaiting(reader);
      return { status };
    }
  }
};

const typedArrayPrototype = Reflect.getPrototypeOf(Uint8Array.prototype);
const byteLengthSyntax = z.number().int().nonnegative();

// Read the intrinsic slots so a property or subclass getter cannot alter the budget.
// Shared backing storage can change while the body is being copied.
const measureChunk = (buffer: Uint8Array): MeasuredBodyChunk | undefined => {
  if (typedArrayPrototype === null || !types.isArrayBuffer(Reflect.get(typedArrayPrototype, "buffer", buffer))) {
    return undefined;
  }
  const bytes = byteLengthSyntax.safeParse(Reflect.get(typedArrayPrototype, "byteLength", buffer));
  return bytes.success ? { buffer, byteLength: bytes.data } : undefined;
};

class BoundedBodyAccumulator {
  readonly #buffer = new Uint8Array(formTransport.maximumFormBytes);
  #bytesRead = 0;
  #emptyReads = 0;

  append(chunk: Uint8Array): ChunkAppendOutcome {
    const measured = types.isUint8Array(chunk) ? measureChunk(chunk) : undefined;
    if (!measured) {
      return "malformed";
    }
    const { byteLength, buffer } = measured;
    const nextTotal = this.#bytesRead + byteLength;
    if (nextTotal > this.#buffer.byteLength) {
      return "too-large";
    }
    if (byteLength === 0) {
      this.#emptyReads = this.#emptyReads + 1;
      return this.#emptyReads > maximumEmptyChunkCount ? "malformed" : "stored";
    }
    this.#buffer.set(buffer, this.#bytesRead);
    this.#bytesRead = nextTotal;
    return "stored";
  }

  complete(): BoundedBodyOutcome {
    return {
      status: "complete",
      bytes: this.#buffer.subarray(0, this.#bytesRead),
    };
  }
}

type ReaderOpenOutcome =
  | Readonly<{ status: "empty" }>
  | Readonly<{ status: "opened"; reader: ReadableStreamDefaultReader<Uint8Array> }>
  | Readonly<{ status: "malformed" }>;

const cancelReaderWithoutWaiting = (reader: ReadableStreamDefaultReader<Uint8Array> | ReadableStream<Uint8Array>): void => {
  try {
    void reader.cancel().catch(() => undefined);
  } catch {
    // The reader can already be closing after a producer failure.
  }
};

const openReader = (request: Request): ReaderOpenOutcome => {
  if (request.signal.aborted) {
    if (request.body && !request.body.locked) {
      cancelReaderWithoutWaiting(request.body);
    }
    return { status: "malformed" };
  }
  if (!request.body) {
    return { status: "empty" };
  }
  try {
    return { status: "opened", reader: request.body.getReader() };
  } catch {
    return { status: "malformed" };
  }
};

const readWithDeadline = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  bodySignal: AbortSignal,
  bodyDeadline: number,
): Promise<ReadableStreamReadResult<Uint8Array>> => {
  const chunk = await reader.read();
  bodySignal.throwIfAborted();
  // A continuously ready stream can delay the timeout event beyond the absolute deadline.
  if (performance.now() >= bodyDeadline) {
    cancelReaderWithoutWaiting(reader);
    throw new Error("Form read deadline exceeded");
  }
  return chunk;
};
