import "server-only";
import { once } from "remeda";

export type AcquireReaderResource<Value> = (resources: AsyncDisposableStack) => Value | Promise<Value>;

export type ReaderResourceState<Value> =
  | { readonly status: "ready"; readonly value: Value }
  | { readonly status: "unavailable" };

type CloseState = Readonly<{ status: "closed" | "failed" }>;
type Attempt<Value> =
  | Readonly<{ status: "ready"; value: Value; resources: AsyncDisposableStack }>
  | Readonly<{ status: "unavailable"; cleanup: CloseState }>;

type ReaderRuntimeFactories<Core, Delivery> = Readonly<{
  acquireCore: (
    resources: AsyncDisposableStack,
    readDelivery: () => Promise<ReaderResourceState<Delivery>>,
  ) => Core | Promise<Core>;
  acquireDelivery: AcquireReaderResource<Delivery>;
}>;
export type ReaderRuntimeOwner<Core, Delivery> = Readonly<{
  core: () => Promise<ReaderResourceState<Core>>;
  delivery: () => Promise<ReaderResourceState<Delivery>>;
  close: () => Promise<CloseState>;
}>;

const dispose = async (resources: AsyncDisposableStack): Promise<CloseState> => {
  try {
    await resources.disposeAsync();
    return { status: "closed" };
  } catch {
    return { status: "failed" };
  }
};

class ResourceSlot<Value> {
  readonly #acquire: AcquireReaderResource<Value>;
  #attempt: Promise<Attempt<Value>> | undefined;

  constructor(acquire: AcquireReaderResource<Value>) {
    this.#acquire = acquire;
  }

  async #start(signal: AbortSignal): Promise<Attempt<Value>> {
    if (signal.aborted) {
      return { status: "unavailable", cleanup: { status: "closed" } };
    }

    const resources = new AsyncDisposableStack();
    try {
      return { status: "ready", value: await this.#acquire(resources), resources };
    } catch {
      const cleanup = await dispose(resources);
      if (cleanup.status === "closed") {
        this.#attempt = undefined;
      }
      return { status: "unavailable", cleanup };
    }
  }

  async read(signal: AbortSignal): Promise<ReaderResourceState<Value>> {
    if (signal.aborted) {
      return { status: "unavailable" };
    }

    const attempt = this.#attempt ?? Promise.resolve().then(() => this.#start(signal));
    this.#attempt = attempt;
    const outcome = await attempt;
    return outcome.status === "ready" && !signal.aborted
      ? { status: "ready", value: outcome.value }
      : { status: "unavailable" };
  }

  async close(): Promise<CloseState> {
    const outcome = await this.#attempt;
    if (!outcome) {
      return { status: "closed" };
    }
    return outcome.status === "ready" ? dispose(outcome.resources) : outcome.cleanup;
  }
}

export const createReaderRuntimeOwner = <Core, Delivery>(
  factories: ReaderRuntimeFactories<Core, Delivery>,
): ReaderRuntimeOwner<Core, Delivery> => {
  const lifetime = new AbortController();
  const delivery = new ResourceSlot(factories.acquireDelivery);
  const readDelivery = (): Promise<ReaderResourceState<Delivery>> => delivery.read(lifetime.signal);
  const core = new ResourceSlot((resources) => factories.acquireCore(resources, readDelivery));

  const close = once(async (): Promise<CloseState> => {
    lifetime.abort();
    const deliveryClose = await delivery.close();
    const coreClose = await core.close();
    return { status: deliveryClose.status === "closed" && coreClose.status === "closed" ? "closed" : "failed" };
  });

  return {
    core: () => core.read(lifetime.signal),
    delivery: () => readDelivery(),
    close: () => close(),
  };
};
