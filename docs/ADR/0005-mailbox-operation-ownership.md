---
status: in-force
---

# 0005. Serialize overlapping work on a canonical mailbox

## Context

Enrollment, credentials, proof, sessions, and pending-account cleanup can change related state for the same mailbox. An external call can lose its response after the write commits.

## Decision

Share one mailbox reservation across enrollment, confirmation, sign-in, recovery, reset, and pending-account cleanup. Use a consistent canonical mailbox identity. Admission runs before the operation. Confirmation code reissue follows a successful guarded refresh of the pending account.

Distinguish a known outcome from a write whose effect is uncertain. Retain the durable reservation marker on uncertainty and keep later requests from repeating the operation until reconciliation. Keep recovery feedback neutral independently of the internal outcome.

## Consequences

Concurrent operations on one mailbox cannot make independent progress through the shared reservation. A failed response can leave the mailbox temporarily unavailable. Reconciliation requires observing durable state, which is covered by the [release acceptance procedure](../accounts-release.md#a3-before-accounts-release).
