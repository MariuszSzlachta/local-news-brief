import { spawnSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { resolveSkillRouting } from "#skill-routing";
import type { Bullet, PhasePlan } from "#phase-plan";

const exists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;

const plannedRemovals = (bullet: Bullet): readonly string[] =>
  [...(bullet.detail?.files.filter(({ action }) => action === "delete").map(({ path }) => path) ?? [])].sort();

const symbolName = /^[a-z_$][a-z0-9_$]*$/i;
const primitives = new Set(["number", "string", "boolean", "bigint", "symbol"]);
const layoutModes = new Set(["group", "unit", "documentation"]);

// Older plans may enumerate lint checks now covered by the session quality gate.
const checksCoveredByQuality = new Set([
  "declare-effect-dependencies",
  "define-regexp-pattern",
  "sort-backend-array",
  "sort-frontend-array",
  "verify-backend-import-boundaries",
  "verify-fetch-client",
  "verify-frontend-import-boundaries",
  "verify-import-paths",
  "verify-orchestrating-hook",
  "verify-presentational-component",
]);

const layoutTarget = (root: string, mode: string, path: string, bullet: Bullet): boolean => {
  if (!isAbsolute(path)) {
    return false;
  }
  if (mode === "documentation") {
    return path.startsWith(`${root}/docs/`) && path.endsWith(".md");
  }

  const info = lstatSync(path, { throwIfNoEntry: false });
  if (bullet.scope.includes(path) || (info && (!info.isDirectory() || realpathSync(path) !== path))) {
    return false;
  }

  const directFiles = bullet.detail?.files.filter((file) => file.action !== "delete" && dirname(file.path) === path) ?? [];
  return mode === "unit" ? directFiles.length > 0 : directFiles.length === 0;
};

const checkArgumentShape = (root: string, command: string, args: readonly string[], bullet: Bullet): boolean => {
  const [first = "", second = "", third = "", fourth = "", fifth = ""] = args;
  const source = (path: string): boolean => path.startsWith(`${root}/src/`) && path.endsWith(".ts");
  switch (command) {
    case "verify:unit-layout":
      return layoutModes.has(first) && args.length > 1 && args.slice(1).every((path) => layoutTarget(root, first, path, bullet));
    case "verify:dto-mapper":
    case "verify:decoder-contract":
      return args.length === 3 && source(first) && symbolName.test(second) &&
        third.startsWith(`${root}/tests/contracts/`) && third.endsWith(".json") &&
        (command === "verify:dto-mapper" ? first.endsWith(".mapper.ts") : /\.(?:schema|parser|validator)\.ts$/.test(first));
    case "verify:type-guard":
    case "verify:refined-primitive":
      return source(first) && source(third) && first !== third && symbolName.test(second) &&
        /^[A-Z]/.test(second) && fourth === `is${second}` &&
        (command === "verify:type-guard" ? args.length === 4 : args.length === 5 && primitives.has(fifth));
    case "verify:visual-snapshot":
      return args.length === 2 && first.startsWith(`${root}/src/docs/visual/`) && first.endsWith(".png") &&
        second === bullet.sessionId;
    default:
      return args.every(isAbsolute);
  }
};

export const verifyFeaturePlan = (root: string, plan: PhasePlan): void => {
  if (!plan.architecture || plan.architecture.legacyReferences.some((path) => !exists(path) || realpathSync(path) !== path)) {
    throw new Error("Provide a version-two feature plan with architectural decisions and existing legacy references, if any.");
  }

  const initial = new Map(plan.scope.map((path) => [path, exists(path)]));
  plan.bullets.reduce<ReadonlyMap<string, boolean>>((before, bullet) => {
    if (!bullet.detail) {
      throw new Error(`Missing implementation detail for ${bullet.sessionId}.`);
    }

    const { files } = bullet.detail;
    const checks = bullet.detail.checks.filter(({ skill }) => !checksCoveredByQuality.has(skill));
    for (const { path, action } of files) {
      if (before.get(path) !== (action !== "create")) {
        throw new Error(`The planned ${action} conflicts with the expected file state in ${bullet.sessionId}: ${path}.`);
      }
    }

    const removals = plannedRemovals(bullet);
    const routing = resolveSkillRouting(root, [
      ...bullet.operations.map((operation) => `--operation=${operation}`),
      ...bullet.scope.filter((path) => !removals.includes(path)),
    ]);
    const required = routing.requirements.filter(({ role, verifier }) => role === "implementer" && verifier !== "journal");
    for (const { skill, args } of checks) {
      const requirement = required.find(({ skillId }) => skillId === skill);
      if (!requirement) {
        throw new Error(`Undeclared executable skill or quality check ${skill} in ${bullet.sessionId}. Add its operation or correct the scope.`);
      }

      const absolute = args.filter(isAbsolute);
      const inScope = (path: string): boolean => bullet.scope.includes(path) ||
        (requirement.verifier === "verify:unit-layout" && bullet.scope.some((file) => file.startsWith(`${path}/`)));
      if (absolute.length === 0 || absolute.some((path) => resolve(path) !== path || !inScope(path)) ||
        args.some((arg) => /^\.{1,2}(?:\/|$)/.test(arg))) {
        throw new Error(`Use exact scoped inputs for ${skill} in ${bullet.sessionId}.`);
      }

      if (skill === "name-backend-file" || skill === "name-frontend-file") {
        const command = requirement.execution;
        if (!command || spawnSync(process.execPath, [command.script, ...command.fixedArguments, ...args], { cwd: root }).status !== 0) {
          throw new Error(`The naming verifier rejected the planned inputs for ${skill} in ${bullet.sessionId}.`);
        }
      } else if (!checkArgumentShape(root, requirement.verifier, args, bullet)) {
        throw new Error(`Invalid verifier argument shape for ${skill} in ${bullet.sessionId}.`);
      }

      if (requirement.verifier === "verify:unit-cases") {
        const [testFile] = absolute;
        const categories = ["accepts: ", "handles: ", "rejects: "];
        if (args.length !== 1 || !testFile || !/\.[a-z][a-z-]*\.test\.ts$/.test(testFile) ||
          !files.some(({ path, action }) => action !== "delete" && path === testFile.replace(/\.test\.ts$/, ".ts")) ||
          !categories.every((prefix) => bullet.detail?.testCases.some((item) => item.path === testFile &&
            item.name.startsWith(prefix) && item.name.slice(prefix.length).trim().length > 0))) {
          throw new Error(`Plan the colocated source and all required Node unit test cases for ${skill} in ${bullet.sessionId}.`);
        }
      }
    }

    for (const { skillId, input, inputPosition } of required) {
      const covered = checks.some(({ skill, args }) => skill === skillId &&
        (!input || (inputPosition === -1 ? args.includes(input) : args[inputPosition] === input)));
      if (!covered) {
        throw new Error(`Missing planned verifier inputs for ${skillId} in ${bullet.sessionId}${input ? ` at ${input}` : ""}.`);
      }
    }

    return new Map([...before, ...files.map(({ path, action }): [string, boolean] => [path, action !== "delete"])]);
  }, initial);
};

export const plannedJournalIssues = (db: DatabaseSync, bullet: Bullet, removals: readonly string[]): readonly string[] => {
  if (!bullet.detail) {
    return [];
  }

  const participants = db.prepare(`SELECT s.agent,s.name FROM skill s JOIN agent a ON a.id = s.agent
    JOIN note n ON n.agent = s.agent AND n.subject = s.name AND n.kind = 'used'
    WHERE a.role IN ('implementer','support') AND s.verifier != 'journal'`).all();
  const primary = db.prepare("SELECT value FROM skill_argument WHERE agent = ? AND skill = ? ORDER BY position");
  const additional = db.prepare("SELECT json_array(skill,json(arguments)) AS invocation FROM skill_invocation WHERE agent = ? AND skill = ? ORDER BY sequence");
  const observed = participants.filter(({ name }) => !checksCoveredByQuality.has(String(name))).flatMap(({ agent, name }) => [
    JSON.stringify([name, primary.all(agent ?? null, name ?? null).map(({ value }) => value)]),
    ...additional.all(agent ?? null, name ?? null).map(({ invocation }) => String(invocation)),
  ]);
  const expected = bullet.detail.checks.filter(({ skill }) => !checksCoveredByQuality.has(skill))
    .map(({ skill, args }) => JSON.stringify([skill, args]));
  return [
    ...(JSON.stringify(plannedRemovals(bullet)) === JSON.stringify(removals) ? [] : ["Use the exact planned file removals."]),
    ...(expected.every((check) => observed.includes(check)) && observed.every((check) => expected.includes(check))
      ? [] : ["Run exactly the planned skills and verifier arguments."]),
    ...bullet.detail.files.filter(({ path, action }) => exists(path) !== (action !== "delete"))
      .map(({ path }) => `The file does not reach its planned state: ${path}.`),
  ];
};

export const verifyPlannedUnitCases = (root: string, bullet: Bullet): void => {
  const planned = bullet.detail;
  const files = [...new Set(planned?.checks.flatMap(({ skill, args }) =>
    skill === "verify-unit-test-cases" ? args : []) ?? [])];
  if (!planned || !files.length) {
    return;
  }

  const cases = planned.testCases.flatMap(({ path, name }) => files.includes(path) ? [relative(root, path), name] : []);
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, "../contracts/unit-categories.ts"),
    `--expected-count=${cases.length / 2}`,
    ...cases,
    ...files,
  ], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    timeout: 45_000,
  });
  if (result.status !== 0) {
    const diagnostic = result.stderr || result.stdout || result.error?.message || "Unit runner did not complete.";
    throw new Error(`Required named unit cases failed for ${bullet.sessionId}.\n${diagnostic}`);
  }
};
