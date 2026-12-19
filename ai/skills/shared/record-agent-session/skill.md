---
name: record-agent-session
description: Load this skill when opening a repository work session or registering a participant whose work must appear in its journal.
---

# Record an Agent Session

## Hard Rules

- Do not edit before opening the journal with the agreed operation IDs and absolute file scope. Use a notes-only session for work without code changes.
- Do not delegate before registering a unique participant ID, parent, role, and assignment. Pass the session ID and participant ID when launching.
- Do not record credentials, private payloads, or full conversations. Record the observed result, omission, or recovery. A skipped instruction creates a violation that needs evidence of recovery.
- Do not put quality-check commands in coding instructions. Record instruction usage and let the verification stage resolve its checks separately.

## Naming & File Contracts

| Role | Path or identifier | Naming convention |
|---|---|---|
| Session | `sessions/<session-id>/` | Use a kebab-case name that identifies the work. |
| Participant | Journal record | Use a unique kebab-case ID within the session. |
| Approved removal | `--remove=<absolute-path>` | Include the path when opening the session. The file must still exist. |

## Canonical Pattern

### 1. Register a participant before assigning work

```bash
# ❌ ANTI-PATTERN — the journal would attribute the work to an unregistered ID.
# [Registration] Logging a result cannot replace registering the participant.
npm run session:log -- used "$SESSION" "$SUPPORT_AGENT" "$SKILL_ID" "$RESULT"
```

```bash
# ✅ CANONICAL — open the scope, then register the person doing the work.
npm run session:log -- open "$SESSION" "$IMPLEMENTER" "$TASK" \
  --operation=implement "$ABSOLUTE_SOURCE"
npm run session:log -- register "$SESSION" "$IMPLEMENTER" "$SUPPORT_AGENT" \
  support "$ASSIGNMENT"

# The participant uses their own ID for instruction evidence.
npm run session:log -- plan "$SESSION" "$SUPPORT_AGENT" "$SKILL_FILE" journal
npm run session:log -- used "$SESSION" "$SUPPORT_AGENT" "$SKILL_ID" "$RESULT"
```

Use `open-notes "$SESSION" "$AGENT" "$TASK"` in place of `open` for notes-only
work. Register an independent reviewer with role `reviewer` after the current
revision passes the quality stage. Each participant closes with their own
retrospective.

```bash
npm run session:log -- skipped "$SESSION" "$AGENT" "$SKILL_ID" "$REASON_AND_IMPACT"
npm run session:log -- violation "$SESSION" "$AGENT" "$VIOLATION_ID" "$OMISSION"
npm run session:log -- recovered "$SESSION" "$AGENT" "$VIOLATION_ID" "$RECOVERY_EVIDENCE"
```
