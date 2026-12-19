---
name: authorize-metered-operation
description: Load this skill when implementing or reviewing an AI request, premium search, or other provider call that can incur a user or system cost.
---

# Metered Operation

## Hard Rules

- Do not call a paid provider before the server checks the current actor, resource scope, entitlement, and budget. A shared job uses its service scope and budget. Recheck on each tool execution that can incur a charge.
- Do not derive billing identity or the idempotency key from model text or an unchecked client field. Use the authorized operation, scope, and stable request or job identity. A reuse with different authorized input is a conflict.
- Do not turn a response callback into the only usage ledger. Reserve and claim before dispatch. Store the operation and its terminal usage durably. A retry or duplicate delivery reuses the saved outcome or joins the active claim.
- Do not hold a database transaction while calling the provider. Use the provider's idempotency contract where supported. Reconcile requests with uncertain provider outcomes before retrying them. Distinguish usage recording from the pricing decision.
- Do not treat a model step limit as a complete cost limit. Bound input, output, tool calls, time, and retries before invoking providers.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Paid operation | `*.use-case.ts` | `search-event-updates.use-case.ts` coordinates a scoped provider request. |
| Access policy | `*.policy.ts` | `premium-search-access.policy.ts` defines entitlement and budget decisions. |
| Durable meter | `*.port.ts` | `metered-operation.port.ts` declares claim and settlement behavior. |
| Usage outcome | `*.result.ts` | `metered-search.result.ts` declares denied, in-progress, completed, and uncertain outcomes. |

## Canonical Pattern

### 1. Perform a paid search under one durable claim

```typescript
// ❌ ANTI-PATTERN — cost and ownership are inferred after work starts.

// [Ordering] The provider can charge before entitlement or budget is checked.
const results = await searchProvider.search(modelQuery);
// [Ownership] A model-visible field chooses the account to charge.
await usage.record({ accountId: toolInput.accountId, results });
// [Idempotency] This request leaves no durable claim for retries.
return results;
```

```typescript
// ✅ CANONICAL — authorize the trusted scope before reserving any provider work.
export const searchEventUpdates = async (
  request: ScopedSearchRequest,
  dependencies: MeteredSearchDependencies,
): Promise<MeteredSearchResult> => {
  const permission = await dependencies.authorizeSearch(request.scope);
  if (!permission.ok) {
    return permission.denial;
  }

  // The key covers the authorized account, event, operation, and logical request.
  const operation = makeSearchOperation(permission.scope, request);
  return dependencies.meter.execute(operation, (claim) =>
    dependencies.provider.search(operation.query, claim.providerRequest),
  );
};
```

The meter atomically claims the operation and reserves budget before invoking the callback. Its contract returns a saved result or an in-progress outcome on duplicates. Reuse the provider request identity for reconciliation. Record usage and the terminal outcome once, including interrupted requests according to the agreed billing policy.

Test denial with zero provider calls, concurrent replay with one claim and one settlement, conflict for a reused ID with different normalized input, and reconciliation after an uncertain provider response.
