import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const check = (area: "frontend" | "backend", status: number, ...args: string[]): void => {
  const script = fileURLToPath(area === "backend"
    ? import.meta.resolve("#backend-name-verifier")
    : import.meta.resolve("#frontend-name-verifier"));
  const [mode, role, ...paths] = args;
  const inputs = mode && role ? [mode, role, ...paths.map((path) => `${process.cwd()}/${path}`)] : args;
  const result = spawnSync(process.execPath, [script, ...inputs], { encoding: "utf8" });
  assert.equal(result.status, status, result.stderr || result.stdout);
  assert.ok(result.stdout.startsWith(`{"ok":${status === 0},"errors":[`));
  assert.equal(result.stderr, "");
};

await test("accepts frontend sources, CSS Modules, colocated tests, and reserved App Router paths", () => {
  check("frontend", 0, "source", ".store.ts", "src/features/briefs/edition-selection.store.ts");
  check("frontend", 0, "source", ".module.css", "src/app/brief-card.module.css");
  check("frontend", 0, "test", ".form.tsx", "src/app/edition-filter.form.test.tsx");
  check("frontend", 0, "source", "next", "src/app/[locale]/page.tsx", "src/app/robots.ts");
  check("frontend", 0, "source", "next", "src/app/%5Finternal/page.tsx");
});

await test("accepts backend roles, colocated tests, and reserved route handlers", () => {
  check("backend", 0, "source", ".read-model.ts", "src/features/briefs/edition-list.read-model.ts");
  check("backend", 0, "test", ".vo.ts", "src/features/briefs/edition-key.vo.test.ts");
  check("backend", 0, "source", "next", "src/app/api/briefs/route.ts");
});

await test("rejects role substitution, misplaced Next.js names, wrong modes, and noncanonical paths", () => {
  check("frontend", 1, "source", ".form.tsx", "src/app/edition-filter.component.tsx");
  check("frontend", 1, "source", "next", "src/features/briefs/page.tsx");
  check("frontend", 1, "source", "next", "src/app/briefs/robots.ts");
  check("frontend", 1, "source", "next", "src/app/_internal/page.tsx");
  check("backend", 1, "source", "next", "src/app/_internal/route.ts");
  check("backend", 1, "source", ".vo.ts", "src/features/briefs/edition-key.vo.test.ts");
  check("backend", 1, "source", ".vo.ts", "src/../edition-key.vo.ts");
  check("backend", 1, "source", ".vo.ts", "src/editionKey.vo.ts");
});

await test("reports invalid CLI input and suffixes separately from filename violations", () => {
  check("frontend", 2, "source", ".hook.ts", "src/app/use-edition.hook.ts");
  check("backend", 2, "source", ".store.ts", "src/app/edition.store.ts");
  check("frontend", 2, "test", ".module.css", "src/app/edition.module.test.css");
  check("backend", 2);
});

await test("rejects relative filenames on the public CLI", () => {
  const script = fileURLToPath(import.meta.resolve("#backend-name-verifier"));
  const result = spawnSync(process.execPath, [script, "source", ".vo.ts", "src/edition-key.vo.ts"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stdout, /absolute path/);
});

await test("accepts focused frontend contracts and generated database declarations", () => {
  check("frontend", 0, "source", ".contract.ts", "src/features/accounts/model/access-form/access-form.contract.ts");
  check("backend", 0, "source", ".generated.ts", "src/backend/accounts/infrastructure/accounts-database/accounts-database.generated.ts");
  check("frontend", 1, "source", ".contract.ts", "src/features/accounts/model/access-form/types.ts");
});
