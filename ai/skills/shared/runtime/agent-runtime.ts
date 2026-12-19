import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

interface AgentProfile {
  readonly model: string;
  readonly effort: string;
}

const roles = new Map([
  ["architect", "AI_ARCHITECT"],
  ["code-review", "AI_CODE_REVIEW"],
  ["implementer", "AI_IMPLEMENTER"],
]);
const efforts = new Set(["low", "medium", "high", "xhigh", "max", "ultra"]);
const modelPattern = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i;

const run = (): void => {
  const [action, role, ...extra] = process.argv.slice(2);
  const prefix = role ? roles.get(role) : undefined;
  if (extra.length > 0 || (action === "resolve" && !prefix) || (action === "verify" && role) ||
    (action !== "resolve" && action !== "verify")) {
    throw new Error("Choose verify or resolve with one of architect, code-review, implementer.");
  }

  const file = join(realpathSync(process.cwd()), ".env.agent-runtime.local");
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (info && (!info.isFile() || realpathSync(file) !== file || info.size > 16_000)) {
    throw new Error("Use a regular local runtime environment file under 16 KB.");
  }

  const local = info ? parseEnv(readFileSync(file, "utf8")) : {};
  const resolveProfile = (key: string): AgentProfile => {
    const modelKey = `${key}_MODEL`;
    const effortKey = `${key}_EFFORT`;
    const model = process.env[modelKey] ?? local[modelKey];
    const effort = process.env[effortKey] ?? local[effortKey];
    if (!model || !modelPattern.test(model)) {
      throw new Error(`Required valid value for ${modelKey}.`);
    }
    if (!effort || !efforts.has(effort)) {
      throw new Error(`Required supported effort for ${effortKey}.`);
    }

    return { model, effort };
  };

  if (prefix) {
    process.stdout.write(`${JSON.stringify(resolveProfile(prefix))}\n`);
    return;
  }

  for (const key of roles.values()) {
    resolveProfile(key);
  }
  process.stdout.write("Agent runtime profiles passed verification.\n");
};

try {
  run();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Agent profile resolution failed."}\n`);
  process.exit(1);
}
