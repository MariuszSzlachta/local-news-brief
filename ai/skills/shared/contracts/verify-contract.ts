import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { TextDecoder } from "node:util";

const run = async (): Promise<number> => {
  const [mode, file, symbol, vectors, ...extra] = process.argv.slice(2);
  const root = realpathSync(process.cwd());
  const toolRoot = join(root, "ai", "skills", "shared", "contracts");
  const loader = join(toolRoot, "node-source-aliases.ts");
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
  const isFile = (path: string, directory: string): boolean => isAbsolute(path) && resolve(path) === path &&
    path.startsWith(join(root, directory) + "/") && lstatSync(path, { throwIfNoEntry: false })?.isFile() === true &&
    realpathSync(path) === path;
  const execute = (...args: readonly string[]): { readonly status: number; readonly stdout: string } => {
    const result = spawnSync(process.execPath, ["--import", loader, ...args], {
      encoding: "utf8", env: { ...environment, NODE_ENV: process.env.NODE_ENV }, timeout: 30_000,
    });
    process.stdout.write(result.stdout || "");
    process.stderr.write(result.stderr || "");
    if (result.error) {
      process.stderr.write(`${result.error.message}\n`);
    }

    return { status: result.status ?? 1, stdout: result.stdout || "" };
  };
  const usage = (): number => {
    process.stderr.write("Pass an absolute colocated test or an absolute implementation, named export, and approved contract under tests/contracts/.\n");
    return 2;
  };

  if (!file || extra.length > 0 || !isFile(file, "src")) {
    return usage();
  }

  if (mode === "unit") {
    if (symbol !== undefined || !/\.[a-z][a-z-]*\.test\.ts$/.test(file) ||
      !isFile(file.replace(/\.test\.ts$/, ".ts"), "src")) {
      return usage();
    }

    return execute(join(toolRoot, "unit-categories.ts"), file).status;
  }

  const validRole = (mode === "decoder" && /\.(?:schema|parser|validator)\.ts$/.test(file)) ||
    (mode === "mapper" && file.endsWith(".mapper.ts"));
  if (!validRole || !symbol || !/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(symbol) ||
    !vectors || !vectors.endsWith(".json") || !isFile(vectors, "tests/contracts")) {
    return usage();
  }

  const readVectors = (): string | undefined => {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(vectors));
    } catch {
      return undefined;
    }
  };
  const document = readVectors();
  if (document === undefined) {
    process.stderr.write("Contract vectors must use valid UTF-8.\n");
    return 2;
  }

  const db = new DatabaseSync(":memory:");
  try {
    if (db.prepare("SELECT json_valid(?) AS valid").get(document)?.["valid"] !== 1 ||
      db.prepare("SELECT 1 FROM json_tree(?) WHERE key IS NOT NULL GROUP BY parent,key HAVING count(*) > 1").get(document)) {
      process.stderr.write("Contract vectors must be valid JSON with unique keys.\n");
      return 2;
    }
  } finally {
    db.close();
  }

  const temporary = mkdtempSync(join(tmpdir(), "briefs-boundary-contract-"));
  try {
    const probe = join(temporary, "verify.mts");
    const verifiedVectors = join(temporary, "vectors.json");
    writeFileSync(verifiedVectors, document);
    writeFileSync(probe, [
      `import { runContractVectors } from ${JSON.stringify(pathToFileURL(join(toolRoot, "run-contract-vectors.ts")).href)};`,
      `import { ${symbol} as subject } from ${JSON.stringify(pathToFileURL(file).href)};`,
      `import document from ${JSON.stringify(pathToFileURL(verifiedVectors).href)} with { type: "json" };`,
      `runContractVectors(${JSON.stringify(mode)}, subject, document);`,
    ].join("\n"));
    return execute(probe).status;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

process.exit(await run());
