---
name: close-agent-session
description: Load this skill when a registered participant needs to close or resume their journal record before handoff.
---

# Close an Agent Session

## Hard Rules

- Do not close a participant on someone else's behalf or invent evidence to make a session pass. Record the participant's work and any open blocker.
- Do not use a retrospective to copy the journal's decisions, checks, or findings. Capture what worked, the actual omission or problem, and one concrete improvement.
- Do not change the report or prior review verdict to close a session. A later review uses a new round. A resumed participant keeps the previous retrospective and submits a fresh one at the next handoff.

## Naming & File Contracts

| Role | File or field | Contract |
|---|---|---|
| Retrospective | `sessions/<session-id>/<agent-id>-retrospective.json` | Pass the absolute path of a regular JSON file in that session. |
| Identity | `schemaVersion`, `sessionId`, `agentId` | Use version `1` and the registered kebab-case IDs. |
| Evidence | `whatWorked`, `problemsOrOmissions`, `nextImprovement` | Each field is nonblank text of at most 8,000 characters. These six fields make up the whole object. |

## Canonical Pattern

### 1. Close the participant with an accurate record

```bash
# ❌ ANTI-PATTERN — use of the closure gate does not supply missing evidence.
# [Evidence] The participant has yet to submit their retrospective.
npm run verify:session-log -- "$SESSION" "$AGENT"
```

```json
{
  "schemaVersion": 1,
  "sessionId": "edition-publication",
  "agentId": "edition-reviewer",
  "whatWorked": "Reproduced the duplicate-brief rejection against the reviewed revision.",
  "problemsOrOmissions": "The storage concurrency test was blocked because PostgreSQL was unavailable.",
  "nextImprovement": "Add a database fixture for two writers using the same edition version."
}
```

```bash
# ✅ CANONICAL — the journal records the retrospective before checking closure.
npm run session:log -- retro-json "$SESSION" "$AGENT" "$RETROSPECTIVE_FILE"
npm run verify:retrospective -- "$SESSION" "$AGENT"
npm run verify:session-log -- "$SESSION" "$AGENT"
```

Check the participant's journal evidence before submitting. If more work is
needed after closure, use `resume "$SESSION" "$AGENT" "$REASON"`. Report
remaining diagnostics with the specific evidence or participant still required.
