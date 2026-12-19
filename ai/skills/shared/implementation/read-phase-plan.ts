import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLOutputValue } from "node:sqlite";
import { TextDecoder } from "node:util";
import { scopeFingerprint } from "#implementation-fingerprint";

type Row = Record<string, SQLOutputValue>;

export interface Bullet {
  readonly sessionId: string;
  readonly scope: readonly string[];
  readonly journalTask: string;
  readonly operations: readonly string[];
  readonly detail: BulletDetail | null;
}

interface BulletDetail {
  readonly dependsOn: readonly string[];
  readonly files: readonly PlannedFile[];
  readonly testCases: readonly PlannedTest[];
  readonly testReason: string;
  readonly checks: readonly PlannedCheck[];
}

interface PlannedFile {
  readonly path: string;
  readonly action: "create" | "update" | "delete" | "reference";
  readonly symbol: string;
  readonly contract: string;
  readonly steps: readonly string[];
}

interface PlannedTest {
  readonly path: string;
  readonly name: string;
  readonly input: string;
  readonly expected: string;
}

interface PlannedCheck {
  readonly skill: string;
  readonly args: readonly string[];
}

export interface PhasePlan {
  readonly schemaVersion: 1 | 2;
  readonly phaseId: string;
  readonly bullets: readonly Bullet[];
  readonly scope: readonly string[];
  readonly documentation: readonly string[];
  readonly documentationTask: string;
  readonly architecture: { readonly legacyReferences: readonly string[]; readonly decisions: readonly string[] } | null;
  readonly digest: string;
}

const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const text = (value: SQLOutputValue | undefined, label: string): string => {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw new Error(`Expected nonempty text for ${label}.`);
  }

  return value;
};

const id = (value: SQLOutputValue | undefined, label: string): string => {
  const parsed = text(value, label);
  if (!identifier.test(parsed)) {
    throw new Error(`Use a kebab-case ID for ${label}.`);
  }

  return parsed;
};

const canonicalFile = (file: string): boolean =>
  lstatSync(file, { throwIfNoEntry: false })?.isFile() === true && realpathSync(file) === file;

export const readPhasePlan = (root: string, file: string): PhasePlan => {
  if (!isAbsolute(file) || resolve(file) !== file || !file.startsWith(`${root}/src/docs/plans/`) ||
    !file.endsWith(".json") || !canonicalFile(file) || lstatSync(file).size > 128_000) {
    throw new Error("Pass a canonical phase plan JSON file under src/docs/plans, at most 128 KB.");
  }

  const bytes = readFileSync(file);
  const json = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const db = new DatabaseSync(":memory:");
  try {
    const each = (source: string): readonly Row[] => db.prepare("SELECT key,value,type FROM json_each(?)").all(source);
    const exact = (source: string, ...keys: string[]): ReadonlyMap<string, Row> => {
      const entries = each(source);
      if (entries.length !== keys.length || keys.some((key) => !entries.some((entry) => entry["key"] === key))) {
        throw new Error(`Expected exactly these phase plan fields: ${keys.join(", ")}.`);
      }

      return new Map(entries.map((entry) => [text(entry["key"], "plan field"), entry]));
    };
    const nested = (entry: Row | undefined, kind: string): string => {
      if (entry?.["type"] !== kind) {
        throw new Error(`Expected a phase plan ${kind}.`);
      }

      return text(entry["value"], kind);
    };
    const path = (value: SQLOutputValue | undefined): string => {
      const input = text(value, "scoped path");
      return input.startsWith("$PWD/") ? root + input.slice(4) : input;
    };
    const paths = (list: readonly string[]): readonly string[] => {
      if (new Set(list).size !== list.length || list.includes(file) || list.includes(`${root}/.env.agent-runtime.local`)) {
        throw new Error("Phase scopes must contain distinct files and exclude the plan and the private agent environment.");
      }

      return [...list].sort();
    };
    const precise = (value: SQLOutputValue | undefined, label: string): string => {
      const field = text(value, label).trim();
      if (/^(?:todo|tbd|n\/?a|\?)(?:\s*[:.]?\s*)$/i.test(field)) {
        throw new Error(`Replace the placeholder for ${label} with an explicit instruction.`);
      }

      return field;
    };
    const strings = (entry: Row | undefined, label: string): readonly string[] =>
      each(nested(entry, "array")).map(({ value }) => precise(value, label));
    const rawVersion = each(json).find(({ key }) => key === "schemaVersion");
    const version = rawVersion?.["value"];
    if (rawVersion?.["type"] !== "integer" || (version !== 1 && version !== 2)) {
      throw new Error("The phase plan requires schemaVersion 1 or 2.");
    }

    const plan = exact(json, "schemaVersion", "phaseId", "bullets", "documentation", ...(version === 2 ? ["architecture"] : []));
    const rawArchitecture = plan.get("architecture");
    const readArchitecture = (entry: Row): NonNullable<PhasePlan["architecture"]> => {
      const source = nested(entry, "object");
      const legacyField = "adrs";
      // Older approved plans retain their original reference field.
      const fields = each(source).some(({ key }) => key === legacyField)
        ? exact(source, "decisions", legacyField)
        : exact(source, "decisions");
      const legacy = fields.get(legacyField);
      const legacyReferences = legacy ? paths(each(nested(legacy, "array")).map(({ value }) => path(value))) : [];
      const decisions = strings(fields.get("decisions"), "architectural decision");
      if (decisions.length === 0 || legacyReferences.some((reference) =>
        !reference.startsWith(`${root}/docs/ADR/`) || resolve(reference) !== reference || !reference.endsWith(".md"))) {
        throw new Error("Provide architectural decisions and canonical paths for any legacy references.");
      }

      return { decisions, legacyReferences };
    };
    const architecture = rawArchitecture ? readArchitecture(rawArchitecture) : null;

    const readDetail = (fields: ReadonlyMap<string, Row>): BulletDetail => {
      const dependsOn = each(nested(fields.get("dependsOn"), "array")).map(({ value }) => id(value, "dependency session ID"));
      if (new Set(dependsOn).size !== dependsOn.length) {
        throw new Error("Specify each bullet dependency once.");
      }

      const files = each(nested(fields.get("files"), "array")).map((entry): PlannedFile => {
        const change = exact(nested(entry, "object"), "path", "action", "symbol", "contract", "steps");
        const action = change.get("action")?.["value"];
        const steps = strings(change.get("steps"), "implementation step");
        if ((action !== "create" && action !== "update" && action !== "delete" && action !== "reference") || steps.length === 0) {
          throw new Error("Each file needs create, update, delete or reference and at least one ordered step.");
        }

        return { path: path(change.get("path")?.["value"]), action, steps,
          symbol: precise(change.get("symbol")?.["value"], "symbol or explicit absence of an export"),
          contract: precise(change.get("contract")?.["value"], "file contract"),
        };
      });
      if (!files.some((change) => change.action !== "reference")) {
        throw new Error("Each feature bullet needs at least one file change.");
      }

      const testCases = each(nested(fields.get("testCases"), "array")).map((entry): PlannedTest => {
        const scenario = exact(nested(entry, "object"), "path", "name", "input", "expected");
        const testFile = path(scenario.get("path")?.["value"]);
        if (!/\.test\.[cm]?[jt]sx?$/.test(testFile) || !files.some((change) => change.path === testFile && change.action !== "delete")) {
          throw new Error("Each test case must name a nondeleted test file in the exact bullet scope.");
        }

        return { path: testFile, name: precise(scenario.get("name")?.["value"], "test name"),
          input: precise(scenario.get("input")?.["value"], "test input"),
          expected: precise(scenario.get("expected")?.["value"], "expected test result") };
      });
      if (new Set(testCases.map((test) => JSON.stringify([test.path, test.name]))).size !== testCases.length ||
        files.some((change) => (change.action === "create" || change.action === "update") && /\.test\.[cm]?[jt]sx?$/.test(change.path) &&
          !testCases.some((test) => test.path === change.path))) {
        throw new Error("List distinct cases for every added or changed test file.");
      }

      const checks = each(nested(fields.get("checks"), "array")).map((entry): PlannedCheck => {
        const check = exact(nested(entry, "object"), "skill", "args");
        return { skill: id(check.get("skill")?.["value"], "verifier skill"), args: strings(check.get("args"), "verifier argument")
          .map((arg) => arg.startsWith("$PWD/") ? path(arg) : arg) };
      });
      if (new Set(checks.map((check) => JSON.stringify(check))).size !== checks.length) {
        throw new Error("Specify each skill verifier invocation once.");
      }

      return { dependsOn, files, testCases, checks, testReason: precise(fields.get("testReason")?.["value"], "test rationale") };
    };
    const phaseId = id(plan.get("phaseId")?.["value"], "phase ID");
    const bullets = each(nested(plan.get("bullets"), "array")).map((entry) => {
      const bullet = exact(nested(entry, "object"), "sessionId", "task", "acceptanceCriteria", "operations",
        ...(version === 2 ? ["dependsOn", "files", "testCases", "testReason", "checks"] : ["paths"]));
      const detail = version === 2 ? readDetail(bullet) : null;
      const scope = paths(detail ? detail.files.map((change) => change.path) : each(nested(bullet.get("paths"), "array")).map(({ value }) => path(value)));
      scopeFingerprint(root, scope);
      const task = precise(bullet.get("task")?.["value"], "bullet task");
      const criteria = each(nested(bullet.get("acceptanceCriteria"), "array"))
        .map(({ value }, index) => `${index + 1}. ${precise(value, "acceptance criterion")}`);
      const journalTask = `${task}\n\nAcceptance criteria\n${criteria.join("\n")}`;
      if (criteria.length === 0 || journalTask.length > 8000) {
        throw new Error("Specify at least one acceptance criterion and keep the total bullet task under 8000 characters.");
      }

      const operations = each(nested(bullet.get("operations"), "array")).map(({ value }) => id(value, "skill routing operation"));
      if (new Set(operations).size !== operations.length) {
        throw new Error("Specify each bullet operation once.");
      }

      return {
        sessionId: id(bullet.get("sessionId")?.["value"], "bullet session ID"),
        scope, journalTask, detail, operations: [...new Set(["implement", ...operations])].sort(),
      };
    });
    if (bullets.length === 0 || bullets.some(({ sessionId }) => sessionId === phaseId) ||
      new Set(bullets.map(({ sessionId }) => sessionId)).size !== bullets.length) {
      throw new Error("Plan at least one bullet and use a distinct journal ID for each.");
    }
    if (bullets.some((bullet, index) => bullet.detail?.dependsOn.some((dependency) =>
      !bullets.slice(0, index).some(({ sessionId }) => sessionId === dependency)))) {
      throw new Error("Each dependency must identify an earlier bullet in the approved order.");
    }

    const scope = [...new Set(bullets.flatMap((bullet) => bullet.scope))].sort();
    const doc = exact(nested(plan.get("documentation"), "object"), "paths", "reason");
    const documentation = paths(each(nested(doc.get("paths"), "array")).map(({ value }) => path(value)));
    const documentationTask = text(doc.get("reason")?.["value"], "documentation requirement or reason for no documentation").trim();
    if (documentationTask.length > 8000) {
      throw new Error("Keep the documentation requirement or reason under 8000 characters.");
    }

    if (documentation.some((path) => !path.startsWith(`${root}/docs/`) || scope.includes(path))) {
      throw new Error("Documentation paths must be under docs and disjoint from the bullet scopes.");
    }
    if (documentation.length > 0) {
      scopeFingerprint(root, documentation);
    }

    return { schemaVersion: version, phaseId, bullets, scope, documentation, documentationTask, architecture,
      digest: createHash("sha256").update(bytes).digest("hex") };
  } finally {
    db.close();
  }
};
