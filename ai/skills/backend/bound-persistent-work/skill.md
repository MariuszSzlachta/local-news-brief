---
name: bound-persistent-work
description: Load this skill for database access, remote operations, queues, migration, maintenance and resource limits under concurrency.
---

# Bound Persistent Work

## Hard Rules

- Apply [work under contention](../../../rules/traffic-and-persistence.md). State peak load, budget, fan-out and capacity across replicas. Identify the first exhausted resource and the response to excess work. Leave capacity unverified without measurements.
- Bound reads, wait times, retries, parallelism and batches. Check the actual plan, index and stable order. Preserve identity across retries. Use database time for shared windows and explicit units for elapsed durations.
- Commit a conditional claim before remote work. Never retain a database lock across provider latency. Release only the current owner's marker after a definite result. Name the reconciliation path for unknown execution or lost acknowledgement.
- Compare independent stored observations before and after contention. Include zero-row outcomes, rollback, timeout, lost COMMIT response, replay and resource cleanup after partial initialization.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Atomic operation | `*.repository.ts` | Name the storage invariant. |
| Read projection | `*.query.ts` | Name the bounded slice returned. |
| Resource limits | `*.config.ts` | Include units in value names. |

## Canonical Pattern

### 1. Preserve a claim across uncertain work

```ts
// ❌ ANTI-PATTERN — an exception can follow a successful remote write.
// [Race] Another worker can then repeat that write.
try { await deliver(message); } finally { await release(message.id); }
```

```ts
// ✅ CANONICAL — only confirmed ownership and a definite effect allow completion.
export const deliverClaim = async (claim: CommittedClaim, port: DeliveryPort): Promise<Disposition> => {
  const outcome = await port.deliverOnce(claim.operation);
  if (outcome.state === "uncertain") {
    return { state: "reconcile", operation: claim.operation };
  }

  return port.finishIfOwner(claim, outcome);
};
```

The adapter normalizes ambiguous delivery, lost acknowledgement and stale ownership separately. A crash leaves a recoverable record. Two concurrent workers with one key must yield at most one external effect.
