import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { inspectArchitecture } from "#architecture-boundaries";

await test("backend dependency edges respect layer ownership and server entry points", () => {
  const domain = inspectArchitecture("backend/briefs/domain/draft/brief-draft.entity.ts");
  assert.equal(domain.area, "backend");
  assert.equal(domain.check("@/backend/briefs/domain/edition/edition.vo"), undefined);
  assert.equal(domain.check("@/shared/core/identifier/identifier.schema"), undefined);
  for (const blocked of [
    "@/backend/briefs/application/create/create-brief.use-case",
    "@/backend/feeds/domain/source/source.entity",
    "@/shared/backend/postgres/postgres.client",
    "@/shared/core/../backend/postgres/postgres.client",
    "node:fs", "next", "#backend", "/srv/briefs/file.ts",
  ]) {
    assert.ok(domain.check(blocked), blocked);
  }

  const infrastructure = inspectArchitecture("backend/briefs/infrastructure/postgres/postgres.repository.ts");
  assert.equal(infrastructure.check("@/backend/briefs/application/saving/saving.port"), undefined);
  assert.ok(infrastructure.check("@/backend/briefs/presentation/api/briefs.controller"));
  const route = inspectArchitecture("app/api/briefs/route.ts");
  assert.equal(route.check("@/backend/briefs/presentation/api/briefs.controller"), undefined);
  assert.equal(route.check("@/backend/briefs/composition/briefs/briefs.composition"), undefined);
  assert.ok(route.check("@/backend/briefs/infrastructure/postgres/postgres.repository"));
  assert.ok(route.check("@/features/briefs/ui/list/brief-list.view"));
  assert.equal(route.check("@/i18n/accounts-feedback"), undefined);
  assert.ok(route.check("@/i18n/messages"));
  assert.ok(domain.check("@/i18n/accounts-feedback"));
});

await test("frontend model stays pure and routes import named UI or server entries", () => {
  const model = inspectArchitecture("features/briefs/model/entry/brief.view-model.ts");
  assert.equal(model.check("@/shared/core/identifier/identifier.schema"), undefined);
  assert.ok(model.check("react"));
  assert.ok(model.check("@/features/briefs/api/feed/feed.client"));
  assert.ok(model.check("@/features/feeds/model/entry/source.view-model"));
  const store = inspectArchitecture("features/briefs/store/selection/brief-selection.store.ts");
  assert.ok(store.check("@/features/briefs/ui/list/brief-list.view"));
  assert.equal(store.check("@/shared/frontend/model/selection/selection.state"), undefined);
  const app = inspectArchitecture("app/(public)/page.tsx");
  assert.equal(app.check("@/features/briefs/ui/list/brief-list.view"), undefined);
  assert.equal(app.check("@/backend/briefs/composition/briefs/briefs.composition"), undefined);
  assert.equal(app.check("@/app/preferences/save/save-preferences.action"), undefined);
  assert.ok(app.check("@/features/briefs/model/entry/brief.view-model"));
  assert.ok(app.check("@/app/api/briefs/route"));
  assert.ok(app.check("node:fs"));
  assert.ok(inspectArchitecture("features/briefs/helpers/extra.ts").unclassified);
});

await test("architecture verifiers gate static and dynamic imports and Next server markers", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-module-boundaries-")));
  try {
    const config = join(project, ".oxlintrc.json");
    for (const file of [".oxlintrc.json", "package.json"]) {
      writeFileSync(join(project, file), readFileSync(join(root, file)));
    }

    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
    const create = (path: string, text: string): string => {
      const file = join(project, "src", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return file;
    };
    const domain = create("backend/briefs/domain/draft/brief-draft.entity.ts", [
      "import type { Result } from '@/backend/briefs/application/result/result.dto';",
      "export type Draft = import('@/backend/feeds/domain/feed/feed.entity').Feed;",
      "export const later = (): Promise<object> => import('@/backend/briefs/infrastructure/database/database.repository');",
      "interface require { readonly typeOnly: true; }",
      "export const common = require('@/backend/briefs/application/create/create-brief.use-case');",
    ].join("\n"));
    const composition = create("backend/briefs/composition/service/briefs.composition.ts",
      'import type {} from "server-only";\nexport const service = 1;');
    const wrongTarget = create("backend/briefs/composition/other/other.composition.tsx", "export const other = 1;");
    const action = create("app/preferences/save/save-preferences.action.ts", "export const save = async (): Promise<void> => {};");
    const page = create("app/page.tsx", [
      "import { draft } from '@/features/briefs/model/draft/draft.view-model';",
      "import { other } from '@/backend/briefs/composition/other/other.composition';",
      "import { service } from '@/backend/briefs/composition/service/briefs.composition';",
      "export const View = (): number => draft;",
    ].join("\n"));
    const unknown = create("unsupported.ts", "export const value = 1;");
    const lint = (...paths: string[]): SpawnSyncReturns<string> => spawnSync(join(root, "node_modules", ".bin", "oxlint"), [
      "--config", config, "--format", "json", ...paths,
    ], { cwd: project, encoding: "utf8" });
    const scoped = lint(domain, composition, action, page, unknown);
    assert.equal(scoped.status, 1, scoped.stderr || scoped.stdout);
    assert.equal([...scoped.stdout.matchAll(/repository-imports\(backend-boundaries\)/g)].length, 7);
    assert.equal([...scoped.stdout.matchAll(/repository-imports\(frontend-boundaries\)/g)].length, 3);
    assert.match(scoped.stdout, /server-only/);
    assert.match(scoped.stdout, /use server/);
    assert.match(scoped.stdout, /unambiguously/);
    const verify = (script: string, ...paths: string[]): SpawnSyncReturns<string> => spawnSync(process.execPath, [
      join(root, "ai", "skills", "shared", "lint-strict-code.ts"), script, ...paths,
    ], { cwd: project, encoding: "utf8" });
    assert.equal(verify("backend-boundaries", domain).status, 1);
    assert.equal(verify("frontend-boundaries", page).status, 1);
    assert.equal(verify("frontend-boundaries", project).status, 2);

    writeFileSync(composition, 'import "server-only";\nexport const service = 1;');
    writeFileSync(action, '"use server";\nexport const save = async (): Promise<void> => {};');
    const view = create("features/briefs/ui/list/brief-list.view.tsx", "export const View = (): null => null;");
    writeFileSync(page, [
      "import { View } from '@/features/briefs/ui/list/brief-list.view';",
      "import '@/backend/briefs/composition/service/briefs.composition';",
      "export default View;",
    ].join("\n"));
    const approvedBackend = verify("backend-boundaries", composition, action);
    assert.equal(approvedBackend.status, 0, approvedBackend.stderr || approvedBackend.stdout);
    const approvedFrontend = verify("frontend-boundaries", page);
    assert.equal(approvedFrontend.status, 0, approvedFrontend.stderr || approvedFrontend.stdout);
    writeFileSync(view.replace(/\.tsx$/, ".ts"), "export const View = (): null => null;");
    const ambiguous = verify("frontend-boundaries", page);
    assert.equal(ambiguous.status, 1, ambiguous.stderr || ambiguous.stdout);
    assert.match(ambiguous.stdout, /unambiguously/);
    assert.equal(verify("backend-boundaries", wrongTarget).status, 0);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("dependency-cruiser resolves aliases and detects type cycles and transitive domain leaks", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-dependency-graph-")));
  const create = (path: string, source: string): void => {
    const file = join(project, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  };
  const cruise = (): SpawnSyncReturns<string> => spawnSync(join(root, "node_modules", ".bin", "depcruise"), [
    "--config", join(root, ".dependency-cruiser.mjs"), "src",
  ], { cwd: project, encoding: "utf8" });

  try {
    create("tsconfig.json", readFileSync(join(root, "tsconfig.json"), "utf8"));
    create("src/backend/briefs/domain/brief.entity.ts", [
      'import type { Identifier } from "@/shared/core/identifier.type";',
      "export type Brief = Readonly<{ id: Identifier }>;",
    ].join("\n"));
    create("src/shared/core/identifier.type.ts", "export type Identifier = string;");
    const valid = cruise();
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);
    assert.match(valid.stdout, /2 modules, 1 dependencies cruised/);

    create("src/shared/core/identifier.type.ts", [
      'import type { Brief } from "@/backend/briefs/domain/brief.entity";',
      'export type { Store } from "@/backend/briefs/infrastructure/store.client";',
      'export type { Missing } from "@/shared/core/missing.type";',
      "export type Identifier = Readonly<{ origin?: Brief }>;",
    ].join("\n"));
    create("src/backend/briefs/infrastructure/store.client.ts", "export type Store = string;");
    const invalid = cruise();
    assert.ok((invalid.status ?? 0) > 0, invalid.stderr || invalid.stdout);
    assert.match(invalid.stdout, /no-source-cycles/);
    assert.match(invalid.stdout, /no-unresolved-source-aliases/);
    assert.match(invalid.stdout, /domain-cannot-reach-outer-layers/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("catalog composition imports dictionaries while features retain ownership", () => {
  const catalogs = inspectArchitecture("i18n/messages.ts");
  assert.equal(catalogs.check("@/features/accounts/i18n/pl.json"), undefined);
  assert.ok(catalogs.check("@/features/accounts/i18n/accounts-translator"));
  assert.ok(inspectArchitecture("features/briefs/model/title/title.view-model.ts").check("@/features/accounts/i18n/pl.json"));
  assert.equal(inspectArchitecture("shared/core/forms/input/input.schema.ts").check("zod"), undefined);
  assert.ok(inspectArchitecture("shared/core/forms/input/input.config.ts").check("zod"));
});
