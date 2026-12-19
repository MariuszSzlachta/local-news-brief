---
name: implement-aggregate
description: Load this skill when implementing or reviewing a DDD aggregate root whose changes must preserve a consistency boundary within a bounded context.
---

# Domain Aggregate

## Hard Rules

- Do not draw the aggregate boundary around related data alone. Name the owning bounded context, the state the root owns, and the business rules that must hold together after each transition.
- Do not embed or mutate another aggregate's entities as local state. Refer to an external aggregate by its identity. Pin an immutable revision when published content must remain reproducible. Translate contracts at bounded-context boundaries.
- Do not expose a public constructor, setters, or writable child state. Use named operations on the root. Preserve the root's typed identity and its invariants through every transition.
- Do not use independent status flags and nullable fields when valid combinations can be modeled as explicit variants. Represent required publication data in the published variant.
- Do not validate invariants owned by a different aggregate or trust a transport payload as proof of approval. Obtain approved revisions through the owning model's application contract.
- Do not throw generic `Error` for aggregate invariant violations. Use `DomainInvariantError` with a stable code. Supply time as an immutable domain value from the use case.
- Do not reconstitute state through public behavior that would emit events again or skip aggregate invariant checks when loading stored state. Validate the reconstituted state and let the repository classify invalid stored data.
- Do not make the aggregate read storage, append to an outbox, or publish externally. Return domain events with the resulting state. The application and persistence boundary save the aggregate against its expected version and record its event in one transaction.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Aggregate root | `*.aggregate.ts` | `brief-edition.aggregate.ts` exports `BriefEditionAggregate`. The class name ends in `Aggregate`. |
| Domain identity or revision reference | `*.vo.ts` | Name the value for its meaning, such as `EditionId` or `BriefRevisionId`. |
| Domain event | `*.event.ts` | `brief-edition-published.event.ts` exports `BriefEditionPublished`. |
| Application operation | `*.use-case.ts` | `publish-brief-edition.use-case.ts` coordinates approval references, time, and versioned persistence at the application boundary. |
| Aggregate repository port | `*.port.ts` | `brief-edition-repository.port.ts` defines load and version-checked save at the aggregate boundary. |

## Canonical Pattern

### 1. Draw the edition's consistency boundary in Editorial

```typescript
// ❌ ANTI-PATTERN — the edition stores foreign content and publishes by
// changing independent fields in sequence.

// [Ownership] A local copy of Brief obscures which model owns its content.
export type Brief = Readonly<{
  // [Identity] A plain string cannot distinguish brief IDs from edition IDs.
  id: string;
  // [Ownership] The edition duplicates the brief's title.
  title: string;
  // [History] Copying content does not pin an approved, immutable revision.
  content: string;
}>;

// [State] The snapshot repeats the ambiguous ownership of brief content.
export type BriefEditionSnapshot = Readonly<{
  // [Identity] The snapshot cannot distinguish edition IDs from other strings.
  id: string;
  // [Boundary] The edition stores complete brief content instead of revisions.
  briefs: readonly Brief[];
  // [State] The status is independent of the data required by that status.
  status: "draft" | "published";
  // [State] A published edition with a null date is allowed by this type.
  publishedAt: Date | null;
}>;

// [Naming] The exported root does not identify its Aggregate role.
export class BriefEdition {
  // [Ownership] The map stores other aggregates' content rather than references.
  private readonly briefsById = new Map<string, Brief>();
  // [State] The status can change without the publication timestamp.
  private status: "draft" | "published" = "draft";
  // [Immutability] Date is mutable and its validity is unchecked.
  private publishedAt: Date | null = null;

  // [Construction] A public constructor provides no distinct restoration path.
  constructor(
    // [Identity] The root accepts an arbitrary string as identity.
    public readonly id: string,
    // [Time] The root calls a clock instead of accepting a known instant.
    private readonly now: () => Date = () => new Date(),
  ) {
    // [Identity] The aggregate performs primitive identity validation itself.
    if (!id.trim()) {
      // [Errors] A generic message does not identify an invariant by code.
      throw new Error("BriefEdition id cannot be empty.");
    }
  }

  // [Boundary] Addition receives raw brief content instead of an approved ref.
  addBrief(brief: Brief): void {
    // [Transition] A draft guard helps, but does not check revision approval.
    this.ensureDraft();

    // [Identity] The root revalidates the other aggregate's untyped ID.
    if (!brief.id.trim()) {
      // [Errors] A generic Error hides the failure category.
      throw new Error("Brief id cannot be empty.");
    }
    // [Ownership] Title validity belongs to the brief aggregate.
    if (!brief.title.trim()) {
      // [Errors] The edition reports an invariant it does not own.
      throw new Error("Brief title cannot be empty.");
    }
    // [Invariant] A duplicate check belongs here, but the ID is untyped.
    if (this.briefsById.has(brief.id)) {
      // [Errors] The duplicate rule is encoded as interpolated error text.
      throw new Error(`Brief "${brief.id}" already exists in this edition.`);
    }

    // [Boundary] Freezing a copy preserves neither approval nor revision ID.
    this.briefsById.set(brief.id, Object.freeze({ ...brief }));
  }

  // [Publication] The method takes no explicit instant and emits no outcome.
  publish(): void {
    // [Invariant] Checking draft status alone allows empty publication.
    this.ensureDraft();
    // [Atomic state] Status changes before all publication data is available.
    this.status = "published";
    // [Atomic state] A failing clock leaves a published edition without a date.
    this.publishedAt = this.now();
  }

  // [Read model] The root rebuilds an already ambiguous snapshot on each read.
  getSnapshot(): BriefEditionSnapshot {
    // [Immutability] Freezing the wrapper leaves the nested Date mutable.
    return Object.freeze({
      // [Identity] The snapshot exposes the untyped root ID.
      id: this.id,
      // [Boundary] The copy includes brief content with no pinned revision.
      briefs: Object.freeze([...this.briefsById.values()]),
      // [State] Separately exposing the two fields preserves invalid states.
      status: this.status,
      // [State] The timestamp is still optional for a published edition.
      publishedAt: this.publishedAt
        // [Immutability] A copied Date can still be changed by the reader.
        ? new Date(this.publishedAt.getTime())
        // [State] Null remains a possible publication timestamp.
        : null,
    });
  }

  // [Transition] The guard models a flag check instead of refining draft state.
  private ensureDraft(): void {
    // [State] The flag alone does not capture draft and published invariants.
    if (this.status === "published") {
      // [Errors] A generic Error prevents typed handling of a closed edition.
      throw new Error("A published edition cannot be changed.");
    }
  }
}
```

| Model | Owns | Relationship to the edition |
|---|---|---|
| Source Ingestion bounded context | Fetched articles and source synchronization | Editorial translates its external article contract into its own model. |
| Brief aggregate in Editorial | Brief content, revisions, and approval | Supplies an approved reference by brief and immutable revision ID. |
| Edition aggregate in Editorial | Edition identity, date, ordered membership, and publication state | Pins the approved revisions without exposing or changing the brief aggregate's state. |

A bounded context is the scope of a model and its language. An aggregate is
the smaller consistency boundary for a state change inside that model. Brief
and Edition can be separate aggregates in the same context.
[Bounded Context](https://martinfowler.com/bliki/BoundedContext.html) · [DDD Aggregate](https://martinfowler.com/bliki/DDD_Aggregate.html)

### 2. Enforce edition invariants through the root

Briefs may appear once per edition. Publication requires a non-empty draft,
and published membership and order are immutable. These are the example's
business rules. The brief aggregate owns approval. The use case obtains an
approved reference through its application contract, and the revision stays
available and immutable under that identity. The edition does not infer
approval from the input shape.

```typescript
// ✅ CANONICAL — one root owns membership and a complete state transition.
// The typed IDs, date, instant, and invariant error are imported domain types.
// The brief aggregate supplies this reference for an immutable, approved revision.
// The edition owns the order and membership of references, not brief content.
export type ApprovedBriefRevision = Readonly<{
  briefId: BriefId;
  revisionId: BriefRevisionId;
}>;

type NonEmptyEntries = readonly [ApprovedBriefRevision, ...ApprovedBriefRevision[]];
type DraftState = Readonly<{
  status: "draft";
  entries: readonly ApprovedBriefRevision[];
}>;
type PublishedState = Readonly<{
  status: "published";
  entries: NonEmptyEntries;
  publishedAt: PublicationInstant;
}>;

export type EditionState = DraftState | PublishedState;

// Trusted wire decoding has checked the scalar values. Aggregate
// reconstitution still checks the invariants across those values.
export type RestoredEditionState =
  | DraftState
  | Readonly<{
      status: "published";
      entries: readonly ApprovedBriefRevision[];
      publishedAt: PublicationInstant;
    }>;

export type BriefEditionPublished = Readonly<{
  type: "brief-edition-published";
  editionId: EditionId;
  editionDate: EditionDate;
  publishedAt: PublicationInstant;
  entries: NonEmptyEntries;
}>;
type Publication = Readonly<{
  edition: BriefEditionAggregate;
  event: BriefEditionPublished;
}>;

export class BriefEditionAggregate {
  private constructor(
    public readonly id: EditionId,
    public readonly date: EditionDate,
    public readonly state: EditionState,
  ) {
    Object.freeze(this);
  }

  static create(id: EditionId, date: EditionDate): BriefEditionAggregate {
    const draft: DraftState = Object.freeze({
      status: "draft",
      entries: Object.freeze([]),
    });
    return new BriefEditionAggregate(id, date, draft);
  }

  static reconstitute(
    id: EditionId,
    date: EditionDate,
    state: RestoredEditionState,
  ): BriefEditionAggregate {
    BriefEditionAggregate.assertUniqueBriefs(state.entries);
    const entries = Object.freeze(state.entries.map(BriefEditionAggregate.copyEntry));

    if (state.status === "published") {
      const published = BriefEditionAggregate.publishedState(entries, state.publishedAt);
      return new BriefEditionAggregate(id, date, published);
    }

    return new BriefEditionAggregate(id, date, Object.freeze({ status: "draft", entries }));
  }

  addBrief(entry: ApprovedBriefRevision): BriefEditionAggregate {
    const draft = this.requireDraft();
    this.assertBriefNotAdded(draft, entry.briefId);

    const entries = Object.freeze([...draft.entries, BriefEditionAggregate.copyEntry(entry)]);
    return new BriefEditionAggregate(this.id, this.date, Object.freeze({ status: "draft", entries }));
  }

  publish(publishedAt: PublicationInstant): Publication {
    const draft = this.requireDraft();
    const state = BriefEditionAggregate.publishedState(draft.entries, publishedAt);
    const edition = new BriefEditionAggregate(this.id, this.date, state);
    const event: BriefEditionPublished = Object.freeze({
      type: "brief-edition-published",
      editionId: this.id,
      editionDate: this.date,
      publishedAt: state.publishedAt,
      entries: state.entries,
    });
    return Object.freeze({ edition, event });
  }

  private requireDraft(): DraftState {
    if (this.state.status !== "draft") {
      throw new DomainInvariantError("brief-edition.draft-required");
    }
    return this.state;
  }

  private assertBriefNotAdded(draft: DraftState, briefId: BriefId): void {
    if (draft.entries.some((entry) => entry.briefId === briefId)) {
      throw new DomainInvariantError("brief-edition.duplicate-brief");
    }
  }

  private static assertUniqueBriefs(entries: readonly ApprovedBriefRevision[]): void {
    const uniqueIds = new Set(entries.map((entry) => entry.briefId));
    if (uniqueIds.size !== entries.length) {
      throw new DomainInvariantError("brief-edition.duplicate-brief");
    }
  }

  private static copyEntry(entry: ApprovedBriefRevision): ApprovedBriefRevision {
    return Object.freeze({ briefId: entry.briefId, revisionId: entry.revisionId });
  }

  private static publishedState(
    entries: readonly ApprovedBriefRevision[],
    publishedAt: PublicationInstant,
  ): PublishedState {
    const [first, ...rest] = entries;
    if (first === undefined) {
      throw new DomainInvariantError("brief-edition.empty-publication");
    }

    return Object.freeze({
      status: "published",
      entries: Object.freeze([first, ...rest] as const),
      publishedAt,
    });
  }
}
```

- `create` builds a new draft. `reconstitute` checks uniqueness and published
  membership using decoded stored values. It restores exactly the saved state
  without emitting a new publication event.
- `addBrief` keeps the edition identity and insertion order, and checks
  duplicate membership by `BriefId`. A different revision of the same brief
  still counts as a duplicate.
- `publish` accepts a validated immutable instant. It creates a complete
  published state before returning the new aggregate and event. A later
  change to the brief leaves this edition pinned to the original revision.
- The publication use case persists the resulting aggregate against the
  expected version and writes its event to the outbox in the same transaction.
  A concurrent add and publish based on the same version cannot both commit.
  A failed or conflicting save must leave no deliverable event. Downstream
  contexts consume an integration contract mapped from the committed event.
