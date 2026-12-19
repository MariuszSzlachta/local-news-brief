import { lstatSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const repositoryRoot = realpathSync(process.cwd());
const aliasRoots = [
  { prefix: "@/", directory: join(repositoryRoot, "src"), extensions: ["", ".ts"] },
  { prefix: "#accounts-integration/", directory: join(repositoryRoot, "tests", "accounts"), extensions: [".mts"] },
] as const;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const alias = aliasRoots.find(({ prefix }) => specifier.startsWith(prefix));
    if (!alias) {
      return nextResolve(specifier, context);
    }

    const target = specifier.slice(alias.prefix.length);
    if (target.split("/").some((part) => !part || part === "." || part === ".." || /[\\%?#\s]/.test(part))) {
      throw new Error(`Invalid application source alias: ${specifier}`);
    }

    const path = resolve(alias.directory, target);
    const candidate = alias.extensions.map((extension) => path + extension)
      .find((file) => file.startsWith(alias.directory + sep) &&
      lstatSync(file, { throwIfNoEntry: false })?.isFile() && realpathSync(file) === file);
    if (!candidate) {
      throw new Error(`Cannot resolve ${specifier} to a real application source file.`);
    }

    return nextResolve(pathToFileURL(candidate).href, context);
  },
});
