---
name: implement-in-loop
description: Load this skill when implementing one approved code slice through verification and independent review.
---

# Implement One Code Slice

## Hard Rules

- Reuse precise named types. Give repeated projections a name and explain essential complex type constraints in JSDoc. Apply readonly once per level. Keep private supporting types and local implementation details with their owner. Follow [contract files](../../../rules/one-source-export.md).

- Apply [project conventions](../../../rules/contract-ownership.md) to touched units. Include type-only companions, consumer imports, direct unit evidence, repository integration modules and translated catalogs in scope. Review every closed branch for silent defaults and trace shared form constraints to the server.

- Read every path listed in the saved instruction inputs and trace unchanged consumers. Apply [contract ownership](../../../rules/contract-ownership.md). Treat each new abstraction, widened primitive, duplicated interpretation and effect boundary as a decision requiring evidence. Record the [decision and test anchors](../record-implementation-decision/skill.md) before requesting review.
- Do not edit outside the approved scope or let a tool decide the design. Identify the owner of the behavior, the input and result contracts, and the states the caller must handle before writing code.
- Do not nest branches when guard clauses can express independent exits. Keep the successful path readable from top to bottom and each function at one level of abstraction. Extract a function when it isolates a named responsibility or hides a detail the caller does not need.
- Do not use vague names such as `data`, `result2`, or `processThing` when the domain has a precise term. Use nouns for types, verbs for operations, meaningful predicates such as `canPublishEdition`, and units in names when they affect interpretation.
- Do not mask failures with a generic success or guess about side effects. Keep absence, a valid empty result, expected rejection, and unexpected failure distinct when they have different effects.
- Do not inspect check implementation to shape production code. Write to the agreed behavior and instruction patterns. Run machine checks after implementation.
- Do not approve your own work or reuse stale verification. After each fix, run the checks on the new revision and obtain independent confirmation. Stop after four review rounds and report unresolved findings.

## Naming & File Contracts

| Role | Identifier or artifact | Naming convention |
|---|---|---|
| Implementation slice | `<session-id>` | Name one reviewable outcome, such as `edition-screen-state`. |
| Callable operation | Named symbol | Use a verb plus its domain subject, such as `toEditionScreenState`. |
| State and results | Closed union | Name distinct states for what the caller can observe. |
| Review scope | Canonical absolute paths | Preview and open the same set of files, including approved removals. |

## Canonical Pattern

### 1. Make the state distinctions visible in the code

```typescript
// ❌ ANTI-PATTERN — nested conditions hide the distinction between absent and empty.
// [Naming] The function name does not state its result or responsibility.
const processData = (result: EditionReadResult) => {
  // [Flow] The success branch encloses another state decision.
  if (result.status === "found") {
    // [Flow] The reader must evaluate both branches to find the return.
    if (result.briefs.length > 0) {
      // [Contract] The caller receives a list instead of a named screen state.
      return result.briefs;
    }
  }
  // [State] Missing editions and empty editions both become null.
  return null;
};
```

```typescript
// ✅ CANONICAL — a named, flat transformation exposes all display states.
type BriefListItem = Readonly<{ id: string; title: string }>;
type EditionReadResult =
  | { readonly status: "not-found" }
  | { readonly status: "found"; readonly briefs: readonly BriefListItem[] };

type EditionScreenState =
  | { readonly status: "not-found" }
  | { readonly status: "empty" }
  | { readonly status: "ready"; readonly briefs: readonly BriefListItem[] };

export const toEditionScreenState = (
  edition: EditionReadResult,
): EditionScreenState => {
  if (edition.status === "not-found") {
    return { status: "not-found" };
  }

  if (edition.briefs.length === 0) {
    return { status: "empty" };
  }

  return { status: "ready", briefs: edition.briefs };
};
```

The brief list is already a public read projection. The view state can reuse
that immutable list.

Open the scoped journal before editing and record the selected instructions.
After editing, use the verification stage. Register all approved invocations
for one check before running it.

```bash
npm run session:log -- quality "$SESSION" "$IMPLEMENTER"
npm run session:log -- required-checks "$SESSION" "$IMPLEMENTER"
npm run session:log -- plan-check "$SESSION" "$IMPLEMENTER" "$CHECK_ID" "$APPROVED_ARG"
npm run session:log -- run-check "$SESSION" "$IMPLEMENTER" "$CHECK_ID"
```

Register the independent reviewer after the current revision passes. After
review and participant closure, export the final report and check both gates.

```bash
npm run session:log -- report "$SESSION"
npm run verify:session-output -- "$SESSION"
npm run verify:implementation-loop -- "$SESSION"
```

For a repair, reproduce the finding before editing. Follow [mutation testing](../../../rules/mutation-testing.md) for the witness and run the acceptance checks defined by the approved plan. Verify the Accounts design before opening an Accounts repair, and rerun its full acceptance suite before release.
