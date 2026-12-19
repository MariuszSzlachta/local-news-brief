# Mutation testing

A green test only describes the implementation it ran against. A mutation deliberately changes **one production decision** and reruns the same tests. The question is whether a realistic wrong implementation can still satisfy them. The mutation is temporary. Never deliver a damaged source tree, rewrite the expected answer to match production or mutate the tests alongside the implementation.

## Before editing

1. Name the business promise, owning operation, earliest possible effect and final observer. Select an error a maintainer might plausibly introduce, especially an error from a review. Record the original expression, one replacement, the minimal distinguishing input, and the named test expected to fail. If two edits are necessary, define separate experiments.
2. Write an independent oracle. Derive expected values from the accepted contract or a controlled fixture. Do not copy the production formula, route builder, digest function or predicate into the expectation. Verify both the required result and a forbidden effect. Show a nearby allowed case too. Use two owners for ownership, equal and neighboring values for a boundary, and before/after observations for a transition.
3. Prove the unmodified selected tests pass on the same revision, configuration and fixture. A regression found on the baseline first needs its own failing reproduction and repair. An already failing test cannot kill a mutant.

## What to mutate

| Risk | One plausible defect | Required observation |
|---|---|---|
| Ownership | Remove the operation ID predicate | A stale releaser leaves the new owner's row intact, observed independently |
| Admission | Proceed on a limited decision | No identity write or mail and the expected rejection |
| Boundary | Replace greater-than by greater-than-or-equal | Exact byte limit accepted, one more rejected |
| Ambiguous execution | Convert unknown completion into a definite rejection | No success or replay, durable marker still owned after lost acknowledgement |
| Lifecycle | Invert pending or verified | Check the account, allowed operation and lack of an unauthorized effect |
| UI | Swap a destination or retry action | Follow the emitted URL to the actual fields, next action and accessible state |
| Retention | Stop after a page full of busy rows | Later eligible rows are reached within the stated bound |

Use isolated local copies, controlled clocks and disposable fixtures. Limit each run, restore by discarding the copy even on failure, and never target live services. Keep mutation execution serial for a shared fixture. Never place tokens, mail bodies, raw SDK failures or user identifiers in reports.

## Read the evidence

- **Killed** means a green baseline, valid compiling single change and the designated named behavioral assertion failing for the intended reason. Inspect the difference. A failed process alone proves nothing.
- **Survived** means the altered behavior still passes. Reproduce the difference at the public boundary, improve stimulus or observation, run the original again, then rerun the same mutant. Keep the historical witness. Never accept a score threshold in lieu of killing each required non-equivalent mutant.
- **Uncovered** means the altered decision was never exercised. Add a path that reaches it. Without coverage instrumentation treat this as a possible cause of survival. Do not guess coverage from exit status.
- **Invalid or inconclusive** includes stale or ambiguous edit, compiler error, broken import, unrelated assertion, crash, timeout, skipped, duplicate or absent witness. Fix the experiment. Never count it as killed.
- **Equivalent** requires a proof of indistinguishability over the permitted inputs and effects, including timing or persistence where relevant. Obtain independent review of a replacement experiment. No inline ignore or automatic exclusion.

For every decisive fix retain the invariant, revision, fixture, original and mutated expression, witness name, observed effect, disposition and any follow-up. Include every required mutant in the denominator. Preserve the first failure if a rerun corrects it. Run the targeted mutation suite for the affected feature when its phase provides one. The Accounts suite uses `npm run test:mutations`. Use the same evidence standard for additional integration experiments.
