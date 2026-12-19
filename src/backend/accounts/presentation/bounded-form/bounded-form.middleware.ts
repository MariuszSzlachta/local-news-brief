import type { BoundedFormOutcome } from "@/backend/accounts/presentation/bounded-form/bounded-form-outcome.contract";
import { formTransport } from "@/backend/accounts/presentation/bounded-form/form-transport.policy";
import { readBoundedBody } from "@/backend/accounts/presentation/bounded-form/bounded-body.service";

export const readBoundedForm = async (request: Request): Promise<BoundedFormOutcome> => {
  const rejection = formTransport.rejection(request.headers);
  if (rejection) {
    cancelBodyWithoutWaiting(request.body);
    return { status: rejection };
  }
  const body = await readBoundedBody(request);
  if (body.status !== "complete") {
    return body;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(body.bytes);
    return { status: "accepted", body: decoded, bytes: body.bytes.byteLength };
  } catch {
    return { status: "malformed" };
  }
};

const cancelBodyWithoutWaiting = (body: ReadableStream<Uint8Array> | null): void => {
  if (!body || body.locked) {
    return;
  }
  try {
    void body.cancel().catch(() => undefined);
  } catch {
    // The transport can close between the lock check and cancellation.
  }
};
