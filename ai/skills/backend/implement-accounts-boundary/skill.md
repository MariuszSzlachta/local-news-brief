---
name: implement-accounts-boundary
description: Load this skill for Accounts identity, admission, session, recovery, native HTTP, routing, maintenance and UI changes.
---

# Implement an Accounts Boundary

## Hard Rules

- Follow [Accounts boundaries](../../../rules/accounts-boundaries.md). Trace the relevant command from registry through response and live client state. Keep canonical routing, method, source, bounded decode and admission in order. Include sign-out and direct calls.
- Separate mailbox, proof and session capabilities. No cookie tuples, header lines, SDK types, session flags or status-code interpretation in application, domain or shared core. Keep a request-local prepared effect at the web edge.
- Decode provider results once per operation. Require evidence for each no-effect classification. Unknown or partially confirmed work retains the marker. Keep credentials, raw errors and private state out of redirects, logs and fixtures shared between users.
- Validate the transport effect before publishing success. Keep issue and clear distinct, with one grammar and shared settings. Verify revocation against the original live identity. A failed delivery after a confirmed write needs its own recovery path.
- Compare the application outcome, reservation, provider state, emitted response and subsequent browser read. Reject disagreement even when a local change preserves the ordinary response.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Semantic capability | `*.port.ts` | Name only the capability the consumer uses. |
| Provider integration | `*.adapter.ts` | Keep SDK error classification by operation. |
| HTTP intent | `*.presenter.ts` | Choose one closed intent per outcome. |
| Wire output | `*.factory.ts` | Construct the response from a prepared effect. |

## Canonical Pattern

### 1. Keep session syntax out of sign-in

```ts
// ❌ ANTI-PATTERN — provider syntax determines ownership release.
// [Port] Every alternate session implementation must manufacture cookies.
type SignIn = (input: Credentials) => Promise<readonly string[]>;
// [Timing] A later validator can still refuse the published success.
```

```ts
// ✅ CANONICAL — an adapter prepares the request-local effect before returning issued.
type SignInOutcome =
  | { readonly state: "issued"; readonly reader: ReaderId }
  | { readonly state: "rejected"; readonly effect: "none" }
  | { readonly state: "uncertain"; readonly attempt: AttemptId };

export type SignIn = (input: Credentials, attempt: AttemptId) => Promise<SignInOutcome>;
```

The request-scoped adapter owns the prepared change until the matching success intent consumes it once. Discard it on every other path. Never store it in a shared runtime. Try empty issuance, duplicate SameSite and an unsupported Priority on clear. None can produce definite success followed by a contradictory factory rejection.
