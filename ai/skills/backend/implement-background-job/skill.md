---
name: implement-background-job
description: Load this skill when implementing or reviewing a scheduled or queued job that runs a background use case and can be retried or redelivered.
---

# Background Job

## Hard Rules

- Do not fetch, parse, map, filter, persist, or choose retry behavior in a job handler. Decode the message at the boundary and dispatch one typed work item to one use case.
- Do not start an unbounded `Promise.all` across subscribed sources. Plan bounded batches of distinct due sources and enforce a worker concurrency limit. Give each source run and logical attempt a stable identity.
- Do not assume that all providers share one response format or identifier policy. Resolve the adapter from the registered source configuration. Keep transport, parsing, mapping, and selection in named units. Pass a normalized result to the use case.
- Do not import a transport client, XML library, scheduler SDK, or storage driver into the use case. Put transport limits and allowed destination and redirect policies in the fetcher. Put provider-specific DTOs and decoding in infrastructure.
- Do not dispatch work from a scheduled HTTP entry before verifying its service credential. Reject missing configuration or invalid credentials before enqueueing. Use the same durable work identity for scheduled, retried, and page-triggered refreshes.
- Do not use Next.js `after()` as the sole runner for durable processing. A page may request a deduplicated refresh while serving available data. Process and retry work in the durable worker.
- Do not send an outbound request to a URL supplied by feed content, model output, or an unvalidated caller. Resolve registered sources through the transport policy and connect only to a validated address on each request. Disable automatic redirects or apply the same connection policy before each hop.
- Do not erase rejected items with an inline type predicate or silently replace malformed fields with plausible defaults. Keep explicit rejection reasons. Distinguish a valid empty feed from a non-empty feed with no eligible entries.
- Do not use a plain `string` status or a catch-all conversion to success. Model expected provider failures and attempt outcomes as closed unions. Base source retry decisions on typed failure, attempt budget, source configuration, and any provider retry deadline. Let unexpected exceptions reach the worker failure policy.
- Do not fetch remote data inside the write transaction. Before committing, claim the logical attempt and guard the current source run and attempt. A stale snapshot must never overwrite data from a newer run.
- Do not separate article writes, the successful checkpoint, the attempt outcome, and any retry outbox write into independent commits. Use a single transaction for the effects that apply to the attempt. Acknowledge only after the outcome is durable.
- Do not treat a unique article key as the complete idempotency strategy. Use stable source-scoped entry IDs for content and a separate durable claim for each job attempt. Report repository write counts and preserve rejection counts separately.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Planning job | `*.job.ts` | `plan-feed-sync.job.ts` dispatches bounded planning. |
| Execution job | `*.job.ts` | `sync-feed.job.ts` dispatches one decoded `FeedAttempt`. |
| Queue consumer | `*.consumer.ts` | `feed-sync.consumer.ts` decodes the queue message and acknowledges completion. |
| Synchronization operation | `*.use-case.ts` | `sync-feed-attempt.use-case.ts` exports `syncFeedAttempt`. |
| Source reader contract | `*.port.ts` | `feed-reader.port.ts` defines the normalized adapter contract. |
| Provider transport | `*.client.ts` | `feed-fetch.client.ts` implements bounded HTTP access. |
| Provider decoding and mapping | `*.parser.ts`, `*.mapper.ts` | Name each file after its provider and payload, such as `publisher-rss-item.mapper.ts`. |
| Provider adapter and registry wiring | `*.adapter.ts`, `*.composition.ts` | `rss-feed.adapter.ts` composes provider units. `feed-adapters.composition.ts` registers providers. |
| Retry policy and attempt outcome | `*.policy.ts`, `*.result.ts` | `feed-retry.policy.ts` decides retries. `feed-attempt.result.ts` declares outcomes. |

## Canonical Pattern

### 1. Dispatch a source-specific synchronization

```typescript
// ❌ ANTI-PATTERN — one job owns transport, provider policy, writes, and errors.

// [Dependencies] The scheduled workflow imports a specific XML parser.
import Parser from "rss-parser";

// [Source contract] The source shape leaves provider and retry policy implicit.
type Feed = {
  // [Identity] An unqualified ID leaves source and subscription indistinct.
  id: string;
  // [Transport] A raw address goes straight into the HTTP request.
  url: string;
};

// [Boundary] The job defines its own writable article payload.
type ArticleInput = {
  // [Identity] One primitive is used as the article's source namespace.
  feedId: string;
  // [Identity] The field conflates a provider GUID with a fallback URL.
  guid: string;
  // [Mapping] Title defaults are decided by the job.
  title: string;
  // [Validation] A trimmed string is accepted as an article URL.
  url: string | null;
  // [Boundary] A mutable Date and null collapse multiple source conditions.
  publishedAt: Date | null;
  // [Mapping] The shape does not distinguish an excerpt from raw content.
  summary: string | null;
};

// [Planning] The execution workflow also owns the subscription lookup.
interface FeedRepository {
  // [Backpressure] The contract loads all feeds without a limit or due filter.
  getSubscribedFeeds(): Promise<Feed[]>;
}

// [Persistence] The job depends on a raw article write contract.
interface ArticleRepository {
  /**
   * Insert new articles or update existing ones using (feedId, guid) as a
   * unique key. This makes repeated job runs safe.
   */
  // [Idempotency] Row uniqueness alone cannot make the job replay-safe.
  upsertMany(articles: ArticleInput[]): Promise<void>;
}

// [Outcome] Optional error text replaces distinct success and failure results.
type FeedSyncResult = {
  // [Execution] A feed ID alone does not identify a logical attempt.
  feedId: string;
  // [Accounting] The contract gives no definition of saved versus unchanged.
  saved: number;
  // [Errors] String messages cannot drive reliable retry decisions.
  error?: string;
};

// [Dependencies] One module-level parser is hard-wired to every provider.
const parser = new Parser({
  // [Timeout] This option applies to parser-owned HTTP, not this fetch path.
  timeout: 15_000,
  // [Transport] The agent string is duplicated in the actual HTTP request.
  headers: { "User-Agent": "RSSArticleSync/1.0" },
});

// [Boundary] A function declaration embeds provider date decoding in the job.
function toDate(value?: string): Date | null {
  // [Diagnostics] Missing input is silently converted to null.
  if (!value) return null;
  // [Parsing] The job delegates format interpretation to the Date constructor.
  const date = new Date(value);
  // [Diagnostics] Invalid input becomes indistinguishable from missing input.
  return Number.isNaN(date.getTime()) ? null : date;
}

// [Job] One function owns planning, fetching, parsing, selection, and writes.
export async function syncSubscribedRssFeeds(
  // [Planning] The job handles every subscription in one invocation.
  feedsRepository: FeedRepository,
  // [Persistence] The job writes directly through an article repository.
  articlesRepository: ArticleRepository,
// [Outcome] A result array couples delivery to completion of the batch.
): Promise<FeedSyncResult[]> {
  // [Planning] The unbounded source read happens before per-source isolation.
  const feeds = await feedsRepository.getSubscribedFeeds();

  // [Scheduling] The aggregate promise ties reporting to the entire batch.
  return Promise.all(
    // [Concurrency] Every feed begins processing without a worker limit.
    feeds.map(async (feed): Promise<FeedSyncResult> => {
      // [Errors] One catch covers HTTP, parsing, normalization, and storage.
      try {
        // [Transport] The job opens a connection to a raw source address.
        const response = await fetch(feed.url, {
          // [Timing] A hard-coded timeout bypasses transport configuration.
          signal: AbortSignal.timeout(20_000),
          // [Transport] A repeated literal configures HTTP in the workflow.
          headers: { "User-Agent": "RSSArticleSync/1.0" },
        });

        // [Policy] Every unsuccessful status takes one generic error path.
        if (!response.ok) {
          // [Errors] The status becomes text with no typed failure category.
          throw new Error(`RSS request failed: HTTP ${response.status}`);
        }

        // [Limits] Reads the full body without an explicit size bound.
        const xml = await response.text();
        // [Adapter] The job decodes every provider through the same parser.
        const parsedFeed = await parser.parseString(xml);

        // [Diagnostics] Missing items are treated as a valid empty feed.
        const articles: ArticleInput[] = (parsedFeed.items ?? [])
          // [Mapping] An inline transformation mixes provider and domain rules.
          .map((item) => {
            // [Validation] Trimming does not validate the URL or its scheme.
            const url = item.link?.trim() || null;
            // [Identity] A later GUID can change the key of an existing item.
            const guid = item.guid?.trim() || url;

            // [Diagnostics] The rejected item loses its reason here.
            if (!guid) return null;

            // [Boundary] The job creates its own persistence input.
            return {
              // [Identity] Source identity is attached inside the fetch loop.
              feedId: feed.id,
              // [Identity] A fallback URL is persisted as if it were a GUID.
              guid,
              // [Policy] Missing title is silently replaced with display copy.
              title: item.title?.trim() || "(untitled)",
              // [Boundary] The unvalidated URL passes straight to storage.
              url,
              // [Parsing] Date format precedence is decided inside the job.
              publishedAt: toDate(item.isoDate ?? item.pubDate),
              // [Mapping] An excerpt and full provider content share a field.
              summary: item.contentSnippet?.trim() || item.content?.trim() || null,
            };
          })
          // [Selection] This inline guard drops failures and their counts.
          .filter((article): article is ArticleInput => article !== null);

        // [Outcome] Empty and entirely rejected inputs take the same path.
        if (articles.length > 0) {
          // [Durability] The call shows no attempt claim, fence, or checkpoint.
          await articlesRepository.upsertMany(articles);
        }

        // [Accounting] The input count is reported as the actual write count.
        return { feedId: feed.id, saved: articles.length };
      // [Errors] Every exception is caught, including unexpected defects.
      } catch (error) {
        // [Delivery] The failed attempt resolves as a normal result.
        return {
          // [Diagnostics] The result lacks a run and attempt identity.
          feedId: feed.id,
          // [Accuracy] Zero is asserted even if storage partially succeeded.
          saved: 0,
          // [Errors] Failure stage and category are discarded.
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}
```

The planner selects a bounded batch of distinct due sources. Its persistence
port atomically creates active runs and enqueues their first attempts. The
worker consumes one decoded message. Its runtime sets the concurrency limit
and acknowledges only after the operation returns.

```typescript
// ✅ CANONICAL — the two job entry points delegate to separate operations.
// The queue integration decodes the message and acknowledges on fulfillment.
// Unexpected throws propagate to that runtime's worker-failure policy.
export const syncFeedJob = (
  job: FeedAttempt,
  dependencies: SyncFeedDependencies,
): Promise<AttemptOutcome> => syncFeedAttempt(job, dependencies);

export interface FeedSyncPlanner {
  // Atomically create active runs for at most limit due sources and enqueue
  // their first attempts in the outbox. Concurrent planners claim each once.
  planDueSources(nowMs: number, limit: number): Promise<number>;
}

export const planFeedSyncJob = (
  planner: FeedSyncPlanner,
  nowMs: number,
  batchSize: number,
): Promise<number> => planner.planDueSources(nowMs, batchSize);
```

### 2. Adapt each provider into one normalized feed contract

Composition registers one adapter per supported provider, with the corresponding
parser and mapper. The fetcher owns HTTP, allowed destinations and redirects,
deadlines, and response size limits. Provider DTOs stay behind this adapter.

```typescript
// ✅ CANONICAL — named provider mappers and a shared adapter pipeline.
export const createFeedAdapterRegistry = (
  adapters: Readonly<Record<Provider, FeedAdapter>>,
): FeedAdapterRegistry => ({
  resolve: (provider) => adapters[provider],
});

export const mapPublisherItem = (item: PublisherItem): MappedItem =>
  mapArticleCandidate(item.guid, item.link, item.title);

export const mapAggregatorItem = (item: AggregatorItem): MappedItem =>
  mapArticleCandidate(item.entryKey, item.canonicalLink, item.headline);

// A duplicated source ID is ambiguous, so every occurrence is rejected.
const selectFeedItems = (items: readonly MappedItem[]): FeedSnapshot => {
  const occurrences = new Map<string, number>();
  for (const item of items) {
    if (item.kind === "candidate") {
      const id = item.article.entryId;
      occurrences.set(id, (occurrences.get(id) ?? 0) + 1);
    }
  }

  const articles: ArticleCandidate[] = [];
  const rejected: Partial<Record<RejectReason, number>> = {};
  for (const item of items) {
    if (item.kind === "candidate" && occurrences.get(item.article.entryId) === 1) {
      articles.push(item.article);
      continue;
    }
    const reason = item.kind === "rejected" ? item.reason : "duplicate-entry-id";
    rejected[reason] = (rejected[reason] ?? 0) + 1;
  }
  return { articles, rejected };
};

export const createFeedAdapter = <Item>(
  fetcher: FeedFetcher,
  parser: FeedParser<Item>,
  mapItem: (item: Item) => MappedItem,
): FeedAdapter => ({
  read: async (source) => {
    const response = await fetcher.fetch(source.address);
    if (!response.ok) {
      return response;
    }

    const parsed = parser.parse(response.value);
    if (!parsed.ok) {
      return parsed;
    }

    const snapshot = selectFeedItems(parsed.value.map(mapItem));
    if (parsed.value.length > 0 && snapshot.articles.length === 0) {
      return {
        ok: false,
        error: {
          kind: "invalid-payload",
          code: "no-ingestible-entries",
          rejected: snapshot.rejected,
        },
      };
    }

    return { ok: true, value: snapshot };
  },
});
```

The mapper uses a stable source entry identifier. It emits a candidate or a
typed rejection. The named selection unit counts rejected items and rejects
ambiguous duplicate IDs before persistence. A valid empty feed can succeed
with zero writes. A non-empty feed with no eligible entries has a typed
`invalid-payload` outcome. Each provider keeps its own identity and format
rules behind the common port.

### 3. Apply the source retry policy outside the job

The transport adapter classifies expected failures. For this example, timeout,
temporary unavailability, and rate limiting are retryable. Invalid payloads
and rejected requests end the current run. Configuration supplies the attempt
budget and delay; the server's retry time is a lower bound when present.
An unexpected exception propagates to the worker runtime and its failure
policy. The application schedules a new logical attempt only for a typed
retry decision.

```typescript
// ✅ CANONICAL — retry behavior depends on typed failure and source configuration.
type PersistDecision =
  | { readonly kind: "apply"; readonly snapshot: FeedSnapshot }
  | { readonly kind: "retry"; readonly error: FeedFailure; readonly availableAtMs: number }
  | { readonly kind: "stop"; readonly error: FeedFailure };

const isRetryable = (error: FeedFailure): boolean =>
  error.kind === "timeout" ||
  error.kind === "unavailable" ||
  error.kind === "rate-limited";

const decideFeedFailure = (
  error: FeedFailure,
  policy: RetryPolicy,
  attempt: number,
  nowMs: number,
): PersistDecision => {
  if (policy.kind === "disabled" || attempt >= policy.maxAttempts || !isRetryable(error)) {
    return { kind: "stop", error };
  }

  const earliest = nowMs + policy.delayMs;
  const providerLimit = error.kind === "rate-limited" ? error.retryNotBeforeMs : null;
  return { kind: "retry", error, availableAtMs: Math.max(earliest, providerLimit ?? earliest) };
};

const decideFeedSync = (
  result: Result<FeedSnapshot, FeedFailure>,
  source: FeedSource,
  attempt: number,
  nowMs: number,
): PersistDecision => result.ok
  ? { kind: "apply", snapshot: result.value }
  : decideFeedFailure(result.error, source.retryPolicy, attempt, nowMs);
```

```typescript
// ✅ CANONICAL — the use case fetches before opening a write transaction.
export const syncFeedAttempt = async (
  job: FeedAttempt,
  { store, adapters, nowMs }: SyncFeedDependencies,
): Promise<AttemptOutcome> => {
  const previous = await store.findOutcome(job);
  if (previous !== null) {
    return previous;
  }

  const source = await store.findActiveSource(job);
  if (source === null) {
    // A competing delivery may have completed after the first lookup.
    return (await store.findOutcome(job)) ?? { status: "superseded" };
  }

  // Fetch and decode before opening the write transaction.
  const result = await adapters.resolve(source.provider).read(source);
  const completedAtMs = nowMs();
  const decision = decideFeedSync(result, source, job.attempt, completedAtMs);
  return completeFeedAttempt(store, job, decision, completedAtMs);
};
```

### 4. Commit the attempt outcome and its effects together

The durable claim key is `(sourceId, runId, attempt)`. A replay returns the
stored outcome. A claim plus a compare-and-set on the active run and attempt
fences older work; disabling or reconfiguring a source invalidates that run.
The transaction uses one connection and resolves only after commit.

```typescript
// ✅ CANONICAL — the claim has a finite union, and the transaction handles each variant.
type WriteCounts = Readonly<{ inserted: number; updated: number; unchanged: number }>;
type AttemptOutcome =
  | { readonly status: "saved"; readonly writes: WriteCounts; readonly rejected: RejectionCounts }
  | { readonly status: "retry-scheduled"; readonly error: FeedFailure; readonly availableAtMs: number }
  | { readonly status: "stopped"; readonly error: FeedFailure }
  | { readonly status: "superseded" };

type AttemptClaim =
  | { readonly status: "claimed" }
  | { readonly status: "replayed"; readonly outcome: AttemptOutcome };

const persistDecision = async (
  tx: FeedSyncTransaction,
  job: FeedAttempt,
  decision: PersistDecision,
  completedAtMs: number,
): Promise<AttemptOutcome> => {
  switch (decision.kind) {
    case "apply": {
      const writes = await tx.writeArticles(job.sourceId, decision.snapshot.articles);
      await tx.markSuccessfulSync(job, completedAtMs);
      return { status: "saved", writes, rejected: decision.snapshot.rejected };
    }
    case "retry":
      await tx.enqueueRetry({
        job: { ...job, attempt: job.attempt + 1 },
        availableAtMs: decision.availableAtMs,
      });
      return { status: "retry-scheduled", error: decision.error, availableAtMs: decision.availableAtMs };
    case "stop":
      return { status: "stopped", error: decision.error };
  }
};

const completeFeedAttempt = (
  store: FeedSyncStore,
  job: FeedAttempt,
  decision: PersistDecision,
  completedAtMs: number,
): Promise<AttemptOutcome> =>
  store.transaction(async (tx): Promise<AttemptOutcome> => {
    const claim = await tx.claimAttempt(job);
    switch (claim.status) {
      case "replayed":
        return claim.outcome;
      case "claimed": {
        const current = await tx.transitionIfCurrent(job, runTransition(job, decision));
        const outcome: AttemptOutcome = current
          ? await persistDecision(tx, job, decision, completedAtMs)
          : { status: "superseded" };
        await tx.completeAttempt(job, outcome);
        return outcome;
      }
    }
  });
```

A successful apply writes article rows by `(sourceId, entryId)`, preserves
repository counts for inserted, updated, and unchanged rows, and advances the
successful checkpoint in the same commit. A retry transaction writes its next
attempt to the outbox with a unique message identity. The broker publisher
sends only committed outbox records. [Transactional Outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)

Verify that redelivery after commit returns the saved result, a superseded run
writes nothing, a repeated retry decision creates only one outbox record, and
a storage failure rolls back the articles, checkpoint, and outcome. Verify
those transactional guarantees against the chosen database and queue.
