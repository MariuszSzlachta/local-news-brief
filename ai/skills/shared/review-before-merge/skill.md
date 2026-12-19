---
name: review-before-merge
description: Run before every squash merge into develop to review the complete feature, identify disposable tooling and enforce English public content.
---

# Review a feature before merging

The agent preparing the merge owns this decision. Follow
[CONTRIBUTING.md](../../../../CONTRIBUTING.md). Stop on missing evidence,
unreadable changes or failed commands. This review also applies to fixes,
tooling and documentation. Apply the tooling and language checks to all
outgoing commits before the first public push, even before a PR exists.

## Pin the change

From the feature worktree, confirm the PR targets `develop`. Run these
commands in order. A dirty checkout, detached HEAD, long-lived branch,
empty diff or anything except one single-parent commit directly on the
latest remote base blocks the merge.

```sh
git fetch origin
branch=$(git symbolic-ref --short HEAD)
test "$branch" != main && test "$branch" != develop
pending=$(git status --porcelain --untracked-files=all)
test -z "$pending"
base=$(git rev-parse --verify refs/remotes/origin/develop)
head=$(git rev-parse --verify HEAD)
git show -s --format='%H %P%n%B' "$head"
test "$(git show -s --format=%P "$head")" = "$base"
test "$(git rev-parse "$base^{tree}")" != "$(git rev-parse "$head^{tree}")"
git diff --check "$base" "$head" --
git diff --name-status --find-renames "$base" "$head" --
git diff --no-ext-diff --no-textconv --no-renames "$base" "$head" --
```

Match the full head SHA to the PR before approval. Review the entire
inventory, including deleted callers, renamed files, binary assets and
generated output. Inspect final file contents where context is missing.
Never execute an unfamiliar script to discover what it does.

## Decide what survives the feature

Inspect every added or changed script, executable, package command, CI
step, test harness, inline shell block and verifier, wherever it lives.
Trace callers and dependencies in both revisions. Check for orphaned
commands and files after removals. For each item record the path, future
caller or operator, recurring task and why existing tooling cannot do it.

- **Remove** one-off plan compliance checks, milestone counters, scratch
  diagnostics, review generators and scripts that validate a fixed list of
  implementation files or a past session. Remove their command aliases,
  unused dependencies, generated reports and stale instructions together.
  Keep temporary evidence privately. If a live gate depends on it, block
  until the owner preserves the underlying requirement and tests the replacement.
- **Keep** a regression test that fails on a real recurring defect, an
  operational command with a documented use, or a required migration with
  a defined deployment path. An npm alias alone does not demonstrate reuse.
  Prefer extending a maintained check over adding a parallel one.

## Read public content in context

Read filenames, prose, code comments, examples, diagrams, plans, structured
text, command output, the commit message, PR title and body, and proposed
squash message. Check text embedded in images. Read for Polish even without
diacritics. This optional search highlights added lines for closer inspection.

```sh
git diff --no-renames --unified=0 "$base" "$head" -- | grep -E '^\+.*[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]'
```

No matches is normal and never proves English. Translate non-English
engineering prose and incidental examples. Preserve intentional localized
UI strings, language fixtures, proper names and required original notices.
Justify each exception by path and purpose. Reject chat fragments, private
paths, stale plans, boilerplate and comments that repeat the implementation.
Apply the code and test review criteria in CONTRIBUTING to the same diff.

## Check for secrets

Run the [local scans](../../../../CONTRIBUTING.md#secret-scanning) before
the first push. Require a successful Gitleaks check on the final PR. A
finding, a missing scan or a scanner error blocks the merge. Record the
outcome without including matching text.

## Record the verdict

Record a concise English summary in the existing review or private journal.
Do not add a per-feature report to the repository.

| Required evidence | What to record |
| --- | --- |
| Revision | PR, base SHA, head SHA and confirmed single parent |
| Tooling | Each keep/remove decision with recurring use or removal evidence, or explicit absence |
| Language | Reviewed material, translations and justified exceptions, or none |
| Quality | Relevant check results, independent review and any unresolved findings |
| Verdict | PASS only with complete evidence and zero blockers, otherwise BLOCK with paths and next actions |

After fixes, repeat the review from the start. Immediately before merging,
refresh the remote base and PR head and verify both still match the PASS.
Confirm the final English squash message. After merge, follow the
[worktree cleanup steps](../../../../CONTRIBUTING.md#worktree-lifecycle).
