# Verify a boundary decoder with approved inputs

Decode untrusted HTTP, RSS, or AI payloads in the boundary's dedicated `.schema.ts`, `.parser.ts`, or `.validator.ts` unit before passing the result to application code. The callable exports a synchronous result with `{ ok: true, value }` or `{ ok: false, error: { code } }`. Keep transport details in the boundary and define a stable rejection code in its contract.

Store the approved version 1 JSON document under `$PWD/tests/contracts/`. Its `cases` object contains exactly `valid`, `malformed`, `invalidShape`, and `boundary`. Each case contains one `input` JSON value and one `expected` result. Specify success for `valid`, rejection for `malformed` and `invalidShape`, and the stated result for `boundary`. Use the source protocol to distinguish corrupt input from a well-formed payload with invalid fields.

The verifier invokes the actual named TypeScript export. It compares every result with the approved output and checks that the original input stays unchanged. Test a new decoder with synthetic vectors scoped to its exact boundary.

```bash
npm run verify:decoder-contract -- "$DECODER_FILE" "$DECODER_SYMBOL" "$APPROVED_VECTORS"
```
