import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";

await test("contract runners execute real decoders and mappers against exact approved vectors", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-vectors-")));
  try {
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    const create = (path: string, text: string): string => {
      const file = join(project, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      return file;
    };
    const check = (mode: string, file: string, symbol: string, vectors: string): SpawnSyncReturns<string> =>
      spawnSync(process.execPath, [join(root, "ai", "skills", "shared", "contracts", "verify-contract.ts"), mode, file, symbol, vectors],
        { cwd: project, encoding: "utf8" });
    const decode = create("src/backend/briefs/presentation/message/message.parser.ts", [
      "import { empty } from '@/shared/core/empty/empty.rule';",
      "export const decode = (input: string | null) => input === null",
      "  ? { ok: false, error: { code: 'malformed' } }",
      "  : input === empty ? { ok: false, error: { code: 'blank' } } : { ok: true, value: input };",
    ].join("\n"));
    create("src/shared/core/empty/empty.rule.ts", "export const empty = '';");
    const decoderVectors = create("tests/contracts/message.json", JSON.stringify({
      schemaVersion: 1,
      cases: {
        valid: { input: "Edition", expected: { ok: true, value: "Edition" } },
        malformed: { input: null, expected: { ok: false, error: { code: "malformed" } } },
        invalidShape: { input: "", expected: { ok: false, error: { code: "blank" } } },
        boundary: { input: "1", expected: { ok: true, value: "1" } },
      },
    }));
    const validDecoder = check("decoder", decode, "decode", decoderVectors);
    assert.equal(validDecoder.status, 0, validDecoder.stderr);
    writeFileSync(decode, "export const decode = (input: string) => ({ ok: true, value: input });");
    const invalidDecoder = check("decoder", decode, "decode", decoderVectors);
    assert.equal(invalidDecoder.status, 1, invalidDecoder.stderr);
    assert.match(invalidDecoder.stderr, /approved malformed case/);
    assert.equal(check("decoder", decode, "decode", decode).status, 2);
    const duplicate = create("tests/contracts/duplicate.json",
      readFileSync(decoderVectors, "utf8").replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'));
    const duplicatedKey = check("decoder", decode, "decode", duplicate);
    assert.equal(duplicatedKey.status, 2, duplicatedKey.stderr);
    assert.match(duplicatedKey.stderr, /unique keys/);
    const invalidEncoding = join(dirname(decoderVectors), "invalid-encoding.json");
    const vectorText = readFileSync(decoderVectors, "utf8");
    const marker = vectorText.indexOf("Edition");
    assert.ok(marker > 0);
    writeFileSync(invalidEncoding, Buffer.concat([
      Buffer.from(vectorText.slice(0, marker)), Buffer.from([255]), Buffer.from(vectorText.slice(marker + "Edition".length)),
    ]));
    const invalidUtf8 = check("decoder", decode, "decode", invalidEncoding);
    assert.equal(invalidUtf8.status, 2, invalidUtf8.stderr);
    assert.match(invalidUtf8.stderr, /valid UTF-8/);

    const mapper = create("src/backend/briefs/presentation/message/message.mapper.ts",
      "export const map = (input: { readonly title: string; readonly secret?: string }) => ({ title: input.title });");
    const mapperVectors = create("tests/contracts/message-map.json", JSON.stringify({
      schemaVersion: 1,
      omittedFields: ["secret"],
      cases: {
        exact: { input: { title: "First" }, expected: { title: "First" } },
        omitPrivate: { input: { title: "Second", secret: "hidden" }, expected: { title: "Second" } },
        optional: { input: { title: "Third", detail: null }, expected: { title: "Third" } },
      },
    }));
    const validMap = check("mapper", mapper, "map", mapperVectors);
    assert.equal(validMap.status, 0, validMap.stderr);
    const missingPrivateValue = create("tests/contracts/missing-private-value.json",
      readFileSync(mapperVectors, "utf8").replace(',"secret":"hidden"', ""));
    const invalidMapContract = check("mapper", mapper, "map", missingPrivateValue);
    assert.equal(invalidMapContract.status, 1, invalidMapContract.stderr);
    assert.match(invalidMapContract.stderr, /must supply each omitted field/);
    writeFileSync(mapper, "export const map = (input: { readonly title: string }) => input;");
    const unsafe = check("mapper", mapper, "map", mapperVectors);
    assert.equal(unsafe.status, 1, unsafe.stderr);
    assert.match(unsafe.stderr, /Private output field in the omitPrivate case/);
    writeFileSync(mapper, "export const map = (input: { title: string }) => " +
      "input.title === 'Third' ? { title: input.title, secret: 'hidden' } : { title: input.title };");
    const leakyContract = create("tests/contracts/leaky-optional.json", readFileSync(mapperVectors, "utf8")
      .replace('"expected":{"title":"Third"}', '"expected":{"title":"Third","secret":"hidden"}'));
    const leakedOptional = check("mapper", mapper, "map", leakyContract);
    assert.equal(leakedOptional.status, 1, leakedOptional.stderr);
    assert.match(leakedOptional.stderr, /Private output field in the optional case/);
    writeFileSync(mapper, "export const map = (input: { title: string }) => " +
      "Object.defineProperty({ title: input.title }, 'extra', { value: true });");
    const hiddenProperty = check("mapper", mapper, "map", mapperVectors);
    assert.equal(hiddenProperty.status, 1, hiddenProperty.stderr);
    assert.match(hiddenProperty.stderr, /Output differs/);
    writeFileSync(mapper, [
      "export const map = (input: { title: string }) => {",
      "  const title = input.title;",
      "  input.title = 'changed';",
      "  return { title };",
      "};",
    ].join("\n"));
    const mutating = check("mapper", mapper, "map", mapperVectors);
    assert.equal(mutating.status, 1, mutating.stderr);
    assert.match(mutating.stderr, /changed its input/);
    for (const mutation of ["Object.defineProperty(input, 'extra', { value: true });", "Object.freeze(input);"]) {
      writeFileSync(mapper, `export const map = (input: { title: string }) => { ${mutation} return { title: input.title }; };`);
      const hiddenChange = check("mapper", mapper, "map", mapperVectors);
      assert.equal(hiddenChange.status, 1, hiddenChange.stderr);
      assert.match(hiddenChange.stderr, /changed its input/);
    }
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

await test("unit evidence requires actual passing cases and visual evidence requires the approved PNG bytes", () => {
  const root = process.cwd();
  const project = realpathSync(mkdtempSync(join(tmpdir(), "briefs-unit-visual-")));
  try {
    symlinkSync(join(root, "ai"), join(project, "ai"), "dir");
    const logic = join(project, "src", "shared", "core", "version");
    mkdirSync(logic, { recursive: true });
    writeFileSync(join(logic, "version.rule.ts"), "export const isVersion = (value: number): boolean => value > 0;");
    const file = join(logic, "version.rule.test.ts");
    const check = (command: string, ...args: string[]): SpawnSyncReturns<string> => spawnSync(process.execPath, [
      join(root, "ai", "skills", "shared", "contracts", command), ...args,
    ], { cwd: project, encoding: "utf8" });
    const unit = [
      "import assert from 'node:assert/strict';",
      "import { test } from 'node:test';",
      "import { isVersion } from '@/shared/core/version/version.rule';",
      "await test('accepts: normal case', () => assert.equal(isVersion(2), true));",
      "await test('handles: boundary case', () => assert.equal(isVersion(1), true));",
      "await test('rejects: invalid case', () => assert.equal(isVersion(0), false));",
    ].join("\n");
    writeFileSync(file, unit);
    const passed = check("verify-contract.ts", "unit", file);
    assert.equal(passed.status, 0, passed.stderr);
    writeFileSync(file, unit.replace("test('rejects: invalid case',", "test.skip('rejects: invalid case',"));
    const skipped = check("verify-contract.ts", "unit", file);
    assert.equal(skipped.status, 1, skipped.stderr);
    assert.match(skipped.stderr, /Required passing cases/);
    writeFileSync(file, [
      "import { describe } from 'node:test';",
      "describe('accepts: normal case', () => {});",
      "describe('handles: boundary case', () => {});",
      "describe('rejects: invalid case', () => {});",
    ].join("\n"));
    const suites = check("verify-contract.ts", "unit", file);
    assert.equal(suites.status, 1, suites.stderr);
    assert.match(suites.stderr, /Required passing cases/);

    const reference = join(project, "src", "docs", "visual", "briefs", "empty-desktop.png");
    const actual = join(project, "sessions", "ui-check", "visual", "briefs", "empty-desktop.png");
    mkdirSync(dirname(reference), { recursive: true });
    mkdirSync(dirname(actual), { recursive: true });
    const word = (value: number): Buffer => Buffer.from(value.toString(16).padStart(8, "0"), "hex");
    const chunk = (kind: string, data: Buffer): Buffer => {
      const payload = Buffer.concat([Buffer.from(kind), data]);
      return Buffer.concat([word(data.length), payload, word(crc32(payload))]);
    };
    const header = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", Buffer.concat([word(1), word(1), Buffer.from([8, 2, 0, 0, 0])])),
    ]);
    const end = chunk("IEND", Buffer.alloc(0));
    const png = (red: number): Buffer => Buffer.concat([header, chunk("IDAT", deflateSync(Buffer.from([0, red, 0, 0]))), end]);
    writeFileSync(reference, png(255));
    assert.equal(check("verify-visual-snapshot.ts", reference, "ui-check").status, 1);
    writeFileSync(actual, png(255));
    const identical = check("verify-visual-snapshot.ts", reference, "ui-check");
    assert.equal(identical.status, 0, identical.stderr);
    writeFileSync(actual, png(128));
    const different = check("verify-visual-snapshot.ts", reference, "ui-check");
    assert.equal(different.status, 1, different.stderr);
    assert.match(different.stderr, /differs from its approved reference/);
    writeFileSync(reference, Buffer.concat([header, end]));
    writeFileSync(actual, Buffer.concat([header, end]));
    const missingData = check("verify-visual-snapshot.ts", reference, "ui-check");
    assert.equal(missingData.status, 1, missingData.stderr);
    assert.match(missingData.stderr, /must contain PNG image data/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
