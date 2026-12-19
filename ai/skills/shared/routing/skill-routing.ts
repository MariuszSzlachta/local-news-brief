import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLOutputValue } from "node:sqlite";
import { TextDecoder } from "node:util";
import { scopeFingerprint } from "#implementation-fingerprint";
import { inspectArchitecture } from "#architecture-boundaries";

type Role = "implementer" | "reviewer" | "support";
type JsonRow = Record<string, SQLOutputValue>;

interface RequiredSkill {
  readonly role: Role;
  readonly skillId: string;
  // A registered quality check has no instruction file.
  readonly skillFile: string;
  readonly verifier: string;
  readonly input: string;
  readonly inputPosition: number;
  readonly execution: { readonly script: string; readonly fixedArguments: readonly string[] } | null;
}

interface SkillRouting {
  readonly schemaVersion: 1;
  readonly mapDigest: string;
  readonly operations: readonly string[];
  readonly paths: readonly string[];
  readonly removedPaths: readonly string[];
  readonly requirements: readonly RequiredSkill[];
}

export const resolveSkillRouting = (root: string, inputs: readonly string[]): SkillRouting => {
  const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
  const roles: readonly Role[] = ["implementer", "reviewer", "support"];
  const removedPaths = [...new Set(inputs.filter((input) => input.startsWith("--remove="))
    .map((input) => input.slice("--remove=".length)))].sort();
  const paths = [...new Set([...removedPaths, ...inputs.filter((input) =>
    !input.startsWith("--operation=") && !input.startsWith("--remove="))])].sort();
  const operations = [...new Set(["implement", ...inputs.filter((input) => input.startsWith("--operation="))
    .map((input) => input.slice("--operation=".length))])].sort();
  if (paths.some((path) => !isAbsolute(path) || resolve(path) !== path || !path.startsWith(root + sep)) ||
    operations.some((operation) => !identifier.test(operation))) {
    throw new Error("Pass canonical absolute source paths and --operation=kebab-case identifiers.");
  }

  if (paths.length > 0) {
    scopeFingerprint(root, paths);
  }

  if (removedPaths.some((path) => !lstatSync(path, { throwIfNoEntry: false })?.isFile())) {
    throw new Error("An approved removal must refer to a file present when the session opens.");
  }

  const mapPath = join(root, "ai", "skill-map.json");
  const readCanonical = (path: string): string => {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile() || realpathSync(path) !== path) {
      throw new Error(`Required routing file is missing or not canonical: ${path}`);
    }

    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
  };
  const manifest = readCanonical(mapPath);
  const scripts = readCanonical(join(root, "package.json"));
  const db = new DatabaseSync(":memory:");
  try {
    const each = (source: string): readonly JsonRow[] => db.prepare("SELECT key,value,type FROM json_each(?)").all(source);
    const text = (value: SQLOutputValue | undefined, label: string): string => {
      if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
        throw new Error(`Expected text for ${label} in the skill map.`);
      }

      return value;
    };
    const properties = (entry: JsonRow | undefined, kind: "array" | "object", label: string): readonly JsonRow[] => {
      if (entry?.["type"] !== kind) {
        throw new Error(`Expected ${kind} for ${label} in the skill map.`);
      }

      return each(text(entry["value"], label));
    };
    const exact = (entries: readonly JsonRow[], keys: readonly string[], label: string): void => {
      if (entries.length !== keys.length || keys.some((key) => !entries.some((entry) => entry["key"] === key))) {
        throw new Error(`Unexpected fields for ${label} in the skill map.`);
      }
    };
    const field = (entries: readonly JsonRow[], key: string): string => {
      const entry = entries.find((candidate) => candidate["key"] === key);
      if (entry?.["type"] !== "text") {
        throw new Error(`Expected text for ${key} in the skill map.`);
      }

      return text(entry["value"], key);
    };
    const section = (entries: readonly JsonRow[], key: string, kind: "array" | "object"): readonly JsonRow[] =>
      properties(entries.find((entry) => entry["key"] === key), kind, key);
    const uniqueArray = (entries: readonly JsonRow[], label: string): readonly string[] => {
      const values = entries.map((entry) => {
        if (entry["type"] !== "text") {
          throw new Error(`Expected skill IDs in ${label}.`);
        }

        return text(entry["value"], label);
      });
      if (new Set(values).size !== values.length) {
        throw new Error(`Duplicate skill IDs in ${label}.`);
      }

      return values;
    };
    if (db.prepare("SELECT json_valid(?) AS valid").get(manifest)?.["valid"] !== 1 ||
      db.prepare("SELECT json_type(?) AS kind").get(manifest)?.["kind"] !== "object" ||
      db.prepare("SELECT 1 FROM json_tree(?) WHERE key IS NOT NULL GROUP BY parent,key HAVING count(*) > 1").get(manifest)) {
      throw new Error("The skill map must be a JSON object with unique keys.");
    }

    const top = each(manifest);
    const hasChecks = top.some((entry) => entry["key"] === "checks");
    exact(top, ["schemaVersion", "skills", "roles", "operations", "paths", ...(hasChecks ? ["checks"] : [])], "skill map");
    const version = top.find((entry) => entry["key"] === "schemaVersion");
    if (version?.["type"] !== "integer" || version["value"] !== 1) {
      throw new Error("The skill map schemaVersion must be 1.");
    }

    const instructionEntries = section(top, "skills", "object").map((entry) => ({ entry, instruction: true }));
    const checkEntries = hasChecks
      ? section(top, "checks", "object").map((entry) => ({ entry, instruction: false }))
      : [];
    const skills = [...instructionEntries, ...checkEntries].map(({ entry, instruction }) => {
      const skillId = text(entry["key"], "skill ID");
      const fields = properties(entry, "object", skillId);
      exact(fields, ["area", "verifier"], skillId);
      const area = field(fields, "area");
      const configured = field(fields, "verifier");
      if (!identifier.test(skillId) || !["frontend", "backend", "shared"].includes(area)) {
        throw new Error(`Invalid area or skill ID in the skill map: ${skillId}.`);
      }

      const skillFile = instruction ? join(root, "ai", "skills", area, skillId, "skill.md") : "";
      const instructions = instruction ? readCanonical(skillFile) : null;
      if (instructions !== null && /^---\r?\nname: ([a-z0-9-]+)\r?\n/.exec(instructions)?.[1] !== skillId) {
        throw new Error(`Skill front matter disagrees with the map: ${skillId}.`);
      }

      if (configured === "journal") {
        if (!instruction) {
          throw new Error(`Only instruction skills can use journal evidence: ${skillId}.`);
        }

        return { skillId, skillFile, verifier: configured, execution: null };
      }

      if (configured.startsWith(`$PWD/ai/skills/${area}/${skillId}/scripts/`) &&
        /^\$PWD\/[a-z0-9/.-]+\.ts$/.test(configured) &&
        (instructions === null || instructions.includes(`node "${configured}"`))) {
        const path = resolve(root, configured.slice("$PWD/".length));
        if (path !== root + configured.slice("$PWD".length) || !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
          realpathSync(path) !== path) {
          throw new Error(`Invalid direct verifier for ${skillId}.`);
        }

        return { skillId, skillFile, verifier: path, execution: { script: path, fixedArguments: [] } };
      }

      const command = /^(?:verify:[a-z0-9-]+|lint)$/.test(configured) ?
        db.prepare("SELECT json_extract(?,?) AS script").get(scripts, `$.scripts."${configured}"`)?.["script"] : undefined;
      const parsed = typeof command === "string" ? /^node "\$PWD\/(ai\/[a-z0-9/.-]+\.ts)"((?: [a-z0-9-]+)*)$/.exec(command) : null;
      const entryPoint = parsed?.[1];
      // Executable evidence workflows, such as visual snapshots, remain
      // compatible with legacy instruction skills that prescribe a command.
      if (!entryPoint || (instructions !== null &&
          !new RegExp(String.raw`\bnpm run ${configured}(?=\s|\x60|$)`).test(instructions))) {
        throw new Error(`The registered verifier is missing or disagrees with the evidence workflow for ${skillId}: ${configured}.`);
      }

      const path = join(root, entryPoint);
      if (path !== root + "/" + entryPoint || !lstatSync(path, { throwIfNoEntry: false })?.isFile() || realpathSync(path) !== path) {
        throw new Error(`The verifier entry point is not an executable TypeScript file for ${skillId}.`);
      }

      return { skillId, skillFile, verifier: configured, execution: { script: path, fixedArguments: (parsed?.[2] ?? "").split(" ").filter(Boolean) } };
    });
    if (new Set(skills.map(({ skillId }) => skillId)).size !== skills.length) {
      throw new Error("A routing ID cannot name both a skill and a quality check.");
    }

    const findSkill = (skillId: string): Omit<RequiredSkill, "role" | "input" | "inputPosition"> => {
      const match = skills.find((skill) => skill.skillId === skillId);
      if (!match) {
        throw new Error(`Unknown skill in the routing map: ${skillId}.`);
      }

      return match;
    };
    const roleEntries = section(top, "roles", "object");
    exact(roleEntries, roles, "roles");
    const baseline = roles.flatMap((role) => {
      const entries = uniqueArray(section(roleEntries, role, "array"), role);
      if (entries.length === 0) {
        throw new Error(`The role ${role} requires at least one lifecycle skill.`);
      }

      return entries.map((skillId): RequiredSkill => {
        const skill = findSkill(skillId);
        if (skill.verifier !== "journal") {
          throw new Error(`Baseline role skills require the journal verifier: ${skillId}.`);
        }

        return { ...skill, role, input: "", inputPosition: -1 };
      });
    });
    const catalog = section(top, "operations", "object").map((entry) => {
      const id = text(entry["key"], "operation ID");
      const description = properties(entry, "object", id);
      exact(description, ["description", "skills"], id);
      field(description, "description");
      if (!identifier.test(id)) {
        throw new Error(`Invalid operation ID: ${id}.`);
      }

      return { id, skills: uniqueArray(section(description, "skills", "array"), id).map(findSkill) };
    });
    const operationRequirements = operations.flatMap((operation) => {
      const match = catalog.find(({ id }) => id === operation);
      if (!match) {
        throw new Error(`Unknown implementation operation: ${operation}.`);
      }

      return match.skills.map((skill): RequiredSkill => ({ ...skill, role: "implementer", input: "", inputPosition: -1 }));
    });
    const selectors = section(top, "paths", "array").map((entry) => {
      const fields = properties(entry, "object", "path selector");
      exact(fields, ["match", "skill", "inputPosition", "architectureArea"], "path selector");
      const pattern = field(fields, "match");
      const skill = findSkill(field(fields, "skill"));
      const architectureArea = field(fields, "architectureArea");
      const position = fields.find((part) => part["key"] === "inputPosition");
      const inputPosition = position?.["value"];
      const segments = pattern.split("/");
      if (position?.["type"] !== "integer" || (inputPosition !== -1 && inputPosition !== 0) ||
        !["any", "backend", "frontend"].includes(architectureArea) ||
        !/^(?:src|tests|scripts|db\/migrations)\//.test(pattern) ||
        (!pattern.startsWith("src/") && architectureArea !== "any") || segments.filter((part) => part === "**").length > 1 ||
        segments.at(-1) === "**" || segments.some((part) => part === "." || part === ".." ||
          !/^(?:\*{1,2}|\*?\.?[a-z0-9][a-z0-9._-]*)$/.test(part)) ||
          (skill.verifier === "journal" && inputPosition !== -1)) {
        throw new Error(`Invalid source selector or verifier: ${pattern}.`);
      }

      const expression = segments.map((part, index) => {
        if (part === "**") {
          return "(?:[^/]+/)*";
        }

        return part.replaceAll(".", "\\.").replaceAll("*", "[^/]*") + (index === segments.length - 1 ? "" : "/");
      }).join("");
      return { pattern, skill, inputPosition, architectureArea, matches: new RegExp(`^${expression}$`) };
    });
    if (new Set(selectors.map(({ pattern, skill }) => `${pattern}\0${skill.skillId}`)).size !== selectors.length) {
      throw new Error("The skill map contains duplicate path selectors.");
    }

    if (selectors.some((selector) => selectors.some((other) =>
      other.skill.skillId === selector.skill.skillId && other.inputPosition !== selector.inputPosition))) {
      throw new Error("Path selectors for the same skill must agree on its verifier input position.");
    }

    const matches = selectors.flatMap(({ skill, inputPosition, architectureArea, matches: check }) =>
      paths.filter((path) => {
        const projectPath = relative(root, path).split(sep).join("/");
        return !removedPaths.includes(path) && check.test(projectPath) && (architectureArea === "any" ||
          (!projectPath.startsWith("src/docs/") && inspectArchitecture(projectPath.slice(4)).area === architectureArea));
      })
        .map((input): RequiredSkill => ({ ...skill, role: "implementer", input, inputPosition })));
    // Reviewers need the same design constraints, never the implementer's executable checks.
    const design = [...operationRequirements, ...matches];
    const review = design.filter(({ verifier }) => verifier === "journal")
      .map((entry): RequiredSkill => ({ ...entry, role: "reviewer" }));
    const all = [...baseline, ...design, ...review];
    const identity = ({ role, skillId, input }: RequiredSkill): string => `${role}\0${skillId}\0${input}`;
    const requirements = [...new Map(all.map((requirement) => [identity(requirement), requirement])).entries()]
      .sort(([left], [right]) => {
        if (left < right) {
          return -1;
        }

        return left > right ? 1 : 0;
      }).map(([, requirement]) => requirement);
    return { schemaVersion: 1, mapDigest: createHash("sha256").update(manifest).digest("hex"), operations, paths, removedPaths, requirements };
  } finally {
    db.close();
  }
};
