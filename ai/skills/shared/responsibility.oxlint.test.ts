import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

await test("responsibility verifiers match the global Oxlint rules on role files", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-responsibility-")));
  try {
    copyFileSync(join(root, "package.json"), join(project, "package.json"));
    copyFileSync(join(root, ".oxlintrc.json"), join(project, ".oxlintrc.json"));
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
    const verify = (mode: string, file: string, source: string, violations: number): void => {
      const fixture = join(project, "src", "features", "briefs", file);
      mkdirSync(dirname(fixture), { recursive: true });
      writeFileSync(fixture, source);
      const lint = spawnSync(join(project, "node_modules", ".bin", "oxlint"), [
        "--config", join(project, ".oxlintrc.json"), "--format", "json", fixture,
      ], { cwd: project, encoding: "utf8" });
      assert.equal(lint.status, violations > 0 ? 1 : 0, lint.stderr || lint.stdout);
      assert.equal(lint.stdout.split(`"responsibility(${mode})"`).length - 1, violations, lint.stdout);
      const focused = spawnSync(process.execPath, [
        join(root, "ai", "skills", "shared", "lint-strict-code.ts"), mode, fixture,
      ], { cwd: project, encoding: "utf8" });
      assert.equal(focused.status, violations > 0 ? 1 : 0, focused.stderr || focused.stdout);
    };

    verify("fetch-client", "api/briefs.client.ts", [
      "export const read = async (): Promise<Response> => await fetch('https://example.test/briefs', { cache: 'no-store' });",
    ].join("\n"), 0);
    verify("fetch-client", "api/briefs.client.ts", [
      "export const read = (rows: readonly string[]): object => {",
      "  const titles = rows.map((row) => row.trim());",
      "  const dto = { titles };",
      "  return dto;",
      "};",
    ].join("\n"), 2);
    verify("fetch-client", "api/briefs.client.ts", [
      "import { map } from '@/features/briefs/model/brief.mapper';",
      "export const read = (): object => map();",
    ].join("\n"), 1);
    verify("fetch-client", "api/briefs.client.ts", [
      "export const read = (ready: boolean): object => (ready ? ({ title: 'ready' } satisfies object) : []);",
    ].join("\n"), 1);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "declare const useBriefQuery: () => readonly string[];",
      "declare const toModel: (rows: readonly string[]) => object;",
      "export const useBriefs = (): object => toModel(useBriefQuery());",
    ].join("\n"), 0);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "export const useBriefs = async (rows: readonly string[]): Promise<object> => {",
      "  const response = await globalThis.fetch('https://example.test/briefs');",
      "  return { status: response.status, titles: rows.map((row) => row.trim()) };",
      "};",
    ].join("\n"), 2);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "export const useBriefs = ((rows: readonly string[]): readonly string[] => Array.from(rows, (row) => row.trim())) satisfies",
      "  (rows: readonly string[]) => readonly string[];",
    ].join("\n"), 1);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "export const useBriefs = ((fetch: () => string): string => fetch()) satisfies (fetch: () => string) => string;",
    ].join("\n"), 0);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "export const useBriefs = (() => fetch('https://example.test/briefs')) satisfies () => Promise<Response>;",
    ].join("\n"), 1);
    verify("orchestrating-hook", "ui/briefs.view.tsx", [
      "interface fetch { readonly url: string; }",
      "interface window { readonly url: string; }",
      "export const useBriefs = (first: fetch, second: window): readonly Promise<Response>[] =>",
      "  [fetch(first.url), window.fetch(second.url)];",
    ].join("\n"), 2);

    const states = [
      "declare const BriefLoader: () => React.JSX.Element;",
      "declare const BriefForm: () => React.JSX.Element;",
      "export const BriefEditor = (loading: boolean): React.JSX.Element => loading ? <BriefLoader /> : <BriefForm />;",
    ].join("\n");
    verify("presentational-component", "ui/brief-editor.form.tsx", states, 1);
    verify("presentational-component", "ui/brief-editor.view.tsx", states, 0);
    verify("presentational-component", "ui/brief-editor.form.tsx", [
      "export const BriefEditor = (loading: boolean): React.JSX.Element => {",
      "  if (loading) { return <progress />; }",
      "  return <form />;",
      "};",
    ].join("\n"), 1);
    verify("presentational-component", "ui/brief-editor.form.tsx", [
      "export const BriefEditor = (invalid: boolean): React.JSX.Element => <form>{invalid && <span>Invalid</span>}</form>;",
    ].join("\n"), 0);
    verify("presentational-component", "ui/brief-editor.form.tsx", [
      "export const BriefEditor = (loading: boolean): React.JSX.Element => {",
      "  const busy = <progress />;",
      "  const content = <form />;",
      "  return loading ? busy : content;",
      "};",
    ].join("\n"), 2);
    verify("presentational-component", "ui/brief-editor.form.tsx", [
      "declare const BriefLoader: () => React.JSX.Element;",
      "declare const BriefForm: () => React.JSX.Element;",
      "export const BriefEditor = (loading: boolean): React.JSX.Element => <>{loading && <BriefLoader />}{!loading && <BriefForm />}</>;",
    ].join("\n"), 1);
    verify("presentational-component", "ui/mood.component.tsx", [
      "declare const PositiveIcon: () => React.JSX.Element;",
      "declare const NegativeIcon: () => React.JSX.Element;",
      "export const MoodIcon = (positive: boolean): React.JSX.Element => positive ? <PositiveIcon /> : <NegativeIcon />;",
    ].join("\n"), 0);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
