# Group directories by responsibility and colocate each unit test

- A grouping directory contains one or more subdirectories. Keep unit source files out of the grouping directory itself.
- A unit directory groups one responsibility. Pair each independent operation with a same-name test. Allow colocated type-only contracts and named patterns. Pure contract directories have no runtime tests. A repository may own transaction-bound queries with one named integration module under `tests/<feature>/<repository>.integration.mts`. Static configuration is exercised by its owning unit. Insert `.test` before the TypeScript extension. A CSS Module pairs with a TypeScript test such as `brief-card.module.test.ts`.
- Put unit documentation in Markdown under `docs/`.

The TypeScript verifier accepts an explicit mode and one or more absolute paths. Use `group` for a grouping directory, `unit` for a leaf, and `documentation` for an existing Markdown file. The naming verifier still checks the exact role and extension combination.

```bash
npm run verify:unit-layout -- unit "$PWD/src/features/briefs/domain/values/edition-key"
```
