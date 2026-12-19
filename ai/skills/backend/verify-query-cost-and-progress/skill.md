---
name: verify-query-cost-and-progress
description: Load this skill when implementing persistence, retention, migrations or scheduled work.
---

# Verify Query Cost and Progress

## Hard Rules

- Derive a cost bound for selection, mutation, retries and contention separately. Read EXPLAIN (ANALYZE, BUFFERS) for read-only selections on disposable data. Check rows removed and heap work even for an index scan.
- Choose a stable indexed cutoff and deterministic cursor. Recheck eligibility on write. Prove progress across runs with more than a page of busy owners. Never expire ownership by age alone.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Retention selection | `*.repository.ts` | Name the lifecycle invariant. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Verify Query Cost and Progress

```ts
// ❌ ANTI-PATTERN
await db.deleteFrom("sessions").where("expiresAt", "<", cutoff).execute();
```

```ts
// ✅ CANONICAL
const page = await tx.selectFrom("session").select(["expiresAt", "id"])
  .where("expiresAt", "<=", databaseCutoff)
  .orderBy("expiresAt").orderBy("id").limit(scanBudget).execute();
await processOwnedPage(page, databaseCutoff, deletionBudget);
```

Run with nothing expired, a large backlog, a busy first page and a concurrent renewal. Record what advances the next scan when no row was deleted.
