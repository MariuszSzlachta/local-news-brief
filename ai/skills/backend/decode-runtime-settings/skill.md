---
name: decode-runtime-settings
description: Load this skill when projecting environment keys, validating service settings, or composing a configured runtime.
---

# Decode Runtime Settings Once

## Hard Rules

- Apply [contract ownership](../../../rules/contract-ownership.md). Read the open environment at one edge. Construct an exact named input per subsystem. Avoid dictionary parameters, dynamic key helpers and handing unrelated settings to downstream consumers.
- Decode meaning in the field schema. Derive finite types from one catalog. Transform flags, units and role-specific validated key material once. Never follow shape-only parsing with a second hand-written catalog.
- Keep missing, blank, malformed and policy-forbidden separate. Collect independent field failures even when siblings fail. Evaluate dependent rules only with their own valid inputs. Preserve safe paths and codes without raw values.
- Use the actual driver's interpretation for effective connection properties. Construct resources only after all required results are valid. Keep deployment policy distinct from syntax and wiring.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Projected decoder | `*.schema.ts` | Name the subsystem and the environment it owns. |
| Settings assembly | `*.config.ts` | Name validated settings and units. |
| Dependency wiring | `*.composition.ts` | Inject ready values into the runtime. |

## Canonical Pattern

### 1. Preserve the tier through the consumer

```ts
// ❌ ANTI-PATTERN — every caller must reconstruct the catalog.
// [Names] A misspelled key compiles.
const read = (raw: Record<string, string | undefined>) => raw["ACCOUNTS_TEIR"];
// [Type] Even a successful parse leaves every spelling possible.
const environment = z.strictObject({ tier: z.string() });
```

```ts
// ✅ CANONICAL — one infrastructure schema owns the named input and its result.
import { z } from "zod";

export const readerEnvironment = z.strictObject({
  ACCOUNTS_TIER: z.enum(["local", "staging", "production"]),
  ACCOUNTS_PUBLIC_REGISTRATION: z.enum(["true", "false"]).optional(),
}).transform((fields) => ({
  tier: fields.ACCOUNTS_TIER,
  registrationRequested: fields.ACCOUNTS_PUBLIC_REGISTRATION === "true",
}));
```

Project only those keys at ingress. Derive the consumer parameter from `z.output<typeof readerEnvironment>["tier"]`. Map failures to their actual field paths. With a bad tier and an invalid origin report both syntax failures without assuming a deployment tier. A missing flag defaults closed. A valid request still needs deployment authorization.
