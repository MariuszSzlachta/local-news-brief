import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openSessionJournal } from "#implementation-journal";
import { resolveSkillRouting } from "#skill-routing";

await test("routing combines declared operations with independent path matches and role defaults", () => {
  const root = realpathSync(process.cwd());
  const decoder = `${root}/src/backend/briefs/presentation/message/message.parser.ts`;
  const frontend = `${root}/src/features/briefs/ui/cards/brief-card.component.tsx`;
  const result = resolveSkillRouting(root, [frontend, "--operation=verify-visual-state", "--operation=change-imports", decoder]);
  assert.deepEqual(result, resolveSkillRouting(root, ["--operation=verify-visual-state", decoder, frontend, decoder, "--operation=change-imports"]));
  assert.deepEqual(result.operations, ["change-imports", "implement", "verify-visual-state"]);
  assert.match(result.mapDigest, /^[a-f0-9]{64}$/);
  assert.ok(result.requirements.some((entry) => entry.skillId === "verify-boundary-decoder" && entry.input === decoder &&
    entry.inputPosition === 0 && entry.role === "implementer"));
  assert.deepEqual(result.requirements.filter((entry) => entry.input !== "" && entry.verifier !== "journal").map(({ skillId }) => skillId),
    ["verify-boundary-decoder"]);
  assert.ok(result.requirements.some((entry) => entry.skillId === "verify-visual-snapshot" && entry.input === ""));
  assert.ok(result.requirements.some((entry) => entry.skillId === "record-review-round" && entry.role === "reviewer"));
  const mapper = `${root}/src/features/briefs/model/brief-list.mapper.ts`;
  const form = `${root}/src/features/briefs/ui/brief-filter.form.tsx`;
  const migrated = resolveSkillRouting(root, [mapper, form, "--operation=map-boundary-dto"]).requirements;
  assert.ok(migrated.some(({ skillId, skillFile, verifier }) =>
    skillId === "map-boundary-model" && skillFile.endsWith("/map-boundary-model/skill.md") && verifier === "journal"));
  assert.ok(migrated.some(({ skillId, skillFile, input }) =>
    skillId === "render-form" && skillFile.endsWith("/render-form/skill.md") && input === form));
  assert.ok(migrated.some(({ skillId, skillFile, input }) =>
    skillId === "verify-boundary-mapping" && skillFile === "" && input === mapper));
  const action = `${root}/src/app/briefs/save-preferences.action.ts`;
  const utility = `${root}/src/app/briefs/url.formatter.ts`;
  const app = resolveSkillRouting(root, [action, utility]).requirements.filter((entry) => entry.input.length > 0);
  assert.deepEqual(app.map(({ role, skillId, input }) => [role, skillId, input]), [
    ["implementer", "trace-contract-flow", action], ["implementer", "trace-contract-flow", utility],
    ["reviewer", "trace-contract-flow", action], ["reviewer", "trace-contract-flow", utility],
  ]);
  assert.throws(() => resolveSkillRouting(root, ["--operation=not-in-map", frontend]), /Unknown implementation operation/);
  assert.throws(() => resolveSkillRouting(root, ["src/app/page.tsx"]), /absolute source paths/);
  assert.throws(() => resolveSkillRouting(root, [`${root}/sessions/private/report.json`]), /repository source path/);
  const removed = `${root}/ai/skill-map.json`;
  const plannedRemoval = resolveSkillRouting(root, [`--remove=${removed}`]);
  assert.deepEqual(plannedRemoval.paths, [removed]);
  assert.deepEqual(plannedRemoval.removedPaths, [removed]);
  assert.ok(plannedRemoval.requirements.every((entry) => entry.input === ""));
  assert.throws(() => resolveSkillRouting(root, [`--remove=${root}/src/uncreated-routing-test/entry.ts`]), /present when the session opens/);
});

await test("closing a routed session requires the right verifier and argument position for each scoped input", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-skill-journal-")));
  const db = new DatabaseSync(":memory:");
  try {
    const first = `${root}/first.ts`;
    const second = `${root}/second.ts`;
    writeFileSync(first, "one");
    writeFileSync(second, "two");
    const journal = openSessionJournal(db, root);
    const skill = {
      skillId: "mapper",
      skillFile: "/approved/mapper/skill.md",
      verifier: "verify:mapper",
      inputPosition: 0,
      execution: { script: `${root}/mapper.ts`, fixedArguments: ["mapper"] },
    };
    journal.initialize("feature", "owner", "Save mapping", [first, second], false, {
      schemaVersion: 1,
      mapDigest: "a".repeat(64),
      operations: ["implement"],
      paths: [first, second],
      removedPaths: [],
      requirements: [
        { ...skill, role: "implementer", input: first },
        { ...skill, role: "implementer", input: second },
        { role: "reviewer", skillId: "review", skillFile: "/approved/review/skill.md", verifier: "journal", input: "",
          inputPosition: -1, execution: null },
      ],
    });
    const current = journal.revision();
    journal.plan("owner", "mapper", "verify:mapper", [first, second]);
    journal.note("owner", "used", "mapper", "Mapped first");
    journal.check("owner", "verify:mapper", current, 0, "Passed", "mapper");
    assert.equal(journal.issues("verify-loop").filter((issue) => issue.includes("Missing routed skill")).length, 1);
    assert.ok(journal.issues("verify-loop").some((issue) => issue.includes(second)));
    journal.register("owner", "helper", "support", "Map the second file");
    journal.plan("helper", "mapper", "verify:mapper", [second]);
    journal.plan("helper", "mapper", "verify:mapper", [first]);
    assert.throws(() => journal.plan("helper", "mapper", "verify:mapper", [second]), /already planned/);
    journal.note("helper", "used", "mapper", "Mapped second");
    assert.deepEqual(journal.checkCommand("helper", "mapper").execution?.invocations, [[second], [first]]);
    assert.throws(() => journal.plan("helper", "mapper", "verify:mapper", [first, second]), /before recording its use/);
    journal.check("helper", "verify:mapper", current, 0, "Passed", "mapper");
    assert.ok(!journal.issues("verify-loop").some((issue) => issue.includes("Missing routed skill")));
    assert.ok(journal.routing("helper")?.requirements.some((entry) => entry["input"] === second));
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

await test("an explicitly planned removal ends with an absent scoped file", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-skill-removal-")));
  const db = new DatabaseSync(":memory:");
  try {
    const file = `${root}/draft.mapper.ts`;
    writeFileSync(file, "existing");
    const journal = openSessionJournal(db, root);
    journal.initialize("feature", "owner", "Remove an obsolete mapper", [file], false, {
      schemaVersion: 1,
      mapDigest: "a".repeat(64),
      operations: ["implement"],
      paths: [file],
      removedPaths: [file],
      requirements: [],
    });
    assert.deepEqual(journal.routing("owner")?.removedPaths, [file]);
    assert.ok(journal.issues("verify-loop").some((issue) => issue.includes("approved removal still exists")));
    rmSync(file);
    assert.ok(!journal.issues("verify-loop").some((issue) => issue.includes("approved removal still exists")));
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

await test("design constraints reach both participants even when implement is the only operation", () => {
  const root = realpathSync(process.cwd());
  const cases = [
    ["src/backend/briefs/infrastructure/edition-settings.config.ts", "decode-runtime-settings", false],
    ["src/features/briefs/ui/edition-screen.view.tsx", "prepare-screen-state", false],
    ["src/backend/briefs/infrastructure/edition.repository.ts", "bound-persistent-work", false],
    ["src/backend/briefs/application/edition.port.ts", "trace-contract-flow", false],
    ["db/migrations/001-editions.sql", "bound-persistent-work", false],
    ["src/backend/accounts/infrastructure/reader-settings/reader-settings.config.ts", "decode-runtime-settings", true],
    ["src/backend/accounts/application/password-session/password-session.use-case.ts", "implement-accounts-boundary", true],
    ["src/app/api/accounts/[operation]/route.ts", "implement-accounts-boundary", true],
    ["src/shared/core/routing/accounts-routes/accounts-routes.config.ts", "implement-accounts-boundary", true],
    ["src/features/accounts/ui/reader-session.view.tsx", "prepare-screen-state", true],
    ["tests/accounts/accounts-browser.test.mts", "prepare-screen-state", true],
    ["scripts/prune-accounts.mts", "bound-persistent-work", true],
    ["db/migrations/001-accounts.sql", "implement-accounts-boundary", true],
  ] as const;
  for (const [file, expected, requiresAccountsBoundary] of cases) {
    const path = `${root}/${file}`;
    const { requirements } = resolveSkillRouting(root, [path]);
    for (const role of ["implementer", "reviewer"]) {
      const selected = requirements.filter((item) => item.role === role && item.input === path);
      assert.ok(selected.some((item) => item.skillId === expected), path);
      assert.ok(selected.some((item) => item.skillId === "trace-contract-flow"), path);
      assert.equal(selected.some((item) => item.skillId === "implement-accounts-boundary"), requiresAccountsBoundary, path);
    }
  }

  const unrelated = resolveSkillRouting(root, [`${root}/ai/skill-map.json`]);
  assert.ok(unrelated.requirements.every((entry) => !entry.input));
  const mapper = resolveSkillRouting(root, ["--operation=map-boundary-dto", `${root}/src/features/briefs/model/brief.mapper.ts`]);
  assert.ok(mapper.requirements.some((entry) => entry.role === "reviewer" && entry.skillId === "map-boundary-model"));
  assert.ok(mapper.requirements.every((entry) => entry.role !== "reviewer" || entry.verifier === "journal"));
});
