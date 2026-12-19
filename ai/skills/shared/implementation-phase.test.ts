import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openSessionJournal } from "#implementation-journal";

interface JournalOptions {
  readonly runtime?: string;
  readonly task?: string;
  readonly operations?: readonly string[];
  readonly support?: string;
}

await test("phase gate checks ordered slice evidence, independent reviewers, revisions and documentation", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-phase-")));
  const implementation = join(process.cwd(), "ai", "skills", "shared", "implementation");
  const filename = join(project, "src", "docs", "plans", "edition.json");
  const source = join(project, "src", "edition.ts");
  const title = join(project, "src", "title.ts");
  const doc = join(project, "docs", "edition.md");
  const phaseId = "edition";
  const plan = {
    schemaVersion: 1,
    phaseId,
    bullets: [
      {
        sessionId: "create-edition", paths: ["$PWD/src/edition.ts"],
        task: "Create an edition.", acceptanceCriteria: ["Store its identity."], operations: ["name-backend-unit"],
      },
      {
        sessionId: "format-edition", paths: ["$PWD/src/edition.ts", "$PWD/src/title.ts"],
        task: "Format an edition.", acceptanceCriteria: ["Expose a title."], operations: [],
      },
    ],
    documentation: { paths: ["$PWD/docs/edition.md"], reason: "Document edition behavior." },
  };
  const phase = (status: number, action: string, ...args: string[]): SpawnSyncReturns<string> => {
    const result = spawnSync(process.execPath, [
      join(implementation, "implementation-phase.ts"), action, filename, ...args,
    ], { cwd: project, encoding: "utf8" });
    assert.equal(result.status, status, result.stderr || result.stdout);
    return result;
  };
  const report = (session: string): void => {
    const result = spawnSync(process.execPath, [
      join(implementation, "implementation-session.ts"), "report", session,
    ], { cwd: project, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  const closeJournal = (
    session: string, reviewer: string, scope: readonly string[], assignment: string, options: JournalOptions = {},
  ): void => {
    const directory = join(project, "sessions", session);
    mkdirSync(directory);
    const db = new DatabaseSync(join(directory, "journal.sqlite"));
    try {
      const journal = openSessionJournal(db, project);
      journal.initialize(session, "owner", options.task ?? "Complete fixture", scope, false, options.operations && {
        schemaVersion: 1, mapDigest: "fixture-routing-map", paths: scope, removedPaths: [], requirements: [],
        operations: options.operations,
      });
      journal.plan("owner", "implement-in-loop", "journal");
      journal.note("owner", "used", "implement-in-loop", "Followed the fixture");
      journal.note("owner", "no-decisions", "none", "Used the expected fixture");
      journal.check("owner", "quality", journal.revision(), 0, "Fixture quality");
      journal.register("owner", reviewer, "reviewer", assignment);
      if (options.runtime) {
        journal.bindRuntime(reviewer, "test-provider", options.runtime);
      }

      if (options.support) {
        journal.register("owner", options.support, "support", "Help implement the bullet");
        journal.plan(options.support, "record-agent-session", "journal");
        journal.note(options.support, "used", "record-agent-session", "Helped implement the bullet");
        journal.note(options.support, "no-decisions", "none", "Used the expected fixture");
        journal.retrospective(options.support, "Support passed", "No omissions", "Keep exact scope");
      }

      journal.plan(reviewer, "record-review-round", "journal");
      journal.note(reviewer, "used", "record-review-round", "Reviewed the fixture");
      journal.note(reviewer, "no-decisions", "none", "Observed the fixture");
      journal.verdict(reviewer, "APPROVED", "Approved the fixture");
      journal.retrospective(reviewer, "Review passed", "No omissions", "Keep exact scope");
      journal.retrospective("owner", "Fixture passed", "No omissions", "Keep exact scope");
      assert.deepEqual(journal.issues("verify-loop"), []);
    } finally {
      db.close();
    }
    report(session);
  };

  try {
    mkdirSync(join(project, "src", "docs", "plans"), { recursive: true });
    writeFileSync(filename, JSON.stringify({ ...plan, schemaVersion: true }));
    assert.match(phase(1, "open").stderr, /requires schemaVersion 1/);
    writeFileSync(filename, JSON.stringify(plan));
    assert.match(phase(1, "open").stderr, /notes-only coordinator journal/);
    const coordinatorDirectory = join(project, "sessions", phaseId);
    mkdirSync(coordinatorDirectory, { recursive: true });
    const coordinatorFile = join(coordinatorDirectory, "journal.sqlite");
    const coordinator = new DatabaseSync(coordinatorFile);
    try {
      const journal = openSessionJournal(coordinator, project);
      journal.initialize(phaseId, "coordinator", "Coordinate fixture phase", [], true);
      journal.plan("coordinator", "record-agent-session", "journal");
      journal.note("coordinator", "used", "record-agent-session", "Started the fixture phase");
      journal.note("coordinator", "no-decisions", "none", "Used the fixture plan");
    } finally {
      coordinator.close();
    }
    phase(0, "open");
    assert.match(phase(1, "open").stderr, /phase ledger already exists/);
    assert.match(phase(1, "accept-bullet", "format-edition").stderr, /Accept bullet create-edition/);
    assert.match(phase(1, "verify").stderr, /Accept bullet create-edition/);
    assert.match(phase(1, "accept-architecture", "architect").stderr, /Accept bullet create-edition/);

    writeFileSync(source, "export const edition = 1;\n");
    const options = {
      runtime: "first-review",
      task: "Create an edition.\n\nAcceptance criteria\n1. Store its identity.",
      operations: ["implement"],
      support: "bullet-support",
    };
    const initialBullet = join(project, "sessions", "create-edition");
    closeJournal("create-edition", "slice-reviewer", [source], "Review create edition", options);
    assert.match(phase(1, "accept-bullet", "create-edition").stderr, /exact planned routing operations/);
    rmSync(initialBullet, { recursive: true });
    closeJournal("create-edition", "slice-reviewer", [source], "Review create edition", {
      ...options, operations: ["implement", "name-backend-unit"],
    });
    writeFileSync(join(initialBullet, "report.json"), "{}");
    assert.match(phase(1, "accept-bullet", "create-edition").stderr, /current structured report/);
    report("create-edition");
    const acceptedBulletReport = readFileSync(join(initialBullet, "report.json"), "utf8");
    writeFileSync(title, "export const title = 'Early';\n");
    assert.match(phase(1, "accept-bullet", "create-edition").stderr, /outside the current gate's scope changed/);
    rmSync(title);
    phase(0, "accept-bullet", "create-edition");
    writeFileSync(source, "export const edition = '001';\n");
    writeFileSync(title, "export const title = 'Edition';\n");
    const fullScope = [source, title, filename];
    closeJournal("format-edition", "format-reviewer", [source, title], "Review format edition", {
      task: "Format an edition.\n\nAcceptance criteria\n1. Expose a title.", operations: ["implement"],
    });
    phase(0, "accept-bullet", "format-edition");

    closeJournal("partial-architecture", "partial-reviewer", [source], "phase-architecture:edition");
    assert.match(phase(1, "accept-architecture", "partial-architecture").stderr, /exact approved paths/);
    closeJournal("reused-reviewer", "different-name", fullScope, "phase-architecture:edition", { runtime: "first-review" });
    assert.match(phase(1, "accept-architecture", "reused-reviewer").stderr, /fresh independent reviewer/);
    closeJournal("reused-participant", "bullet-support", fullScope, "phase-architecture:edition");
    assert.match(phase(1, "accept-architecture", "reused-participant").stderr, /fresh independent reviewer/);
    closeJournal("wrong-assignment", "third-reviewer", fullScope, "Generic review");
    assert.match(phase(1, "accept-architecture", "wrong-assignment").stderr, /registered for phase-architecture/);
    closeJournal("architect", "phase-architect", fullScope, "phase-architecture:edition");
    mkdirSync(join(project, "docs"), { recursive: true });
    writeFileSync(doc, "# Premature documentation\n");
    assert.match(phase(1, "accept-architecture", "architect").stderr, /outside the current gate's scope changed/);
    rmSync(doc);
    phase(0, "accept-architecture", "architect");
    assert.match(phase(1, "accept-documentation", "docs").stderr, /Require final code approval/);

    closeJournal("final-old", "final-reviewer", fullScope, "phase-final:edition");
    writeFileSync(source, "export const edition = '002';\n");
    rmSync(title);
    assert.match(phase(1, "accept-final", "final-old").stderr, /current complete phase scope/);
    const revisedScope = [source, filename];
    closeJournal("architect-new", "phase-architect-new", revisedScope, "phase-architecture:edition");
    phase(0, "accept-architecture", "architect-new");
    assert.match(phase(1, "accept-final", "final-old").stderr, /must start after the previous gate/);
    closeJournal("final", "final-reviewer-new", revisedScope, "phase-final:edition");
    phase(0, "accept-final", "final");
    assert.match(phase(1, "verify").stderr, /Require documentation approval/);

    symlinkSync(source, doc);
    assert.match(phase(1, "verify").stderr, /regular files/);
    rmSync(doc);
    writeFileSync(doc, "# Edition\n");
    closeJournal("unrelated-docs", "docs-reviewer", [doc], "Review documentation", { task: "Describe deployment settings." });
    assert.match(phase(1, "accept-documentation", "unrelated-docs").stderr, /planned documentation task/);
    closeJournal("docs", "docs-reviewer", [doc], "Review documentation", { task: plan.documentation.reason });
    phase(0, "accept-documentation", "docs");
    assert.match(phase(1, "verify").stderr, /Close the coordinator retrospective/);
    const closingCoordinator = new DatabaseSync(coordinatorFile);
    try {
      openSessionJournal(closingCoordinator, project).retrospective("coordinator", "The phase passed", "No omissions", "Keep evidence");
    } finally {
      closingCoordinator.close();
    }
    report(phaseId);
    const approved = phase(0, "verify").stdout;
    assert.match(approved, /"status": "approved"/);
    assert.match(approved, /"session": "create-edition"/);
    assert.match(approved, /"session": "architect-new"/);
    rmSync(initialBullet, { recursive: true });
    assert.equal(phase(0, "evidence", "create-edition").stdout, acceptedBulletReport);
    assert.doesNotMatch(phase(0, "verify").stdout, /"usedSkills"/);
    writeFileSync(doc, "# Edited edition\n");
    assert.match(phase(1, "verify").stderr, /Require documentation approval/);
    writeFileSync(filename, JSON.stringify({ ...plan, documentation: { paths: [], reason: "Changed after approval." } }));
    assert.match(phase(1, "verify").stderr, /approved phase plan changed/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("phase receipt rejects a same-category substitution of its approved test", () => {
  using temporary = mkdtempDisposableSync(join(tmpdir(), "briefs-phase-unit-names-"));
  const project = realpathSync(temporary.path);
  const cli = join(import.meta.dirname, "implementation/implementation-phase.ts");
  const skill = "verify-unit-test-cases";
  const source = join(project, "src/edition.policy.ts");
  const unit = join(project, "src/edition.policy.test.ts");
  const planFile = join(project, "src/docs/plans/names.json");
  const phaseId = "edition-names";
  const sessionId = "edition-unit-names";
  const expectedCase = "accepts: approved edition";
  const remainingCases = ["handles: empty edition", "rejects: revoked edition", "--"];
  const planned = [expectedCase, ...remainingCases];
  const task = "Prove the edition cases.";
  const expected = "Each planned case passes.";
  const phase = (action: string, ...args: string[]): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [cli, action, planFile, ...args], { cwd: project, encoding: "utf8" });
  const dirFor = (id: string): string => join(project, "sessions", id);
  const withJournal = (id: string, use: (journal: ReturnType<typeof openSessionJournal>) => void): void => {
    mkdirSync(dirFor(id), { recursive: true });
    using db = new DatabaseSync(join(dirFor(id), "journal.sqlite"));
    use(openSessionJournal(db, project));
  };
  const logParticipant = (
    journal: ReturnType<typeof openSessionJournal>, actor: string, instruction: string, observation: string,
  ): void => {
    journal.plan(actor, instruction, "journal");
    journal.note(actor, "used", instruction, observation);
    journal.note(actor, "no-decisions", "none", observation);
  };

  mkdirSync(join(project, "src/docs/plans"), { recursive: true });
  mkdirSync(join(project, "ai/skills/shared/verify-unit-test-cases"), { recursive: true });
  mkdirSync(join(project, "ai/skills/shared/contracts"), { recursive: true });
  mkdirSync(join(project, "ai/skills/shared/record-agent-session"), { recursive: true });
  writeFileSync(join(project, "ai/skills/shared/record-agent-session/skill.md"),
    "---\nname: record-agent-session\n---\n");

  writeFileSync(join(project, "ai/skills/shared/verify-unit-test-cases/skill.md"), `---\nname: ${skill}\n---\nnpm run verify:unit-cases\n`);
  writeFileSync(join(project, "ai/skill-map.json"), JSON.stringify({
    schemaVersion: 1,
    roles: { implementer: ["record-agent-session"], reviewer: ["record-agent-session"], support: ["record-agent-session"] },
    skills: {
      [skill]: { area: "shared", verifier: "verify:unit-cases" },
      "record-agent-session": { area: "shared", verifier: "journal" },
    },
    operations: { implement: { description: "Fixture implementation", skills: [] } },
    paths: [{ match: "src/**/*.test.ts", skill, inputPosition: 0, architectureArea: "any" }],
  }));
  writeFileSync(join(project, "package.json"), JSON.stringify({
    scripts: { "verify:unit-cases": 'node "$PWD/ai/skills/shared/contracts/verify-contract.ts" unit' },
  }));
  writeFileSync(join(project, "ai/skills/shared/contracts/verify-contract.ts"), "process.exitCode = 0;\n");
  writeFileSync(planFile, JSON.stringify({
    schemaVersion: 2,
    phaseId,
    architecture: { decisions: ["Record an exact unit case witness."] },
    bullets: [{
      sessionId, dependsOn: [], task, acceptanceCriteria: [expected], operations: ["implement"],
      files: [source, unit].map((path) => ({
        path, action: "create", symbol: "Edition fixture", contract: "Edition test contract.",
        steps: ["Provide a fixture with named cases."],
      })),
      testCases: planned.map((name) => ({ path: unit, name, input: "Synthetic fixture input.", expected: "Pass." })),
      testReason: "Verify exact case observations.", checks: [{ skill, args: [unit] }],
    }],
    documentation: { paths: [], reason: "Test-only fixture." },
  }));
  withJournal(phaseId, (journal) => {
    journal.initialize(phaseId, "coordinator", "Coordinate test case fixture.", [], true);
    logParticipant(journal, "coordinator", "record-agent-session", "Opened the fixture phase.");
  });
  const start = phase("open");
  assert.equal(start.status, 0, start.stderr);

  writeFileSync(source, "export const edition = 1;\n");
  const writeAndReview = (first: string): void => {
    writeFileSync(unit, [
      "import { test } from 'node:test';",
      ...[first, ...remainingCases].map((name) => `await test(${JSON.stringify(name)}, () => {});`),
    ].join("\n"));
    withJournal(sessionId, (journal) => {
      journal.initialize(sessionId, "owner", `${task}\n\nAcceptance criteria\n1. ${expected}`, [source, unit], false, {
        schemaVersion: 1, mapDigest: "fixture-routing-map", paths: [source, unit], removedPaths: [], requirements: [],
        operations: ["implement"],
      });
      logParticipant(journal, "owner", "implement-in-loop", "Ran the fixture categories.");
      journal.plan("owner", skill, "verify:unit-cases", [unit]);
      journal.note("owner", "used", skill, "Observed passing categories.");
      journal.check("owner", "verify:unit-cases", journal.revision(), 0, "Categories pass.", skill);
      journal.check("owner", "quality", journal.revision(), 0, "Fixture quality.");
      journal.register("owner", "reviewer", "reviewer", "Review the fixture.");
      logParticipant(journal, "reviewer", "record-review-round", "Checked fixture categories.");
      journal.verdict("reviewer", "APPROVED", "Approved the fixture with passing categories.");
      journal.retrospective("reviewer", "Review recorded.", "No omissions.", "Keep exact names.");
      journal.retrospective("owner", "Fixture prepared.", "No omissions.", "Keep exact names.");
    });
    const report = spawnSync(process.execPath, [
      join(import.meta.dirname, "implementation/implementation-session.ts"), "report", sessionId,
    ], { cwd: project, encoding: "utf8" });
    assert.equal(report.status, 0, report.stderr);
  };

  writeAndReview("accepts: replacement edition");
  const rejected = phase("accept-bullet", sessionId);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /edition\.policy\.test\.ts — planned case "accepts: approved edition"/);
  rmSync(dirFor(sessionId), { recursive: true });
  writeAndReview(expectedCase);
  const accepted = phase("accept-bullet", sessionId);
  assert.equal(accepted.status, 0, accepted.stderr);
});
