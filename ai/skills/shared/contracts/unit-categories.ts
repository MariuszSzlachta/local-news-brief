import { realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { run } from "node:test";
import type { TestEvent } from "node:test/reporters";

const root = realpathSync(process.cwd());
const loader = join(import.meta.dirname, "node-source-aliases.ts");
const argumentsFromCli = process.argv.slice(2);
const [first, ...remaining] = argumentsFromCli;
const countPrefix = "--expected-count=";
const countText = first?.startsWith(countPrefix) ? first.slice(countPrefix.length) : undefined;
const count = countText === undefined ? 0 : Number(countText);
if (countText !== undefined && (!/^[1-9]\d*$/.test(countText) || !Number.isSafeInteger(count) || count * 2 >= remaining.length)) {
  throw new Error("Specify an exact count of planned file and test name pairs.");
}
const requiredPairs = remaining.slice(0, count * 2);
const requested = countText === undefined ? argumentsFromCli : remaining.slice(count * 2);
const discovered = requested.map((file) => relative(root, resolve(file)));
const expected = requiredPairs.flatMap((file, index) => {
  if (index % 2 !== 0) {
    return [];
  }
  const name = requiredPairs.at(index + 1);
  if (!name || !discovered.includes(file)) {
    throw new Error("Specify an expected test name after its scoped unit file.");
  }
  return [{ file, name }];
});
if (!discovered.length) {
  throw new Error("Missing test files.");
}

interface Observation {
  readonly file: string;
  readonly name: string;
  readonly passed: boolean;
}

const observe = (event: TestEvent): readonly Observation[] => {
  if (event.type !== "test:pass" && event.type !== "test:fail") {
    return [];
  }

  const { file, name, skip, todo, nesting, details } = event.data;
  const passed = event.type === "test:pass" && skip === undefined && todo === undefined;
  if (passed && (nesting !== 0 || details.type !== "test")) {
    return [];
  }

  return [{ file: file ? relative(root, file) : "unknown file", name, passed }];
};

const results: readonly Observation[] = await run({
  files: discovered.map((path) => join(root, path)),
  execArgv: ["--import", loader],
  timeout: 30_000,
}).flatMap(observe).toArray();

const byFile = Object.groupBy(results, (entry) => entry.file);
const categories = ["accepts:", "handles:", "rejects:"];
const incomplete = discovered.flatMap((file) => {
  const cases = byFile[file]?.filter((entry) => entry.passed).map((item) => item.name) ?? [];
  const absent = categories.filter((prefix) => !cases.some((name) =>
    name.startsWith(prefix + " ") && name.slice(prefix.length).trim().length > 0));
  const duplicate = cases.filter((name, index) => cases.indexOf(name) !== index);
  return [...absent, ...duplicate].map((name) => file + " — " + name);
});
const missingExpected = expected
  .filter(({ file, name }) => byFile[file]?.filter((entry) => entry.passed && entry.name === name).length !== 1)
  .map(({ file, name }) => `${file} — planned case "${name}"`);
const failures = results.filter((entry) => !entry.passed).map(({ file, name }) => `${file} — ${name}`);
if (incomplete.length || failures.length || missingExpected.length) {
  throw new Error(["Required passing cases missing, repeated or failed.", ...new Set([...incomplete, ...failures, ...missingExpected])].join("\n"));
}

process.stdout.write(`${discovered.length} units, ${results.length} passing top-level cases.\n`);
