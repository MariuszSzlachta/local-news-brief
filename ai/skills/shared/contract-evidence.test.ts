import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

await test("a green recheck cannot revive stale or non-assertion decision evidence", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "contract flow-")));
  const cli = (exit: number, action: string, ...args: string[]): string => {
    const result = spawnSync(process.execPath, [
      join(import.meta.dirname, "implementation/implementation-session.ts"), action, "publication", ...args,
    ], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, exit, [action, result.stderr, result.stdout].join("\n"));
    return result.stdout + result.stderr;
  };

  try {
    const skill = "trace-contract-flow";
    const source = "src/backend/briefs/application/publish.port.ts";
    const unit = "src/backend/briefs/application/publish.port.test.ts";
    const instructions = join(root, "ai/skills/shared", skill, "skill.md");
    mkdirSync(join(root, "ai/skills/shared", skill), { recursive: true });
    mkdirSync(join(root, "src/backend/briefs/application"), { recursive: true });
    writeFileSync(instructions, `---\nname: ${skill}\n---\n`);
    writeFileSync(join(root, "ai/skill-map.json"), JSON.stringify({
      schemaVersion: 1,
      roles: { implementer: [skill], reviewer: [skill], support: [skill] },
      skills: { [skill]: { area: "shared", verifier: "journal" } },
      operations: { implement: { description: "Publish", skills: [] } },
      paths: [{ match: "src/**/*.ts", skill, inputPosition: -1, architectureArea: "any" }],
    }));
    const lint = join(process.cwd(), "node_modules/.bin/oxlint");
    const config = join(import.meta.dirname, "boundary.oxlint.json");
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: {
      "verify:boundaries": `"${lint}" --config "${config}" --format unix`,
      check: "echo project-check", "test:rules": "echo rule-tests",
    } }));
    for (const command of [["init", "-q"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "commit", "--allow-empty", "--no-gpg-sign", "-qm", "Fixture"]]) {
      const result = spawnSync("git", command, { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }

    writeFileSync(join(root, source), "// source comment\nexport type Published = { headers: Headers };");
    writeFileSync(join(root, unit), [
      'import { strict as check } from "node:assert/strict";',
      'import assert from "node:assert/strict";',
      "// assert.ok(true) is only a comment anchor.",
      "const observed = response.state;",
      'function local(check: { equal: (actual: unknown, expected: unknown) => void }) { check.equal(response.state, "published"); }',
      "assert.name.match(/anything/);",
      'check.equal(observed, "published");',
    ].join("\n"));
    assert.match(cli(1, "open", "owner", "Publish an edition", join(root, source)), /test file in the approved scope/);
    cli(0, "open", "owner", "Publish an edition", join(root, source), join(root, unit));
    cli(0, "plan", "owner", instructions, "journal");
    cli(0, "used", "owner", skill, "Traced publication");
    assert.match(cli(1, "quality", "owner"), /semantic-ports/);
    writeFileSync(join(root, source), '// source comment\nexport type Published = { state: "published" };');
    cli(0, "quality", "owner");

    const replaceDuringRead = join(root, "change-scoped-source.mjs");
    const reviewedSource = '// source comment\nexport type Published = { state: "published" | "ready" };';
    const concurrentSource = '// source comment\nexport type Published = { state: "published" | "waiting" };';
    writeFileSync(replaceDuringRead, [
      'import fs from "node:fs";',
      'import { syncBuiltinESMExports } from "node:module";',
      'const original = fs.readFileSync;',
      'let changed = false;',
      'fs.readFileSync = function (path, ...args) {',
      '  const contents = original.call(this, path, ...args);',
      `  if (!changed && path === ${JSON.stringify(join(root, source))} && Buffer.isBuffer(contents)) {`,
      '    changed = true;',
      `    fs.writeFileSync(path, ${JSON.stringify(concurrentSource)});`,
      '    process.stderr.write("scope changed during test\\n");',
      '  }',
      '  return contents;',
      '};',
      'syncBuiltinESMExports();',
    ].join("\n"));
    const rejectConcurrentReview = (...args: string[]): void => {
      const [action, ...parameters] = args;
      assert.ok(action);
      const result = spawnSync(process.execPath, [
        "--import", replaceDuringRead, join(import.meta.dirname, "implementation/implementation-session.ts"),
        action, "publication", ...parameters,
      ], { cwd: root, encoding: "utf8" });
      assert.match(result.stderr, /scope changed during test/);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /Scoped files changed during decision evidence verification/);
      writeFileSync(join(root, source), reviewedSource);
    };
    const replaceDuringParse = join(root, "change-scoped-assertion.mjs");
    const targetUnit = join(root, unit);
    writeFileSync(replaceDuringParse, [
      'import { readFileSync, writeFileSync } from "node:fs";',
      'import { createRequire } from "node:module";',
      `const load = createRequire(${JSON.stringify(join(import.meta.dirname, "../../../package.json"))});`,
      'const { API } = load("typescript/unstable/sync");',
      `const path = ${JSON.stringify(targetUnit)};`,
      'const original = readFileSync(path, "utf8");',
      'const update = API.prototype.updateSnapshot;',
      'const close = API.prototype.close;',
      'API.prototype.updateSnapshot = function (options) {',
      '  writeFileSync(path, original.replace("// assert.ok(true) is only a comment anchor.", "assert.ok(true);"));',
      '  process.stderr.write("transient assertion installed\\n");',
      '  return update.call(this, options);',
      '};',
      'API.prototype.close = function () {',
      '  writeFileSync(path, original);',
      '  return close.call(this);',
      '};',
    ].join("\n"));
    const rejectTransientAssertion = (action: "register" | "verdict", ...parameters: string[]): void => {
      const result = spawnSync(process.execPath, [
        "--import", replaceDuringParse, join(import.meta.dirname, "implementation/implementation-session.ts"),
        action, "publication", ...parameters,
      ], { cwd: root, encoding: "utf8" });
      assert.match(result.stderr, /transient assertion installed/);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /scoped source and test path:line evidence/);
    };
    const register = (exit: number): string => cli(exit, "register", "owner", "reader", "reviewer", "Check publication");
    const evidence = `Lost reply keeps the original attempt. ${source}:2 ${unit}:7`;
    assert.match(register(1), /decision trace-contract-flow/);
    cli(0, "decision", "owner", skill, "Publish from validated state", "Use transport headers as the publication signal", evidence);
    writeFileSync(join(root, source), '// source comment\nexport type Published = { state: "published" | "ready" };');
    cli(0, "quality", "owner");
    assert.match(register(1), /previous scoped revision/);
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `${source}:2 ${unit}:4`);
    assert.match(register(1), /path:line/);
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `${source}:1 ${unit}:7`);
    assert.match(register(1), /path:line/);
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `${source}:2 ${unit}:3`);
    assert.match(register(1), /path:line/);
    rejectTransientAssertion("register", "owner", "reader", "reviewer", "Check publication");
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `${source}:2 ${unit}:5`);
    assert.match(register(1), /path:line/);
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `${source}:2 ${unit}:6`);
    assert.match(register(1), /path:line/);
    writeFileSync(join(root, source), concurrentSource);
    cli(0, "decision", "owner", skill, "Future typed outcome", "Raw headers", `Concurrent source. ${source}:2 ${unit}:7`);
    writeFileSync(join(root, source), reviewedSource);
    rejectConcurrentReview("register", "owner", "reader", "reviewer", "Check publication");
    cli(0, "decision", "owner", skill, "Typed outcome", "Raw headers", `Current input contract. ${source}:2 ${unit}:7`);
    register(0);
    const listed = cli(0, "required-skills", "reader");
    assert.ok(listed.includes(source) && listed.includes(unit));
    cli(0, "plan", "reader", instructions, "journal");
    cli(0, "used", "reader", skill, "Inspected the alternate transport");
    const approve = (exit: number): string => cli(exit, "verdict", "reader", "APPROVED", "Checked both outcomes");
    assert.match(approve(1), /reader: record/);
    cli(0, "decision", "reader", skill, "Accept the portable outcome", "Require provider headers", `${source}:2 ${unit}:3`);
    rejectTransientAssertion("verdict", "reader", "APPROVED", "Checked both outcomes");
    writeFileSync(join(root, source), concurrentSource);
    cli(0, "decision", "reader", skill, "Accept the concurrent outcome", "Require provider headers", evidence);
    writeFileSync(join(root, source), reviewedSource);
    rejectConcurrentReview("verdict", "reader", "APPROVED", "Checked both outcomes");
    cli(0, "decision", "reader", skill, "Accept the portable outcome", "Require provider headers",
      `A second provider satisfies this port. ${source}:2 ${unit}:7`);
    approve(0);
    for (const agentId of ["reader", "owner"]) {
      const file = join(root, "sessions/publication", `${agentId}.json`);
      writeFileSync(file, JSON.stringify({
        schemaVersion: 1, sessionId: "publication", agentId,
        whatWorked: "Portable result", problemsOrOmissions: "Original transport leaked", nextImprovement: "Start at port",
      }));
      cli(0, "retro-json", agentId, file);
    }
    cli(0, "verify-loop");
    writeFileSync(join(root, source), "export type Published = never;");
    assert.match(cli(1, "verify-loop"), /independent APPROVED/);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("Node assert import forms resolve to real assertion calls", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "assertion-import-forms-")));
  const skill = "trace-contract-flow";
  const source = "src/backend/briefs/application/publish.port.ts";
  const instructions = join(root, "ai/skills/shared", skill, "skill.md");
  const lint = join(process.cwd(), "node_modules/.bin/oxlint");
  const config = join(import.meta.dirname, "boundary.oxlint.json");
  const cli = (exit: number, session: string, action: string, ...args: string[]): string => {
    const result = spawnSync(process.execPath, [
      join(import.meta.dirname, "implementation/implementation-session.ts"), action, session, ...args,
    ], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, exit, [action, result.stderr, result.stdout].join("\n"));
    return result.stdout + result.stderr;
  };

  try {
    mkdirSync(join(root, "ai/skills/shared", skill), { recursive: true });
    mkdirSync(join(root, "src/backend/briefs/application"), { recursive: true });
    writeFileSync(instructions, `---\nname: ${skill}\n---\n`);
    writeFileSync(join(root, "ai/skill-map.json"), JSON.stringify({
      schemaVersion: 1,
      roles: { implementer: [skill], reviewer: [skill], support: [skill] },
      skills: { [skill]: { area: "shared", verifier: "journal" } },
      operations: { implement: { description: "Publish", skills: [] } },
      paths: [{ match: "src/**/*.ts", skill, inputPosition: -1, architectureArea: "any" }],
    }));
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: {
      "verify:boundaries": `"${lint}" --config "${config}" --format unix`,
      check: "echo project-check", "test:rules": "echo rule-tests",
    } }));
    for (const command of [["init", "-q"], ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "commit", "--allow-empty", "--no-gpg-sign", "-qm", "Fixture"]]) {
      const result = spawnSync("git", command, { cwd: root, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
    }

    writeFileSync(join(root, source), 'export type Published = { state: "published" };');
    const variants = [
      { session: "bracket-assert", test: "import assert from \"node:assert/strict\";\nassert[\"equal\"](1, 1);" },
      { session: "named-default", test: "import { default as check } from \"node:assert/strict\";\ncheck.equal(1, 1);" },
      { session: "bare-node-module", test: "import assert from \"assert/strict\";\nassert.equal(1, 1);" },
      { session: "namespace-assert", test: "import * as assert from \"node:assert/strict\";\nassert.equal(1, 1);" },
      { session: "namespace-default-assert", test: "import * as assert from \"node:assert/strict\";\nassert.default.equal(1, 1);" },
      { session: "namespace-default-call", test: 'import * as assert from "node:assert/strict";\nassert.default(true);' },
      { session: "literal-template-call", test: 'import assert from "node:assert/strict";\nassert[`equal`](1, 1);' },
      { session: "nested-bracket-call", test: 'import assert from "node:assert";\nassert.strict["equal"](1, 1);' },
      { session: "parenthesized-call", test: 'import assert from "node:assert";\n(assert)(true);' },
      { session: "absent-member", invalid: true, test: 'import * as assert from "node:assert/strict";\nassert.assert(true);' },
      { session: "type-only-default", invalid: true, test: 'import type assert from "node:assert/strict";\nassert.equal(1, 1);' },
      { session: "type-only-named", invalid: true, test: 'import { type equal } from "node:assert/strict";\nequal(1, 1);' },
    ];
    for (const variant of variants) {
      const unit = `src/backend/briefs/application/${variant.session}.test.ts`;
      writeFileSync(join(root, unit), variant.test);
      cli(0, variant.session, "open", "owner", "Record assertion evidence", join(root, source), join(root, unit));
      cli(0, variant.session, "plan", "owner", instructions, "journal");
      cli(0, variant.session, "used", "owner", skill, "Mapped the claim to a Node assertion");
      cli(0, variant.session, "quality", "owner");
      cli(0, variant.session, "decision", "owner", skill, "Use the assertion result", "Trust a property name alone",
        `Node assertion is observable. ${source}:1 ${unit}:2`);
      const runtime = spawnSync(process.execPath, [unit], { cwd: root, encoding: "utf8" });
      assert.equal(runtime.status, variant.invalid ? 1 : 0, runtime.stderr);
      const review = cli(variant.invalid ? 1 : 0, variant.session, "register", "owner", "reader", "reviewer", "Verify the assertion anchor");
      if (variant.invalid) {
        assert.match(review, /record use and decision trace-contract-flow with a distinct alternative and scoped source and test path:line evidence/);
      }
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("notes-only decisions do not invent a scoped revision", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "notes-only-decision-")));
  const cli = (exit: number, action: string, ...args: string[]): string => {
    const result = spawnSync(process.execPath, [
      join(import.meta.dirname, "implementation/implementation-session.ts"), action, "phase-notes", ...args,
    ], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, exit, [action, result.stderr, result.stdout].join("\n"));
    return result.stdout + result.stderr;
  };

  try {
    cli(0, "open-notes", "owner", "Record a notes-only phase decision");
    cli(0, "decision", "owner", "notes-only-choice", "Keep written phase notes", "Add a source scope", "The phase is notes-only.");
    const journal = new DatabaseSync(join(root, "sessions/phase-notes/journal.sqlite"), { readOnly: true });
    try {
      assert.equal(journal.prepare("SELECT revision FROM note WHERE subject='notes-only-choice'").get()?.["revision"], null);
    } finally {
      journal.close();
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

await test("review anchors SQL and JSON contract content together with real Node assertions", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "sql-decision-evidence-")));
  const migration = "db/migrations/002-example.sql";
  const vectors = "tests/contracts/example.json";
  const unit = "tests/example.test.mts";
  const skill = "trace-contract-flow";
  const instructions = join(root, "ai/skills/shared", skill, "skill.md");
  const cli = (exit: number, action: string, ...args: string[]): string => {
    const result = spawnSync(process.execPath, [
      join(import.meta.dirname, "implementation/implementation-session.ts"), action, "migration", ...args,
    ], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, exit, [action, result.stderr, result.stdout].join("\n"));
    return result.stdout + result.stderr;
  };

  try {
    mkdirSync(join(root, "ai/skills/shared", skill), { recursive: true });
    mkdirSync(join(root, "db/migrations"), { recursive: true });
    mkdirSync(join(root, "tests/contracts"), { recursive: true });
    writeFileSync(instructions, `---\nname: ${skill}\n---\n`);
    writeFileSync(join(root, "ai/skill-map.json"), JSON.stringify({
      schemaVersion: 1,
      roles: { implementer: [skill], reviewer: [skill], support: [skill] },
      skills: { [skill]: { area: "shared", verifier: "journal" } },
      operations: { implement: { description: "Add migration", skills: [] } },
      paths: [
        { match: "db/migrations/*.sql", skill, inputPosition: -1, architectureArea: "any" },
        { match: "tests/contracts/*.json", skill, inputPosition: -1, architectureArea: "any" },
      ],
    }));
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { check: "echo project-check", "test:rules": "echo rule-tests" } }));
    const git = spawnSync("git", ["init", "-q"], { cwd: root, encoding: "utf8" });
    assert.equal(git.status, 0, git.stderr);
    const commit = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "commit", "--allow-empty", "--no-gpg-sign", "-qm", "Fixture"], { cwd: root, encoding: "utf8" });
    assert.equal(commit.status, 0, commit.stderr);
    writeFileSync(join(root, migration), [
      "-- CREATE TABLE commented_out (id integer);",
      "/* nested /* example */",
      "CREATE TABLE also_commented_out (id integer);",
      "*/",
      "SELECT $body$",
      "CREATE TABLE text_only (id integer);",
      "$body$;",
      "SELECT E'example\\",
      "CREATE TABLE escape_text_only (id integer);';",
      "",
      "SELECT 1 AS 🙂$tag$;",
      "CREATE TABLE example (id integer);",
      "SELECT $tag\u0301$",
      "CREATE TABLE combining_tag_text (id integer);",
      "$tag\u0301$;",
      "SELECT $🙂$",
      "CREATE TABLE emoji_tag_text (id integer);",
      "$🙂$;",
    ].join("\r\n"));
    writeFileSync(join(root, unit), 'import assert from "node:assert/strict";\n// assert.ok(true);\nassert.ok(true);\n');

    writeFileSync(join(root, vectors), '{\n  "expected": 1\n}\n');
    cli(0, "open", "owner", "Add migration", join(root, migration), join(root, vectors), join(root, unit));
    cli(0, "plan", "owner", instructions, "journal");
    cli(0, "used", "owner", skill, "Traced the migration to the test");
    cli(0, "quality", "owner");
    for (const [sourceLine, unitLine] of [[1, 3], [3, 3], [6, 3], [9, 3], [10, 3], [14, 3], [17, 3], [19, 3], [12, 2]]) {
      cli(0, "decision", "owner", skill, "Record SQL evidence", "Infer from the filename",
        `Both anchors must be real. ${migration}:${sourceLine} ${unit}:${unitLine}`);
      assert.match(cli(1, "register", "owner", "reader", "reviewer", "Check migration evidence"), /trace-contract-flow/);
    }
    cli(0, "decision", "owner", skill, "Use the migration and its assertion", "Trust comments",
      `A statement and an assertion. ${migration}:12 ${unit}:3`);
    for (const invalid of ['{\n  "expected": 1,\n  "expected": 2\n}\n', '{\n  "expected": 1\n']) {
      writeFileSync(join(root, vectors), invalid);
      cli(0, "quality", "owner");
      cli(0, "decision", "owner", skill, "Use the migration and its assertion", "Trust comments",
        `A statement and an assertion. ${migration}:12 ${unit}:3`);
      cli(0, "decision", "owner", skill, "Use the attempted vector", "Trust the path alone",
        `Invalid JSON or duplicate keys cannot establish evidence. ${vectors}:2 ${unit}:3`);
      assert.match(cli(1, "register", "owner", "reader", "reviewer", "Check invalid vector"), /tests\/contracts\/example.json/);
    }

    writeFileSync(join(root, vectors), '{\n  "expected": 1\n}\n');
    cli(0, "quality", "owner");
    cli(0, "decision", "owner", skill, "Use the migration and its assertion", "Trust comments",
      `A statement and an assertion. ${migration}:12 ${unit}:3`);
    cli(0, "decision", "owner", skill, "Use a vector line", "Trust the path alone",
      `A structural delimiter is insufficient. ${vectors}:1 ${unit}:3`);
    assert.match(cli(1, "register", "owner", "reader", "reviewer", "Check contract evidence"), /tests\/contracts\/example.json/);
    cli(0, "decision", "owner", skill, "Use a vector value with its assertion", "Trust the path alone",
      `A valid JSON value is paired with an assertion. ${vectors}:2 ${unit}:3`);
    cli(0, "register", "owner", "reader", "reviewer", "Check migration and contract evidence");
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
