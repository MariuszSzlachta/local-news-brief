# Refine a primitive when it carries business meaning

Represent a business-specific primitive by a type narrower than its base primitive. State the bounds, representation, and invalid values in the unit contract. For a positive safe integer, the guard checks `Number.isSafeInteger(value)` and `value > 0`. Its vectors include zero, negative values, fractions, non-finite numbers, and unsafe integers.

The TypeScript verifier checks that the named type narrows the specified primitive, then verifies its runtime guard and runs its colocated tests. Supported base primitives are `number`, `string`, `boolean`, `bigint`, and `symbol`.

```bash
npm run verify:refined-primitive -- "$TYPE_FILE" PreferenceVersion "$GUARD_FILE" isPreferenceVersion number
```
