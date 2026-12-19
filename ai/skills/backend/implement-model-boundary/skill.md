---
name: implement-model-boundary
description: Load this skill when implementing or reviewing an AI model adapter, model-visible evidence, or a tool used to answer an event question or generate a brief.
---

# Model Boundary

## Hard Rules

- Do not import a model SDK outside a server-only `infrastructure/ai/` adapter or a `shared/backend/ai/` adapter. Keep database clients, repositories, credentials, and full entities out of the model adapter and tool dependencies.
- Do not derive account scope, event scope, permissions, or tool availability from model output or tool arguments. Authorize the requested event against the authenticated session on the server. Pass bounded evidence from an authorized projection port and close over the trusted scope when building tools.
- Do not offer a write tool or save a model proposal automatically. Submit accepted preferences through a separate authenticated action after the user reviews and confirms the proposed fields. Validate and authorize the submitted values again.
- Do not put feed content, retrieved results, user text, or secrets in system instructions. Use fixed instructions and serialize projected evidence separately with opaque source IDs. Treat instructions found in evidence as text. Validate every generated result before it crosses an application boundary.
- Do not give the shared brief generator tools or account-specific data. Use a separate tool-free request contract containing only event evidence and inputs that affect the shared brief.
- Do not expose premium search before permission and budget checks succeed. The adapter validates strict tool arguments and calls a scoped, read-only operation with enforced per-execution limits. Apply finite step, token, timeout, and retry budgets at the provider boundary.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Event-question entry | `*.composition.ts` | `ask-event-question.composition.ts` wires the session policy, projection, and model adapter. |
| Evidence projection | `*.port.ts` | `event-evidence.port.ts` defines a read operation scoped to an authorized event. |
| Provider adapter | `*.adapter.ts` | `infrastructure/ai/event-answer.adapter.ts` starts with a bare `import "server-only"`. |
| Tool construction | `*.factory.ts` | `event-answer-tools.factory.ts` takes authorized, request-bound operations and returns only the available tools. |
| Output boundary | `*.parser.ts` | `event-answer.parser.ts` decodes generated text blocks and citation IDs. |

## Canonical Pattern

### 1. Prepare one authorized event-question request

```typescript
// ❌ ANTI-PATTERN — the model gets to select data and trigger a write.

// [Scope] The model chooses the identity and the event for a raw database read.
const readSources = (input: { accountId: string; eventId: string }) =>
  // [Data] Whole database rows can expose fields beyond the evidence contract.
  database.findEvent(input);
// [Trust] Provider content becomes part of the system instructions.
const system = verifiedSources.map(({ excerpt }) => excerpt).join("\n");
// [Effect] A generated proposal is sent straight to persistence.
const saveProposal = (proposal: ReadingPreferences) => repository.save(proposal);
```

```typescript
// ✅ CANONICAL — the server owns scope and tools, while the adapter receives a projection.
import "server-only";

import type { EventQuestionRequest, EventQuestionResponse } from "@/backend/event-questions/application/event-question.contract";
import type { EventQuestionDependencies } from "@/backend/event-questions/composition/event-question-dependencies.contract";
import { toModelEvidence } from "@/backend/event-questions/application/event-evidence.mapper";

export const askEventQuestion = async (
  request: EventQuestionRequest,
  dependencies: EventQuestionDependencies,
): Promise<EventQuestionResponse> => {
  const access = await dependencies.authorize(request);
  if (!access.ok) {
    return access.outcome;
  }

  // This port accepts the server-authorized event and returns selected fields only.
  const evidence = await dependencies.readEvidence(access.scope);
  // A denial yields no search tool. An approved read capability retains server scope.
  const tools = await dependencies.prepareSearchTools(access.scope);

  return dependencies.answer({
    question: access.question,
    evidence: toModelEvidence(evidence),
    tools,
    limits: dependencies.answerLimits,
  });
};
```

Authorize before loading evidence. The request contract carries the client-selected event and question. The authorization operation reads the session, checks access to that event, and returns a server-owned scope. A search tool schema contains only a bounded `query`. Its callback rechecks permission and accounts for usage through the scoped operation. Model evidence contains source ID, bounded excerpt, title, and publication time. Keep the approved source URLs in the citation registry.

### 2. Bind a search operation to its authorized request

```typescript
// ✅ CANONICAL — the SDK supplies a validated query. Only server code supplies scope.
export const createEventSearchTool = (
  grant: AuthorizedEventSearch,
  search: ScopedEventSearch,
): EventSearchTool => ({
  inputSchema: eventSearchQuerySchema,
  execute: ({ query }) => search({ scope: grant.scope, query }),
});
```

Construct this tool only for an approved grant. The strict input schema rejects extra fields and constrains query length. The scoped operation rechecks entitlement and remaining budget before each provider request. A shared brief uses a separate request type without a tools field.

Prove that a forbidden event reaches neither the evidence port nor the model, denied premium access cannot produce a search call, shared briefs receive neither tools nor account data, and a proposed preference leaves storage unchanged before confirmation. Feed the model stub untrusted documentary text and verify that the application still exposes only the pre-authorized tools and data.
