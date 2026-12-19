import assert from "node:assert/strict";
import { test } from "node:test";
import { lintFixture } from "#oxlint-fixture";

await test("enforces non-relative specifiers through the repository Oxlint config", () => {
  const source = [
    "import './side-effect';",
    "export { value } from '../reexport';",
    "export * from './all';",
    "export type Example = import('./types').Example;",
    "export import Module = require('./equal');",
    "export const direct = import('./dynamic');",
    "export const computed = import(globalThis.name);",
    "export const common = require('./common');",
    "export const moduleRequire = module['require']('./module');",
    "export const resolved = require.resolve('./resolve');",
    "export const meta = import.meta.resolve('./meta');",
    "export const data = new URL('./data.json', import.meta.url);",
    "export const bareUrl = new URL('data.json', import.meta.url);",
  ];
  const result = lintFixture(source.join("\n"), 1);
  assert.equal([...result.matchAll(/"code":\s*"repository-imports\(no-relative-imports\)"/g)].length, source.length);
  assert.equal([...result.matchAll(/"severity":\s*"error"/g)].length, source.length);
});

await test("accepts configured aliases, package specifiers, and built-ins", () => {
  const result = lintFixture([
    "import 'node:fs';",
    "import '@/app/globals.css';",
    "export * from '#file-naming';",
    "export type Example = import('next').Metadata;",
    "export const direct = import('react');",
    "export const resolved = import.meta.resolve('react');",
    "export const shadowed = (require: (label: string) => string): string => require('./label');",
    "export const shadowedURL = (URL: new (path: string, base: string) => object): object => new URL('./label', import.meta.url);",
    "export const computed = (resolve: string): string => require[resolve]('./label');",
  ].join("\n"), 0);
  assert.match(result, /"diagnostics":\s*\[\s*\]/);
});
