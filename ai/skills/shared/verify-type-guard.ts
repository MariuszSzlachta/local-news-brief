import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

const root = realpathSync(process.cwd());
const [mode, typeFile, typeName, guardFile, guardName, primitive, ...extra] = process.argv.slice(2);
const supportedPrimitives = new Set(["number", "string", "boolean", "bigint", "symbol"]);
const identifier = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/;
const acceptedCase = /^ok \d+ - accepts\b(?![^\r\n]*# (?:SKIP|TODO)\b)/mi;
const rejectedCase = /^ok \d+ - rejects\b(?![^\r\n]*# (?:SKIP|TODO)\b)/mi;

const isSource = (file: string): boolean => {
  if (!isAbsolute(file) || resolve(file) !== file || !file.startsWith(`${root}/src/`) || !file.endsWith(".ts")) {
    return false;
  }

  try {
    return realpathSync(file) === file && lstatSync(file).isFile();
  } catch {
    return false;
  }
};

const check = (typePath: string, typeSymbol: string, guardPath: string, guardSymbol: string): number => {
  const guardTest = guardPath.replace(/\.ts$/, ".test.ts");
  if (!isSource(guardTest)) {
    process.stderr.write("The guard must have its matching colocated TypeScript test.\n");
    return 1;
  }

  const temporary = mkdtempSync(join(tmpdir(), "briefs-guard-contract-"));
  try {
    const tsconfig = join(temporary, "tsconfig.json");
    const probe = join(temporary, "contract.ts");
    const typeAlias = `@/${relative(`${root}/src`, typePath).slice(0, -3)}`;
    const guardAlias = `@/${relative(`${root}/src`, guardPath).slice(0, -3)}`;
    const primitiveProof = mode === "refined-primitive"
      ? `type Refinement = [Target] extends [never] ? false : Target extends ${primitive} ? (${primitive} extends Target ? false : true) : false;\nexport const refinement: Refinement = true;`
      : "";
    writeFileSync(probe, [
      `import type { ${typeSymbol} as Target } from ${JSON.stringify(typeAlias)};`,
      `import { ${guardSymbol} as candidate } from ${JSON.stringify(guardAlias)};`,
      "type Input = Parameters<typeof candidate>[0];",
      "type Contract = (value: Input) => value is Input & Target;",
      "export const forward: Contract = candidate;",
      "export const backward: typeof candidate = forward;",
      primitiveProof,
    ].join("\n"));
    writeFileSync(tsconfig, JSON.stringify({
      extends: `${root}/tsconfig.json`,
      compilerOptions: { incremental: false, noEmit: true },
      files: [probe],
      include: [],
    }));

    const compiled = spawnSync(`${root}/node_modules/.bin/tsc`, ["--project", tsconfig], { stdio: "inherit" });
    if (compiled.status !== 0) {
      return 1;
    }

    const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== "NODE_TEST_CONTEXT"));
    const tests = spawnSync(process.execPath, ["--test", "--test-reporter=tap", guardTest], {
      encoding: "utf8", env: { ...environment, NODE_ENV: process.env.NODE_ENV },
    });
    process.stdout.write(tests.stdout || "");
    process.stderr.write(tests.stderr || "");
    if (tests.status !== 0 || !acceptedCase.test(tests.stdout || "") || !rejectedCase.test(tests.stdout || "")) {
      process.stderr.write("The guard suite must pass an accepts case and a rejects case.\n");
      return 1;
    }

    return 0;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

const run = (): number => {
  const validMode = (mode === "guard" && primitive === undefined) ||
    (mode === "refined-primitive" && primitive !== undefined && supportedPrimitives.has(primitive));
  if (!validMode || extra.length > 0 || !typeFile || !guardFile || !typeName || !guardName ||
    !identifier.test(typeName) || !/^[A-Z]/.test(typeName) || guardName !== `is${typeName}` ||
    typeName === "default" || typeFile === guardFile || !isSource(typeFile) || !isSource(guardFile)) {
    process.stderr.write("Pass absolute type and guard files under src/, their exported names, and a primitive for refined-primitive.\n");
    return 2;
  }

  return check(typeFile, typeName, guardFile, guardName);
};

process.exit(run());
