import { parseSync } from "@swc/core";
import { readFileSync, lstatSync, readdirSync, realpathSync, writeSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

const root = realpathSync(process.cwd());
const [mode, ...paths] = process.argv.slice(2);
const documentationRoot = `${root}/docs/`;
const sourcePattern = /^(?!.*\.test\.)(?:[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z][a-z-]*\.(?:tsx?|css))$/;

const companionPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.pattern\.ts$/;

const contractPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.contract\.ts$/;

const isContract = (file: string): boolean => {
  const { body } = parseSync(readFileSync(file, "utf8"), { syntax: "typescript" });
  const exports = body.filter((node) => node.type === "ExportDeclaration");
  return exports.length === 1 && body.every((node) => {
    if (node.type === "ImportDeclaration") {
      return node.typeOnly;
    }
    const declaration = node.type === "ExportDeclaration" ? node.declaration : node;
    return declaration.type === "TsTypeAliasDeclaration" || declaration.type === "TsInterfaceDeclaration" ||
      (node.type === "VariableDeclaration" && node.declare && node.kind === "const");
  });
};

const testName = (source: string): string => source
  .replace(/\.css$/, ".ts")
  .replace(/\.(tsx?)$/, ".test.$1");

const inspect = (path: string): string | undefined => {
  if (!isAbsolute(path) || path !== resolve(path) || !path.startsWith(`${root}/`)) {
    return "Expected an absolute canonical path inside the repository.";
  }

  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink() || realpathSync(path) !== path) {
      return "Use a real path without symbolic links.";
    }

    if (mode === "documentation") {
      return path.startsWith(documentationRoot) && path.endsWith(".md") && info.isFile()
        ? undefined
        : "Unit documentation belongs in a Markdown file under docs/.";
    }

    if (!info.isDirectory()) {
      return "Expected a directory.";
    }

    const entries = readdirSync(path, { withFileTypes: true });
    if (mode === "group") {
      return entries.length > 0 && entries.every((entry) => entry.isDirectory())
        ? undefined
        : "A grouping directory contains one or more subdirectories only.";
    }

    if (!entries.length || entries.some((entry) => !entry.isFile())) {
      return "Use a nonempty directory of regular files.";
    }
    const names = new Set(entries.map(({ name }) => name));
    const implementation = [...names].filter((name) =>
      sourcePattern.test(name) && !companionPattern.test(name) && !contractPattern.test(name));
    const feature = path.slice(root.length + 1).split("/")[2];
    const repository = implementation.find((name) => name.endsWith(".repository.ts"));
    const integration = repository && feature && path.startsWith(root + "/src/backend/") &&
      lstatSync(resolve(root, "tests", feature, repository.replace(".repository.ts", ".integration.mts")),
        { throwIfNoEntry: false })?.isFile();
    const allowed = new Set(implementation.flatMap((name) => {
      if (names.has(testName(name))) {
        return [name, testName(name)];
      }
      if (integration && (name === repository || name.endsWith(".query.ts"))) {
        return [name];
      }
      const sharedConfig = name.endsWith(".config.ts") && names.has(name.replace(".config.ts", ".schema.test.ts"));
      return sharedConfig ? [name] : [];
    }));
    for (const name of names) {
      if (allowed.has(name) || (implementation.length > 0 && companionPattern.test(name))) {
        continue;
      }
      if (!contractPattern.test(name) || !isContract(resolve(path, name))) {
        return "Expected a tested unit, a named pattern or a contract with one public type: " + name;
      }
    }
    return undefined;
  } catch {
    return "The path could not be inspected.";
  }
};

const report = (status: number, errors: readonly { readonly path?: string; readonly message: string }[]): never => {
  writeSync(process.stdout.fd, `${JSON.stringify({ ok: status === 0, errors })}\n`);
  process.exit(status);
};

if ((mode !== "group" && mode !== "unit" && mode !== "documentation") || paths.length === 0) {
  report(2, [{ message: "Usage: verify-unit-layout.ts <group|unit|documentation> <absolute-path>..." }]);
}

const errors = paths.flatMap((path) => {
  const message = inspect(path);
  return message ? [{ path, message }] : [];
});

report(errors.length === 0 ? 0 : 1, errors);
