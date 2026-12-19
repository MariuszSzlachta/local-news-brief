import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const root = process.cwd();
const inModelFixture = (run: (fixture: {
  readonly create: (file: string, source: string) => string;
  readonly command: (binary: string, args: readonly string[]) => SpawnSyncReturns<string>;
}) => void): void => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "briefs-model-boundary-")));
  const create = (file: string, source: string): string => {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
    return path;
  };

  try {
    for (const file of [".oxlintrc.json", "package.json", "tsconfig.json"]) {
      cpSync(join(root, file), join(cwd, file));
    }
    symlinkSync(join(root, "ai"), join(cwd, "ai"), "dir");
    symlinkSync(join(root, "node_modules"), join(cwd, "node_modules"), "dir");
    run({
      create,
      command: (binary, args) => spawnSync(join(root, "node_modules", ".bin", binary), args, { cwd, encoding: "utf8" }),
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
};

await test("model SDKs stay in marked server adapters and answer components render prepared text", () => {
  inModelFixture(({ create, command }) => {
    const lint = (...paths: string[]): SpawnSyncReturns<string> =>
      command("oxlint", ["--config", ".oxlintrc.json", "--format", "json", ...paths]);
    const adapter = create("src/backend/questions/infrastructure/ai/event-answer.adapter.ts",
      'import "server-only";\nimport { streamText } from "ai";\nexport const streamAnswer = streamText;');
    const renderer = create("src/features/questions/ui/answers/event-answer.component.tsx",
      'export const EventAnswer = ({ text }: { readonly text: string }): React.JSX.Element => <p>{text}</p>;');
    const valid = lint(adapter, renderer);
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);

    const UI = create("src/features/questions/ui/question.component.tsx",
      'import "ai";\nexport const provider = () => import("@ai-sdk/openai");');
    const unmarked = create("src/shared/backend/ai/unmarked.adapter.ts", 'import { streamText } from "ai";\nexport const run = streamText;');
    const leaked = create("src/shared/backend/ai/leaked.adapter.ts", 'import "server-only";\nexport { streamText } from "ai";');
    create("src/features/questions/ui/answers/event-answer.component.tsx", [
      'import "react-markdown";',
      'import "ai";',
      'export const EventAnswer = (): React.JSX.Element => <iframe title="Example" src="https://example.test" />;',
    ].join("\n"));
    const html = create("src/features/questions/ui/answers/html-answer.component.tsx",
      'export const HtmlAnswer = (): React.JSX.Element => <p dangerouslySetInnerHTML={{ __html: "example" }} />;');
    const invalid = lint(UI, unmarked, leaked, renderer, html);
    assert.equal(invalid.status, 1, invalid.stderr || invalid.stdout);
    assert.equal([...invalid.stdout.matchAll(/repository-imports\(model-boundaries\)/g)].length, 7);
    assert.match(invalid.stdout, /react\(no-danger\)/);
    assert.match(invalid.stdout, /without browser resource elements/);
  });
});

await test("the dependency graph excludes indirect persistence dependencies from a model adapter", () => {
  inModelFixture(({ create, command }) => {
    const adapterDirectory = "src/backend/questions/infrastructure/ai/";
    const cruise = (): SpawnSyncReturns<string> =>
      command("depcruise", ["--config", join(root, ".dependency-cruiser.mjs"), "src"]);
    create(adapterDirectory + "event-answer.adapter.ts", [
      'import type { ModelEvidence } from "@/backend/questions/application/model-evidence.port";',
      "export const toEvidence = (input: ModelEvidence): ModelEvidence => input;",
    ].join("\n"));
    create("src/backend/questions/application/model-evidence.port.ts", "export type ModelEvidence = string;");
    const valid = cruise();
    assert.equal(valid.status, 0, valid.stderr || valid.stdout);
    assert.match(valid.stdout, /1 dependencies cruised/);

    create(adapterDirectory + "event-answer.adapter.ts", [
      'import { selectText } from "@/backend/questions/infrastructure/ai/select-text.mapper";',
      "export const toEvidence = selectText;",
    ].join("\n"));
    create(adapterDirectory + "select-text.mapper.ts", [
      'import { findEvent } from "@/backend/questions/infrastructure/event.repository";',
      "export const selectText = findEvent;",
    ].join("\n"));
    create("src/backend/questions/infrastructure/event.repository.ts", 'export const findEvent = (): string => "an event";');
    const invalid = cruise();
    assert.equal(invalid.status, 1, invalid.stderr || invalid.stdout);
    assert.match(invalid.stdout, /model-adapter-cannot-reach-persistence/);
    assert.match(invalid.stdout, /select-text\.mapper\.ts/);
  });
});
