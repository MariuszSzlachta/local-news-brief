---
name: record-review-round
description: Load this skill when registering, conducting, or closing an independent review of a checked repository revision.
---

# Record an Independent Review Round

## Hard Rules

- Check whether a direct type retains the same guarantees. Require JSDoc for essential non-obvious type relationships. Flag duplicate readonly modifiers, redundant aliases and files split solely to hold private details. Verify nested state stays protected. Follow [contract files](../../../rules/one-source-export.md).

- Read the saved design instructions for this reviewer. Reconstruct the invariant through unchanged callers and consumers. Challenge the author's choice with an independent counterexample, including a partial effect where applicable. Record your own acceptance decisions with [scoped evidence](../record-implementation-decision/skill.md) before approval. Reject a local improvement that leaves the same violation elsewhere in the flow.
- Trace each approved requirement to an assertion and its execution on this revision. Check the named negative case can actually fail. Block missing evidence and state any necessary scope amendment. Keep a phase receipt distinct from a review verdict.
- Do not review your own implementation or approve a revision that has changed. Register an independent reviewer after quality passes. Provide the exact scope, acceptance criteria, revision, session ID, and reviewer ID.
- Do not report style preferences as defects. Each finding names the broken contract, its location, and the observable impact or a reproducible example.
- Do not let the reviewer implement corrections. The implementer records the cause, correction, and prevention. A later reviewer confirms fixes on the current revision.
- Do not reuse a completed round for new findings. Record `NEEDS_CHANGES` with findings, `ABORTED` with its blocker, or `APPROVED` after confirming all outstanding findings. Preserve evidence from earlier rounds.

## Naming & File Contracts

| Role | Identifier or record | Naming convention |
|---|---|---|
| Reviewer | Registered participant | Use a fresh kebab-case ID for each round. |
| Finding | `<finding-id>` | Name the failure, such as `publication-conflict-loses-edit`. |
| Location | Scoped source | Specify a path and line or the exact unit being reviewed. |
| Verdict | Journal record | Use `APPROVED`, `NEEDS_CHANGES`, or `ABORTED`. |

## Canonical Pattern

### 1. Trace a concurrency defect to its correction

```bash
# ❌ ANTI-PATTERN — the finding leaves the implementer guessing.
# [Evidence] The location, violated contract, and impact are unspecified.
npm run session:log -- finding "$SESSION" "$REVIEWER" write-quality high \
  "repository" "Improve this" "Quality"
```

```bash
# ✅ CANONICAL — the finding ties one location to one observable failure.
npm run session:log -- finding "$SESSION" "$REVIEWER" publication-conflict-loses-edit high \
  "$REPOSITORY_LINE" \
  "The update predicate omits the expected edition version" \
  "Two editors start at version 7 and both writes report success"
npm run session:log -- verdict "$SESSION" "$REVIEWER" NEEDS_CHANGES \
  "The expected-version constraint is missing"
npm run session:log -- respond "$SESSION" "$IMPLEMENTER" publication-conflict-loses-edit \
  "The write checked edition identity only" \
  "Check the expected version in the atomic update" \
  "Exercise concurrent writes against the same edition version"
```

Before delegation, use `register "$SESSION" "$IMPLEMENTER" "$REVIEWER"
reviewer "$ASSIGNMENT"` and pass the registered IDs with the role instructions.
After correction, run quality again and register a fresh reviewer. That
reviewer confirms the finding against the new revision before approving.

```bash
npm run session:log -- confirm "$SESSION" "$NEXT_REVIEWER" \
  publication-conflict-loses-edit "$RECHECK_EVIDENCE"
npm run session:log -- verdict "$SESSION" "$NEXT_REVIEWER" APPROVED "$REVIEW_EVIDENCE"
npm run verify:review-round -- "$SESSION" "$NEXT_REVIEWER"
```

Every reviewer records their own retrospective.
