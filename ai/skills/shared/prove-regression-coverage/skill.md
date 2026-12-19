---
name: prove-regression-coverage
description: Load this skill when turning a finding or defect into an executable test.
---

# Prove Regression Coverage

## Hard Rules

- Reproduce the observed failure on the baseline. State the minimum trigger and independently expected public result, durable observation and forbidden effect.
- Retain a real consumer in the test. Verify intended assertion failure on the old revision and success after repair. Follow the mutation testing rule for a plausible reintroduction.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Regression witness | `*.test.ts` | Name the behavior and condition. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Prove Regression Coverage

```ts
// ❌ ANTI-PATTERN
assert.equal(response.status, 303);
```

```ts
// ✅ CANONICAL
assert.equal(response.headers.get("location"), "/access?mode=recover&status=invalid");
assert.deepEqual(nextScreen.fields.map(field => field.name), ["email"]);
assert.equal(deliveries.length, 0);
```

A status code is insufficient when the wrong destination is also a redirect. Keep an independent expected value and test the next usable action.
