---
name: design-semantic-contracts
description: Load this skill when designing an application contract or carrying a validated value through another layer.
---

# Design Semantic Contracts

## Hard Rules

- Compare each projection with the direct named type at its owner. Keep operation-specific precision, name repeated projections and explain non-obvious guarantees in JSDoc. Avoid redundant readonly modifiers while preserving nested immutability. Follow [contract files](../../../rules/one-source-export.md).

- Place each public type in one adjacent named contract file with private component types. Avoid central type collections. Close every decision over a finite union with an exhaustive switch, never check or satisfies Record. A new accepted variant must force the owner to choose its behavior.
- For shared form semantics, project the same constraints into Zod schemas, HTML and translated guidance. Preserve explicit normalization and server validation.

- Derive each variant from a valid operation. Record what the consumer can rely on, including required arguments and the result correlated with that operation.
- Create refined values at their trust boundary. Reject structural widening, inherited optional bags and business contracts projected from a distant implementation.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Semantic capability | `*.port.ts` | Name what the consumer needs. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Design Semantic Contracts

```ts
// ❌ ANTI-PATTERN
type Input = { operation: string; mailbox?: string; source: string };
```

```ts
// ✅ CANONICAL
export type AdmissionInput =
  | { operation: "sign-in"; source: TrustedSource; mailbox: CanonicalMailbox }
  | { operation: "sign-out"; source: TrustedSource; mailbox?: never };
```

Compile one positive and one forbidden substitution against each real consumer. Confirm the diagnostic belongs to the forbidden expression.
