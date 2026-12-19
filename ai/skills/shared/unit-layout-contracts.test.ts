import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const inspect = (contract: string): ReturnType<typeof spawnSync> => {
  using fixture = mkdtempDisposableSync(join(tmpdir(), "unit-contract-"));
  const project = realpathSync(fixture.path);
  const unit = join(project, "access");
  mkdirSync(unit);
  writeFileSync(join(unit, "access.service.ts"), "export const access = () => true;");
  writeFileSync(join(unit, "access.service.test.ts"), "");
  writeFileSync(join(unit, "access.contract.ts"), contract);
  return spawnSync(process.execPath, [join(import.meta.dirname, "verify-unit-layout.ts"), "unit", unit], { cwd: project });
};

void test("accepts: normal case", () => {
  assert.equal(inspect("type Key = number; export interface Input { key: Key }").status, 0);
});
void test("handles: private types cannot replace the public type", () => {
  assert.equal(inspect("type Key = number;").status, 1);
});
void test("rejects: companion with runtime effects or unrelated exports", () => {
  assert.equal(inspect("export type Key = number; console.log(1);").status, 1);
  assert.equal(inspect("export type A = number; export type B = number;").status, 1);
});
