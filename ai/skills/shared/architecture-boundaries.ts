import { isBuiltin } from "node:module";

type BackendLayer = "domain" | "application" | "infrastructure" | "presentation" | "composition";
type FrontendLayer = "model" | "api" | "store" | "ui";

type Area =
  | { readonly kind: "backend"; readonly feature: string; readonly layer: BackendLayer }
  | { readonly kind: "frontend"; readonly feature: string | null; readonly layer: FrontendLayer }
  | { readonly kind: "app-i18n" | "app-ui" | "app-server" | "app-action" | "core" | "shared-backend" | "unclassified" };

interface Architecture {
  readonly area: "backend" | "frontend";
  readonly unclassified: boolean;
  readonly requiresServerOnly: boolean;
  readonly requiresServerDirective: boolean;
  readonly check: (specifier: string) => string | undefined;
  readonly publicTarget: (specifier: string) => { readonly stem: string; readonly extension: ".ts" | ".tsx" } | undefined;
}

export const inspectArchitecture = (file: string): Architecture => {
  const backendEdges: Readonly<Record<BackendLayer, readonly BackendLayer[]>> = {
    domain: ["domain"],
    application: ["application", "domain"],
    infrastructure: ["infrastructure", "application", "domain"],
    presentation: ["presentation", "application"],
    composition: ["composition", "presentation", "infrastructure", "application", "domain"],
  };
  const frontendEdges: Readonly<Record<FrontendLayer, readonly FrontendLayer[]>> = {
    model: ["model"],
    api: ["api", "model"],
    store: ["store", "model"],
    ui: ["ui", "api", "store", "model"],
  };
  const classify = (path: string): Area => {
    const [root, feature, layer, ...unit] = path.split("/");
    const reservedApp = /^(?:instrumentation-client|mdx-components)\.(?:tsx?|jsx?)$/.test(path);
    if (root === "i18n") {
      return { kind: "app-i18n" };
    }
    if (root === "app" || reservedApp) {
      if (/(?:^|\/)route(?:\.(?:ts|js))?$/.test(path)) {
        return { kind: "app-server" };
      }

      return { kind: /\.action(?:\.[cm]?[jt]sx?)?$/.test(path) ? "app-action" : "app-ui" };
    }

    if (/^(?:instrumentation|proxy)\.(?:ts|js)$/.test(path)) {
      return { kind: "app-server" };
    }

    if (root === "backend" && feature && layer && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(feature) && unit.length > 0) {
      switch (layer) {
        case "domain":
        case "application":
        case "infrastructure":
        case "presentation":
        case "composition":
          return { kind: "backend", feature, layer };
      }
    }

    if (root === "shared" && layer) {
      if (feature === "core") {
        return { kind: "core" };
      }

      if (feature === "backend") {
        return { kind: "shared-backend" };
      }
    }

    if (unit.length > 0 && layer &&
      ((root === "features" && feature && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(feature)) ||
        (root === "shared" && feature === "frontend"))) {
      switch (layer) {
        case "i18n":
          if (root === "features" && feature) {
            return { kind: "frontend", feature, layer: "model" };
          }
          break;
        case "model":
        case "api":
        case "store":
        case "ui":
          return { kind: "frontend", feature: root === "shared" ? null : feature, layer };
      }
    }

    return { kind: "unclassified" };
  };
  const test = /\.test\.[cm]?[jt]sx?$/.test(file);
  const source = classify(file.replace(/\.test(?=\.[cm]?[jt]sx?$)/, ""));
  const compositionEntry = (path: string): boolean => /\.composition(?:\.ts)?$/.test(path);
  const publicView = (path: string): boolean => /\.(?:view|component|form|provider)(?:\.tsx)?$/.test(path);
  const allowedInternal = (target: Area, path: string): boolean => {
    if (target.kind === "core") {
      return true;
    }

    switch (source.kind) {
      case "backend":
        return (target.kind === "shared-backend" && !["domain", "application"].includes(source.layer)) ||
          (target.kind === "backend" && target.feature === source.feature && backendEdges[source.layer].includes(target.layer));
      case "frontend":
        return target.kind === "frontend" && (target.feature === null || target.feature === source.feature) &&
          frontendEdges[source.layer].includes(target.layer) && (source.layer !== "model" || target.feature === source.feature);
      case "shared-backend":
        return target.kind === "shared-backend";
      case "app-server":
        if (target.kind === "app-i18n" && path === "i18n/accounts-feedback") {
          return true;
        }
        return target.kind === "backend" &&
          (target.layer === "presentation" || (target.layer === "composition" && compositionEntry(path)));
      case "app-action":
        return target.kind === "backend" &&
          (target.layer === "presentation" || (target.layer === "composition" && compositionEntry(path)));
      case "app-i18n":
        return target.kind === "app-i18n" ||
          (target.kind === "frontend" && /^features\/[a-z0-9-]+\/i18n\/[a-zA-Z-]+\.json$/.test(path));
      case "app-ui":
        return target.kind === "app-i18n" || target.kind === "app-ui" || target.kind === "app-action" ||
          (target.kind === "frontend" && target.layer === "ui" && publicView(path)) ||
          (target.kind === "backend" && target.layer === "composition" && compositionEntry(path));
      case "core":
      case "unclassified":
        return false;
    }
  };
  const packageDenied = (specifier: string): boolean => {
    if (test && ["node:assert", "node:assert/strict", "node:test"].includes(specifier)) {
      return false;
    }

    if (specifier === "zod" && ((source.kind === "core" && file.endsWith(".schema.ts")) ||
        (source.kind === "frontend" && source.layer === "model" && file.endsWith(".validator.ts")))) {
      return false;
    }
    if (source.kind === "app-i18n") {
      return specifier !== "next-intl" && specifier !== "next-intl/server";
    }
    if (source.kind === "frontend" && file.split("/")[2] === "i18n" && specifier === "use-intl/core") {
      return false;
    }
    return source.kind === "core" || (source.kind === "backend" && ["domain", "application"].includes(source.layer)) ||
      (source.kind === "frontend" && source.layer === "model") ||
      ((source.kind === "frontend" || source.kind === "app-ui") && isBuiltin(specifier));
  };

  return {
    area: source.kind === "app-i18n" || source.kind === "frontend" || source.kind === "app-ui" ? "frontend" : "backend",
    unclassified: source.kind === "unclassified",
    requiresServerOnly: !test && source.kind === "backend" && source.layer === "composition" && compositionEntry(file),
    requiresServerDirective: !test && source.kind === "app-action",
    publicTarget(specifier) {
      if (!specifier.startsWith("@/") || !["app-ui", "app-action", "app-server"].includes(source.kind)) {
        return undefined;
      }

      const path = specifier.slice(2);
      const target = classify(path);
      if (target.kind === "backend" && target.layer === "composition" && compositionEntry(path)) {
        return { stem: path.replace(/\.ts$/, ""), extension: ".ts" };
      }

      if (target.kind === "frontend" && target.layer === "ui" && publicView(path)) {
        return { stem: path.replace(/\.tsx$/, ""), extension: ".tsx" };
      }

      return undefined;
    },
    check(specifier: string): string | undefined {
      if (specifier.startsWith("@/")) {
        const path = specifier.slice(2);
        const segments = path.split("/");
        if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[\\%?#\s]/.test(segment)) ||
          /\.test\.[cm]?[jt]sx?$|\.test$/.test(path) || !allowedInternal(classify(path), path)) {
          return `Disallowed module dependency from "${file}" to "${specifier}".`;
        }

        return undefined;
      }

      if (!/^(?:node:[a-z0-9_]+|(?:@[a-z0-9_-]+\/)?[a-z0-9_-][a-z0-9_.-]*)(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(specifier) ||
        specifier === "local-news-brief" || specifier.startsWith("local-news-brief/")) {
        return `Use the @/ alias for application modules or an external package specifier: "${specifier}".`;
      }

      return packageDenied(specifier) ? `Module layer for "${file}" cannot import "${specifier}".` : undefined;
    },
  };
};
