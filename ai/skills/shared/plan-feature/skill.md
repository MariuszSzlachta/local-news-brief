---
name: plan-feature
description: Load this skill when preparing the executable version-two plan for a new repository feature that needs approval before implementation.
---

# Plan a Feature

## Hard Rules

- Trace each public outcome through unchanged collaborators using [contract ownership](../../../rules/contract-ownership.md). Document independent provider and transport substitutions, the first possible effect and how it is confirmed. Resolve any incompatible reference before scope approval.
- Include test paths in the same bullet as their governed sources. Pin unchanged tests as references. Specify an independent assertion for each transition, including recovery after partial success. Name capacity budgets and a saturation experiment for workload changes. Keep local acceptance and release readiness separate.
- Do not plan against an undefined outcome. Resolve the product decision, inspect existing entry points and `$PWD/docs/architecture.md`, and identify which unit owns each rule before listing edits.
- Do not put unrelated work in the same bullet or use vague tasks such as "finish the backend". Give each bullet one observable outcome. Declare dependencies only on earlier bullets.
- Do not list a file without its action, public symbol, contract, and concrete ordered edits. Use `reference` for approved test fixtures that must stay unchanged.
- Do not describe tests as "add coverage". Specify the exact input and observable assertion for accepted, boundary, and rejected behavior that matters to the contract.
- Do not mix check mechanics into the implementation recipe. Put exact executable check IDs and approved argument lists in the verification section. Open the phase only after its verified plan is approved.

## Naming & File Contracts

| Role | File or field | Naming convention |
|---|---|---|
| Feature plan | `src/docs/plans/<phase-id>.json` | Use `schemaVersion: 2` and a kebab-case phase ID. |
| Architecture | `architecture.decisions` | Record the feature's decisions, owners, dependency direction, and relevant failure behavior. |
| Reviewable bullet | `bullets[].sessionId`, `dependsOn` | Use a unique outcome-based session ID and list earlier prerequisites. |
| File scope | `bullets[].files` | Use paths beginning with literal `$PWD/`. Assign `create`, `update`, `delete`, or `reference`. |
| Evidence | `testCases`, `testReason`, `checks` | Define behavior cases and record the scoped checks returned by the verification preview with exact arguments. |
| Documentation | `documentation.paths`, `reason` | List the affected docs or explain an empty documentation scope. |

## Canonical Pattern

### 1. Make a publication-policy slice executable

**❌ Anti-pattern**

```jsonc
{
  // [Scope] The bullet does not identify a domain decision or an output.
  "task": "Finish the edition backend",
  // [Evidence] The reviewer has no observable acceptance condition.
  "acceptanceCriteria": ["It works"]
}
```

**✅ Canonical**

The example below fixes one decision, names its inputs and public operation,
and shows each observable case. Obtain the planned checks using the
`--checks` routing preview with the same operations and files. Pass the
verified plan to the feature owner for approval.

```json
{
  "schemaVersion": 2,
  "phaseId": "edition-publication",
  "architecture": {
    "decisions": [
      "Keep the eligibility rule in a pure domain policy. A caller supplies the edition status and source availability. The policy returns the decision without reading or writing storage."
    ]
  },
  "bullets": [
    {
      "sessionId": "edition-publication-policy",
      "dependsOn": [],
      "task": "Define the eligibility decision for publishing a draft edition.",
      "acceptanceCriteria": [
        "A draft with accepted sources is eligible. A draft without sources and a nondraft edition are ineligible."
      ],
      "operations": [
        "name-backend-unit",
        "place-unit",
        "test-unit-behavior"
      ],
      "files": [
        {
          "path": "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.ts",
          "action": "create",
          "symbol": "default canPublishEdition",
          "contract": "canPublishEdition(isDraft: boolean, hasAcceptedSources: boolean): boolean returns true only when both inputs are true.",
          "steps": [
            "Declare a single arrow function named canPublishEdition that returns the conjunction of the two arguments.",
            "Export canPublishEdition as default."
          ]
        },
        {
          "path": "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts",
          "action": "create",
          "symbol": "No export",
          "contract": "Three top-level Node tests exercise the normal, boundary, and invalid cases.",
          "steps": [
            "Import test from node:test and strict assert from node:assert/strict.",
            "Import canPublishEdition from @/backend/briefs/domain/publication/publish-edition.policy.",
            "Call the policy with each listed pair and assert strict equality with the expected boolean."
          ]
        }
      ],
      "testCases": [
        {
          "path": "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts",
          "name": "accepts: a draft with accepted sources can be published",
          "input": "isDraft = true, hasAcceptedSources = true",
          "expected": "true"
        },
        {
          "path": "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts",
          "name": "handles: a draft with no accepted sources remains unpublished",
          "input": "isDraft = true, hasAcceptedSources = false",
          "expected": "false"
        },
        {
          "path": "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts",
          "name": "rejects: an edition that is no longer a draft",
          "input": "isDraft = false, hasAcceptedSources = true",
          "expected": "false"
        }
      ],
      "testReason": "The tests exercise the allowed combination and each independent reason for rejection.",
      "checks": [
        {
          "skill": "name-backend-file",
          "args": [
            "source",
            ".policy.ts",
            "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.ts"
          ]
        },
        {
          "skill": "name-backend-file",
          "args": [
            "test",
            ".policy.ts",
            "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts"
          ]
        },
        {
          "skill": "verify-unit-layout",
          "args": [
            "unit",
            "$PWD/src/backend/briefs/domain/publication"
          ]
        },
        {
          "skill": "verify-unit-test-cases",
          "args": [
            "$PWD/src/backend/briefs/domain/publication/publish-edition.policy.test.ts"
          ]
        }
      ]
    }
  ],
  "documentation": {
    "paths": [],
    "reason": "This domain decision has no separate user-facing workflow."
  }
}
```

```bash
npm run verify:feature-plan -- "$PLAN"
```

Before editing, apply [design review](../../../rules/design-review.md). Plan a negative compilation example and one realistic behavioral mutation per consequential decision. Locate ownership, alternatives, bounds and tests before assigning files.
