import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

await test("source lint blocks generic helper paths and keeps regular expressions in pattern files", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-source-organization-")));
  const writeFixture = (path: string, source: string): void => {
    const file = join(project, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  };

  try {
    for (const file of [".oxlintrc.json", "package.json", "sgconfig.yml"]) {
      copyFileSync(join(root, file), join(project, file));
    }

    for (const directory of ["ai", "node_modules", "rules"]) {
      symlinkSync(join(root, directory), join(project, directory), "dir");
    }

    const fixtures = new Map([
      ["src/utils/normalize.ts", "export const normalize = 1;"],
      ["src/app/helpers/nested/feed.tsx", "export const feed = 1;"],
      ["src/app/feed.util.ts", "export const feed = 1;"],
      ["src/app/feed.helper.tsx", "export const feed = 1;"],
      ["src/app/empty.helper.ts", ""],
      ["src/app/rss.parser.ts", "export const tag = /<item>/;"],
      ["src/app/rss.component.tsx", "export const tag = /<item>/;"],
      ["src/app/rss.formatter.ts", "export const tag = new RegExp('<item>');"],
      ["src/app/rss.pattern.ts", "export const tag = /<item>/;"],
      ["src/app/rss.parser.test.ts", "export const sample = /<item>/;"],
      ["src/app/rss.component.test.tsx", "export const sample = /<item>/;"],
      ["src/app/feed-helpers/feed.utility.ts", "export const feed = 1;"],
      ["src/backend/feeds/domain/feed/deduplicate-feed-items.policy.ts", "export const limit = 1;"],
      ["tools/helpers/fix.util.ts", "export const tag = /<item>/;"],
    ]);

    for (const [path, source] of fixtures) {
      writeFixture(path, source);
    }

    const scan = (executable: string, args: readonly string[]): string => {
      const result = spawnSync(join(root, "node_modules", ".bin", executable), args, {
        cwd: project,
        encoding: "utf8",
      });
      assert.equal(result.status, 1, result.stderr || result.stdout);
      return result.stdout;
    };

    const ast = scan("ast-grep", ["scan", "--json=stream", "src", "tools"]);
    assert.equal([...ast.matchAll(/"ruleId":"no-generic-helpers(?:-tsx)?"/g)].length, 4, ast);
    assert.equal([...ast.matchAll(/"ruleId":"regexp-pattern-file(?:-tsx)?"/g)].length, 2, ast);
    assert.equal(ast.trim().split("\n").length, 6, ast);

    const oxlint = scan("oxlint", ["--format", "json", "src", "tools"]);
    assert.equal([...oxlint.matchAll(/repository-imports\(no-generic-helpers\)/g)].length, 5, oxlint);
    assert.equal([...oxlint.matchAll(/strict-code\(regexp-pattern-file\)/g)].length, 3, oxlint);
    for (const path of ["utils/normalize.ts", "helpers/nested/feed.tsx", "feed.util.ts", "feed.helper.tsx"]) {
      assert.ok(ast.includes(path), ast);
      assert.ok(oxlint.includes(path), oxlint);
    }

    assert.ok(oxlint.includes("empty.helper.ts"), oxlint);

    writeFixture("src/app/styles/utils/theme.css", "body { color: red; }");
    writeFixture("src/app/data/helpers/feed.json", "{}");
    mkdirSync(join(project, "src/app/empty/utils"), { recursive: true });
    const projectLint = (...paths: string[]): string => {
      const result = spawnSync(process.execPath, [join(root, "ai/skills/shared/lint-strict-code.ts"),
        ...paths.map((path) => join(project, path))], { cwd: project, encoding: "utf8" });
      assert.equal(result.status, 1, result.stderr || result.stdout);
      return result.stderr;
    };
    const full = projectLint();
    const scoped = projectLint("src");
    for (const path of ["src/app/styles/utils", "src/app/data/helpers", "src/app/empty/utils"]) {
      assert.ok(full.includes(path), full);
      assert.ok(scoped.includes(path), scoped);
    }

    const nested = projectLint("src/app/styles/utils/theme.css");
    assert.ok(nested.includes("src/app/styles/utils"), nested);
    assert.ok(!nested.includes("src/app/data/helpers"), nested);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
