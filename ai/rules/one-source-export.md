# One runtime entry and its contract

## Keep related declarations together

- Choose an existing named type when it retains the exact accepted values and their relationships. Name a repeated projection at its owner when that makes consumers easier to read. Remove aliases that add no meaning or layer boundary.
- Keep a precise mapped, conditional or indexed type when it protects a relationship such as an operation and its payload. Add concise JSDoc explaining the invariant and the mistake a simpler type would permit. Avoid comments that merely repeat the syntax.
- Express immutability once per level. Use `Readonly<{ id: Id }>` or readonly properties. Preserve independent protection on nested objects, arrays and tuples.
- Keep private parts of one public result together, including its variants. Split a file when the contract has an independent consumer or the behavior has a distinct reason to change. Keep small local aliases and private steps with their only owner.

## Public API

Expose one runtime operation per implementation. Move public contracts into adjacent, purpose-named `*.contract.ts` files. Export one type or interface per contract and keep its supporting declarations private. Short aliases used only by the implementation can remain local. Avoid aggregate type files, re-export chains and wildcard barrels. Generated database declarations and framework module augmentations follow their tool formats.

Next.js reserved entries retain framework-defined exports. A Route Handler can export method aliases of the same handler for uniform responses.

```bash
npm run verify:one-export -- "$PWD/src/app/page.tsx"
```
