# Contributing to Local News Brief

## Where changes land

Start every change from the latest `develop` on a short-lived feature branch.
This includes fixes, documentation, tooling and urgent production repairs.
Use a descriptive name such as `codex/feature/brief-archive`. Open a pull
request against **develop**. GitHub may suggest `main`, so check the base.

Keep each pull request focused on one independently reviewable outcome.
Explain the problem, the decision and how to reproduce the result.
Never push directly to `develop` or `main`, force-push them or delete them.

## Updating and landing a feature

1. Fetch `origin` and start from `origin/develop`. Check for unpublished
   local work before choosing the base. Coordinate with its owner if your
   change depends on it. Never reset someone else's branch.
2. With a clean feature worktree, run `git fetch origin` followed by
   `git rebase origin/develop`. Never update a feature with a merge commit
   or a merge-based pull. Resolve conflicts with both changes in mind.
   Abort the rebase if the intended behavior is unclear.
3. Before merging, use `git rebase -i origin/develop` to squash the feature
   into one commit with a meaningful English subject. Skip this step if
   the branch already has one commit directly on the current base.
   Coordinate rewrites with collaborators. For a published feature, verify
   the remote tip is the one you reviewed and use an explicit
   `--force-with-lease=<ref>:<expected-sha>` only on that feature.
4. Rerun affected checks and obtain review on the final revision. Complete
   the [pre-merge review](ai/skills/shared/review-before-merge/skill.md).
   Use **Squash and merge** into `develop`. If either tip changes, repeat
   the preparation and review against the new pair of commits.

## Worktree lifecycle

- Check `git worktree list --porcelain` before allocating a directory.
  Reuse the feature's checkout when available. Create another linked
  worktree only for concurrent work that needs isolation. Record its owner,
  path, branch and purpose in private session notes. Avoid idle copies of
  dependencies, build output and browser artifacts.
- Coordinate one writer per worktree. Retire temporary verification
  checkouts when their results are saved. The feature owner accounts for
  **every** associated worktree after the PR merges into `develop`.
- Fetch and confirm the merged PR's base, reviewed head and resulting
  commit on `origin/develop`. Check that the local head has no later or
  unrelated work. Squashing changes commit IDs, so branch ancestry alone
  cannot identify completed work. Check dependent PRs and active users.
- Stop owned processes. In each candidate run
  `git status --short --branch --untracked-files=all --ignored`. Preserve
  private journals, local settings and all other irreplaceable files outside
  the checkout. Leave dirty, locked, shared or uncertain worktrees in place
  and report the path, owner and reason.
- From another checkout, run `git worktree remove "<path>"` for each
  confirmed disposable linked worktree. Never force removal, delete the
  primary checkout or bulk-delete directories. Recheck `git worktree list`
  and record removals and outstanding exceptions in the handoff. Branch
  deletion is a separate decision.

## What reviewers check

Both long-lived branches must be suitable for public inspection. Apply the
same standard to public feature branches, commit messages and PR discussions.

- Follow a user action through the code. Identify who owns each rule, where
  input becomes trusted and what the caller observes on failure. Prefer
  precise types and direct control flow. Remove unused abstractions, repeated
  validation, speculative options and comments that restate the code.
- For behavior changes, show the relevant unit, integration and end-to-end
  assertions on the proposed revision. Include a realistic failure case.
  For documentation, check links and reproduce any instructions that changed.
  Review the diff even when every automated check passes.
- Write documentation, plans, comments and examples in English. Preserve
  translated interface copy and fixtures that exercise localization. Keep
  a plan only when it guides work or explains a decision. Distinguish planned
  features from behavior a reader can try today.
- Give every file a clear purpose and owner. Keep credentials, personal paths,
  editor settings, test output, chat transcripts and private review journals
  out of Git. Review generated files and third-party assets for provenance
  and reproducibility. Inspect the complete staged diff before the first push.

## Secret scanning

Install [Gitleaks CLI 8.30.1](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1).
Run these checks at the repository root before pushing. The first checks
staged changes. The second covers history reachable from local refs.

```sh
gitleaks git --staged --redact=100 --ignore-gitleaks-allow --gitleaks-ignore-path=.git .
gitleaks git --log-opts=--all --redact=100 --ignore-gitleaks-allow --gitleaks-ignore-path=.git .
```

The Gitleaks job checks all fetched history. Pull requests use the base
branch's configuration. Review any changes to the scanner or its exceptions.
Keep exceptions specific to a rule, file and known synthetic value. Stop on
a finding, handle it privately and rotate any exposed credential. Never
paste the value into a PR or log.

## Staging and production

Only a release pull request targets **main**. The release owner selects a
verified `develop` commit, records its full SHA in the PR and prepares a
short-lived release branch from `main` with that exact source tree. Make all
corrections through a feature PR to `develop`, then refresh the candidate.

1. Compare the candidate and selected source with
   `git diff --exit-code "$SOURCE_SHA" "$CANDIDATE_SHA" --`. Block the release
   on any difference, missing check or unresolved review finding.
2. Squash the approved release into `main`. Include the source SHA in the
   commit body. Repeat the comparison against the resulting `main` commit.
3. Build once from that commit and deploy the artifact to staging. Record
   its digest, commit SHA, migration requirements and smoke test results.
4. After staging approval, tag that exact commit with a version such as
   `v1.2.0` and promote the same artifact digest to production. Never deploy
   a moving branch tip to production. On failure, stop promotion and use
   the previous approved artifact only if the database remains compatible.
