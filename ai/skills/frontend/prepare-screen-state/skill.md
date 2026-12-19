---
name: prepare-screen-state
description: Load this skill when mapping public state, parsing navigation, preparing actions, rendering screens or observing browser outcomes.
---

# Prepare Screen State for Its Consumers

## Hard Rules

- Use typed next-intl catalogs owned by the feature for every visible and accessible string. Supply the active translator to view models. Keep Server and Client Components on the same locale and format dates, numbers and plurals through locale-aware APIs. Track all keys across locales.
- Require compile-time exhaustiveness for modes and feedback. Pair navigation and status decisions with direct assertions, including absent actions and the accessible role.

- Apply [contract ownership](../../../rules/contract-ownership.md). Normalize scalar query values once in a pure model. Reject repeated, incompatible and unknown values safely. Do not recover secrets or prefill credentials from a query.
- Keep navigation, field selection, feedback and copy with the consumers that change them. Use a typed registry for destinations. Pass closed actions and narrow props to leaves. Keep dependencies out of the model that its layer cannot import.
- Distinguish anonymous, unavailable and authenticated. A retry cannot submit sign-out. Give closed enrollment priority over a forged success state. Keep one accessible status renderer with explicit alert versus polite semantics. Use direct style variants instead of coupling to child markup.
- Preserve native submission, label association, descriptions, autocomplete, keyboard access and named landmarks. Verify final status after loading and independently expected method and destination.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Scalar query owner | `*.validator.ts` | Name the accepted navigation input. |
| Prepared action | `*.view-model.ts` | Use a discriminant for permitted actions. |
| Screen | `*.view.tsx` | Compose prepared leaves and shared status. |
| Native form | `*.form.tsx` | Render only the selected fields. |

## Canonical Pattern

### 1. Make an unavailable session incapable of signing out

```ts
// ❌ ANTI-PATTERN — contradictory actions are representable.
// [Authority] Rendering code must infer what is allowed.
type Action = { retry?: string; signOut?: string };
```

```ts
// ✅ CANONICAL — derive the destination from the registry at the action owner.
export type SessionAction =
  | { readonly state: "unavailable"; readonly retry: typeof accountsRoutes.pages.account }
  | { readonly state: "active"; readonly submit: typeof accountsRoutes.forms["sign-out"] };
```

Observe the final main region and its actual retry request during a provider outage. A loading notice or a URL change alone cannot establish the screen outcome.
