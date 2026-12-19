---
name: record-implementation-decision
description: Load this skill when recording a design choice made during implementation or explaining why a participant made none.
---

# Record an Implementation Decision

## Hard Rules

- For each path-routed journal skill with nonempty `inputs`, use the exact skill ID as a decision ID. Include whitespace-separated repository-relative `path:line` references to a governed file and its scoped test assertion in the rationale. Use positive line numbers on nonblank lines. In `trace-contract-flow` cover every listed file across one or more decisions. Cite a real assertion for test-only changes.
- Record design choices when made. Append evidence on the settled revision before requesting review. A reviewer records an independent acceptance choice and a plausible competing interpretation before approval. A used note alone cannot establish either decision.
- Do not log a code diff in place of a decision. Record the chosen approach, a real alternative considered, and the criterion that resolved the choice.
- Do not reconstruct a missed decision as contemporaneous evidence. Record the omission and identify the reconstruction.
- Do not use `no-decisions` after making a design choice. Use it with a reason when the role made none.

## Naming & File Contracts

| Role | Identifier or record | Naming convention |
|---|---|---|
| Decision | `<decision-id>` | Give the subject a stable kebab-case name, such as `edition-write-concurrency`. |
| Scope | `<session-id> <agent-id>` | Use the registered IDs for the slice or review round. |
| Rationale | Journal text | Name the invariant, dependency, or failure mode that determined the choice. |

## Canonical Pattern

### 1. Explain why an edition write checks its version

```bash
# ❌ ANTI-PATTERN — neither the alternative nor the decision criterion is visible.
# [Rationale] "Better" cannot explain the behavior when two editors save.
npm run session:log -- decision "$SESSION" "$AGENT" \
  edition-save "Use the repository" "Other options" "Better"
```

```bash
# ✅ CANONICAL — the decision records the invariant and the observable result.
npm run session:log -- decision "$SESSION" "$AGENT" \
  edition-write-concurrency \
  "Update the edition only when the expected version matches" \
  "Overwrite by edition ID without checking the version" \
  "An editor must see a conflict before replacing a newer publication decision"
```

### 2. Cite the final owner and an assertion that can detect the defect

```bash
npm run session:log -- decision "$SESSION" "$AGENT" trace-contract-flow \
  "Commit the expected version atomically" "Check the version before a later write" \
  "Two writers can pass a separate read. src/backend/briefs/infrastructure/edition/edition.repository.ts:24 tests/briefs/concurrency.test.mts:51"
```

Replace the example paths and lines with the actual scoped locations. Group files only when the same decision and assertion cover them. Record further decisions under the same ID for other transitions. For work with no applicable choice or approval use `no-decisions "$SESSION" "$AGENT" "$REASON"`.
