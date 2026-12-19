import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { resolveSkillRouting } from "#skill-routing";

const fixture = (check: (root: string, contracts: string) => void): void => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "accounts-evidence-")));
  const contracts = join(root, "ai/skills/shared/contracts");
  try {
    cpSync(join(import.meta.dirname, "contracts"), contracts, { recursive: true });
    cpSync("tsconfig.json", join(root, "tsconfig.json"));
    symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
    check(root, contracts);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const run = (cwd: string, command: string, expected: number, ...args: string[]): string => {
  const result = spawnSync(process.execPath, ["ai/skills/shared/contracts/" + command + ".ts", ...args], {
    cwd, timeout: 60_000, encoding: "utf8", env: { ...process.env, NODE_TEST_CONTEXT: undefined, ACCOUNTS_DESIGN_SESSION: command === "verify-design" && args.includes("before-edit") && expected === 0 ? "fixture-review" : undefined },
  });
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return result.stdout + result.stderr;
};

await test("both participants receive applicable design and testing instructions without extra operation flags", () => {
  const root = realpathSync(process.cwd());
  const paths = [
    "src/backend/accounts/infrastructure/verified-session/verified-session.adapter.ts",
    "src/backend/accounts/infrastructure/reader-retention/reader-retention.repository.ts",
    "src/backend/accounts/application/password-session/password-session.use-case.test.ts",
  ];
  const { requirements } = resolveSkillRouting(root, paths.map((path) => join(root, path)));
  for (const role of ["implementer", "reviewer"]) {
    for (const skill of ["design-responsibility-boundaries", "design-semantic-contracts", "classify-external-outcomes",
      "evaluate-existing-solutions", "verify-query-cost-and-progress", "prove-regression-coverage", "write-mutation-tests"]) {
      assert.ok(requirements.some((entry) => entry.role === role && entry.skillId === skill && entry.input), role + " " + skill);
    }
  }
});

await test("structure alone cannot authorize edits or release and duplicate findings cannot replace missing ones", () => {
  fixture((root, contracts) => {
    run(root, "verify-design", 0);
    assert.match(run(root, "verify-design", 1, "before-edit"), /ACCOUNTS_DESIGN_SESSION/);
    const file = join(contracts, "accounts-obligations.json");
    const content = readFileSync(file, "utf8");
    writeFileSync(file, content.replace(/"evidence": (?:null|\{[^}]*\})/g, '"evidence": null'));
    assert.match(run(root, "verify-design", 1, "accept"), /Missing independent proof/);
    assert.match(run(root, "verify-design", 0, "review"), /Missing independent proof/);
    writeFileSync(file, content);
    const gaps = run(root, "verify-design", 1, "accept");
    assert.match(gaps, /Missing independent proof for/);
    assert.match(gaps, /unverifiable session/);
    writeFileSync(file, content.replace('"id": "A1"', '"id": "A2"'));
    assert.match(run(root, "verify-design", 1), /Missing or repeated/);
  });
});

await test("stale edits, surviving mutants and unrelated failed assertions never count as kills", () => {
  fixture((root, contracts) => {
    cpSync("src", join(root, "src"), { recursive: true });
    const file = join(contracts, "accounts-mutations.json");
    const original = readFileSync(file, "utf8");
    const catalog = z.array(z.strictObject({
      id: z.string(), path: z.string(), original: z.string(), replacement: z.string(),
    })).parse(JSON.parse(original));
    const setByteLimitEdit = (edit: (entry: typeof catalog[number]) => typeof catalog[number]): void => {
      assert.equal(catalog.filter((entry) => entry.id === "byte-limit").length, 1);
      writeFileSync(file, JSON.stringify(catalog.map((entry) => entry.id === "byte-limit" ? edit(entry) : entry)));
    };
    setByteLimitEdit((entry) => ({ ...entry, original: "no_existing_byte_limit_expression" }));
    assert.match(run(root, "run-mutations", 1), /unique edit/);
    setByteLimitEdit((entry) => ({ ...entry, replacement: "(" + entry.original + ")" }));
    assert.match(run(root, "run-mutations", 1), /survived/);
    writeFileSync(file, original);
    const witness = join(contracts, "accounts-scenarios.test.mts");
    writeFileSync(witness, readFileSync(witness, "utf8").replace("[byte-limit]", "[unrelated]"));
    assert.match(run(root, "run-mutations", 1), /unrelated failure/);
  });
});

await test("negative compilation requires positive controls and one diagnostic per forbidden line", () => {
  fixture((root, contracts) => {
    const file = join(contracts, "accounts-type-probes.json");
    const inventory = z.array(z.object({ id: z.string() })).parse(JSON.parse(readFileSync(file, "utf8")));
    const entries = inventory.map(({ id }) => ({
      id, setup: 'type State = "valid";', allowed: 'export const good: State = "valid";',
      forbidden: 'export const bad: State = "wrong";', diagnostic: { code: 2322, contains: "wrong" },
    }));
    const content = JSON.stringify(entries);
    writeFileSync(file, content);
    run(root, "verify-type-contracts", 0);
    writeFileSync(file, content.replace("wrong", "valid"));
    assert.match(run(root, "verify-type-contracts", 1), /missing expected rejection/);
    writeFileSync(file, JSON.stringify(entries.map((entry) => ({ ...entry, forbidden: "export const bad: State = 123;" }))));
    assert.match(run(root, "verify-type-contracts", 1), /missing expected rejection/);
    writeFileSync(file, content.replace("good: State", "good: Missing"));
    assert.match(run(root, "verify-type-contracts", 1), /Positive controls must compile/);
  });
});

await test("explicit review confirms each scoped observation, while a mention and unrelated text fail", () => {
  fixture((root, contracts) => {
    const ledger = join(contracts, "accounts-obligations.json");
    const obligations = z.array(z.object({ id: z.string(), level: z.string(), assertion: z.string(), priority: z.string() }))
      .parse(JSON.parse(readFileSync(ledger, "utf8")));
    const file = "docs/accounts-evidence/fixture.json";
    const session = "fixture-review";
    const report = join(root, "sessions", session, "report.json");
    mkdirSync(join(root, "sessions", session), { recursive: true });
    mkdirSync(join(root, "docs/accounts-evidence"), { recursive: true });
    mkdirSync(join(contracts, "../implementation"), { recursive: true });
    // Isolate matching after journal integrity verification. The CLI itself has separate revision tests.
    writeFileSync(join(contracts, "../implementation/implementation-session.ts"), "process.exit(0);");
    const reviewed = (evidence: string): void => writeFileSync(report, JSON.stringify({
      sessionId: session, kind: "implementation", status: "complete",
      scope: { paths: [join(root, file), join(root, "docs/accounts-evidence/decision.json"), join(contracts, "accounts-design.json"), join(root, "src/example.ts")], currentRevision: "revision" },
      reviews: [{ verdict: "APPROVED", revision: "revision", evidence }],
    }));
    const rows = obligations.map((entry) => ({
      ...entry, evidence: { session, file, observation: "Controlled observation for " + entry.id },
    }));
    const claims = rows.map(({ id, level, assertion, evidence }) => ({
      id, level, assertion, observation: evidence.observation, result: "passed",
    }));
    writeFileSync(ledger, JSON.stringify(rows));
    writeFileSync(join(root, file), JSON.stringify(claims));
    reviewed("ACCOUNTS_DESIGN_APPROVED");
    run(root, "verify-design", 0, "before-edit");
    reviewed("Did not verify " + rows.map((row) => row.id).join(" "));
    assert.match(run(root, "verify-design", 1, "accept"), /explicit scoped reviewer/);
    reviewed(rows.map((entry) => "ACCOUNTS_APPROVED " + entry.id + " " + file).join("\n"));
    run(root, "verify-design", 0, "accept");
    const scopedPath = "src/account.ts";
    mkdirSync(join(root, "src"), { recursive: true });
    const body = "export const version = 1;";
    writeFileSync(join(root, scopedPath), body);
    const inputs = [{ path: scopedPath, sha256: createHash("sha256").update(body).digest("hex") }];
    const scoped = claims.map((claim) => claim.id === "A1" ? { ...claim, inputs } : claim);
    writeFileSync(join(root, file), JSON.stringify(scoped));
    run(root, "verify-design", 0, "accept");
    writeFileSync(join(root, scopedPath), "export const version = 2;");
    const stale = run(root, "verify-design", 1, "accept");
    assert.match(stale, /Stale observation for A1 /);
    assert.doesNotMatch(stale, /Stale observation for A2 /);
    const first = obligations[0];
    assert.ok(first);
    const retired = { ...first, evidence: null, decision: {
      session, file, disposition: { status: "superseded", replacement: "A1" },
      rationale: "The replacement must be a separate active obligation.",
    } };
    writeFileSync(ledger, JSON.stringify([retired, ...rows.slice(1)]));
    assert.match(run(root, "verify-design", 1), /Missing active replacement/);
    const decisionFile = "docs/accounts-evidence/decision.json";
    const changed = { ...retired, decision: { ...retired.decision, file: decisionFile,
      disposition: { status: "deferred", milestone: "release-2" } } };
    writeFileSync(ledger, JSON.stringify([changed, ...rows.slice(1)]));
    writeFileSync(join(root, decisionFile), JSON.stringify(changed));
    assert.match(run(root, "verify-design", 1, "accept"), /explicit scoped reviewer confirmation for A1/);
    const lines = rows.map((entry) => "ACCOUNTS_APPROVED " + entry.id + " " + file);
    reviewed([...lines, "ACCOUNTS_DECISION A1 " + decisionFile].join("\n"));
    run(root, "verify-design", 0, "accept");
    writeFileSync(join(root, decisionFile), JSON.stringify(retired));
    assert.match(run(root, "verify-design", 1, "accept"), /Mismatched disposition for A1/);
    writeFileSync(ledger, JSON.stringify(rows));
    writeFileSync(join(root, file), JSON.stringify(claims.slice(1)));
    assert.match(run(root, "verify-design", 1, "accept"), /unique matching observation for A1/);
  });
});

await test("a never field invalidates the real positive controls even when a decoder claims to return it", () => {
  fixture((root) => {
    cpSync("src", join(root, "src"), { recursive: true });
    const accounts = join(root, "src/backend/accounts");
    const command = join(accounts, "application/reader-command/reader-command.command.ts");
    const content = readFileSync(command, "utf8");
    const resetCommand = 'Readonly<{ operation: "reset" }> & ReaderFormOperands';
    const emptyOperands = 'Readonly<{ operation: "reset" }> & Record<keyof ReaderFormOperands, never>';
    assert.equal(content.split(resetCommand).length, 2, "the mutant targets the actual reset variant exactly once");
    writeFileSync(command, content.replace(resetCommand, emptyOperands));
    writeFileSync(join(accounts, "presentation/form-fields/form-fields.parser.ts"), [
      'import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";',
      'export declare const decodeAccountForm: (input: object) => { ok: true, value: ReaderCommand };',
    ].join("\n"));
    const failure = run(root, "verify-type-contracts", 1);
    assert.match(failure, /Positive controls must compile/);
    for (const field of ["email", "password", "code"]) {
      assert.ok(failure.includes(field + "-widening.ts("), failure);
    }
  });
});
