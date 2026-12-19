import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

type ScopedEntry = readonly [path: string, bytes: Buffer | null];
type ScopeSnapshot = Readonly<{
  revision: string;
  files: ReadonlyMap<string, string | null>;
}>;

const scopeEntry = (root: string, path: string, hash: ReturnType<typeof createHash>): ScopedEntry => {
  if (!isAbsolute(path) || path !== resolve(path) || !path.startsWith(`${root}/`) ||
    path.startsWith(`${root}/.git/`) || path === `${root}/.git` ||
    path.startsWith(`${root}/sessions/`) || path === `${root}/sessions` ||
    path.startsWith(`${root}/ai/session-logs/`) || path === `${root}/ai/session-logs`) {
    throw new Error(`Use an absolute repository source path: ${path}`);
  }

  hash.update(JSON.stringify(path));
  if (!existsSync(path)) {
    const parent = dirname(path);
    if (existsSync(parent) && realpathSync(parent) !== parent) {
      throw new Error(`Scope contains a symbolic link: ${path}`);
    }

    hash.update("missing");
    return [path, null];
  }

  const info = lstatSync(path);
  if (!info.isFile() || realpathSync(path) !== path) {
    throw new Error(`Scope must contain regular files: ${path}`);
  }

  const bytes = readFileSync(path);
  hash.update(JSON.stringify([info.size, info.mode]));
  hash.update(bytes);
  return [path, bytes];
};

const scopeEntries = (
  root: string,
  paths: readonly string[],
  hash: ReturnType<typeof createHash>,
): IteratorObject<ScopedEntry> => {
  if (paths.length === 0) {
    throw new Error("Record at least one source path in the slice scope.");
  }
  return paths.toSorted().values().map((path) => scopeEntry(root, path, hash));
};

export const scopeFingerprint = (root: string, paths: readonly string[]): string => {
  const hash = createHash("sha256");
  for (const _ of scopeEntries(root, paths, hash)) {
    // Consume each read for its contribution to the digest.
  }
  return hash.digest("hex");
};

export const readScopeSnapshot = (root: string, paths: readonly string[]): ScopeSnapshot => {
  const hash = createHash("sha256");
  const files = new Map(scopeEntries(root, paths, hash).map(([path, bytes]) =>
    [path, bytes?.toString("utf8") ?? null] as const));
  return { revision: hash.digest("hex"), files };
};
