# Name observable behavior

Write direct passing tests in three categories, prefixed with `accepts: `, `handles: ` and `rejects: `. Follow the prefix with the actual trigger and observable result. Preserve legacy labels until their cases move. Give each independent scenario its own name. One category may have many tests. A missing category, duplicate name, skip, TODO, failing test or suite standing in for a test is incomplete. Use [mutation testing](mutation-testing.md) to challenge important assertions.

```bash
npm run verify:unit-cases -- "$UNIT_TEST_FILE"
```
