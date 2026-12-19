import english from "@/features/reading-preferences/i18n/en.json" with { type: "json" };
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "@swc/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const projectRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const viewUrl = pathToFileURL(join(projectRoot, "src/features/reading-preferences/ui/size-preview/size-preview.view.tsx")).href;
const modelUrl = pathToFileURL(join(projectRoot, "src/features/reading-preferences/model/size-preview/size-preview.view-model.ts")).href;
const viewHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@/features/reading-preferences/ui/size-preview/size-preview.view") {
      return { url: viewUrl, shortCircuit: true };
    }
    if (specifier === "@/features/reading-preferences/model/size-preview/size-preview.view-model") {
      return { url: modelUrl, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url !== viewUrl) {
      return nextLoad(url, context);
    }
    const source = readFileSync(new URL(url), "utf8");
    const transformed = transformSync(source, {
      swcrc: false,
      configFile: false,
      jsc: { parser: { syntax: "typescript", tsx: true }, transform: { react: { runtime: "automatic" } } },
    });
    return { format: "module", source: transformed.code, shortCircuit: true };
  },
});
const { SizePreview } = await import("@/features/reading-preferences/ui/size-preview/size-preview.view").finally(() => viewHook.deregister());

void test("renders unavailable preview", () => {
  const { sentences, ...copy } = english;
  const markup = renderToStaticMarkup(createElement(SizePreview, { catalog: { defaultId: "M", options: [] }, copy, sentences: Object.values(sentences) }));
  assert.ok(markup.includes('<main '));
  assert.equal(markup.split('role="alert"').length - 1, 1);
  assert.ok(markup.includes("The preview is unavailable."));
  assert.equal(markup.includes("<input"), false);
  assert.equal(markup.includes("<article"), false);
});
