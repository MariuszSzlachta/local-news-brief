import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = process.cwd();
const run = (script: string, cwd: string, ...args: string[]): SpawnSyncReturns<string> =>
  spawnSync(process.execPath, [`${root}/ai/skills/shared/${script}.ts`, ...args], { cwd, encoding: "utf8" });

const expectStatus = (result: SpawnSyncReturns<string>, expected: number): void =>
  assert.equal(result.status, expected, result.stderr || result.stdout);

await test("folder verifier accepts grouping, colocated tests, and central documentation", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-unit-layout-")));
  try {
    const group = `${project}/src/values`;
    const unit = `${group}/edition-key`;
    const doc = `${project}/docs/edition-key.md`;
    mkdirSync(unit, { recursive: true });
    mkdirSync(`${project}/docs`);
    writeFileSync(`${unit}/edition-key.vo.ts`, "export type EditionKey = 'today';");
    writeFileSync(`${unit}/edition-key.vo.test.ts`, "");
    writeFileSync(doc, "# Edition key\n");

    expectStatus(run("verify-unit-layout", project, "group", group), 0);
    expectStatus(run("verify-unit-layout", project, "unit", unit), 0);
    expectStatus(run("verify-unit-layout", project, "documentation", doc), 0);
    writeFileSync(`${unit}/edition-key.pattern.ts`, "export const pattern = /^today$/u;");
    expectStatus(run("verify-unit-layout", project, "unit", unit), 0);
    writeFileSync(`${unit}/edition-key.schema.ts`, "export const secondUnit = 'today';");
    expectStatus(run("verify-unit-layout", project, "unit", unit), 1);
    rmSync(`${unit}/edition-key.schema.ts`);
    const misplaced = `${unit}/README.md`;
    writeFileSync(misplaced, "# Misplaced\n");
    expectStatus(run("verify-unit-layout", project, "unit", unit), 1);
    expectStatus(run("verify-unit-layout", project, "documentation", misplaced), 1);
    expectStatus(run("verify-unit-layout", project, "group", unit), 1);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("module const verifier allows local bindings and rejects grouped or multiple public declarations", () => {
  const directory = mkdtempSync(join(tmpdir(), "briefs-module-const-"));
  try {
    const fixture = `${directory}/fixture.ts`;
    const verify = (content: string, expected: number): void => {
      writeFileSync(fixture, content);
      expectStatus(run("lint-strict-code", root, "one-module-const", fixture), expected);
    };

    verify("const run = (): number => { const first = 1; const second = 2; return first + second; }; export default run;", 0);
    verify("export class Model { private compute(): number { return 1; } }", 0);
    verify("export const first = 1, second = 2;", 1);
    verify("export const first = 1; export const second = 2;", 1);
    verify("const first = 1; export const second = 2;", 0);
    verify("const hidden = (): number => 1; export class Model { read(): number { return hidden(); } }", 0);
    verify("const hidden = (): number => 1; export { hidden } from 'package';", 0);
    verify("const hidden = (() => 1) satisfies () => number; export default hidden();", 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

await test("guard verifier checks the predicate, runtime vectors, and primitive refinement", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-guard-verification-")));
  try {
    mkdirSync(`${project}/src`);
    symlinkSync(`${root}/node_modules`, `${project}/node_modules`, "dir");
    writeFileSync(`${project}/package.json`, '{"type":"module","imports":{"#version-guard":"./src/is-version.validator.ts"}}');
    writeFileSync(`${project}/tsconfig.json`, JSON.stringify({
      extends: `${root}/tsconfig.json`,
      compilerOptions: { paths: { "@/*": [`${project}/src/*`] } },
    }));
    const model = `${project}/src/version.vo.ts`;
    const guard = `${project}/src/is-version.validator.ts`;
    const guardTest = `${project}/src/is-version.validator.test.ts`;
    writeFileSync(model, "export type Version = 1 | 2;");
    writeFileSync(guard, [
      "import type { Version } from '@/version.vo';",
      "export const isVersion = (value: number): value is Version => value === 1 || value === 2;",
    ].join("\n"));
    writeFileSync(guardTest, [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { isVersion } from '#version-guard';",
      "await test('accepts supported integers', () => assert.equal(isVersion(1), true));",
      "await test('rejects unsupported integers', () => assert.equal(isVersion(0), false));",
    ].join("\n"));
    const inputs = [model, "Version", guard, "isVersion"];
    expectStatus(run("verify-type-guard", project, "guard", ...inputs), 0);
    expectStatus(run("verify-type-guard", project, "guard", model, "Version", guard, "isOther"), 2);
    expectStatus(run("verify-type-guard", project, "refined-primitive", ...inputs, "number"), 0);

    writeFileSync(model, "export type Version = number;");
    expectStatus(run("verify-type-guard", project, "refined-primitive", ...inputs, "number"), 1);
    writeFileSync(guard, "export const isVersion = (value: number): boolean => value > 0;");
    expectStatus(run("verify-type-guard", project, "guard", ...inputs), 1);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
