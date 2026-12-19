---
name: write-mutation-tests
description: Load this skill when writing tests, strengthening assertions or reviewing mutation evidence.
---

# Write Mutation Tests

## Hard Rules

- Read [mutation testing](../../../rules/mutation-testing.md). Choose a plausible single error from the business invariant. Predict the exact observer that should detect it before running anything.
- Use a passing immutable baseline, isolated production edit, type check and named behavioral assertion. Separate survival, no coverage, equivalence and infrastructure failures. Require independent confirmation of equivalence.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Mutation witness | `*.test.ts` or `*.test.mts` | Name the forbidden effect and trigger. |
| Targeted edit | Feature mutation registry | Bind the source path and one distinct expression to the exact witness name. |

## Canonical Pattern

### 1. Write Mutation Tests

```ts
// ❌ ANTI-PATTERN
assert.ok(response); // A limiter that always grants admission also passes.
```

```ts
// ✅ CANONICAL
await test("limited admission prevents enrollment", async () => {
  const fixture = createControlledEnrollment("limited");
  const response = await fixture.register();
  assert.equal(response.status, 429);
  assert.equal(fixture.createdCount(), 0);
  assert.equal(fixture.sentCount(), 0);
});
```

Invert the admitted decision in an isolated copy. The named test must fail at the expected observation. Include an allowed request so a permanently disabled service cannot pass. For a survivor, isolate missing stimulus versus weak observation, strengthen the public test, then repeat baseline and mutant. Record the actual evidence without sensitive payloads.
