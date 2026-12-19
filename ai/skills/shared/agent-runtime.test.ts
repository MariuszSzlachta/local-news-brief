import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

await test("resolves private role profiles and prints no values during verification or failures", () => {
  const project = mkdtempSync(join(tmpdir(), "briefs-runtime-"));
  const script = join(process.cwd(), "ai", "skills", "shared", "runtime", "agent-runtime.ts");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^AI_(?:ARCHITECT|CODE_REVIEW|IMPLEMENTER)_/.test(name)));
  const invoke = (action: string, role?: string, override: Readonly<Record<string, string>> = {}): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [script, action, ...(role ? [role] : [])], {
      cwd: project, env: { ...env, NODE_ENV: "test", ...override }, encoding: "utf8",
    });
  try {
    const file = join(project, ".env.agent-runtime.local");
    const missing = invoke("resolve", "architect");
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /AI_ARCHITECT_MODEL/);
    writeFileSync(file, [
      "AI_ARCHITECT_MODEL=private/architecture",
      "AI_ARCHITECT_EFFORT=high",
      "AI_CODE_REVIEW_MODEL=private/review",
      "AI_CODE_REVIEW_EFFORT=medium",
      "AI_IMPLEMENTER_MODEL=private/implementation",
      "AI_IMPLEMENTER_EFFORT=high",
    ].join("\n"));
    const verified = invoke("verify");
    assert.equal(verified.status, 0, verified.stderr);
    assert.doesNotMatch(verified.stdout, /private\//);
    const reviewer = invoke("resolve", "code-review");
    assert.equal(reviewer.status, 0, reviewer.stderr);
    assert.equal(reviewer.stdout, '{"model":"private/review","effort":"medium"}\n');
    const override = invoke("resolve", "implementer", { AI_IMPLEMENTER_MODEL: "other/implementation" });
    assert.equal(override.status, 0, override.stderr);
    assert.equal(override.stdout, '{"model":"other/implementation","effort":"high"}\n');
    const invalid = invoke("resolve", "architect", { AI_ARCHITECT_MODEL: "private token" });
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, "");
    assert.doesNotMatch(invalid.stderr, /private token/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
