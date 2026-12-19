import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const lintFixture = (
  source: string,
  exitCode: number,
  typeAware = false,
  fileName = "fixture.ts",
  symlinkTarget?: string,
): string => {
  const root = process.cwd();
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), "briefs-oxlint-")));
  try {
    const fixture = join(temporary, fileName);
    const tsconfig = join(temporary, "tsconfig.json");
    const physicalFile = join(temporary, symlinkTarget ?? fileName);
    mkdirSync(dirname(physicalFile), { recursive: true });
    writeFileSync(physicalFile, source);
    if (symlinkTarget) {
      mkdirSync(dirname(fixture), { recursive: true });
      symlinkSync(physicalFile, fixture);
    }
    if (typeAware) {
      writeFileSync(tsconfig, JSON.stringify({
        extends: `${root}/tsconfig.json`,
        files: [fixture],
        include: [],
      }));
    }

    const typeFlags = typeAware ? ["--type-aware", "--tsconfig", tsconfig] : [];
    const result = spawnSync(`${root}/node_modules/.bin/oxlint`, [
      "--config", `${root}/.oxlintrc.json`, "--format", "json", ...typeFlags, fixture,
    ], { cwd: fileName.includes("/") ? temporary : root, encoding: "utf8" });
    assert.equal(result.status, exitCode, result.stderr || result.stdout);
    return result.stdout;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};
