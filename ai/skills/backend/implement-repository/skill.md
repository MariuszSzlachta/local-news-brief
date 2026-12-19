---
name: implement-repository
description: Load this skill when implementing or reviewing an entity repository with durable storage, versioned writes, or an idempotent mutation pipeline.
---

# Entity Repository and Transactional Mutation

## Hard Rules

- Put the public operation before private implementation details. Move complex expressions into named queries that require the current transaction for atomic work. Preserve a single commit decision. Move pure business calculations to a tested policy.
- Generate Kysely declarations from migrated PostgreSQL. Review the diff and preserve nominal refinements separately. Pin independent row observations in a repository-named integration module discoverable from the suite.

- Do not accept unstructured objects as domain entities or expose storage rows through the repository port. Map the row to an entity by reconstituting its identity, state, and value objects. Use an in-memory implementation as a test double for the same port.
- Do not put database drivers in the application port or use case. Bind the adapters and transaction runner at composition.
- Do not return `null` for a malformed stored record or a database failure. Reserve `null` for absence. Preserve corrupt data, driver failures, and version conflicts as distinct outcomes. Preserve the failing operation and the original cause of errors.
- Do not implement optimistic locking as a read followed by an unconditional write. For low-contention resources, use a single conditional update keyed by identity and expected version. Increment the version in the same statement. For creation, enforce uniqueness in storage and return an explicit conflict if the entity already exists.
- Do not advance to the latest version or retry a version conflict automatically. A new edit uses the version the caller has reviewed.
- Do not use a plain `string` status, optional replay data, or type casts to dispatch the idempotency claim. Define the complete discriminated union: `claimed`, `replayed` with its exact stored result, and `idempotency-key-conflict`. Keep save outcomes in their own closed union and handle every claim variant.
- Do not scope idempotency to a key alone or reuse a key for a different command. Scope it by trusted actor and operation. Compare a deterministic fingerprint of the decoded, normalized command, including its expected version. Check replay before attempting the versioned write.
- Do not use separate transactions or pool-level queries for claiming the key, saving the entity, and recording the outcome. Use the same transaction-bound client. Return the result to the caller only after the commit is acknowledged.
- Do not report a failed rollback as successful cleanup or assume an unacknowledged commit rolled back. Preserve both the original and rollback causes, discard an uncertain connection, and repeat an uncertain submission with the original key and command.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Application persistence port | `*.port.ts` | `reading-preferences-reader.port.ts` and `reading-preferences-writer.port.ts` expose the required entity operations. |
| Storage implementation | `*.repository.ts` | Name the repository for the entity and storage technology, such as `reading-preferences-postgres.repository.ts`. |
| Row reconstitution | `*.mapper.ts` | `restore-reading-preferences.mapper.ts` maps stored state to an entity and version. |
| Outcomes | `*.result.ts` | `save-reading-preferences.result.ts` defines the save variants. `idempotency-claim.result.ts` defines the claim variants. |
| Storage failures | `*.error.ts` | Name the failed contract explicitly, such as `corrupt-reading-preferences.error.ts` or `commit-outcome-unknown.error.ts`. |
| Mutation entry | `*.composition.ts` | `submit-reading-preferences.composition.ts` binds the protected entry to the transaction runner and persistence adapters. |

## Canonical Pattern

### 1. Reconstitute an entity and write against its expected version

```typescript
// ❌ ANTI-PATTERN — permissive object storage presented as a repository.

// [Entity] An open shape replaces the entity and its invariants.
export interface ReadingPreferences {
  // [Identity] An arbitrary string is accepted as the owner's identity.
  ownerId: string;
  // [Contract] Unknown properties cannot express required value objects.
  [key: string]: unknown;
}

// [Port] The contract exposes the loose representation to callers.
export interface ReadingPreferencesRepository {
  // [Concurrency] A void save accepts no version and reports no conflict.
  save(preferences: ReadingPreferences): Promise<void>;
  // [Contract] Null can express absence. The example never handles bad rows.
  findByOwnerId(ownerId: string): Promise<ReadingPreferences | null>;
}

// [Persistence] This is a process-local test double.
export class InMemoryReadingPreferencesRepository
  // [Port] The implementation repeats the loose contract instead of testing
  // the same typed operations the durable adapter provides.
  implements ReadingPreferencesRepository
{
  // [Durability] The map cannot share state or enforce a durable constraint.
  private readonly preferencesByOwnerId = new Map<string, ReadingPreferences>();

  // [Concurrency] This path has no expected version or mutation key.
  async save(preferences: ReadingPreferences): Promise<void> {
    // [Mapping] A shallow copy preserves nested aliases and overwrites the row.
    this.preferencesByOwnerId.set(preferences.ownerId, { ...preferences });
  }

  // [Read contract] The method returns a copied object in place of an entity.
  async findByOwnerId(
    // [Identity] The lookup receives an unconstrained primitive.
    ownerId: string,
  // [Failures] The implementation has no mapping or database failure path.
  ): Promise<ReadingPreferences | null> {
    // [Read] The process-local lookup yields a stored reference or a miss.
    const preferences = this.preferencesByOwnerId.get(ownerId);
    // [Reconstitution] Spreading properties never reconstructs entity or VOs.
    return preferences ? { ...preferences } : null;
  }
}
```

In this example, the driver hands the mapper a raw row. The repository returns
`null` only for an absent row. The mapper checks column types, then reconstitutes
the entity through `FontSize.create` and `LineHeightRatio.create`. The query helper
wraps driver errors in `StorageError(step, cause)` before mapping begins.

```typescript
// ✅ CANONICAL — the read port returns the reconstructed entity and its version.
const restorePreferences = (row: Row, ownerId: string): PersistedPreferences => {
  const {
    theme,
    font_size_amount: amount,
    font_size_unit: unit,
    line_height_ratio: ratio,
    version,
  } = row;

  if (
    row["owner_id"] !== ownerId ||
    !isMember(themes, theme) ||
    !isMember(fontSizeUnits, unit) ||
    typeof amount !== "number" ||
    typeof ratio !== "number" ||
    !isVersion(version)
  ) {
    throw new CorruptPreferencesError(ownerId, new Error("Invalid row shape"));
  }

  try {
    return {
      entity: ReadingPreferences.fromState(
        ownerId,
        theme,
        FontSize.create(amount, unit),
        LineHeightRatio.create(ratio),
      ),
      version,
    };
  } catch (cause) {
    if (cause instanceof DomainInvariantError) {
      throw new CorruptPreferencesError(ownerId, cause);
    }
    throw cause;
  }
};

export const createPreferencesReader = (
  db: SqlSession,
): ReadingPreferencesReader => ({
  findByOwnerId: async (ownerId) => {
    const { rows } = await query(db, "preferences.read", `
      SELECT owner_id, theme, font_size_amount, font_size_unit,
             line_height_ratio, version
      FROM reading_preferences WHERE owner_id = $1
    `, [ownerId]);

    const row = rows[0];
    return row === undefined ? null : restorePreferences(row, ownerId);
  },
});
```

The writer receives a transaction-bound client. A null expected version means
create if absent. An existing version is checked and advanced by one atomic
statement. Both write paths use `RETURNING` to distinguish a successful write
from a version conflict. The pipeline returns that candidate only after commit.

```typescript
// ✅ CANONICAL — PostgreSQL enforces the version condition in the write statement.
const createPreferencesWriter = (tx: SqlClient): ReadingPreferencesWriter => ({
  save: async (entity, expected) => {
    const values: SqlParameter[] = [
      entity.ownerId, entity.theme, entity.fontSize.amount,
      entity.fontSize.unit, entity.lineHeight.value,
    ];

    const result = expected === null
      ? await query(tx, "preferences.insert", `
          INSERT INTO reading_preferences
            (owner_id, theme, font_size_amount, font_size_unit,
             line_height_ratio, version)
          VALUES ($1, $2, $3, $4, $5, 1)
          ON CONFLICT (owner_id) DO NOTHING
          RETURNING version
        `, values)
      : await query(tx, "preferences.update", `
          UPDATE reading_preferences
             SET theme = $2, font_size_amount = $3, font_size_unit = $4,
                 line_height_ratio = $5, version = version + 1
           WHERE owner_id = $1 AND version = $6
          RETURNING version
        `, [...values, expected]);

    const row = result.rows[0];
    if (row === undefined) {
      return { status: "version-conflict" };
    }
    if (!isVersion(row["version"])) {
      throw new CorruptPreferencesError(entity.ownerId, new Error("Invalid saved version"));
    }
    return { status: "saved", version: row["version"] };
  },
});
```

PostgreSQL re-evaluates an `UPDATE` predicate after a competing writer commits
under `READ COMMITTED`. This pattern uses no preliminary `SELECT FOR UPDATE`.
The database still takes the locks needed for the writes and uniqueness checks.
[PostgreSQL Transaction Isolation](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)

### 2. Claim a submission, then save and record the result atomically

In this example, `save_reading_preferences_requests` has a unique key on
`(owner_id, request_key)`. The dedicated table scopes those keys to this
operation. A shared table also needs the operation in the unique key. The
protected entry supplies the actor and a decoded command; the form assigns
one request key per logical submit.

The claim insert uses `ON CONFLICT DO NOTHING`. If it loses, a separate
`SELECT` in `READ COMMITTED` reads the winner's committed fingerprint and
outcome. Decode stored outcomes to the closed save union before replaying.
A missing or incomplete outcome for a committed claim is a storage integrity
error. The completion update targets the claimed key and fingerprint, requires
an unfinished row, and must affect exactly one row.
[PostgreSQL Read Committed](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-READ-COMMITTED)

```typescript
// ✅ CANONICAL — the claim has exactly three variants; only replay carries a result.
export type SaveResult =
  | { readonly status: "saved"; readonly version: number }
  | { readonly status: "version-conflict" };

type Claim =
  | { readonly status: "claimed" }
  | { readonly status: "replayed"; readonly result: SaveResult }
  | { readonly status: "idempotency-key-conflict" };
```

```typescript
// ✅ CANONICAL — the outcome is decided inside the same transaction as the claim.
type MutationResult = SaveResult | { readonly status: "idempotency-key-conflict" };

export const saveReadingPreferences = async (
  pool: SqlPool,
  actor: AuthorizedActor,
  command: SaveCommand,
): Promise<MutationResult> => {
  const entity = ReadingPreferences.fromState(
    actor.id, command.theme, command.fontSize, command.lineHeight,
  );
  const fingerprint = createHash("sha256").update(JSON.stringify([
    "save-reading-preferences/v1",
    command.expectedVersion,
    entity.theme,
    entity.fontSize.amount,
    entity.fontSize.unit,
    entity.lineHeight.value,
  ])).digest("hex");

  const key: KeyScope = { ownerId: actor.id, requestKey: command.requestKey, fingerprint };
  return inTransaction(pool, async (tx): Promise<MutationResult> => {
    const claim = await claimRequest(tx, key);
    switch (claim.status) {
      case "replayed":
        return claim.result;
      case "idempotency-key-conflict":
        return claim;
      case "claimed": {
        const writer = createPreferencesWriter(tx);
        const result = await writer.save(entity, command.expectedVersion);
        await completeRequest(tx, key, result);
        return result;
      }
    }
  });
};
```

A retry uses the same key and the same normalized command, including the
expected version. A fresh edit uses a new key. This example persists both
`saved` and `version-conflict` as terminal outcomes so replay stays stable
after later edits. Retain the outcome for the supported retry window. Driver
failures are exceptions and roll back the claim. The callback's explicit return
type and exhaustive switch make an additional claim variant a compile error
until the pipeline handles it.

### 3. Preserve the failing stage and handle rollback explicitly

Use one checked-out connection for `BEGIN`, all work, and `COMMIT` or
`ROLLBACK`. In this example, `checkout` labels connection failures and
`tryRollback` returns `{ ok: true }` or `{ ok: false, cause }`.
The original work error is rethrown after a successful rollback. An error
while waiting for the commit response leaves the outcome unconfirmed, even
if the later cleanup attempt reports success.
[node-postgres Transactions](https://node-postgres.com/features/transactions)

```typescript
// ✅ CANONICAL — the transaction owner commits, rolls back, and controls client reuse.
export const inTransaction = async <T>(
  pool: SqlPool,
  work: (client: SqlClient) => Promise<T>,
): Promise<T> => {
  const client = await checkout(pool);
  let reusable = false;
  try {
    await query(client, "tx.begin", "BEGIN ISOLATION LEVEL READ COMMITTED");

    const result = await Promise.resolve()
      .then(() => work(client))
      .catch(async (cause: unknown) => {
        const rollback = await tryRollback(client);
        if (!rollback.ok) {
          throw new RollbackFailedError(cause, rollback.cause);
        }
        reusable = true;
        throw cause;
      });

    const commit = await query(client, "tx.commit", "COMMIT")
      .catch(async (cause: unknown) => {
        // Cleanup is best effort. It cannot establish the fate of a sent COMMIT.
        const rollback = await tryRollback(client);
        throw new CommitOutcomeUnknownError(
          cause,
          rollback.ok ? undefined : rollback.cause,
        );
      });

    if (commit.command === "ROLLBACK") {
      reusable = true;
      throw new StorageError("tx.commit", new Error("Server reported ROLLBACK"));
    }
    if (commit.command !== "COMMIT") {
      throw new CommitOutcomeUnknownError(new Error("Unexpected commit reply"));
    }

    reusable = true;
    return result;
  } finally {
    client.release(!reusable);
  }
};
```

Verify the contract against the real database with two concurrent submissions
for the same key, two distinct edits based on the same version, and a failure
after the entity write but before outcome recording. Also check that a retry
after an unacknowledged commit uses the original key and recovers the saved
outcome if the commit succeeded.
