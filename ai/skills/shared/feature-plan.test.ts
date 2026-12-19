import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { plannedJournalIssues } from "#feature-plan-check";
import { openSessionJournal } from "#implementation-journal";
import { readPhasePlan } from "#phase-plan";
import { resolveSkillRouting } from "#skill-routing";

await test("the architect's example resolves all required checks and rejects missing or inconsistent detail", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-feature-plan-")));
  const cli = join(root, "ai", "skills", "shared", "implementation", "implementation-phase.ts");
  const skill = readFileSync(join(root, "ai", "skills", "shared", "plan-feature", "skill.md"), "utf8");
  const summary = readFileSync(join(root, "docs", "architecture.md"), "utf8");
  assert.ok(summary.replace(/\r?\n$/, "").split("\n").length <= 100);
  const example = /\x60{3}json\n([\s\S]+?)\n\x60{3}/.exec(skill)?.[1];
  assert.ok(example);
  const planFile = join(project, "src", "docs", "plans", "edition-publication.json");
  const verify = (plan: string): SpawnSyncReturns<string> => {
    writeFileSync(planFile, plan);
    return spawnSync(process.execPath, [cli, "verify-plan", planFile], { cwd: project, encoding: "utf8" });
  };
  try {
    mkdirSync(join(project, "src", "docs", "plans"), { recursive: true });
    cpSync(join(root, "ai"), join(project, "ai"), { recursive: true });
    cpSync(join(root, "package.json"), join(project, "package.json"));
    const result = verify(example);
    assert.equal(result.status, 0, result.stderr);
    const named = example.replace(/"name": "accepts: [^"]+"/, '"name": "accepts: publication with accepted sources"')
      .replace(/"name": "handles: [^"]+"/, '"name": "handles: draft without accepted sources"')
      .replace(/"name": "rejects: [^"]+"/, '"name": "rejects: duplicate publication"');
    assert.ok(named.includes("rejects: duplicate publication"));
    const descriptive = verify(named);
    assert.equal(descriptive.status, 0, descriptive.stderr);
    const repeatedCategory = verify(named.replace("rejects: duplicate publication", "handles: duplicate publication"));
    assert.equal(repeatedCategory.status, 1);
    assert.match(repeatedCategory.stderr, /all required Node unit test cases/);
    const oldNames = named.replace("accepts: publication with accepted sources", "accepts: normal case")
      .replace("handles: draft without accepted sources", "handles: boundary case")
      .replace("rejects: duplicate publication", "rejects: invalid case");
    assert.equal(verify(oldNames).status, 0);
    const legacyPath = join(project, "docs", "ADR", "legacy.md");
    const legacyPlan = example.replace('"architecture": {', '"architecture": { "adrs": ["$PWD/docs/ADR/legacy.md"],');
    assert.equal(verify(legacyPlan).status, 1);
    mkdirSync(dirname(legacyPath), { recursive: true });
    writeFileSync(legacyPath, "# Historical decision\n");
    const legacy = verify(legacyPlan);
    assert.equal(legacy.status, 0, legacy.stderr);
    const future = verify(example.replace('"dependsOn": []', '"dependsOn": ["not-earlier"]'));
    assert.equal(future.status, 1);
    assert.match(future.stderr, /earlier bullet/);
    const invalidMode = verify(example.replace('"source",', '"invalid-mode",'));
    assert.equal(invalidMode.status, 1);
    assert.match(invalidMode.stderr, /naming verifier rejected the planned inputs/);
    const invalidLayout = verify(example.replace('"unit",', '"invalid-mode",'));
    assert.equal(invalidLayout.status, 1);
    assert.match(invalidLayout.stderr, /Invalid verifier argument shape for verify-unit-layout/);
    const invalidLayoutTarget = verify(example.replace('"$PWD/src/backend/briefs/domain/publication"',
      '"$PWD/src/backend/briefs/domain/publication/publish-edition.policy.ts"'));
    assert.equal(invalidLayoutTarget.status, 1);
    assert.match(invalidLayoutTarget.stderr, /Invalid verifier argument shape for verify-unit-layout/);
    const missing = verify(example.replace(/,\n        \{\n          "skill": "verify-unit-test-cases",[\s\S]+?\n        \}/, ""));
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Missing planned verifier inputs for verify-unit-test-cases/);
    const stale = verify(example.replace('"action": "create"', '"action": "update"'));
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /conflicts with the expected file state/);
    const placeholder = verify(example.replace("Export canPublishEdition as default.", "TBD"));
    assert.equal(placeholder.status, 1);
    assert.match(placeholder.stderr, /Replace the placeholder/);

    writeFileSync(planFile, example);
    const bullet = readPhasePlan(project, planFile).bullets[0];
    assert.ok(bullet?.detail);
    const db = new DatabaseSync(":memory:");
    try {
      const journal = openSessionJournal(db, project);
      const routing = resolveSkillRouting(project, [...bullet.operations.map((operation) => `--operation=${operation}`), ...bullet.scope]);
      journal.initialize(bullet.sessionId, "owner", bullet.journalTask, bullet.scope, false, routing);
      assert.match(plannedJournalIssues(db, bullet, []).join("\n"), /Run exactly the planned skills and verifier arguments/);
      for (const { skill, args } of bullet.detail.checks) {
        const requirement = routing.requirements.find(({ skillId }) => skillId === skill);
        assert.ok(requirement);
        journal.plan("owner", skill, requirement.verifier, args);
      }

      for (const skill of new Set(bullet.detail.checks.map(({ skill }) => skill))) {
        journal.note("owner", "used", skill, "Ran the planned check");
      }

      const sourceFile = bullet.scope.find((path) => path.endsWith(".policy.ts"));
      const testFile = bullet.scope.find((path) => path.endsWith(".policy.test.ts"));
      assert.ok(sourceFile && testFile);
      mkdirSync(dirname(sourceFile), { recursive: true });
      writeFileSync(sourceFile, [
        "const canPublishEdition = (isDraft: boolean, hasAcceptedSources: boolean): boolean => isDraft && hasAcceptedSources;",
        "export default canPublishEdition;",
      ].join("\n"));
      writeFileSync(testFile, [
        "import { test } from 'node:test';",
        "import assert from 'node:assert/strict';",
        "import canPublishEdition from '@/backend/briefs/domain/publication/publish-edition.policy';",
        "await test('accepts: normal case', () => assert.equal(canPublishEdition(true, true), true));",
        "await test('handles: boundary case', () => assert.equal(canPublishEdition(true, false), false));",
        "await test('rejects: invalid case', () => assert.equal(canPublishEdition(false, true), false));",
      ].join("\n"));
      const unitCheck = spawnSync(process.execPath, [
        join(project, "ai", "skills", "shared", "contracts", "verify-contract.ts"), "unit", testFile,
      ], { cwd: project, encoding: "utf8" });
      assert.equal(unitCheck.status, 0, unitCheck.stderr);
      assert.deepEqual(plannedJournalIssues(db, bullet, []), []);
    } finally {
      db.close();
    }

    const vectors = "$PWD/tests/contracts/brief.json";
    const vectorFile = join(project, "tests", "contracts", "brief.json");
    const mapper = "$PWD/src/backend/briefs/presentation/brief.mapper.ts";
    mkdirSync(dirname(vectorFile), { recursive: true });
    writeFileSync(vectorFile, "{}");
    const withReference = verify(JSON.stringify({
      schemaVersion: 2, phaseId: "brief-mapping", architecture: { decisions: ["Map the approved response shape."] },
      bullets: [{
        sessionId: "brief-mapper", dependsOn: [], task: "Map a brief.", operations: ["map-boundary-dto"],
        acceptanceCriteria: ["Project the approved brief fields."],
        files: [
          { path: mapper, action: "create", symbol: "mapBrief", contract: "Project the approved brief fields.", steps: ["Return the selected keys."] },
          { path: vectors, action: "reference", symbol: "No export", contract: "Approved mapping evidence.", steps: ["Use the existing vectors unchanged."] },
        ],
        testCases: [], testReason: "Run the approved mapper vectors.",
        checks: [
          { skill: "verify-boundary-mapping", args: [mapper, "mapBrief", vectors] },
          { skill: "verify-backend-import-boundaries", args: [mapper] },
        ],
      }],
      documentation: { paths: [], reason: "The mapping has no separate workflow." },
    }));
    assert.equal(withReference.status, 0, withReference.stderr);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("the planned unit verifier leaves Node export conditions at their defaults", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-unit-conditions-")));
  const source = join(project, "src", "edition.contract.ts");
  const unit = join(project, "src", "edition.contract.test.ts");
  try {
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, 'export const editionTitle = "Brief";');
    writeFileSync(unit, [
      "import assert from 'node:assert/strict';",
      "import { test } from 'node:test';",
      "import { createElement } from 'react';",
      "import { renderToString } from 'react-dom/server';",
      "import { editionTitle } from './edition.contract.ts';",
      "const renderTitle = (title: string): string => renderToString(createElement('h2', null, title));",
      "await test('accepts: render a brief title', () => assert.equal(renderTitle(editionTitle), '<h2>Brief</h2>'));",
      "await test('handles: render an empty title', () => assert.equal(renderTitle(''), '<h2></h2>'));",
      "await test('rejects: render markup as elements', () => assert.equal(renderTitle('<b>x</b>'), '<h2>&lt;b&gt;x&lt;/b&gt;</h2>'));",
    ].join("\n"));
    const result = spawnSync(process.execPath, [
      join(project, "ai", "skills", "shared", "contracts", "verify-contract.ts"), "unit", unit,
    ], { cwd: project, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
