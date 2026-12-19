## Before starting any assignment

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Follow its branch, worktree,
code quality and English documentation rules throughout the assignment.
Check the current branch, working tree and existing worktrees before editing.
Work on a feature branch. Update it only by rebasing onto the latest
`origin/develop`. Never merge `develop` into a feature branch.

Before any PR lands on `develop`, squash the feature into one commit and
run [the pre-merge review](ai/skills/shared/review-before-merge/skill.md)
on the final revision, including documentation-only changes. Block the merge
without a current PASS. After merging, close out the feature's worktrees
as described in [CONTRIBUTING.md](CONTRIBUTING.md#worktree-lifecycle).

## Highest priority: code and architecture quality

Passing tests, linters, and verification scripts accounts for 10% of success. The remaining 90% comes from the quality of the code and its architecture. Before accepting a change, inspect responsibility boundaries, type precision, control flow, and failure handling directly. Fix quality problems you find even when every automated check passes.

Treat every proposed broad TypeScript `string` type as a **HUGE WARNING**. Apply the [narrow string types rule](ai/rules/narrow-string-types.md) before introducing or widening a string contract.

Apply [contract ownership](ai/rules/contract-ownership.md) from plan through review. For persistence and external calls apply [work under contention](ai/rules/traffic-and-persistence.md). Apply [Accounts boundaries](ai/rules/accounts-boundaries.md) to identity and its consumers. Include the relevant test files in scope, using references for unchanged evidence. Follow the [decision evidence format](ai/skills/shared/record-implementation-decision/skill.md) for path-routed instructions before requesting or approving review.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Product context

Read [the product brief](docs/product.md) before planning a feature or changing domain boundaries. Use it for user journeys, terminology, and proposed domain ownership. Use [the architecture guide](docs/architecture.md) for code organization and the approved feature plan for implementation scope.

## Source organization

- Under `src/`, do not create `utils/` or `helpers/` directories or name TypeScript files `*.util.ts` or `*.helper.ts`. The same suffix restriction applies to TSX. For generic array, object, or string operations, use Remeda or native APIs supported by the project, such as `structuredClone`, `Object.groupBy`, and `.at()`. Put business rules in an entity method or a purpose-named module under the owning `domain/`, such as `deduplicate-feed-items.policy.ts`.
- Define application regular expressions in `*.pattern.ts` and import them where needed. Keep RSS parsing and cleanup in their owning modules and import any patterns they use. Colocated `*.test.ts` and `*.test.tsx` may define their own test patterns.

## Implementation workflow

Select one prompt from `ai/agents/<role>.md` for the assignment. Use `architect` for planning and phase architecture review, `backend-implementer` or `frontend-implementer` for changes in one area, and `implementer` for shared, cross-layer, or repository tooling changes. Use `reviewer` for a slice, `final-reviewer` for the full phase, and `documentation` for approved documentation.

Pass the complete role prompt and the approved scope at dispatch. Resolve the prompt's `runtimeProfile` through the `select-agent-runtime` skill and use the registered journal identities. Load skills for the assigned entry point and the approved scope. Feature implementation starts with a verified and approved version-two plan.

Start each work session with `ai/skills/shared/record-agent-session/skill.md`. Use a notes-only journal for work without code changes. For implementation, use `ai/skills/shared/implement-in-loop/skill.md` and open the scoped journal before editing. Register every subagent before invoking it and pass the session ID and registered agent ID. Each participant records decisions and omissions and leaves a retrospective before handoff. Report any missed recording step explicitly. Complete an implementation slice only when `npm run verify:implementation-loop -- <session-id>` passes. Verify notes-only sessions with `npm run verify:session-log -- <session-id>`.

For an approved phase with ordered implementation bullets, follow `$PWD/ai/skills/shared/implement-phase-in-loop/skill.md`. Complete the phase only when `npm run verify:phase-loop -- "$PLAN"` passes.

## Definition of done

Do not claim an implementation is complete until every approved requirement is reflected in the code and backed by observable test evidence, and the affected behavior passes unit, integration, and end-to-end tests on the delivered revision. Use the [testing rules](ai/rules/testing.md) when planning, implementing, or reviewing code. An unimplemented requirement or a missing, skipped, failing, or unrun test suite leaves the implementation incomplete. Report the exact gap in the handoff.

Before feature work apply [design review](ai/rules/design-review.md). Use [mutation testing](ai/rules/mutation-testing.md) to verify consequential assertions.

Keep maintained project documentation in English under `docs/`. Record durable architecture decisions in `docs/ADR/`. Keep working plans local under `src/docs/plans/`.

For Accounts release, follow [the acceptance procedure](docs/accounts-release.md).
