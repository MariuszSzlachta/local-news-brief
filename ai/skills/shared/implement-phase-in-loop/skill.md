---
name: implement-phase-in-loop
description: Load this skill when coordinating the ordered delivery of an approved feature phase with multiple implementation slices.
---

# Deliver a Feature Phase

## Hard Rules

- Do not open a new feature phase from an unapproved or mutable plan. Use the approved version-two JSON plan. Existing version-one plans remain readable by the phase commands.
- Do not reorder bullets or edit beyond the current bullet's scope. Accept one bullet at a time after its independent review and current report pass. Keep later check inputs for the verification stage.
- Do not reuse a participant from the implementation as its phase reviewer. Run architecture review before final code review, with different reviewers and the same current revision. If the scoped revision changes, repeat both reviews and preserve the earlier evidence.
- Do not open documentation before final code approval. Use the exact documentation scope and task from the plan.

## Naming & File Contracts

| Role | File or assignment | Naming convention |
|---|---|---|
| Feature plan | `src/docs/plans/<phase-id>.json` | Use a kebab-case phase ID and the literal `$PWD/` for portable repository paths. |
| Bullet session | `nextBullet.sessionId` | Use the scope, task, operations, deletions, and ID reported by phase status. |
| Architecture review | `phase-architecture:<phase-id>` | Open with the exact `reviewScope` returned by phase status. |
| Final review | `phase-final:<phase-id>` | Open a fresh session with the same `reviewScope`. |
| Documentation | `documentation.scope` | Use the scope and task from phase status when the plan includes documentation. |

## Canonical Pattern

### 1. Accept each artifact at its own phase boundary

```bash
# ❌ ANTI-PATTERN — final approval cannot replace architecture review.
# [Order] Final review is being accepted before the prerequisite receipt.
npm run phase:log -- accept-final "$PLAN" "$FINAL_REVIEW_SESSION"
```

```bash
# ✅ CANONICAL — each step consumes the evidence from the preceding stage.
npm run session:log -- open-notes "$PHASE_ID" "$COORDINATOR" "$PHASE_TASK"
npm run phase:log -- open "$PLAN"
npm run --silent phase:log -- status "$PLAN"

# Repeat per approved bullet after its review and report are current.
npm run phase:log -- accept-bullet "$PLAN" "$BULLET_SESSION"

# Register independent reviewers and close their review sessions first.
npm run phase:log -- accept-architecture "$PLAN" "$ARCHITECTURE_SESSION"
npm run phase:log -- accept-final "$PLAN" "$FINAL_REVIEW_SESSION"

# Run this stage when the plan lists documentation.
npm run phase:log -- accept-documentation "$PLAN" "$DOCUMENTATION_SESSION"
```

Phase review covers `phaseScope`, including removals, even though its session
opens only on the current files returned in `reviewScope`. Finish when the
coordinator closes, the structured report is current, and
`npm run verify:phase-loop -- "$PLAN"` passes.
