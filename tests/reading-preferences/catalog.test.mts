import assert from "node:assert/strict";
import { findPackageJSON, registerHooks } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import type { BriefSizeCatalog } from "@/shared/core/reading-preferences/brief-size/brief-size.contract";

const nextManifest = findPackageJSON("next", import.meta.url);
if (!nextManifest) {
  throw new Error("Next package is unavailable");
}
const markerManifest = new URL("./dist/compiled/server-only/package.json", pathToFileURL(nextManifest));
const markerHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return nextResolve(specifier, { ...context, parentURL: markerManifest.href });
    }
    return nextResolve(specifier, context);
  },
});
const { briefSizeCatalog } = await import("@/backend/reading-preferences/composition/brief-size/brief-size.composition")
  .finally(() => markerHook.deregister());

void test("publishes the five sizes", () => {
  assert.deepEqual(briefSizeCatalog, {
    defaultId: "M",
    options: [
      { id: "XS", sentences: 3 },
      { id: "S", sentences: 6 },
      { id: "M", sentences: 9 },
      { id: "L", sentences: 12 },
      { id: "XL", sentences: 15 },
    ],
  });
});

void test("keeps size fields narrow", () => {
  const id: BriefSizeCatalog["defaultId"] = "M";
  const sentences: BriefSizeCatalog["options"][number]["sentences"] = 9;
  const idIsNarrow: "XXL" extends BriefSizeCatalog["defaultId"] ? false : true = true;
  const countIsNarrow: 0 extends BriefSizeCatalog["options"][number]["sentences"] ? false : true = true;
  assert.deepEqual({ id, sentences, idIsNarrow, countIsNarrow }, { id: "M", sentences: 9, idIsNarrow: true, countIsNarrow: true });
});
