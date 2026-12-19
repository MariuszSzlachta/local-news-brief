import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const root = process.cwd();
const expected = ["byte-limit", "pending-reader", "lost-reply", "limited", "recover-fields"];
const mutations = z.array(z.strictObject({
  id: z.string().regex(/^[a-z-]+$/),
  path: z.string().regex(/^src\/(?:[a-z-]+\/)+[a-z.-]+\.ts$/).refine((path) => !path.endsWith(".test.ts")),
  original: z.string().min(1),
  replacement: z.string(),
})).parse(JSON.parse(readFileSync(join(import.meta.dirname, "accounts-mutations.json"), "utf8")));
const ids = mutations.map(({ id }) => id);
if (new Set(ids).size !== ids.length || expected.some((id) => !ids.includes(id))) {
  throw new Error("Missing or repeated mutation.");
}

const report = z.array(z.strictObject({ name: z.string(), outcome: z.enum(["pass", "assertion", "invalid"]) }));
const execute = (cwd: string, executable: string, args: readonly string[]): string => {
  const result = spawnSync(executable, args, {
    cwd, encoding: "utf8", timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  if (result.status !== 0 || result.error || result.signal) {
    throw new Error("Invalid experiment. Check compilation and runner.\n" + result.stdout + result.stderr, { cause: result.error });
  }
  return result.stdout;
};

const check = (cwd: string, changed?: string): void => {
  execute(cwd, join(root, "node_modules/.bin/tsc"), ["-p", "witness.json", "--pretty", "false"]);
  const output = execute(cwd, process.execPath, [join(import.meta.dirname, "mutation-report.ts")]);
  const results = report.parse(JSON.parse(output));
  if (ids.length !== results.length || ids.some((id) => results.filter(({ name }) => name === id).length !== 1) ||
      results.some(({ name, outcome }) => outcome === "invalid" || (name !== changed && outcome !== "pass"))) {
    throw new Error("Invalid witness inventory or unrelated failure. " + output);
  }
  if (changed && !results.some(({ outcome }) => outcome === "assertion")) {
    throw new Error(changed + " survived. Check reachability and oracle.");
  }
  process.stdout.write(changed ? changed + " killed by its named assertion\n" : "Unmodified witnesses passed\n");
};

const workspace = mkdtempSync(join(tmpdir(), "accounts-mutants-"));
try {
  cpSync(join(root, "src"), join(workspace, "src"), { recursive: true, filter: (file) => !file.endsWith(".test.ts") });
  symlinkSync(join(root, "node_modules"), join(workspace, "node_modules"), "dir");
  cpSync(join(root, "tsconfig.json"), join(workspace, "tsconfig.json"));
  cpSync(join(import.meta.dirname, "accounts-scenarios.test.mts"), join(workspace, "witness.test.mts"));
  writeFileSync(join(workspace, "witness.json"), JSON.stringify({
    extends: "./tsconfig.json", compilerOptions: { types: ["node"], incremental: false, noEmit: true },
    include: ["witness.test.mts", ...new Set(mutations.map(({ path }) => path))],
  }));
  check(workspace);
  for (const { id, path, original, replacement } of mutations) {
    const file = join(workspace, path);
    const source = readFileSync(file, "utf8");
    if (original === replacement || source.split(original).length !== 2) {
      throw new Error(id + " needs one distinct, unique edit.");
    }
    writeFileSync(file, source.replace(original, () => replacement));
    try {
      check(workspace, id);
    } finally {
      writeFileSync(file, source);
    }
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
