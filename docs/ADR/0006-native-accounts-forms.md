---
status: in-force
---

# 0006. Keep account forms native and centralize responses

## Context

Account access must work through native browser navigation. Route dispatch, error status, privacy headers, and navigation destinations need to agree across forms and clients.

## Decision

Keep a shared literal route registry and submit native forms to one operation dispatcher. Validate the canonical path and method before resolving the Accounts runtime. Decode bounded input at the transport boundary and use one response factory for status, headers, and navigation.

For HTML navigation, return localized `429` and `503` documents with a fixed GET return link. Preserve the status and the retry header where applicable. Keep the native sign-in form in the initial document. Streaming remains available elsewhere in the application.

## Consequences

Signing in and handling admission failures work with scripting disabled. Presentation owns the transport contract, so use cases can return domain outcomes independently of HTML and HTTP.
