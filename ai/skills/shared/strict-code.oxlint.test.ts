import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lintFixture } from "#oxlint-fixture";

await test("SonarJS measures nesting once per function in source TypeScript and TSX", () => {
  const root = process.cwd();
  const project = mkdtempSync(join(tmpdir(), "briefs-cognitive-complexity-"));
  try {
    for (const file of [".oxlintrc.json", "package.json"]) {
      writeFileSync(join(project, file), readFileSync(join(root, file)));
    }
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
    mkdirSync(join(project, "src", "app"), { recursive: true });

    const flat = join("src", "app", "flat.ts");
    const nested = join("src", "app", "nested.tsx");
    writeFileSync(join(project, flat), [
      "export const pick = (a: boolean, b: boolean, c: boolean, d: boolean, e: boolean, f: boolean): number => {",
      "  if (a) { return 1; }",
      "  if (b) { return 2; }",
      "  if (c) { return 3; }",
      "  if (d) { return 4; }",
      "  if (e) { return 5; }",
      "  if (f) { return 6; }",
      "  return 0;",
      "};",
    ].join("\n"));
    writeFileSync(join(project, nested), [
      "export const Pick = (a: boolean, b: boolean, c: boolean, d: boolean, e: boolean): React.JSX.Element => {",
      "  if (a) {",
      "    if (b) { return <span>One</span>; }",
      "    if (c) { return <span>Two</span>; }",
      "  }",
      "  if (d) {",
      "    if (e) { return <span>Three</span>; }",
      "  }",
      "  return <span>Zero</span>;",
      "};",
    ].join("\n"));

    const lint = (...paths: string[]): SpawnSyncReturns<string> => spawnSync(
      join(root, "node_modules", ".bin", "oxlint"),
      ["--config", ".oxlintrc.json", "--format", "json", ...paths],
      { cwd: project, encoding: "utf8" },
    );
    const result = lint(flat, nested);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.equal([...result.stdout.matchAll(/sonarjs\(cognitive-complexity\)/g)].length, 1);
    assert.match(result.stdout, /Cognitive Complexity from 8 to the 6 allowed/);
    assert.doesNotMatch(result.stdout, /eslint\((?:complexity|max-depth)\)/);
    assert.doesNotMatch(result.stdout, /flat\.ts/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("rejects reassignment, property and array mutation, and legacy declarations", () => {
  const result = lintFixture([
    "export var legacy = 1;",
    "export let count = 0;",
    "count += 1;",
    "count++;",
    "export const value = { count: 0 };",
    "value.count = 1;",
    "export const items = [1];",
    "items['push'](2);",
    "Object.assign(value, { count: 2 });",
    "export const map = new Map<string, number>();",
    "map.set('count', 2);",
    "new URLSearchParams().append('key', 'value');",
    "export const append = (params: URLSearchParams): void => { params.append('key', 'value'); };",
    "export const set = (item: Map<string, number>): void => { item.set('count', 2); };",
    "export const push = (list: number[]): void => { list.push(42); };",
    "for (value.count of [1, 2]) {}",
    "export const removable: { item?: string } = { item: 'value' };",
    "delete removable.item;",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 14);
  assert.match(result, /eslint\(no-var\)/);
});

await test("rejects the function keyword, unsafe type annotations, assertions, and suppressions", () => {
  const result = lintFixture([
    "export function legacy(): number { return 1; }",
    "export const expression = function (): number { return 1; };",
    "export declare function ambient(): number;",
    "export type Unsafe = any;",
    "export type Unspecified = unknown;",
    "export const cast = 1 as never;",
    "export const literal = 'ready' as const;",
    "export const nonNull = [].at(0)!;",
    "export const angle = <number>1;",
    "export class Definite { public readonly value!: number; }",
    "// @ts-expect-error",
    "export const wrong: number = 'text';",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-function-keyword\)/g)].length, 3);
  assert.equal([...result.matchAll(/strict-code\(no-assertions\)/g)].length, 4);
  assert.match(result, /typescript\(no-explicit-any\)/);
  assert.match(result, /strict-code\(no-unknown-type\)/);
  assert.match(result, /strict-code\(no-suppressions\)/);
});

await test("accepts method syntax, readonly values, narrowing, and immutable array updates", () => {
  const result = lintFixture([
    "export interface State { readonly items: readonly number[]; }",
    "export const addItem = (state: State, item: number): State => ({ items: [...state.items, item] });",
    "export const sort = (state: State): readonly number[] => state.items.toSorted((a, b) => a - b);",
    "export const service = { version(): number { return 1; } };",
    "export class Reader { public read(): string { return 'ready'; } }",
    "export const read = (input: string | number): string => typeof input === 'string' ? input : String(input);",
    "export const literal = { state: 'ready' } satisfies { readonly state: 'ready' };",
    "interface Counter { readonly add: (delta: number) => Counter; }",
    "const counter = (value: number): Counter => ({ add: (delta) => counter(value + delta) });",
    "export const next = counter(1).add(2);",
    "interface PersistentQueue { readonly push: (item: number) => PersistentQueue; }",
    "const queue = (items: readonly number[]): PersistentQueue => ({ push: (item) => queue([...items, item]) });",
    "export const appended = queue([1]).push(2);",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("allows unknown for raw inputs sent to boundary decoders and typed failure causes", () => {
  const decoded = lintFixture([
    "export const parseTitle = (payload: unknown): string | null => typeof payload === 'string' ? payload : null;",
    "export const parseJsonTitle = (body: string): string | null => {",
    "  const payload: unknown = JSON.parse(body);",
    "  return parseTitle(payload);",
    "};",
    "export const parseRow = (row: Readonly<Record<string, unknown>>): string | null => parseTitle(row['title']);",
    "export const parseRecord = ({ title }: Readonly<Record<string, unknown>>): string | null => parseTitle(title);",
  ].join("\n"), 0, true, "title.parser.ts");
  assert.match(decoded, /"diagnostics":\s*\[\s*\]/);

  const failures = lintFixture([
    "export class ReadFailure extends Error {",
    "  constructor(cause: unknown, readonly rollbackCause: unknown) { super('Read failed', { cause }); }",
    "}",
  ].join("\n"), 0, true, "read.error.ts");
  assert.match(failures, /"diagnostics":\s*\[\s*\]/);

  const rejectionHandlers = lintFixture([
    "export const formatFailure = (run: () => void): string => {",
    "  try { run(); } catch (error: unknown) { return error instanceof Error ? error.message : 'Read failed'; }",
    "  return 'Ready';",
    "};",
    "const toMessage = (error: Error): string => error.message;",
    "export const readWithFallback = (result: Promise<string>): Promise<string> =>",
    "  result.catch((cause: unknown) => cause instanceof Error ? toMessage(cause) : 'Read failed');",
    "export const readAlternative = (result: Promise<string>): Promise<string> =>",
    "  result.then((value) => value, (cause: unknown) => cause instanceof Error ? toMessage(cause) : 'Read failed');",
  ].join("\n"), 0, true, "read.ts");
  assert.match(rejectionHandlers, /"diagnostics":\s*\[\s*\]/);

  const rawBody = lintFixture([
    "export const readTitle = async (request: Request): Promise<string | null> => {",
    "  const body: unknown = await request.json();",
    "  return typeof body === 'string' ? body : null;",
    "};",
  ].join("\n"), 0, true, "route.ts");
  assert.match(rawBody, /"diagnostics":\s*\[\s*\]/);
});

await test("rejects unknown in ordinary contracts and as an output even in a boundary module", () => {
  const ordinaryInput = lintFixture("export const save = (input: unknown): boolean => Boolean(input);", 1);
  assert.match(ordinaryInput, /strict-code\(no-unknown-type\)/);
  const adapterInput = lintFixture("export const save = (id: unknown): boolean => Boolean(id);", 1, true, "data.adapter.ts");
  assert.match(adapterInput, /strict-code\(no-unknown-type\)/);
  const unrelatedCause = lintFixture("export const save = (cause: unknown): boolean => Boolean(cause);", 1, true, "data.error.ts");
  assert.match(unrelatedCause, /strict-code\(no-unknown-type\)/);
  const causeOnPlainClass = lintFixture("export class Options { constructor(readonly cause: unknown) {} }", 1, true, "data.error.ts");
  assert.match(causeOnPlainClass, /strict-code\(no-unknown-type\)/);

  const leakage = lintFixture([
    "export type Unspecified = unknown;",
    "export type Row = Readonly<Record<string, unknown>>;",
    "export const parse = (input: unknown): unknown => input;",
    "export const raw: unknown = JSON.parse('{}');",
    "export type Save = (input: unknown) => string;",
    "export interface Storage { save(input: unknown): string; }",
    "export const buildReader = (): ((input: unknown) => string) => (input) => typeof input === 'string' ? input : '';",
  ].join("\n"), 1, false, "title.parser.ts");
  assert.equal([...leakage.matchAll(/strict-code\(no-unknown-type\)/g)].length, 7);
});

await test("allows sort on a fresh spread copy and rejects sort on other receivers", () => {
  const allowed = lintFixture(
    "export const sort = (items: readonly number[]): readonly number[] => [...items].sort((a, b) => a - b);",
    0,
  );
  assert.match(allowed, /"diagnostics":\s*\[\s*\]/);

  const rejected = lintFixture([
    "export const items = [3, 1, 2];",
    "export const state = { items };",
    "items.sort((a, b) => a - b);",
    "state.items['sort']((a, b) => a - b);",
    "[...items, 0].sort((a, b) => a - b);",
    "Array.prototype.sort.call(items);",
    "Reflect.apply(Array.prototype.sort, items, []);",
    "const sort = Array.prototype.sort;",
    "sort.call(items);",
    "const instanceSort = items.sort;",
    "instanceSort.call(items);",
  ].join("\n"), 1);
  assert.equal([...rejected.matchAll(/strict-code\(sort-array-copy\)/g)].length, 7);
});

await test("type-aware lint rejects implicit unsafe values from external APIs", () => {
  const result = lintFixture("export const parsed = JSON.parse('{}');", 1, true);
  assert.match(result, /typescript\(no-unsafe-assignment\)/);
});

await test("the lint entrypoint rejects blanket directives without confusing strings with comments", () => {
  const root = process.cwd();
  const temporary = mkdtempSync(join(tmpdir(), "briefs-suppression-test-"));
  try {
    const invalid = join(temporary, "invalid.ts");
    const valid = join(temporary, "valid.ts");
    writeFileSync(invalid, "/* oxlint-disable */\nexport let value = 0;\nvalue += 1;\n");
    writeFileSync(valid, "export const example = '/* oxlint-disable */';\n");
    const lint = (path: string): SpawnSyncReturns<string> => spawnSync(process.execPath, [`${root}/ai/skills/shared/lint-strict-code.ts`, path], {
      cwd: root,
      encoding: "utf8",
    });
    const rejected = lint(invalid);
    assert.equal(rejected.status, 1, rejected.stderr || rejected.stdout);
    assert.match(rejected.stderr, /Suppression directives are prohibited/);
    const accepted = lint(valid);
    assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);
    const bypass = lint("--allow=all");
    assert.equal(bypass.status, 2, bypass.stderr || bypass.stdout);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

await test("the dedicated sorting verifier checks only the sort rule and still rejects suppressions", () => {
  const root = process.cwd();
  const temporary = mkdtempSync(join(tmpdir(), "briefs-sort-verification-"));
  try {
    const fixture = join(temporary, "fixture.ts");
    const verify = (source: string): SpawnSyncReturns<string> => {
      writeFileSync(fixture, source);
      return spawnSync(process.execPath, [`${root}/ai/skills/shared/lint-strict-code.ts`, "array-sort", fixture], {
        cwd: root,
        encoding: "utf8",
      });
    };

    const allowed = verify("export const sorted = (items: any[]) => [...items].sort();");
    assert.equal(allowed.status, 0, allowed.stderr || allowed.stdout);
    const rejected = verify("export const sorted = (items: number[]) => items.sort();");
    assert.equal(rejected.status, 1, rejected.stderr || rejected.stdout);
    assert.match(rejected.stdout, /strict-code\(sort-array-copy\)/);
    const suppressed = verify("/* oxlint-disable */\nexport const sorted = (items: number[]) => items.sort();");
    assert.equal(suppressed.status, 1, suppressed.stderr || suppressed.stdout);
    assert.match(suppressed.stderr, /Suppression directives are prohibited/);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

await test("the export verifier counts symbols rather than export statements", () => {
  const root = process.cwd();
  const temporary = mkdtempSync(join(tmpdir(), "briefs-export-verification-"));
  try {
    const fixture = join(temporary, "fixture.ts");
    const verify = (source: string, status: number): void => {
      writeFileSync(fixture, source);
      const result = spawnSync(process.execPath, [`${root}/ai/skills/shared/lint-strict-code.ts`, "one-export", fixture], {
        cwd: root,
        encoding: "utf8",
      });
      assert.equal(result.status, status, result.stderr || result.stdout);
      if (status === 1) {
        assert.match(result.stdout, /strict-code\(one-source-export\)/);
      }
    };

    verify("export type State = 'ready';", 0);
    verify("export default 1;", 0);
    verify("export { readFile as read } from 'node:fs';", 0);
    verify("export const { nested: [only = 1] } = { nested: [] };", 0);
    verify("export type Contract = 'ready';\nexport const actual = 'ready';", 0);
    verify("export const first = 1, second = 2;", 1);
    verify("export const { nested: [first = 1], ...rest } = { nested: [], second: 2 };", 1);
    verify("export { readFile, writeFile } from 'node:fs';", 1);
    verify("export * from 'node:fs';", 1);
    verify("const privateValue = 1;", 1);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

await test("Oxlint requires regular expression construction in application pattern files", () => {
  const root = process.cwd();
  const project = mkdtempSync(join(tmpdir(), "briefs-pattern-verification-"));
  try {
    mkdirSync(join(project, "src"));
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    for (const file of [".oxlintrc.json", "package.json"]) {
      writeFileSync(join(project, file), readFileSync(join(root, file)));
    }

    const application = join(project, "src", "edition.formatter.ts");
    const pattern = join(project, "src", "edition.pattern.ts");
    const tests = join(project, "src", "edition.formatter.test.ts");
    const tooling = join(project, "fixture.ts");
    const verify = (path: string): SpawnSyncReturns<string> => spawnSync(process.execPath, [
      join(root, "ai", "skills", "shared", "lint-strict-code.ts"), "regexp-pattern", path,
    ], { cwd: root, encoding: "utf8" });
    const lint = (...paths: string[]): SpawnSyncReturns<string> => spawnSync(join(root, "node_modules", ".bin", "oxlint"), [
      "--config", join(project, ".oxlintrc.json"), "--format", "json", ...paths,
    ], { cwd: project, encoding: "utf8" });
    const sample = "export const isEdition = (value: string): boolean => /^edition$/.test(value);\n";
    writeFileSync(pattern, "export const editionPattern = (): RegExp => new RegExp('^edition$');\n");
    writeFileSync(tests, sample);
    writeFileSync(tooling, sample);
    writeFileSync(application, sample);
    const invalid = lint(application, pattern, tests, tooling);
    assert.equal(invalid.status, 1, invalid.stderr || invalid.stdout);
    assert.equal([...invalid.stdout.matchAll(/strict-code\(regexp-pattern-file\)/g)].length, 1);
    const valid = lint(pattern, tests, tooling);
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);
    writeFileSync(application, [
      "export interface RegExp { readonly custom: string; }",
      "export interface globalThis { readonly custom: string; }",
      "export const first = (): object => new RegExp('edition');",
      "export const second = (): object => RegExp('edition');",
      "export const third = (): object => new globalThis['RegExp']('edition');",
      "export const local = (RegExp: (value: string) => string): string => RegExp('edition');",
      "export const localGlobal = (globalThis: { RegExp: (value: string) => string }): string => globalThis.RegExp('edition');",
      "export const text = '/not-a-regular-expression/';",
    ].join("\n"));
    const direct = verify(application);
    assert.equal(direct.status, 1, direct.stderr || direct.stdout);
    assert.equal([...direct.stdout.matchAll(/strict-code\(regexp-pattern-file\)/g)].length, 3);
    const accepted = verify(pattern);
    assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("the hooks verifier rejects missing effect dependencies", () => {
  const root = process.cwd();
  const temporary = mkdtempSync(join(tmpdir(), "briefs-effect-dependencies-"));
  try {
    const file = join(temporary, "edition.component.tsx");
    const verify = (dependencies: string): SpawnSyncReturns<string> => {
      writeFileSync(file, [
        "import { useEffect } from 'react';",
        "export const Edition = ({ title }: { readonly title: string }): null => {",
        `  useEffect(() => { performance.mark(title); }, ${dependencies});`,
        "  return null;",
        "};",
      ].join("\n"));
      return spawnSync(process.execPath, [join(root, "ai", "skills", "shared", "lint-strict-code.ts"), "effect-dependencies", file],
        { cwd: root, encoding: "utf8" });
    };

    const invalid = verify("[]");
    assert.equal(invalid.status, 1, invalid.stderr || invalid.stdout);
    assert.match(invalid.stdout, /react-hooks\(exhaustive-deps\)/);
    const valid = verify("[title]");
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

await test("literal preservation and a local append are legal while closure mutation is rejected", () => {
  lintFixture("export const build = (): readonly number[] => { const items: number[] = []; items.push(1); return items; }; export const labels = {ok: 'yes'} as const;", 0);
  assert.match(lintFixture("export const build = (): number => { const items: number[] = []; const alias = items; items.push(1); return alias.length; };", 1), /no-mutation/);
  assert.match(lintFixture("export const build = (): (() => number) => { const items: number[] = []; return () => items.push(1); };", 1), /no-mutation/);
});

await test("rejects a push on an inferred alias of a local array", () => {
  const result = lintFixture(
    "export const build = (): number => { const items: number[] = []; const alias = items; alias.push(1); return items.length; };",
    1,
  );
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 1);
});

await test("rejects a push on an inferred alias chain of an input array", () => {
  const result = lintFixture(
    "export const append = (items: number[]): number => { const first = items; const second = first; second.push(1); return items.length; };",
    1,
  );
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 1);
});

await test("honors the alias initializer scope when the original name is shadowed", () => {
  const result = lintFixture([
    "interface Queue { readonly size: number; push(item: number): Queue; }",
    "const queue = (items: readonly number[]): Queue => ({ size: items.length, push: (item) => queue([...items, item]) });",
    "export const append = (): number => {",
    "  const items: number[] = [];",
    "  const alias = items;",
    "  {",
    "    const items = queue([]);",
    "    alias.push(1);",
    "    items.push(1);",
    "  }",
    "  return items.length;",
    "};",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 1);
});

await test("accepts a push on an inferred alias of an immutable custom queue", () => {
  const result = lintFixture([
    "interface Queue { push(item: number): Queue; }",
    "const initial: Queue = { push: (_item) => initial };",
    "const alias = initial;",
    "export const next = alias.push(1);",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("rejects mutations through aliases of browser storage globals", () => {
  const result = lintFixture([
    "export const clearLocal = (): void => { const storage = localStorage; storage.clear(); };",
    "export const clearSession = (): void => { const storage = sessionStorage; storage.clear(); };",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
});

await test("resolves a ten-thousand-binding alias chain without overflowing the plugin", () => {
  const aliases = Array.from({ length: 10_000 }, (_, index) =>
    `const alias${index} = ${index === 0 ? "original" : `alias${index - 1}`};`);
  const result = lintFixture([
    "const original: number[] = [];",
    ...aliases,
    "alias9999.push(1);",
    "export const complete = true;",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 1);
});

await test("does not classify a shadowed Map constructor as the built-in collection", () => {
  const result = lintFixture([
    "class Map { set(_value: number): Map { return new Map(); } }",
    "const queue = new Map();",
    "const alias = queue;",
    "export const next = alias.set(1);",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("does not classify a shadowed Map type annotation as the built-in collection", () => {
  const result = lintFixture([
    "interface Map { set(value: number): Map; }",
    "const queue: Map = { set: (_value) => queue };",
    "const alias = queue;",
    "export const next = alias.set(1);",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("retains built-in Map classification through inferred and annotated aliases", () => {
  const inferred = lintFixture([
    "export const add = (): number => {",
    "  const map = new Map<string, number>();",
    "  const alias = map;",
    "  alias.set('value', 1);",
    "  return map.size;",
    "};",
  ].join("\n"), 1);
  assert.equal([...inferred.matchAll(/strict-code\(no-mutation\)/g)].length, 1);

  const annotated = lintFixture([
    "export const add = (): number => {",
    "  const map: Map<string, number> = new Map();",
    "  const alias = map;",
    "  alias.set('value', 1);",
    "  return map.size;",
    "};",
  ].join("\n"), 1);
  assert.equal([...annotated.matchAll(/strict-code\(no-mutation\)/g)].length, 1);
});

await test("uses a known array annotation when an initializer is a function call", () => {
  const result = lintFixture([
    "declare const loadItems: () => number[];",
    "interface Loader { loadItems(): number[]; }",
    "declare const loader: Loader;",
    "export const append = (): number => {",
    "  const items: number[] = loadItems();",
    "  const alias = items;",
    "  const loaded: number[] = loader.loadItems();",
    "  const loadedAlias = loaded;",
    "  items.push(1);",
    "  alias.push(2);",
    "  loaded.push(3);",
    "  loadedAlias.push(4);",
    "  return items.length;",
    "};",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 4, result);
});

await test("does not treat a shadowed Array interface as a built-in array", () => {
  const result = lintFixture([
    "interface Array { push(value: number): Array; }",
    "const items: Array = { push: (_value) => items };",
    "const alias = items;",
    "export const next = alias.push(1);",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("resolves built-in Map in the namespace used by the annotation and constructor", () => {
  const valueShadow = lintFixture([
    "const Map = 1;",
    "export const add = (input: Map<string, number>): number => {",
    "  input.set('count', Map);",
    "  return input.size;",
    "};",
  ].join("\n"), 1);
  assert.equal([...valueShadow.matchAll(/strict-code\(no-mutation\)/g)].length, 1, valueShadow);

  const typeShadow = lintFixture([
    "interface Map { label: 'custom'; }",
    "export type Other = Map;",
    "const collection = new Map<string, number>();",
    "export const result = collection.set('count', 1);",
  ].join("\n"), 1);
  assert.equal([...typeShadow.matchAll(/strict-code\(no-mutation\)/g)].length, 1, typeShadow);
});

await test("skips alias resolution for nonmutating methods in a long chain", () => {
  const aliases = Array.from({ length: 10_000 }, (_, index) =>
    `const alias${index} = ${index === 0 ? "original" : `alias${index - 1}`};`);
  const reads = Array.from({ length: 10_000 }, () => "alias9999.toString();");
  const result = lintFixture([
    "const original: number[] = [];",
    ...aliases,
    ...reads,
    "export const complete = true;",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("allows private append when a same-named interface occupies the type namespace", () => {
  const declaration = "const items: number[] = [];";
  const annotation = "interface items { readonly tail: 1; }";
  const fixtures = [
    [annotation, declaration, "const local: items = { tail: 1 };", "items.push(local.tail);"],
    [declaration, annotation, "const local: items = { tail: 1 };", "items.push(local.tail);"],
    [declaration, "{", annotation, "const local: items = { tail: 1 };", "items.push(local.tail);", "}"],
  ];

  for (const body of fixtures) {
    const source = ["export const build = (): number => {", ...body, "return items.length;", "};"].join("\n");
    assert.match(lintFixture(source, 0), /"diagnostics":\s*\[\s*\]/);
  }
  const escaped = lintFixture([
    "export const build = (): number => {",
    declaration,
    annotation,
    "const alias = items;",
    "items.push(1);",
    "return alias.length;",
    "};",
  ].join("\n"), 1);
  assert.equal([...escaped.matchAll(/strict-code\(no-mutation\)/g)].length, 1, escaped);
});

await test("retains a known array annotation when an unfamiliar constructor returns it", () => {
  const result = lintFixture([
    "declare const BuildList: { new(): number[] };",
    "export const build = (): number => {",
    "  const original: number[] = new BuildList();",
    "  const alias = original;",
    "  original.push(1);",
    "  alias.push(2);",
    "  return original.length;",
    "};",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 2, result);
});

await test("does not mistake selected tuple or array elements for the whole collection", () => {
  const result = lintFixture([
    "interface Queue { readonly value: number; push(value: number): Queue; }",
    "export const next = (items: [Queue]): Queue => {",
    "  const [picked] = items;",
    "  const alias = picked;",
    "  return alias.push(1);",
    "};",
    "export const copy = (item: Queue): Queue => {",
    "  const [picked]: [Queue] = [item];",
    "  return picked.push(1);",
    "};",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});

await test("follows a direct identifier through an unresolved annotation", () => {
  const result = lintFixture([
    "export const mutate = (input: number[]): number => {",
    "  const typed: typeof input = input;",
    "  const projected: Pick<number[], 'push'> = input;",
    "  const alias = typed;",
    "  const projectedAlias = projected;",
    "  alias.push(1);",
    "  projectedAlias.push(2);",
    "  return input.length;",
    "};",
  ].join("\n"), 1);
  assert.equal([...result.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
});

const lifecycleOwnerFixturePath = "src/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition.ts";
const lifecycleOwnerContract = [
  "interface ReaderRuntimeOwner { core: () => number | undefined; delivery: () => number | undefined; close: () => void }",
  "export const createReaderRuntimeOwner = (): ReaderRuntimeOwner => {",
  "  const owner = new Owner(1);",
  "  return { core: () => owner.read(), delivery: () => undefined, close: () => owner.release() };",
  "};",
].join("\n");


await test("allows private lifecycle state written only by its composition owner", () => {
  const owner = [
    'import "server-only";',
    "class Owner {",
    "  #resource: number | undefined;",
    "  constructor(resource: number) { this.#resource = resource; }",
    "  release(): void { this.#resource = undefined; }",
    "  read(): number | undefined { return this.#resource; }",
    "}",
  ].join("\n");
  const factory = lifecycleOwnerContract;
  lintFixture([owner, factory].join("\n"), 0, false, lifecycleOwnerFixturePath);
  const copies = [
    "src/backend/fixture/owner.composition.ts",
    "src/features/fixture/owner.composition.ts",
    "vendor/" + lifecycleOwnerFixturePath,
  ];
  for (const file of copies) {
    const diagnostics = lintFixture([owner, factory].join("\n"), 1, false, file);
    assert.equal([...diagnostics.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
  }

  const symlink = lintFixture([owner, factory].join("\n"), 1, false,
    lifecycleOwnerFixturePath, "vendor/" + lifecycleOwnerFixturePath);
  assert.equal([...symlink.matchAll(/strict-code\(no-mutation\)/g)].length, 2);

  const exports = [
    "export { Owner as PublishedOwner };",
    "export default Owner;",
    "export default Owner satisfies typeof Owner;",
    "const PublishedOwner = Owner; export { PublishedOwner };",
    "export const createReaderRuntimeOwner = Owner;",
    "export const createReaderRuntimeOwner = (): typeof Owner => Owner;",
    "export const createReaderRuntimeOwner = (): Owner => new Owner(1);",
    "type ReaderRuntimeOwner = typeof Owner; export const createReaderRuntimeOwner = (): ReaderRuntimeOwner => { return Owner; };",
    lifecycleOwnerContract.replace("core: () => owner.read()", "core: owner"),
    lifecycleOwnerContract.replace("close: () => owner.release()", "close: () => owner.release(), slot: owner"),
    lifecycleOwnerContract.replace("return {", "return { ...owner,"),
    lifecycleOwnerContract.replace("return {", "if (owner.read()) { return owner; } return {"),
    lifecycleOwnerContract.replace("delivery: () => undefined", "core: () => undefined"),
    "export const createReaderRuntimeOwner = (): number => new Owner(1).read(), PublicOwner = Owner;",
  ];
  for (const statement of exports) {
    const diagnostics = lintFixture([owner, statement].join("\n"), 1, false, lifecycleOwnerFixturePath);
    assert.equal([...diagnostics.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
  }
});

await test("rejects foreign, public, static and captured writes in composition", () => {
  const failure = lintFixture([
    'import "server-only";',
    "class Owner {",
    "  #state = 0;",
    "  constructor(_resource: number) {}",
    "  static #shared = 0;",
    "  published = 0;",
    "  changePeer(peer: Owner): void { peer.#state = 1; }",
    "  changePublic(): void { this.published = 1; }",
    "  static changeShared(): void { this.#shared = 1; }",
    "  defer(): () => void { return () => { this.#state = 1; }; }",
    "  increment(): number { return ++this.#state; }",
    "  compound(): void { this.#state += 1; }",
    "  nested(): number {",
    "    class Child extends Owner { #state = 0; readonly value = (this.#state = 1); }",
    "    return new Child().value;",
    "  }",
    "  read(): number { return this.#state; }",
    "  release(): void {}",
    "}",
    lifecycleOwnerContract,
  ].join("\n"), 1, false, lifecycleOwnerFixturePath);
  assert.equal([...failure.matchAll(/strict-code\(no-mutation\)/g)].length, 7);
});


const boundedBodyFixturePath = "src/backend/accounts/presentation/bounded-form/bounded-body.service.ts";
const boundedBodyEntryFixture = [
  'type BoundedBodyOutcome = Readonly<{ status: "accepted"; bytes: number }>;',
  "export const readBoundedBody = async (chunkSize: number): Promise<BoundedBodyOutcome> => {",
  "  const accumulator = new BoundedBodyAccumulator();",
  '  return { status: "accepted", bytes: accumulator.append(chunkSize) };',
  "};",
].join("\n");
const boundedAccumulatorFixture = [
  "class BoundedBodyAccumulator {",
  "  #bytesRead = 0;",
  "  #emptyReads = 0;",
  "  append(chunkSize: number): number {",
  "    this.#bytesRead = this.#bytesRead + chunkSize;",
  "    this.#emptyReads = this.#emptyReads + Number(chunkSize === 0);",
  "    return this.#bytesRead + this.#emptyReads;",
  "  }",
  "}",
].join("\n");

await test("allows exactly two private counters in the bounded form accumulator", () => {
  const source = [boundedAccumulatorFixture, boundedBodyEntryFixture].join("\n");
  lintFixture(source, 0, false, boundedBodyFixturePath);
  const moved = lintFixture(source, 1, false, "vendor/" + boundedBodyFixturePath);
  const linked = lintFixture(source, 1, false, boundedBodyFixturePath, "vendor/" + boundedBodyFixturePath);
  assert.equal([...moved.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
  assert.equal([...linked.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
});

await test("rejects accumulator state escape and writes outside the private append counters", () => {
  const unauthorizedWrites = [
    "#other = 0;",
    "reset(): void { this.#bytesRead = 0; }",
    "published = 0; write(): void { this.published = 1; }",
    "static #shared = 0; static writeShared(): void { this.#shared = 1; }",
  ].join("\n");
  const owner = boundedAccumulatorFixture
    .replace("  append(", unauthorizedWrites + "\n  append(")
    .replace("    return this.#bytesRead", [
      "    this.#other = 1;",
      "    const peer = new BoundedBodyAccumulator();",
      "    peer.#bytesRead = 1;",
      "    const captured = (): void => { this.#bytesRead = 1; };",
      "    captured();",
      "    return this.#bytesRead",
    ].join("\n"));
  const withCompound = owner.replace("this.#emptyReads = this.#emptyReads + Number(chunkSize === 0);", "this.#emptyReads += 1;");
  const reports = lintFixture([withCompound, boundedBodyEntryFixture].join("\n"), 1, false, boundedBodyFixturePath);
  assert.equal([...reports.matchAll(/strict-code\(no-mutation\)/g)].length, 7);

  const getter = boundedAccumulatorFixture.replace("append(chunkSize: number): number {", "get append(): number { const chunkSize = 1;");
  const setter = boundedAccumulatorFixture
    .replace("append(chunkSize: number): number {", "set append(chunkSize: number) {")
    .replace("    return this.#bytesRead + this.#emptyReads;", "");
  const accessorVariants = [
    [getter, boundedBodyEntryFixture.replace("accumulator.append(chunkSize)", "accumulator.append + chunkSize")],
    [setter, boundedBodyEntryFixture.replace("accumulator.append(chunkSize)", "Number(accumulator instanceof BoundedBodyAccumulator) + chunkSize")],
  ];
  for (const [accessor, entry] of accessorVariants) {
    const diagnostics = lintFixture([accessor, entry].join("\n"), 1, false, boundedBodyFixturePath);
    assert.equal([...diagnostics.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
  }

  const invalidPublicApis = [
    "export { BoundedBodyAccumulator };",
    "export const readBoundedBody = BoundedBodyAccumulator;",
    "export const readBoundedBody = (): typeof BoundedBodyAccumulator => BoundedBodyAccumulator;",
    "export const readBoundedBody = (): BoundedBodyAccumulator => new BoundedBodyAccumulator();",
    "export const readBoundedBody = (): number => new BoundedBodyAccumulator().append(1); export { BoundedBodyAccumulator };",
  ];
  for (const publishedOwner of invalidPublicApis) {
    const diagnostics = lintFixture([boundedAccumulatorFixture, publishedOwner].join("\n"), 1, false, boundedBodyFixturePath);
    assert.equal([...diagnostics.matchAll(/strict-code\(no-mutation\)/g)].length, 2);
  }
});
