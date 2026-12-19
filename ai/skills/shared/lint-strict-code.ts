import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const root = process.cwd();
const executable = join(root, "node_modules", ".bin", "oxlint");
const config = ["--config", join(root, ".oxlintrc.json"), "--disable-nested-config"];
const requested = process.argv.slice(2);
const selectedRules = new Map([
  ["array-sort", "strict-code/sort-array-copy"],
  ["one-export", "strict-code/one-source-export"],
  ["one-module-const", "strict-code/one-module-const"],
  ["regexp-pattern", "strict-code/regexp-pattern-file"],
  ["effect-dependencies", "react/exhaustive-deps"],
  ["backend-boundaries", "repository-imports/backend-boundaries"],
  ["frontend-boundaries", "repository-imports/frontend-boundaries"],
  ["fetch-client", "responsibility/fetch-client"],
  ["orchestrating-hook", "responsibility/orchestrating-hook"],
  ["presentational-component", "responsibility/presentational-component"],
]);
const mode = requested[0];
const selectedRule = mode === undefined ? undefined : selectedRules.get(mode);
const paths = selectedRule ? requested.slice(1) : requested;
const args = paths.length === 0 && !selectedRule ? [root] : paths;
const directivePattern = /\b(?:eslint|oxlint)-(?:disable|enable)\b/gi;

const focusedConfig = (directory: string, rule: string): string => {
  const file = join(directory, "oxlint.json");
  writeFileSync(file, JSON.stringify({
    categories: { correctness: "off" },
    plugins: ["react"],
    jsPlugins: [
      { name: "strict-code", specifier: join(root, "ai", "skills", "shared", "strict-code.oxlint.ts") },
      { name: "repository-imports", specifier: join(root, "ai", "skills", "shared", "import-path.oxlint.ts") },
      { name: "responsibility", specifier: join(root, "ai", "skills", "shared", "responsibility.oxlint.ts") },
    ],
    rules: { [rule]: "error" },
    options: { respectEslintDisableDirectives: false },
  }));
  return file;
};

const findCandidates = (): readonly { path: string; source: string }[] => {
  const result = spawnSync(executable, [...config, "--debug=files", ...args], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || "Unable to list source files for strict lint.\n");
    process.exit(result.status ?? 1);
  }

  return result.stdout.split("\n").filter(Boolean).flatMap((listed) => {
    const path = resolve(root, listed);
    const source = readFileSync(path, "utf8");
    const neutralized = source.replace(directivePattern, (directive) => directive.toUpperCase());
    return neutralized === source ? [] : [{ path, source: neutralized }];
  });
};

const checkDirectives = (): boolean => {
  const candidates = findCandidates();
  if (candidates.length === 0) {
    return true;
  }

  // Parse copies with inactive directives so a blanket directive cannot suppress its own diagnostic.
  const temporary = mkdtempSync(join(tmpdir(), "briefs-directives-"));
  try {
    const directiveConfig = focusedConfig(temporary, "strict-code/no-suppressions");
    return candidates.map(({ path, source }, index) => {
      const copy = join(temporary, `${index}-${basename(path)}`);
      writeFileSync(copy, source);
      const result = spawnSync(executable, [
        "--config", directiveConfig, "--disable-nested-config", "--no-ignore", copy,
      ], { encoding: "utf8" });
      if (result.status !== 0) {
        process.stderr.write(`${path}\n${result.stderr}${result.stdout.replaceAll(copy, path)}`);
      }

      return result.status === 0;
    }).every(Boolean);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

const lintWithRule = (rule: string): number => {
  const temporary = mkdtempSync(join(tmpdir(), "briefs-focused-lint-"));
  try {
    const file = focusedConfig(temporary, rule);
    const result = spawnSync(executable, [
      "--config", file, "--disable-nested-config", "--deny-warnings", ...args,
    ], { stdio: "inherit" });
    return result.status === 0 && checkDirectives() ? 0 : 1;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

const sourceRoot = join(root, "src");
const isGenericDirectory = (name: string): boolean => name === "utils" || name === "helpers";

const sourceScope = (path: string): readonly string[] => {
  const scope = resolve(path);
  if (scope === sourceRoot || sourceRoot.startsWith(scope + sep)) {
    return [sourceRoot];
  }

  return scope.startsWith(sourceRoot + sep) ? [scope] : [];
};

const forbiddenDirectories = (scope: string): readonly string[] => {
  const entry = lstatSync(scope, { throwIfNoEntry: false });
  if (!entry) {
    return [];
  }

  const directory = entry.isDirectory() || entry.isSymbolicLink() ? scope : dirname(scope);
  const segments = relative(sourceRoot, directory).split(sep);
  const ancestors = segments.flatMap((name, index) =>
    isGenericDirectory(name) ? [join(sourceRoot, ...segments.slice(0, index + 1))] : []);
  if (!entry.isDirectory()) {
    return ancestors;
  }

  const descendants = readdirSync(scope, { recursive: true, withFileTypes: true })
    .filter((child) => (child.isDirectory() || child.isSymbolicLink()) && isGenericDirectory(child.name))
    .map((child) => join(child.parentPath, child.name));
  return [...ancestors, ...descendants];
};

const checkSourceDirectories = (): boolean => {
  const forbidden = new Set(args.flatMap(sourceScope).flatMap(forbiddenDirectories));
  for (const directory of forbidden) {
    process.stderr.write(`${relative(root, directory)}: Use Remeda or native APIs for generic operations. Put business rules in an entity or a purpose-named domain module.\n`);
  }

  return forbidden.size === 0;
};

const lint = (): number => {
  if (args.length === 0 || !args.every(isAbsolute)) {
    process.stderr.write("Pass absolute source paths. Lint options are fixed by the repository.\n");
    return 2;
  }

  if (selectedRule) {
    if (/^(?:repository-imports|responsibility)\//.test(selectedRule) &&
      args.some((path) => resolve(path) !== path || (path !== sourceRoot && !path.startsWith(sourceRoot + "/")))) {
      process.stderr.write("Pass absolute source files or directories under src/.\n");
      return 2;
    }

    return lintWithRule(selectedRule);
  }

  if (!checkSourceDirectories()) {
    return 1;
  }

  const result = spawnSync(executable, [...config, "--type-aware", "--deny-warnings", ...args], { stdio: "inherit" });
  if (result.status !== 0) {
    return result.status ?? 1;
  }

  return checkDirectives() ? 0 : 1;
};

process.exit(lint());
