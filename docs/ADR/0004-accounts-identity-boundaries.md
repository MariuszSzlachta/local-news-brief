---
status: in-force
---

# 0004. Keep account identity behind task-specific ports

## Context

Accounts handles mailbox lifecycle, proof, and sessions through an identity provider. The provider's transport, response shape, and cookie grammar can change independently of the flows that use them.

## Decision

Use application-owned ports for mailbox lifecycle, proof, live identity, and session effects. Adapters validate provider responses for the exact operation. Only the session adapter interprets provider cookie candidates. Presentation receives a prepared effect and owns the HTTP response.

Read authorization from the live session on each request. Multiple consumers of the same access snapshot share the request-local read. Represent anonymous, authenticated, and unavailable as distinct states, and keep enrollment availability separate from identity.

## Consequences

Pages consume an access snapshot without depending on provider payloads. Revocation is observable on a subsequent request. Provider failures remain explicit and request-local memoization does not extend authority across requests.
