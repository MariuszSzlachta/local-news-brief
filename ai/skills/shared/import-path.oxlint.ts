import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { inspectArchitecture } from "#architecture-boundaries";

type Node = Readonly<{
  type: string;
  name?: string | Node;
  value?: string | number | boolean | bigint | RegExp | null;
  source?: Node;
  argument?: Node;
  literal?: Node;
  expression?: Node;
  moduleReference?: Node;
  callee?: Node;
  object?: Node;
  property?: Node;
  meta?: Node;
  computed?: boolean;
  arguments?: readonly Node[];
  expressions?: readonly Node[];
  quasis?: readonly { value: { cooked: string | null } }[];
  body?: readonly Node[];
  directive?: string;
}>;

interface Context {
  readonly cwd: string;
  readonly filename: string;
  report: (diagnostic: { node: Node; message: string }) => void;
  sourceCode: { getScope: (node: Node) => Scope };
}

type Scope = Readonly<{
  set: ReadonlyMap<string, { defs: readonly { readonly isVariableDefinition: boolean }[] }>;
  upper: Scope | null;
}>;

const relativeSpecifier = /^\.\.?(?:[/\\]|$)/;

const readSpecifier = (node: Node | undefined): string | undefined => {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }

  if (node?.type === "TemplateLiteral" && node.expressions?.length === 0) {
    return node.quasis?.[0]?.value.cooked ?? undefined;
  }

  return undefined;
};

const identifier = (node: Node | undefined, name: string): boolean =>
  node?.type === "Identifier" && node.name === name;

const isImportMeta = (node: Node | undefined): boolean =>
  node?.type === "MetaProperty" && identifier(node.meta, "import") && identifier(node.property, "meta");

const isProperty = (member: Node, name: string): boolean =>
  member.computed ? readSpecifier(member.property) === name : identifier(member.property, name);

const isGlobal = (context: Context, node: Node | undefined, name: string): boolean => {
  if (!node || !identifier(node, name)) {
    return false;
  }

  return hasAmbientBinding(context.sourceCode.getScope(node), name);
};

const hasAmbientBinding = (scope: Scope | null, name: string): boolean => {
  if (!scope) {
    return true;
  }

  const localValue = scope.set.get(name)?.defs.some((definition) => definition.isVariableDefinition);
  return !localValue && hasAmbientBinding(scope.upper, name);
};

const isModuleResolver = (context: Context, callee: Node | undefined): boolean => {
  if (isGlobal(context, callee, "require")) {
    return true;
  }

  if (callee?.type !== "MemberExpression") {
    return false;
  }

  return (
    (isProperty(callee, "resolve") &&
      (isGlobal(context, callee.object, "require") || isImportMeta(callee.object))) ||
    (isProperty(callee, "require") && isGlobal(context, callee.object, "module"))
  );
};

const moduleVisitors = (context: Context, check: (node: Node, source: Node | undefined) => void):
Readonly<Record<string, (node: Node) => void>> => {
  const checkExport = (node: Node): void => {
    if (node.source) {
      check(node, node.source);
    }
  };

  return {
    ImportDeclaration: (node: Node) => check(node, node.source),
    ExportNamedDeclaration: checkExport,
    ExportAllDeclaration: checkExport,
    ImportExpression: (node: Node) => check(node, node.source),
    TSImportType: (node: Node) => check(node, node.source ?? node.argument?.literal ?? node.argument),
    TSImportEqualsDeclaration: (node: Node) => {
      if (node.moduleReference?.type === "TSExternalModuleReference") {
        check(node, node.moduleReference.expression);
      }
    },
    CallExpression: (node: Node) => {
      if (isModuleResolver(context, node.callee)) {
        check(node, node.arguments?.[0]);
      }
    },
  };
};

interface ImportRule {
  readonly meta: { readonly type: string; readonly schema: readonly [] };
  readonly create: (context: Context) => Readonly<Record<string, (node: Node) => void>>;
}

const serverMarker = /^\s*import\s+(?:"server-only"|'server-only')[ \t]*(?:;|\r?\n|$)/;
const modelSdk = /^(?:ai|@ai-sdk\/(?!react(?:\/|$))[^/]+|openai|@anthropic-ai\/sdk|@google\/genai)(?:\/|$)/;
const modelAdapter = /^src\/(?:backend\/[^/]+\/infrastructure\/ai|shared\/backend\/ai)\/(?:[^/]+\/)*[^/]+\.adapter\.ts$/;
const answerRenderer = /^src\/(?:features\/[^/]+|shared\/frontend)\/ui\/answers\/(?:[^/]+\/)*[^/]+\.component\.tsx$/;
const answerMarkupLibrary = /^(?:react-markdown|markdown-to-jsx|marked|rehype-raw|html-react-parser|next\/image|next\/script)(?:\/|$)/;
const answerResourceTags = new Set(["img", "iframe", "audio", "video", "source", "embed", "object", "script", "link", "image", "use"]);

const modelBoundary: ImportRule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = relative(context.cwd, context.filename).split(sep).join("/");
    if (!file.startsWith("src/") || file.startsWith("src/docs/")) {
      return {};
    }

    const rendersAnswer = answerRenderer.test(file);
    const mayImportModel = modelAdapter.test(file) && serverMarker.test(readFileSync(context.filename, "utf8"));
    return {
      ...moduleVisitors(context, (node, literal) => {
        const specifier = readSpecifier(literal);
        if (specifier && modelSdk.test(specifier) && (!mayImportModel || node.type !== "ImportDeclaration")) {
          context.report({
            node: literal ?? node,
            message: 'Import model SDKs statically from an AI infrastructure adapter that starts with import "server-only".',
          });
        }
        if (rendersAnswer && specifier && answerMarkupLibrary.test(specifier)) {
          context.report({ node: literal ?? node, message: "Render answer text and approved citations from the prepared view model." });
        }
      }),
      JSXOpeningElement: (node): void => {
        const tag = node.name;
        if (rendersAnswer && typeof tag === "object" && tag.type === "JSXIdentifier" &&
          typeof tag.name === "string" && answerResourceTags.has(tag.name)) {
          context.report({ node, message: "Render answers without browser resource elements." });
        }
      },
    };
  },
};

const noGenericHelpers: ImportRule = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    const file = relative(context.cwd, context.filename).split(sep).join("/");
    if (!file.startsWith("src/") || !/(?:\/(?:utils|helpers)\/|\.(?:util|helper)\.tsx?$)/.test(file)) {
      return {};
    }

    return {
      Program: (node: Node): void => context.report({
        node,
        message: "Use Remeda or native APIs for generic operations. Put business rules in an entity or a purpose-named domain module.",
      }),
    };
  },
};

const architectureRule = (area: "backend" | "frontend"): ImportRule => ({
  meta: { type: "problem", schema: [] },
  create(context: Context): Readonly<Record<string, (node: Node) => void>> {
    const file = relative(context.cwd, context.filename).split(sep).join("/");
    if (!file.startsWith("src/") || file.startsWith("src/docs/")) {
      return {};
    }

    const source = inspectArchitecture(file.slice(4));
    if (source.area !== area) {
      return {};
    }

    const checkPublicEntry = (specifier: string): string | undefined => {
      const target = source.publicTarget(specifier);
      if (!target) {
        return undefined;
      }

      const base = join(context.cwd, "src", target.stem);
      const expected = base + target.extension;
      const alternatives = ["", ".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs", ".d.ts"];
      if (!lstatSync(expected, { throwIfNoEntry: false })?.isFile() || realpathSync(expected) !== expected ||
        alternatives.some((extension) => extension !== target.extension &&
          lstatSync(base + extension, { throwIfNoEntry: false }))) {
        return `Public dependency "${specifier}" must resolve unambiguously to ${target.extension}.`;
      }

      if (target.extension === ".ts" && !serverMarker.test(readFileSync(expected, "utf8"))) {
        return `Start "${specifier}" with a bare import of "server-only".`;
      }

      return undefined;
    };

    return {
      Program: (node): void => {
        if (source.unclassified) {
          context.report({ node, message: `Place "${file}" in an architecture layer defined in docs/architecture.md.` });
        } else if (source.requiresServerOnly && !serverMarker.test(readFileSync(context.filename, "utf8"))) {
          context.report({ node, message: 'Start this composition entry with a bare import of "server-only".' });
        } else if (source.requiresServerDirective &&
          !node.body?.some((part) => part.directive === "use server")) {
          context.report({ node, message: 'Mark this App Router action module with the "use server" directive.' });
        }
      },
      ...moduleVisitors(context, (node, literal) => {
        const specifier = readSpecifier(literal);
        const message = specifier === undefined ? "Use a static module specifier at this architecture boundary." :
          source.check(specifier) ?? checkPublicEntry(specifier);
        if (message) {
          context.report({ node: literal ?? node, message });
        }
      }),
    };
  },
});

const rule = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    const check = (
      node: Node,
      source: Node | undefined,
      isRelative = (value: string) => relativeSpecifier.test(value),
    ): void => {
      const specifier = readSpecifier(source);
      if (specifier === undefined) {
        context.report({ node: source ?? node, message: "Use an explicit module specifier." });
        return;
      }

      if (isRelative(specifier)) {
        context.report({
          node: source ?? node,
          message: "Use a configured alias, a package name, or a Node built-in instead of a relative import.",
        });
      }
    };

    return {
      ...moduleVisitors(context, check),
      NewExpression: (node: Node) => {
        const [path, base] = node.arguments ?? [];
        if (isGlobal(context, node.callee, "URL") && base?.type === "MemberExpression" &&
          isImportMeta(base.object) && isProperty(base, "url")) {
          check(node, path, (value) => !value.startsWith("/") && !URL.canParse(value));
        }
      },
    };
  },
};

export default {
  rules: {
    "no-relative-imports": rule,
    "no-generic-helpers": noGenericHelpers,
    "model-boundaries": modelBoundary,
    "backend-boundaries": architectureRule("backend"),
    "frontend-boundaries": architectureRule("frontend"),
  },
};
