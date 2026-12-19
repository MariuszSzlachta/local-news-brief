# Test observable behavior at three levels

Every independent decision in a backend or frontend unit needs discoverable behavioral evidence. Colocate tests with middleware, dispatchers, schema decoders and view models. When extracting a unit, move or add its direct assertions and keep a thin consumer check. For SQL name the integration module after the repository and register it in the suite. Verify persisted effects through an independent read. A driver type check alone cannot establish database behavior. Pure declarations, static catalogs, patterns and mechanical rendering use consumer evidence. Record the path to those assertions.

## Evidence

- Map each approved requirement to its implementation and a test assertion a reviewer can find. Use the smallest test level that can expose the relevant defect. Cover the change across all three levels and reuse existing tests when their assertions exercise the delivered behavior.
- Keep each test's setup, action, and expected outcome easy to read locally. Assert one behavior per case. Multiple assertions can describe the same outcome. Use explicit expected values and avoid control flow that calculates the answer the production code should return.
- Record the test file and case for each requirement and the results for unit, integration, and end-to-end tests on the delivered revision. A reviewer should be able to identify the affected behavior and reproduce the verification.

## Unit tests

- Exercise a public contract, such as a return value, a domain state transition, or an externally visible effect. Use real entities and value objects. Substitute external dependencies at their boundary and control time and randomness through injected dependencies.
- Keep database, network, filesystem, and real clock access outside unit tests. Use the normal, boundary, and invalid cases defined for the unit. Name and arrange inputs so the case makes sense without inspecting shared setup.
- Avoid asserting private method calls or incidental call order. Test a call count only when it represents a public effect, such as preventing a second charge. Keep pass-through getters, constants, and mechanical mappings with their observable caller behavior. Preserve production encapsulation.

## Integration tests

- Test a narrow seam with its actual adapter and the production technology for owned dependencies. Use the same database engine and migrations when verifying storage semantics. Use controlled substitutes for external RSS, model, and payment services. Verify their expected request and response contracts.
- Assert the behavior across the boundary, such as save and read-back, rollback, a uniqueness violation, or repeated delivery. Keep exhaustive business-rule permutations in unit tests.
- Give each case independent fixtures and deterministic cleanup. Control time where the outcome depends on it. Run the tests without live external requests, mutable shared seeds, or an in-memory substitute for the production database engine.

## End-to-end tests

- Exercise the critical affected user journeys against the running application through its public entry points. Describe the starting state, user action, and visible result in domain language. Keep selectors behind a reusable interaction when repetition makes the journey harder to read.
- Use accessible roles, labels, and visible text. Wait for the intended UI or application state. Avoid fixed sleeps and retries that hide intermittent failures.
- Give each scenario its own account or isolated state as needed. Allow individual and parallel runs. Keep validation permutations and detailed failure combinations in the lower layers.

## Example

For saving reading preferences, verify the allowed options and rejected input in unit tests. Verify account ownership and durable save through the actual persistence adapter in integration tests. In an end-to-end test, change a preference through the signed-in UI and confirm the saved value after reopening the page.

## Evidence that can falsify the design

- For each consequential transition give the exact stimulus, independent expected result, durable observation and forbidden side effect. Name the production defect that would make the assertion fail. Include one counterexample crossing all affected layers, including unchanged consumers. Deriving expected routes, digests or wire values from production can hide a regression.
- Check normal, boundary, invalid, delayed failure and retry paths at the level where the effect exists. Use controlled barriers for races and independent observers for commits. Keep provider wire fixtures in adapter tests. Exercise the same application contract with a provider that has no original transport.
- Use isolated disposable services with verified loopback targets, roles and fixture ownership. Do not truncate shared state. Observe a real outage only after proving the starting session. Wait for the final named landmark and action, then verify the exact request, focus, status and destination. Redact even failing assertions.
- Distinguish discovery, execution and assertion strength. Require each named case exactly once in its intended file. Missing, skipped, TODO, failing and empty suites leave a gap. Verify fixture paths from another working directory and keep versioned schemas, examples and readers compatible. Preserve failed attempts separately from their corrections.

Read [mutation testing](mutation-testing.md) before choosing the observation for a consequential change. A passing test that cannot detect the selected defect needs stronger evidence.
