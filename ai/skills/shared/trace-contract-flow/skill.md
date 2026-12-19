---
name: trace-contract-flow
description: Load this skill when implementing or reviewing an application flow, a changed boundary, or its observable evidence.
---

# Trace a Contract Through Its Consumers

## Hard Rules

- Apply [contract ownership](../../../rules/contract-ownership.md) and [testing](../../../rules/testing.md). Name the last consumer before choosing the first type. Read unchanged collaborators. Block a broken invariant outside write scope and request the smallest scope correction.
- Trace a normal outcome, a rejection before work and a failure after the first possible effect. For reads, separate absence, empty, stale and unavailable where they differ. Name the single authority for each decision.
- Substitute a provider and a transport independently. If either changes an inner contract or its fixtures, move the leaked representation to its adapter. Document why each remaining broad primitive must stay open.
- Compare a simpler design against the same failure case. Reject namespace classes, redundant conversions and methods extracted only to meet a metric. Challenge each extra pass, nested branch and independent reason to change.
- Record the owner, rejected alternative, distinguishing counterexample, file locations and observable assertion. Reviewers independently reconstruct the flow and identify a mutation that would break that assertion.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Consumer capability | `*.port.ts` | Name the operation the application needs. |
| Policy | `*.policy.ts` | Name the invariant independently of transport. |
| Coordination | `*.use-case.ts` | Name the user action. |
| External translation | `*.adapter.ts` | Name the external capability. |

## Canonical Pattern

### 1. Preserve the certainty of an external write

```ts
// ❌ ANTI-PATTERN — the caller guesses whether retry is safe.
// [Ownership] A transport status is the entire port result.
type Publish = (edition: Edition) => Promise<number>;
// [Effect] A lost reply can follow an actual publication.
```

```ts
// ✅ CANONICAL — a caller can distinguish rejection from ambiguous completion.
type Publication =
  | { readonly state: "published"; readonly receipt: PublicationId }
  | { readonly state: "rejected"; readonly reason: "expired" | "withdrawn" }
  | { readonly state: "uncertain"; readonly operation: PublicationAttemptId };

export type PublishEdition = (edition: Edition, attempt: PublicationAttemptId) => Promise<Publication>;
```

A timeout after dispatch retains the attempt for reconciliation. A second adapter can return the same outcomes without manufacturing HTTP data. Observe the stored publication and the absence of a second write on retry.
