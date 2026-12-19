---
name: verify-structured-session-output
description: Load this skill when publishing a machine-readable session report from a settled journal and source revision.
---

# Publish a Structured Session Report

## Hard Rules

- Do not write or patch `report.json` manually. Export the versioned report from the journal after the final entry and after the scoped files settle.
- Do not claim completion from export success alone. Read the report status and blockers, then use the applicable implementation or phase gate.
- Do not invent a runtime identity or publish private reports as examples. The report carries local paths, participant IDs, and review evidence.

## Naming & File Contracts

| Role | File or field | Contract |
|---|---|---|
| Current report | `sessions/<session-id>/report.json` | Use the path printed by the exporter. |
| Historical report | `ai/session-logs/<session-id>/report.json` | The ID must resolve to one journal directory. |
| Runtime | Participant runtime field | Use the actual supplied platform ID or leave it null. |
| Status | Report field | `open` means a participant is still open, `blocked` means requirements remain, and `complete` means journal requirements are satisfied. |

## Canonical Pattern

### 1. Export after review and participant closure

```bash
# ❌ ANTI-PATTERN — report data is fabricated outside the journal.
# [Source] Setting a status by hand loses revision, participant, and check evidence.
printf '%s\n' '{"status":"complete"}' > "$REPORT_FILE"
```

```bash
# ✅ CANONICAL — export from the final journal and verify against that snapshot.
npm run session:log -- report "$SESSION"
npm run verify:session-output -- "$SESSION"
```

Plan use of this instruction with `journal` evidence before the participant's
final retrospective. The exporter reports the current artifact path and writes
the report atomically. If the artifact is missing or stale, settle the journal
and revision, then export again. Report any remaining diagnostic as evidence.
Use the synthetic `ai/skills/shared/implementation/report/fixtures/session-report.example.json` for demonstrations.
