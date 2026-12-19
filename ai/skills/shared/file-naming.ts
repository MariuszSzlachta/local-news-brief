import { writeSync } from "node:fs";
import { isAbsolute, relative } from "node:path";

type Area = "frontend" | "backend";

const allowedSuffixes: Readonly<Record<Area, readonly string[]>> = {
  backend: [
    ".entity.ts", ".vo.ts", ".aggregate.ts", ".event.ts", ".rule.ts",
    ".policy.ts", ".specification.ts", ".factory.ts", ".error.ts", ".use-case.ts",
    ".command.ts", ".query.ts", ".result.ts", ".port.ts", ".contract.ts",
    ".dto.ts", ".mapper.ts", ".workflow.ts", ".controller.ts", ".middleware.ts",
    ".guard.ts", ".consumer.ts", ".job.ts", ".schedule.ts", ".parser.ts",
    ".schema.ts", ".validator.ts", ".pattern.ts", ".serializer.ts", ".presenter.ts",
    ".adapter.ts", ".service.ts", ".generated.ts", ".client.ts", ".repository.ts", ".read-model.ts", ".migration.ts",
    ".publisher.ts", ".config.ts", ".composition.ts", ".cache.ts", ".prompt.ts",
  ],
  frontend: [
    ".view.tsx", ".component.tsx", ".form.tsx", ".provider.tsx", ".context.ts",
    ".module.css", ".state.ts", ".reducer.ts", ".selector.ts", ".store.ts",
    ".view-model.ts", ".contract.ts", ".config.ts", ".dto.ts", ".mapper.ts", ".formatter.ts", ".schema.ts",
    ".validator.ts", ".pattern.ts", ".serializer.ts", ".client.ts", ".action.ts",
  ],
};

const subjectPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const appUiFiles = /^(?:page|layout|loading|error|not-found|template|default|forbidden|unauthorized)\.tsx$/;
const appMetadataFiles = /^(?:(?:icon|apple-icon|opengraph-image|twitter-image)\.tsx?|sitemap\.ts)$/;
const appRootFiles = /^(?:global-(?:error|not-found)\.tsx|(?:robots|manifest)\.ts)$/;
const frontendRootFiles = /^(?:src\/)?(?:instrumentation-client\.ts|mdx-components\.tsx)$/;
const backendRootFiles = /^(?:src\/)?(?:proxy|instrumentation)\.ts$/;

const isCanonical = (file: string): boolean =>
  !/[\\:\p{Cc}]/u.test(file) &&
  file.split("/").slice(1).every((segment) => segment !== "" && segment !== "." && segment !== "..");

const isNextFile = (file: string, area: Area): boolean => {
  const isAppPath = file.startsWith("src/app/") &&
    file.split("/").slice(2, -1).every((segment) => !segment.startsWith("_"));
  if (isAppPath && file.endsWith("/route.ts")) {
    return true;
  }

  if (area === "backend") {
    return backendRootFiles.test(file);
  }

  if (frontendRootFiles.test(file) || /^src\/i18n\/(?:request|messages|next-intl\.d)\.ts$/.test(file)) {
    return true;
  }

  if (!isAppPath) {
    return false;
  }

  const name = file.slice(file.lastIndexOf("/") + 1);
  return (
    appUiFiles.test(name) ||
    appMetadataFiles.test(name) ||
    (file === `src/app/${name}` && appRootFiles.test(name))
  );
};

const report = (exitCode: number, errors: readonly { path?: string; message: string }[]): never => {
  writeSync(process.stdout.fd, `${JSON.stringify({ ok: exitCode === 0, errors })}\n`);
  process.exit(exitCode);
};

export const verifyFileNames = (area: Area): void => {
  const [mode, suffix, ...files] = process.argv.slice(2);
  if ((mode !== "source" && mode !== "test") || !suffix || files.length === 0) {
    report(2, [{ message: "Usage: verify.ts <source|test> <.role.extension|next> <path>..." }]);
    return;
  }

  const root = process.cwd();
  if (suffix !== "next" && (!allowedSuffixes[area].includes(suffix) || (mode === "test" && suffix.endsWith(".css")))) {
    report(2, [{ message: `Unsupported ${area} suffix for ${mode}: ${suffix}` }]);
    return;
  }

  const expectedEnding = mode === "test" ? suffix.replace(/\.(tsx?)$/, ".test.$1") : suffix;
  const errors = files.flatMap((path) => {
    if (!isAbsolute(path) || !isCanonical(path) || !path.startsWith(`${root}/`)) {
      return [{ path, message: "Expected a canonical absolute path inside this repository." }];
    }

    const file = relative(root, path);
    if (suffix === "next") {
      const source = mode === "test" ? file.replace(/\.test\.(tsx?)$/, ".$1") : file;
      const matchesMode = mode === "source" || source !== file;
      return matchesMode && isNextFile(source, area)
        ? []
        : [{ path, message: `Expected a reserved Next.js ${area} ${mode} path.` }];
    }

    const name = file.slice(file.lastIndexOf("/") + 1);
    if (
      !name.endsWith(expectedEnding) ||
      !subjectPattern.test(name.slice(0, -expectedEnding.length))
    ) {
      return [{ path, message: `Expected a kebab-case name ending in ${expectedEnding}.` }];
    }

    return [];
  });

  report(errors.length === 0 ? 0 : 1, errors);
};
