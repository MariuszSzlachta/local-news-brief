# Prove trust transitions

Decode external values once. Reuse a schema output when the schema proves the invariant. An internal alias or a projection does not require another runtime predicate. For a standalone predicate, use is<Type> and tests with accepts and rejects cases. Verify refinements at consumers with negative compilation examples. Never narrow unvalidated input with an assertion.

```bash
npm run verify:type-guard -- "$TYPE_FILE" TypeName "$GUARD_FILE" isTypeName
```
