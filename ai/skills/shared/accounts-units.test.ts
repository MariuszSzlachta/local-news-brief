import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { cpSync, mkdtempDisposableSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

await test("Accounts runner pins behavior to the right file and rejects incomplete or duplicated cases", () => {
  const root = mkdtempSync(join(tmpdir(), "accounts-inventory-"));
  const run = (expected: number): string => {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, "contracts/run-accounts-units.ts")], {
      cwd: root, encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    });
    assert.equal(result.status, expected, result.stderr || result.stdout);
    return result.stderr || result.stdout;
  };

  try {
    cpSync("src", join(root, "src"), { recursive: true });
    symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
    assert.match(run(0), /passing top-level cases/);
    const file = join(root, "src/backend/accounts/application/enrollment/enrollment.use-case.test.ts");
    const content = readFileSync(file, "utf8");
    const name = "accepts: normal case";
    const start = `await test("${name}"`;
    assert.ok(content.includes(start));
    for (const replacement of [
      `await test.skip("${name}"`,
      `await test.todo("${name}"`,
      'await test("renamed"',
      `await test("${name}", () => {}); ${start}`,
      `await test("${name}", () => { throw new Error("failed"); }); await test("other"`,
    ]) {
      writeFileSync(file, content.replace(start, replacement));
      assert.match(run(1), /enrollment.use-case.test.ts/);
    }

    writeFileSync(file, "");
    assert.match(run(1), /enrollment.use-case.test.ts — accepts:/);
    renameSync(file, `${file}.missing`);
    assert.match(run(1), /Missing Accounts units: .*enrollment.use-case.test.ts/);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("required unit titles must pass in the approved file", () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "accounts-unit-names-"));
  const file = "reader.test.ts";
  const peer = "other-reader.test.ts";
  const fixture = (first: string): string => [
    "import { test } from 'node:test';",
    `await test(${JSON.stringify(first)}, () => {});`,
    "await test('accepts: separate valid reader', () => {});",
    "await test('handles: absent reader', () => {});",
    "await test('rejects: expired reader', () => {});",
    "await test('--', () => {});",
  ].join("\n");
  const expected = "accepts: authenticated reader";
  const run = (): SpawnSyncReturns<string> => spawnSync(process.execPath, [
    join(import.meta.dirname, "contracts/unit-categories.ts"), "--expected-count=2", file, expected, file, "--", file, peer,
  ], { cwd: root.path, env: { ...process.env, NODE_TEST_CONTEXT: undefined }, encoding: "utf8" });

  writeFileSync(join(root.path, file), fixture(expected));
  writeFileSync(join(root.path, peer), fixture(expected));
  const baseline = run();
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.match(baseline.stdout, /10 passing top-level cases/);
  writeFileSync(join(root.path, file), fixture("accepts: replacement"));
  const substituted = run();
  assert.equal(substituted.status, 1, substituted.stderr);
  assert.match(substituted.stderr, /reader\.test\.ts — planned case "accepts: authenticated reader"/);
});
