---
name: evaluate-existing-solutions
description: Load this skill when selecting parsing, validation, normalization or serialization code.
---

# Evaluate Existing Solutions

## Hard Rules

- Compare the native primitive, the installed provider or package, and a custom alternative on identical fixtures. Inspect the pinned implementation. Record divergent cases and migration effects.
- Choose the smallest compatible composition. Keep application bounds explicit. Normalize only after checking transformations that could merge distinct identities.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Boundary decoder | `*.parser.ts` | Name the accepted input. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Evaluate Existing Solutions

```ts
// ❌ ANTI-PATTERN
const accepted = address.includes('@');
```

```ts
// ✅ CANONICAL
const mailboxSyntax = z.email().max(254);
export const readMailbox = (raw: string): MailboxResult => {
  const parsed = mailboxSyntax.safeParse(raw);
  if (!parsed.success) return { kind: "invalid" };
  return applyMailboxLimits(parsed.data);
};
```

Compare legacy data, unsupported characters, repeated separators and maximum lengths with the actual consumer. Keep a reproducible reason for every extra restriction.
