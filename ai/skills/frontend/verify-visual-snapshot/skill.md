---
name: verify-visual-snapshot
description: Load this skill when comparing a fresh application capture with an approved screenshot for the same UI state.
---

# Verify a Visual Snapshot

## Hard Rules

- Do not substitute an old screenshot, copy the approved image into the capture directory, or regenerate the baseline to make comparison pass.
- Do not compare different routes, UI states, browser builds, viewports, device scales, fonts, or fixtures. Reproduce the approved conditions in the running app.
- Do not treat missing or invalid evidence as a visual pass. Record the mismatch or blocker. A changed design needs an approved replacement reference.

## Naming & File Contracts

| Role | File or path | Naming convention |
|---|---|---|
| Approved reference | `src/docs/visual/<feature>/<state>-<viewport>.png` | Use the exact reference named in the UI contract. |
| Current capture | `sessions/<session-id>/visual/<feature>/<state>-<viewport>.png` | Mirror the reference path after `visual/`. |
| Inputs | `<absolute-reference> <session-id>` | Pass the approved absolute path and the registered kebab-case session ID. |

## Canonical Pattern

### 1. Compare a freshly captured empty edition

```bash
# ❌ ANTI-PATTERN — the evidence would only prove that a file copies correctly.
# [Capture] A copied reference cannot show the current application state.
cp "$APPROVED_REFERENCE" "$SESSION_CAPTURE"
```

```bash
# ✅ CANONICAL — capture the specified state in the app before this comparison.
REFERENCE_PNG="$PWD/src/docs/visual/briefs/empty-desktop.png"
npm run verify:visual-snapshot -- "$REFERENCE_PNG" "$SESSION"
```

For that reference, save the new PNG to
`sessions/<session-id>/visual/briefs/empty-desktop.png`. The comparison
checks PNG integrity and exact bytes. Review a proposed replacement against
the requested UI change before treating it as the new reference.
