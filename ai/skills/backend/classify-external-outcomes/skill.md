---
name: classify-external-outcomes
description: Load this skill when adapting provider mutations, exceptions or acknowledgements.
---

# Classify External Outcomes

## Hard Rules

- Identify which stage can have changed state. Map a known provider code to an effect only when the operation contract proves it. Treat 429, 5xx, timeouts, malformed successes and unexpected codes separately.
- Keep a neutral public response separate from delivery, durable ownership and permission to retry. Check confirmation after the last write.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Provider translation | `*.adapter.ts` | Name the external capability. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Classify External Outcomes

```ts
// ❌ ANTI-PATTERN
if (error.status === 403) return { kind: 'invalid' };
```

```ts
// ✅ CANONICAL
export const classify = (failure: ProviderFailure): Effect => {
  if (failure.stage === "validation" && failure.code === "INVALID_ADDRESS") {
    return { kind: "not-applied", reason: "address" };
  }
  return { kind: "unknown", operationId: failure.operationId };
};
```

Exercise the same status on both sides of the first write. Verify durable state, retry eligibility, HTTP and the next read independently.
