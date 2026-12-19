import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

await test("quality checks stay out of instruction previews and execute their saved commands", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-machine-check-")));
  const scriptsRoot = `${process.cwd()}/ai/skills/shared`;
  try {
    const skillFolder = `${project}/ai/skills/shared/implement-in-loop`;
    mkdirSync(skillFolder, { recursive: true });
    writeFileSync(`${skillFolder}/skill.md`, "---\nname: implement-in-loop\n---\n");
    const designFolder = `${project}/ai/skills/backend/edition-aggregate`;
    mkdirSync(designFolder, { recursive: true });
    writeFileSync(`${designFolder}/skill.md`, "---\nname: edition-aggregate\n---\n");
    const source = `${project}/src/edition.ts`;
    mkdirSync(`${project}/src`);
    writeFileSync(source, "export const entry = 1;\n");
    const verifier = `${project}/ai/check-edition.ts`;
    writeFileSync(verifier, `if (process.argv[2] !== ${JSON.stringify(source)}) process.exit(1);\nconsole.log("Pinned check ran");`);
    writeFileSync(`${project}/package.json`, JSON.stringify({
      scripts: { "verify:edition": 'node "$PWD/ai/check-edition.ts"' },
    }));
    writeFileSync(`${project}/ai/skill-map.json`, JSON.stringify({
      schemaVersion: 1,
      skills: {
        "implement-in-loop": { area: "shared", verifier: "journal" },
        "edition-aggregate": { area: "backend", verifier: "journal" },
      },
      checks: { "edition-check": { area: "backend", verifier: "verify:edition" } },
      roles: { implementer: ["implement-in-loop"], reviewer: ["implement-in-loop"], support: ["implement-in-loop"] },
      operations: { implement: { description: "Save edition", skills: ["edition-check", "edition-aggregate"] } },
      paths: [
        { match: "src/**/*.ts", skill: "edition-check", inputPosition: 0, architectureArea: "any" },
        { match: "src/**/*.ts", skill: "edition-aggregate", inputPosition: -1, architectureArea: "any" },
      ],
    }));
    const invoke = (status: number, entry: string, ...args: string[]): SpawnSyncReturns<string> => {
      const result = spawnSync(process.execPath, [`${scriptsRoot}/${entry}`, ...args], { cwd: project, encoding: "utf8" });
      assert.equal(result.status, status, result.stderr || result.stdout);
      return result;
    };
    const cli = (status: number, action: string, ...args: string[]): SpawnSyncReturns<string> =>
      invoke(status, "implementation/implementation-session.ts", action, "edition", ...args);

    const preview = invoke(0, "routing/verify-skill-routing.ts", source).stdout;
    assert.match(preview, /implement-in-loop/);
    assert.match(preview, /edition-aggregate/);
    assert.equal(preview.match(/"skillId": "edition-aggregate"/g)?.length, 1);
    assert.doesNotMatch(preview, /edition-check|verify:edition|check-edition/);
    const checksPreview = invoke(0, "routing/verify-skill-routing.ts", "--checks", source).stdout;
    assert.match(checksPreview, /edition-check/);
    assert.doesNotMatch(checksPreview, /edition-aggregate|implement-in-loop/);
    cli(0, "open", "owner", "Save the edition", source);
    cli(0, "register", "owner", "helper", "support", "Implement edition behavior");
    assert.match(cli(0, "required-skills", "helper").stdout, /edition-aggregate/);
    assert.doesNotMatch(cli(0, "required-skills", "owner").stdout, /edition-check|verify:edition/);
    const checks = cli(0, "required-checks", "owner").stdout;
    assert.match(checks, /edition-check/);
    assert.doesNotMatch(checks, /implement-in-loop/);
    assert.match(cli(1, "plan-check", "owner", "not-registered", source).stderr, /not in the saved plan/);
    assert.match(cli(1, "plan-check", "owner", "edition-check", `${project}/other.ts`).stderr, /approved file scope/);
    cli(0, "plan-check", "owner", "edition-check", source);
    writeFileSync(`${project}/package.json`, JSON.stringify({ scripts: {} }));
    assert.match(cli(0, "run-check", "owner", "edition-check").stdout, /Pinned check ran/);
    assert.match(cli(1, "plan-check", "owner", "edition-check", source).stderr, /before recording its use/);
    const issues = cli(1, "verify-loop").stderr;
    assert.doesNotMatch(issues, /Missing routed skill edition-check|successful verifier run for skill edition-check/);
    writeFileSync(source, "export const entry = 2;\n");
    assert.match(cli(1, "verify-loop").stderr, /rerun verifier for edition-check/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("the session CLI runs quality, blocks missing agent notes, and publishes review evidence", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-loop-cli-")));
  const script = `${process.cwd()}/ai/skills/shared/implementation/implementation-session.ts`;
  try {
    mkdirSync(`${project}/ai/skills/shared/implement-in-loop`, { recursive: true });
    mkdirSync(`${project}/ai/skills/shared/record-review-round`, { recursive: true });
    mkdirSync(`${project}/ai/skills/backend/edition-naming/scripts`, { recursive: true });
    const implementing = `${project}/ai/skills/shared/implement-in-loop/skill.md`;
    const reviewing = `${project}/ai/skills/shared/record-review-round/skill.md`;
    writeFileSync(implementing, "---\nname: implement-in-loop\n---\n");
    writeFileSync(reviewing, "---\nname: record-review-round\n---\n");
    const scripts = {
      check: "echo checked", "test:rules": "echo tested",
      "verify:edition": 'node "$PWD/ai/skills/backend/edition-naming/scripts/verify.ts" source',
    };
    const packageFile = `${project}/package.json`;
    writeFileSync(packageFile, JSON.stringify({ scripts }));
    mkdirSync(`${project}/src/backend/edition/domain`, { recursive: true });
    const scope = `${project}/src/backend/edition/domain/edition.entity.ts`;
    const secondScope = `${project}/src/backend/edition/domain/edition-sequence.entity.ts`;
    writeFileSync(scope, "export const edition = 1;\n");
    writeFileSync(secondScope, "export const sequence = 2;\n");
    const naming = `${project}/ai/skills/backend/edition-naming/skill.md`;
    const namingScript = `${project}/ai/skills/backend/edition-naming/scripts/verify.ts`;
    writeFileSync(naming, "---\nname: edition-naming\n---\nnpm run verify:edition\n");
    writeFileSync(namingScript, [
      `if (process.argv[2] !== "source" || !${JSON.stringify([scope, secondScope])}.includes(process.argv[3])) process.exit(1);`,
      'process.stdout.write("Verified " + process.argv[3] + "\\n");',
    ].join("\n"));
    const skillMap = `${project}/ai/skill-map.json`;
    writeFileSync(skillMap, JSON.stringify({
      schemaVersion: 1,
      skills: {
        "implement-in-loop": { area: "shared", verifier: "journal" },
        "record-review-round": { area: "shared", verifier: "journal" },
        "edition-naming": { area: "backend", verifier: "verify:edition" },
      },
      roles: { implementer: ["implement-in-loop"], reviewer: ["record-review-round"], support: ["implement-in-loop"] },
      operations: { implement: { description: "Implement edition support.", skills: [] } },
      paths: [{ match: "src/backend/**/*.entity.ts", skill: "edition-naming", inputPosition: 0, architectureArea: "any" }],
    }));
    const git = (...args: string[]): void => {
      const result = spawnSync("git", args, { cwd: project, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    };
    git("init", "-q");
    git("add", "--", scope, secondScope);
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--no-gpg-sign", "-qm", "fixture");

    const invoke = (status: number, action: string, ...args: string[]): SpawnSyncReturns<string> => {
      const result = spawnSync(process.execPath, [script, action, "edition", ...args], { cwd: project, encoding: "utf8" });
      assert.equal(result.status, status, result.stderr || result.stdout);
      return result;
    };
    invoke(0, "open", "owner", "Create one edition", scope, secondScope);
    const selection = invoke(0, "required-skills", "owner").stdout;
    assert.match(selection, /edition-naming/);
    assert.match(selection, /edition-sequence\.entity\.ts/);
    writeFileSync(skillMap, "{}");
    assert.equal(invoke(0, "required-skills", "owner").stdout, selection);
    const invalidMap = spawnSync(process.execPath, [script, "open", "invalid-map", "owner", "Check bad routing", scope],
      { cwd: project, encoding: "utf8" });
    assert.equal(invalidMap.status, 1, invalidMap.stderr);
    assert.match(invalidMap.stderr, /Unexpected fields for skill map/);
    assert.equal(existsSync(`${project}/sessions/invalid-map`), false);
    assert.match(invoke(1, "verify-output").stderr, /missing, stale, or modified/);
    invoke(0, "bind-runtime", "owner", "codex", "owner-platform-id");
    invoke(0, "plan", "owner", implementing, "journal");
    invoke(0, "used", "owner", "implement-in-loop", "Implemented the edition");
    invoke(0, "decision", "owner", "edition-shape", "Keep edition independent", "Embed it in the account", "Edition has its own lifecycle");
    assert.match(invoke(0, "quality", "owner").stdout, /checked[\s\S]*tested/);
    invoke(0, "register", "owner", "reviewer", "reviewer", "Independently verify edition");
    const reviewerSelection = invoke(0, "required-skills", "reviewer").stdout;
    assert.match(reviewerSelection, /record-review-round/);
    assert.doesNotMatch(reviewerSelection, /edition-naming/);
    invoke(0, "bind-runtime", "reviewer", "codex", " reviewer-platform-id ");
    invoke(0, "plan", "reviewer", reviewing, "journal");
    invoke(0, "used", "reviewer", "record-review-round", "Reviewed exact scope");
    invoke(0, "no-decisions", "reviewer", "Review supplied evidence only");
    invoke(0, "verdict", "reviewer", "APPROVED", "No issues at scoped revision");
    assert.match(invoke(1, "verify-loop").stderr, /reviewer: retrospective missing/);
    const input = `${project}/sessions/edition/reviewer-retrospective.json`;
    const retrospective = {
      schemaVersion: 1,
      sessionId: "edition",
      agentId: "reviewer",
      whatWorked: "Scope was clear",
      problemsOrOmissions: "No omissions",
      nextImprovement: "Retain negative branch tests",
    };
    writeFileSync(input, JSON.stringify({ ...retrospective, agentId: "owner" }));
    assert.match(invoke(1, "retro-json", "reviewer", input).stderr, /targeted journal participant/);
    assert.match(invoke(1, "verify-retrospective", "reviewer").stderr, /retrospective missing/);
    writeFileSync(input, Buffer.concat([Buffer.from('{"whatWorked":"'), Buffer.from([255]), Buffer.from('"}')]));
    assert.match(invoke(1, "retro-json", "reviewer", input).stderr, /valid for encoding utf-8/i);
    writeFileSync(input, JSON.stringify(retrospective));
    const outsideInput = `${project}/unexpected-retrospective.json`;
    writeFileSync(outsideInput, JSON.stringify(retrospective));
    assert.match(invoke(1, "retro-json", "reviewer", outsideInput).stderr, /inside this session directory/);
    assert.match(invoke(1, "verify-retrospective", "reviewer").stderr, /retrospective missing/);
    invoke(0, "retro-json", "reviewer", input);
    const ownerRetro = `${project}/sessions/edition/owner-retrospective.json`;
    writeFileSync(ownerRetro, JSON.stringify({ ...retrospective, agentId: "owner", whatWorked: "Reviewed the � marker" }));
    assert.match(invoke(1, "retro", "owner", "Freeform", "Freeform", "Freeform").stderr, /Unknown session action/);
    invoke(0, "retro-json", "owner", ownerRetro);
    assert.match(invoke(1, "verify-loop").stderr, /Missing routed skill edition-naming for scoped input/);
    invoke(0, "resume", "owner", "Run the required naming check");
    const copiedSkill = `${project}/ai/skills/backend/copied/skill.md`;
    mkdirSync(`${project}/ai/skills/backend/copied`);
    writeFileSync(copiedSkill, readFileSync(naming));
    assert.match(invoke(1, "plan", "owner", copiedSkill, "verify:edition", scope).stderr, /saved for edition-naming/);
    rmSync(naming);
    symlinkSync(copiedSkill, naming);
    assert.match(invoke(1, "plan", "owner", naming, "verify:edition", scope).stderr, /real skill\.md/);
    rmSync(naming);
    // The pinned requirement remains usable after the old document is retired.
    invoke(0, "plan", "owner", naming, "verify:edition", scope);
    invoke(0, "plan", "owner", naming, "verify:edition", secondScope);
    invoke(0, "used", "owner", "edition-naming", "Named the scoped edition file");
    invoke(1, "skill-check", "owner", "edition-naming", `${project}/unscoped.ts`);
    const substitute = `${project}/ai/skills/backend/edition-naming/scripts/alternate.ts`;
    writeFileSync(substitute, 'process.stdout.write("Substitute verifier called.");\n');
    writeFileSync(packageFile, JSON.stringify({ scripts: {
      ...scripts, "verify:edition": 'node "$PWD/ai/skills/backend/edition-naming/scripts/alternate.ts"',
    } }));
    const verified = invoke(0, "skill-check", "owner", "edition-naming");
    assert.ok(verified.stdout.includes(`Verified ${scope}`));
    assert.ok(verified.stdout.includes(`Verified ${secondScope}`));
    assert.doesNotMatch(verified.stdout, /Substitute verifier/);
    invoke(0, "retro-json", "owner", ownerRetro);
    invoke(0, "verify-loop");
    const structured = `${project}/sessions/edition/report.json`;
    const previousMarkdown = `${project}/sessions/edition/report.md`;
    writeFileSync(`${project}/.gitignore`, readFileSync(`${process.cwd()}/.gitignore`));
    const ignored = [structured, input, `${project}/sessions/edition/journal.sqlite`, `${project}/ai/session-logs/edition/report.json`];
    assert.deepEqual(spawnSync("git", ["check-ignore", "--no-index", ...ignored], { cwd: project, encoding: "utf8" })
      .stdout.trim().split("\n"), ignored);
    assert.equal(invoke(0, "report").stdout.trim(), structured);
    const original = readFileSync(structured, "utf8");
    assert.match(original, /Embed it in the account/);
    assert.match(original, /Independently verify edition/);
    assert.match(original, /APPROVED/);
    assert.match(original, /"status": "complete"/);
    assert.match(original, /"platformSessionId": " reviewer-platform-id "/);
    assert.match(original, /"nextImprovement": "Retain negative branch tests"/);
    invoke(0, "verify-output");
    assert.equal(invoke(0, "report-json").stdout.trim(), structured);
    assert.equal(readFileSync(structured, "utf8"), original);
    assert.equal(existsSync(previousMarkdown), false);
    writeFileSync(structured, original.replace("Create one edition", "Create three editions"));
    assert.match(invoke(1, "verify-output").stderr, /stale, or modified/);
    const marker = original.indexOf("�");
    assert.ok(marker >= 0);
    writeFileSync(structured, Buffer.concat([
      Buffer.from(original.slice(0, marker)), Buffer.from([255]), Buffer.from(original.slice(marker + 1)),
    ]));
    assert.equal(readFileSync(structured, "utf8"), original);
    assert.match(invoke(1, "verify-output").stderr, /stale, or modified/);
    invoke(0, "report-json");
    const backup = `${project}/previous-report.json`;
    renameSync(structured, backup);
    mkdirSync(structured);
    assert.match(invoke(1, "report").stderr, /must be a regular file/);
    assert.equal(readFileSync(backup, "utf8"), original);
    assert.equal(existsSync(previousMarkdown), false);
    rmSync(structured, { recursive: true });
    renameSync(backup, structured);
    writeFileSync(scope, "export const edition = 2;\n");
    assert.match(invoke(1, "verify-loop").stderr, /Current scoped files need an independent APPROVED review/);
    assert.match(invoke(1, "verify-output").stderr, /stale, or modified/);
    writeFileSync(previousMarkdown, "Earlier export\n");
    invoke(0, "report");
    assert.match(readFileSync(structured, "utf8"), /"status": "blocked"/);
    assert.equal(readFileSync(previousMarkdown, "utf8"), "Earlier export\n");
    invoke(0, "verify-output");
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("research sessions require participant evidence without claiming implementation approval", () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-notes-cli-")));
  const script = `${process.cwd()}/ai/skills/shared/implementation/implementation-session.ts`;
  try {
    mkdirSync(`${project}/ai/skills/shared/record-agent-session`, { recursive: true });
    const logging = `${project}/ai/skills/shared/record-agent-session/skill.md`;
    writeFileSync(logging, "---\nname: record-agent-session\n---\n");
    const invoke = (status: number, action: string, ...args: string[]): SpawnSyncReturns<string> => {
      const result = spawnSync(process.execPath, [script, action, "research", ...args], { cwd: project, encoding: "utf8" });
      assert.equal(result.status, status, result.stderr || result.stdout);
      return result;
    };

    invoke(0, "open-notes", "lead", "Compare source formats");
    invoke(0, "plan", "lead", logging, "journal");
    invoke(0, "used", "lead", "record-agent-session", "Recorded scope and result");
    invoke(0, "no-decisions", "lead", "Supplied source comparison only");
    const currentBase = `${project}/sessions`;
    const input = `${currentBase}/research/lead-retrospective.json`;
    writeFileSync(input, JSON.stringify({
      schemaVersion: 1,
      sessionId: "research",
      agentId: "lead",
      whatWorked: "Read both formats",
      problemsOrOmissions: "No omissions",
      nextImprovement: "Preserve the examples",
    }));
    invoke(0, "retro-json", "lead", input);
    invoke(0, "verify-agents");
    assert.match(invoke(1, "verify-loop").stderr, /notes-only/);
    const report = invoke(0, "report").stdout.trim();
    assert.equal(report, `${currentBase}/research/report.json`);
    const structured = readFileSync(report, "utf8");
    assert.match(structured, /"status": "complete"/);
    assert.match(structured, /"kind": "notes"/);
    assert.match(structured, /"currentRevision": null/);
    assert.match(structured, /"runtime": null/);
    assert.equal(invoke(0, "required-skills", "lead").stdout.trim(), "null");
    invoke(0, "verify-output");

    const priorBase = `${project}/ai/session-logs`;
    mkdirSync(priorBase);
    renameSync(`${currentBase}/research`, `${priorBase}/research`);
    invoke(0, "verify-output");
    assert.equal(invoke(0, "report").stdout.trim(), `${priorBase}/research/report.json`);
    assert.match(invoke(1, "open-notes", "lead", "Duplicate historical session").stderr, /already exists/);
    invoke(0, "resume", "lead", "Verify the historical session can accept a new retrospective");
    invoke(0, "retro-json", "lead", `${priorBase}/research/lead-retrospective.json`);
    cpSync(`${priorBase}/research`, `${currentBase}/research`, { recursive: true });
    for (const action of ["report", "verify-output", "open-notes"]) {
      assert.match(invoke(1, action).stderr, /both the current and legacy session directories/);
    }

    rmSync(`${currentBase}/research`, { recursive: true, force: true });
    const target = `${project}/linked-directory`;
    renameSync(currentBase, target);
    symlinkSync(target, currentBase);
    const linked = spawnSync(process.execPath, [script, "open-notes", "new-session", "lead", "Check storage confinement"],
      { cwd: project, encoding: "utf8" });
    assert.equal(linked.status, 1, linked.stdout);
    assert.match(linked.stderr, /without symbolic links/);
    assert.equal(existsSync(`${target}/new-session`), false);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
