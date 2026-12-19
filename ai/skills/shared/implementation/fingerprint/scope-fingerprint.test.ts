import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readScopeSnapshot, scopeFingerprint } from "#implementation-fingerprint";

await test("the scope hash is stable by path order and changes when a file is created or edited", () => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "briefs-scope-")));
  try {
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    const before = scopeFingerprint(directory, [first, second]);
    assert.equal(before, scopeFingerprint(directory, [second, first]));
    writeFileSync(first, "first");
    const after = scopeFingerprint(directory, [first, second]);
    assert.notEqual(before, after);
    writeFileSync(first, "again");
    assert.notEqual(after, scopeFingerprint(directory, [first, second]));
    symlinkSync(first, second);
    assert.throws(() => scopeFingerprint(directory, [second]), /regular files/);
    assert.throws(() => scopeFingerprint(directory, [join(directory, "sessions", "run", "report.json")]), /source path/);
    assert.throws(() => scopeFingerprint(directory, [join(directory, "ai", "session-logs", "run", "journal.sqlite")]), /source path/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

await test("captures the same bytes and absence used for the scope revision", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-scope-snapshot-")));
  try {
    const source = join(root, "first.ts");
    const absent = join(root, "second.ts");
    const bytes = 'export const original = "źródło";';
    writeFileSync(source, bytes);
    const snapshot = readScopeSnapshot(root, [absent, source]);
    assert.equal(snapshot.revision, scopeFingerprint(root, [source, absent]));
    writeFileSync(source, 'export const changed = "nowa treść";');
    assert.deepEqual([...snapshot.files], [[source, bytes], [absent, null]]);
    assert.notEqual(snapshot.revision, scopeFingerprint(root, [source, absent]));
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
