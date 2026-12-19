# Design before implementation

Start from an observable user action. Before touching implementation, attach the design to the approved plan. Record the capability owner, clients and forbidden dependencies, public input and output, impossible combinations, last possible effect, recovery after partial completion, simplest alternative, existing solutions assessed, bounded cost, distinguishing tests and ownership of configuration. Obtain independent architectural review. Passing a schema check alone cannot authorize an edit.

Keep ownership and the counterexample current as files move. A design change requires another review. The phase plan controls edit scope.

For Accounts, use `ai/skills/shared/contracts/accounts-design.json` and the adjacent obligations registry. Run `npm run verify:design` before work. Obtain acceptance through the independent review gate.

- A module has a coherent reason to change. Write down what changes if the SDK, public transport, limits or workflow change. Reject unrelated changes to the same module. Use a class only for state, lifecycle or an invariant it enforces. Keep private helpers and constants close to their owner. A single public operation may expose its associated types.
- Use a library or platform capability after checking actual compatibility on valid, legacy, malformed and boundary values. Justify any custom parser with a failing vector and a bounded algorithm. Keep a single decode authority. Never rely on syntax matching alone to establish equivalence.
- Name policy literals by meaning and unit. Document source, valid range, consequences and rollout constraints where the decision lives. Keep intrinsic protocol names, small structural numbers and typed column names local. Avoid shared bags of unrelated constants.
- Verify work bounds at realistic cardinalities, including no matches, a full page of blocked rows, failure after committed work and a second pass. Keep maintenance off request transactions. Require evidence of progress and query plans with row counts, filter work and buffers. Never infer cost from LIMIT.
- Local allocation is permissible for bounded accumulation when the accumulator is owned by a single invocation. Do not mutate arguments, aliases, captured state or objects already published. A private array builder may append locally. No repeated copying of a growing list in loops, reducers or recursion.

Mandatory checks should reject precise violations. Treat heuristic findings as prompts for a concrete alternative and reviewed evidence. Do not silence a rule or move code merely to change its path. Require a positive and a negative fixture for each new rule.

The Accounts runtime owner may transition its own declared private instance field in a directly owning method. Its directly exported factory returns only the named acquisition and terminal close functions through the declared owner contract. The source rule checks the returned shape. Review the capability implementations and their typed results for escape of the class, its instances and mutable resources. Record why transient construction may retry after confirmed cleanup, how failed cleanup blocks another acquisition, and which observation proves no resource is allocated after closure starts. Keep arguments, aliases, captured state, and published values immutable.


The Accounts bounded form reader owns one private buffer and two counters per invocation. Only the canonical reader's directly owning append method may assign its declared byte cursor and empty-read counter. Check the byte cap before copying, count empty reads across the whole request, and enforce one absolute deadline while releasing the reader even if cancellation never settles. Review the typed output and ownership directly. A change to this exception needs an independent byte-limit, timeout, state visibility and unrelated receiver witness.
