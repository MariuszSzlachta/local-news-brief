---
name: design-responsibility-boundaries
description: Load this skill when dividing a use case, controller, view model or configuration module into operations.
---

# Design Responsibility Boundaries

## Hard Rules

- Group private variants with their public contract and short aliases with their sole consumer. State what changes independently before extracting a file. Remove forwarding abstractions and duplicate state representations when one owner suffices. Follow [contract files](../../../rules/one-source-export.md).

- Put public entry points before implementation details. Give independent queries a named owner and keep transaction control with the caller. Group integration assertions by repository.
- When extracting logic, plan its adjacent contract and direct tests in the same scope. Apply this to backend and frontend modules. A pure declaration or a mechanical view can cite an existing consumer assertion.

- List the independent changes that can reach the module. Change one provider and one business rule on paper. Keep translation at the edge and decisions with the owning capability.
- Reject all-static containers, identity wrappers and forwarding layers. A shorter function still fails if its parent coordinates unrelated policies.
- Apply [design review](../../../rules/design-review.md) and [observable evidence](../../../rules/testing.md). Include the unchanged consumer in verification.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Use case | `*.use-case.ts` | Name one observable action. |
| Evidence | `*.test.ts` | Name the observable behavior and distinguishing condition. |

## Canonical Pattern

### 1. Design Responsibility Boundaries

```ts
// ❌ ANTI-PATTERN
class AccessPolicy { static parseCookie() {} static decideLimit() {} static sendCode() {} }
```

```ts
// ✅ CANONICAL
export const requestCode = async (input: CodeRequest, ports: CodePorts): Promise<Outcome> => {
  const decision = await ports.admit(input.source, input.mailbox);
  if (decision.kind !== "allowed") return decision;
  return ports.issue(input.mailbox);
};
```

Swap the provider and transport independently. The policy tests must not import either implementation.

### 2. Compare independent changes in a sign-in operation

```ts
// ❌ ANTI-PATTERN
const admission = (used) => used < 20;
const committed = (reply) => reply.rowsAffected === 1;
const sessionEffect = (credential) => ["Set-Cookie", credential];
```

All three functions are short. A change to the rate budget, database acknowledgement format or web session representation independently requires editing this application module. The admission policy owns the budget. The repository confirms durable effects. The web adapter prepares the response from a validated session effect.

```ts
// ✅ CANONICAL
const signIn = async (input: SignInInput, ports: SignInPorts): Promise<SignInOutcome> => {
  const decision = await ports.admit(input);
  return decision.kind === "admitted" ? ports.issue(input) : decision;
};
```

Check that a denied admission skips session issuance. Then change each of the three underlying decisions in isolation and name the affected owner. The semantic-port check identifies the header in the first case. The reviewer accounts for the persistence and budget decisions and checks that the second case still composes one action.
