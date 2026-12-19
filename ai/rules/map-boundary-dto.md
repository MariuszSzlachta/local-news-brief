# Verify a boundary mapper against the exact DTO contract

Put each domain-to-DTO or DTO-to-view-model conversion in a `.mapper.ts` unit. The approved JSON vectors exercise a synchronous mapper of plain data or a domain snapshot. Define the allowed fields, optional value policy, and projection in the approved contract. Use a colocated unit test with real entity fixtures when an input requires class instances.

Store the approved version 1 JSON document under `$PWD/tests/contracts/`. Its `cases` object contains exactly `exact`, `omitPrivate`, and `optional`, each with one `input` and one `expected` JSON value. Declare the private top-level fields in `omittedFields`, using an empty list when the contract has none. Use synthetic values for those fields in the `omitPrivate` input and omit them from its expected result. Give `optional` the relevant missing or null values for that boundary.

The verifier executes the real mapper, compares the full output with the expected value, and verifies that the input stays unchanged. Any declared private field in an output fails verification. Unexpected own properties fail even when they are non-enumerable.

```bash
npm run verify:dto-mapper -- "$MAPPER_FILE" "$MAPPER_SYMBOL" "$APPROVED_VECTORS"
```
