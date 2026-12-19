// Oxlint exposes ESTree nodes. Only properties consumed by the rules are modeled here.
interface Node {
  readonly type: string;
  readonly parent?: Node;
  readonly name?: string;
  readonly value?: string | number | Node;
  readonly params?: readonly Node[];
  readonly param?: Node;
  readonly exprName?: Node;
  readonly argument?: Node;
  readonly specifiers?: readonly Node[];
  readonly importKind?: string;
  readonly static?: boolean;
  readonly test?: Node;
  readonly consequent?: readonly Node[];
  readonly object?: Node;
  readonly property?: Node;
  readonly key?: Node;
  readonly id?: Node;
  readonly typeName?: Node;
  readonly left?: Node;
  readonly right?: Node;
  readonly discriminant?: Node;
  readonly typeArguments?: { readonly params: readonly Node[] };
  readonly imported?: Node;
  readonly source?: Node;
  readonly callee?: Node;
  readonly arguments?: readonly Node[];
  readonly init?: Node;
  readonly tag?: Node;
  readonly quasis?: readonly { readonly value: { readonly cooked: string | null } }[];
  readonly body?: Block;
}

interface Block {
  readonly type: string;
  readonly name?: string;
  readonly body?: readonly Node[];
}

interface Context {
  readonly filename: string;
  readonly report: (diagnostic: { readonly node: Node; readonly message: string }) => void;
}

type Visitors = Readonly<Record<string, (node: Node) => void>>;
type Report = (node: Node) => void;

const name = (node?: Node): string => {
  if (node?.type === "MemberExpression") {
    return name(node.property);
  }

  return node?.name ?? (typeof node?.value === "string" ? node.value : "");
};

interface BoundaryRule {
  readonly meta: { readonly type: "problem"; readonly schema: readonly [] };
  readonly create: (context: Context) => Visitors;
}

const rule = (scope: RegExp, message: string, inspect: (report: Report, file: string) => Visitors): BoundaryRule => ({
  meta: { type: "problem", schema: [] },
  create(context: Context): Visitors {
    const file = context.filename.replaceAll("\\", "/");
    if (!scope.test(file) || /\.test\.(?:tsx?|mts)$/.test(file)) {
      return {};
    }

    return inspect((node) => context.report({ node, message }), file);
  },
});

const inner = /(?:^|\/)src\/(?:backend\/[^/]+\/(?:application|domain)|shared\/core)\//;
const settings = /(?:^|\/)src\/(?:backend\/[^/]+\/infrastructure|shared\/backend)\/.*\.config\.ts$/;
const accounts = /(?:^|\/)src\/(?:backend|features)\/accounts\//;
const bff = /(?:^|\/)src\/(?:app\/api\/accounts|backend\/accounts\/(?:presentation|composition))\//;
const storage = /(?:^|\/)(?:src\/backend\/accounts\/infrastructure\/|scripts\/prune-accounts\.mts$)/;
const routes = /(?:^|\/)src\/(?:app\/(?:page\.tsx$|(?:access|account|api\/accounts)\/)|(?:features|backend)\/accounts\/)/;
const wire = /^(?:cookies?$|set-cookie$|httponly$|samesite(?:=|$)|max-age=|__secure-)|(?:session|clearing|issued|set)cookies?(?:lines?)?$/i;

const transport = rule(inner, "Move browser credentials and header grammar to a transport adapter.", (report) => ({
  Identifier(node) {
    if (wire.test(name(node)) || /^(?:Headers|NextRequest|NextResponse|Request|Response)$/.test(name(node))) {
      report(node);
    }
  },
  Literal(node) {
    if (wire.test(name(node))) {
      report(node);
    }
  },
}));

const namedSettings = rule(settings, "Project exact environment keys and keep validation out of static namespaces.", (report) => ({
  TSTypeReference(node) {
    if (name(node.typeName?.right ?? node.typeName) === "ProcessEnv" ||
      (name(node.typeName) === "Record" && node.typeArguments?.params[0]?.type === "TSStringKeyword")) {
      report(node);
    }
  },
  TSIndexSignature: report,
  ClassDeclaration(node) {
    const members = node.body?.body;
    if (members?.length && members.every((member) => member.static)) {
      report(node);
    }
  },
}));

// Only these entry parameters carry the untrusted URL segment up to its type guard.
const rawOperation = (file: string, parameter: Node | undefined): boolean => {
  const fn = parameter?.parent;
  if (!parameter || !fn?.params?.includes(parameter)) {
    return false;
  }
  if (file.endsWith(".controller.ts")) {
    return true;
  }
  const owner = name(fn.parent?.id);
  return (file.endsWith("/presentation/reader-command/reader-command.service.ts") && owner === "dispatchReaderCommand") ||
    (file.endsWith("/presentation/reader-request/reader-request.middleware.ts") &&
      (owner === "readReaderRequest" || owner === "isSupportedOperation"));
};

const semanticFields = rule(accounts, "Keep the validated Accounts field narrow through its consumer.", (report, file) => ({
  TSStringKeyword(node) {
    const annotation = node.parent?.type === "TSUnionType" ? node.parent.parent : node.parent;
    const owner = annotation?.parent;
    const field = name(owner?.key ?? owner?.id ?? owner);
    if (field === "operation" && rawOperation(file, owner)) {
      return;
    }
    if (/^(?:readerId|trustedSource|tier|operation|purpose|trustedClientIpHeader|authSecret|rateKey|appOrigin)$/.test(field) &&
      !/\.(?:parser|schema|validator|composition)\.ts$/.test(file)) {
      report(node);
    }
  },
}));

const statusCodes = rule(/\/src\/backend\/[^/]+\/infrastructure\/.*\.adapter\.ts$/,
  "Classify a documented operation outcome before deciding whether a mutation occurred.", (report) => ({
    Literal(node) {
      const parent = node.parent;
      const isStatus = (field?: Node): boolean => /^(?:status|statusCode|httpStatus)$/.test(name(field));
      const inspected = (parent?.type === "BinaryExpression" && (isStatus(parent.left) || isStatus(parent.right))) ||
        (parent?.type === "SwitchCase" && isStatus(parent.parent?.discriminant)) ||
        (parent?.type === "ArrayExpression" && isStatus(parent.parent?.parent?.arguments?.[0]));
      if (inspected && typeof node.value === "number" && node.value >= 400 && node.value < 600) {
        report(node);
      }
    },
  }));

const responseFactory = rule(bff, "Emit browser responses only in the Accounts HTTP response factory.", (report, file) => {
  if (file.endsWith("/presentation/accounts-http-response/accounts-http-response.factory.ts")) {
    return {};
  }

  return {
    NewExpression(node) {
      if (/^(?:Response|NextResponse|Headers)$/.test(name(node.callee))) {
        report(node);
      }
    },
    CallExpression(node) {
      if (/^(?:Response|NextResponse)$/.test(name(node.callee?.object))) {
        report(node);
      }
    },
  };
});

const typedPersistence = rule(storage, "Use typed database expressions for Accounts runtime queries.", (report) => ({
  ImportSpecifier(node) {
    if (name(node.parent?.source) === "kysely" && name(node.imported) === "sql") {
      report(node);
    }
  },
  MemberExpression(node) {
    if (/^(?:query|executeQuery|raw|unsafe)$/.test(name(node.property)) && node.parent?.type === "CallExpression") {
      report(node);
    }
  },
  TaggedTemplateExpression(node) {
    if (name(node.tag) === "sql") {
      report(node);
    }
  },
}));

const strictObjects = rule(/\/src\/backend\/accounts\/(?:presentation|infrastructure)\//,
  "Use strict objects and explicit transformations at owned inputs.", (report) => ({
    MemberExpression(node) {
      const field = name(node.property);
      if ((["strip", "passthrough"].includes(field) && node.parent?.type === "CallExpression") ||
        (["looseObject", "coerce"].includes(field) && name(node.object) === "z") ||
        (field === "object" && name(node.object) === "z" &&
          !(name(node.parent?.parent) === "strict" && node.parent?.parent?.parent?.type === "CallExpression"))) {
        report(node);
      }
    },
  }));

const methodBoundary = rule(bff, "Read the raw request method only in its method policy.", (report, file) => {
  if (file.endsWith("/presentation/reader-http-method/reader-http-method.policy.ts")) {
    return {};
  }

  const request = (node?: Node): boolean => /^(?:req|request|rawRequest|httpRequest)$/i.test(name(node));
  return {
    MemberExpression(node) {
      if (name(node.property) === "method" && request(node.object)) {
        report(node);
      }
    },
    Property(node) {
      if (name(node.key) === "method" && node.parent?.type === "ObjectPattern" && request(node.parent.parent?.init)) {
        report(node);
      }
    },
  };
});

const postgresTarget = rule(/(?:\/src\/backend\/accounts\/.*\/(?:database-settings|identity-database|accounts-database|accounts-pool|reader-runtime)\/|\/scripts\/prune-accounts\.mts$)/,
  "Consume the validated PostgreSQL target instead of rebuilding it.", (report) => ({
    NewExpression(node) {
      if (name(node.callee) === "URL") {
        report(node);
      }
    },
  }));

const routeRegistry = rule(routes, "Use a typed Accounts destination from the shared registry.", (report) => {
  const check = (node: Node, value: string): void => {
    if (node.parent?.type !== "TSLiteralType" && /^\/(?:access|account|api\/accounts)(?:[/?#]|$)/.test(value)) {
      report(node);
    }
  };
  return {
    Literal(node) {
      check(node, name(node));
    },
    TemplateLiteral(node) {
      check(node, node.quasis?.[0]?.value.cooked ?? "");
    },
  };
});


const source = /(?:^|\/)(?:src\/|scripts\/prune-accounts\.mts$)/;
const backend = /(?:^|\/)src\/backend\/[^/]+\//;
const infrastructure = /(?:^|\/)src\/backend\/[^/]+\/infrastructure\//;
const ancestor = (node: Node | undefined, matches: (item: Node) => boolean): Node | undefined =>
  !node || matches(node) ? node : ancestor(node.parent, matches);

const staticContainers = rule(source, "Use a cohesive module or an instance that owns state.", (report) => {
  const check = (node: Node): void => {
    const members = node.body?.body;
    if (members?.length && members.every((member) => member.static)) {
      report(node);
    }
  };
  return { ClassDeclaration: check, ClassExpression: check };
});

const identityWrapper = rule(source, "Preserve literals at declaration. Remove the identity wrapper.", (report) => {
  const check = (node: Node): void => {
    const parameter = node.params?.[0];
    const statements = node.body?.body;
    const returned = statements?.length === 1 && statements[0]?.type === "ReturnStatement"
      ? statements[0].argument : node.body;
    if (node.params?.length === 1 && parameter?.type === "Identifier" &&
      returned?.type === "Identifier" && parameter.name === returned.name) {
        report(node);
      }
  };
  return { ArrowFunctionExpression: check, FunctionExpression: check, FunctionDeclaration: check };
});

const parserReview = rule(source, "Review custom parsing against installed and native decoders using compatibility vectors.", (report) => ({
  CallExpression(node) {
    if (!/^(?:charCodeAt|codePointAt|split|indexOf)$/.test(name(node.callee))) {
      return;
    }
    // A refinement receives an address that Zod has already parsed.
    const refinement = ancestor(node, (item) => {
      const call = item.parent;
      const base = call?.callee?.object;
      return item.type === "ArrowFunctionExpression" && call?.arguments?.[0] === item &&
        name(call.callee) === "refine" && name(base?.callee) === "email" && name(base?.callee?.object) === "z";
    });
    if (!refinement && ancestor(node, (item) => /(?:uuid|mailbox|email|address|domain|url|localpart)/i.test(name(item.key ?? item.id)))) {
      report(node);
    }
  },
}));

const semanticPrimitive = rule(/\/src\/backend\/[^/]+\/(?:application|domain)\//,
  "Keep semantic values refined across the port and its consumer.", (report) => {
    const inspect = (node: Node): void => {
      const owner = ancestor(node, (item) => item.type === "TSPropertySignature" || item.type === "Identifier");
      if (/^(?:email|mailbox|canonicalMailbox|code|newPassword|password|readerId|sessionId|retryAfterSeconds|operationId)$/.test(name(owner?.key ?? owner))) {
        report(node);
      }
    };
    return { TSStringKeyword: inspect, TSNumberKeyword: inspect };
  });

const derivedContract = rule(source, "Name an owned contract instead of projecting a provider or factory type.", (report) => ({
  TSTypeQuery(node) {
    if (/^(?:create|build|read|get)[A-Z]/.test(name(node.exprName)) &&
      ancestor(node.parent, (item) => item.type === "TSTypeReference" && /^(?:Parameters|ReturnType)$/.test(name(item.typeName)))) {
        report(node);
      }
  },
}));

const crossFeature = rule(source, "Consume a public capability of the other context, never its implementation type.", (report, file) => ({
  ImportDeclaration(node) {
    const owner = /\/src\/(?:features|backend)\/([^/]+)\//.exec(file)?.[1];
    const target = /^@\/(?:features|backend)\/([^/]+)\/.*\.(?:adapter|repository|use-case|controller|view-model|config|composition)$/.exec(name(node.source))?.[1];
    if (owner && target && owner !== target && (node.importKind === "type" ||
        node.specifiers?.some((part) => part.importKind === "type"))) {
          report(node);
        }
  },
}));

const cleanup = rule(backend, "Move global expiry deletion out of request transactions into bounded maintenance.", (report, file) => ({
  CallExpression(node) {
    if (!/\/(?:retention|reader-retention|maintenance|prune)\//.test(file) && name(node.callee) === "deleteFrom" &&
        /^(?:admission_bucket|verification|session)(?: as .+)?$/.test(name(node.arguments?.[0]))) {
      const filtered = ancestor(node, (item) => item.type === "CallExpression" && name(item.callee) === "where" &&
        /(?:^|\.)(?:expires_at|expiresAt)$/.test(name(item.arguments?.[0])));
      if (filtered) {
        report(node);
      }
    }
  },
}));

const volatileCutoff = rule(infrastructure, "Use a stable database cutoff for expiry selection and inspect the query plan.", (report) => ({
  Literal(node) {
    if (node.value !== "clock_timestamp") {
      return;
    }
    if (ancestor(node, (item) => (item.type === "CallExpression" && name(item.callee) === "where") ||
        /cutoff/i.test(name(item.key ?? item.id)))) {
          report(node);
        }
  },
}));

const quadratic = rule(source, "Avoid rebuilding a growing collection on every iteration.", (report) => ({
  SpreadElement(node) {
    if (node.parent?.type !== "ArrayExpression" || node.argument?.type !== "Identifier") {
      return;
    }
    const repeated = ancestor(node, (item) => /^(?:ForStatement|ForOfStatement|WhileStatement|DoWhileStatement)$/.test(item.type) ||
      (item.type === "CallExpression" && name(item.callee) === "reduce"));
    const recursive = ancestor(node, (item) => item.type === "CallExpression" && Boolean(name(item.callee)) &&
      Boolean(ancestor(item.parent, (fn) => name(fn.key ?? fn.id) === name(item.callee))));
    if (repeated || recursive) {
      report(node);
    }
  },
}));

const silenced = rule(infrastructure, "Keep failure stage and cause in private telemetry or typed outcomes.", (report) => ({
  CatchClause(node) {
    if (!node.param && !node.body?.body?.length) {
      report(node);
    }
  },
  CallExpression(node) {
    const callback = node.arguments?.[0];
    if (name(node.callee) === "catch" && callback?.type === "ArrowFunctionExpression" &&
        (!callback.body?.body?.length && (callback.body?.type === "BlockStatement" ||
        callback.body?.name === "undefined" || callback.body?.type === "Literal"))) {
          report(node);
        }
  },
}));

const literals = rule(source, "Use a named policy with documented units, bounds and owner for this deployment setting.", (report) => ({
  Property(node) {
    if (/(?:timeout(?:millis)?|maxAge|expiresIn|expiresInSeconds|windowSeconds|otpLength|allowedAttempts|batchLimit|minPasswordLength|maxPasswordLength)$/i.test(name(node.key)) &&
        (typeof node.value === "object" && node.value !== null) &&
        ((node.value.type === "Literal" && typeof node.value.value === "number") || node.value.type === "BinaryExpression")) {
          report(node);
        }
  },
}));

const exhaustive = rule(backend, "Use an exhaustive switch with an explicit never check for unknown domain variants.", (report) => ({
  SwitchCase(node) {
    if (node.test || !/^(?:kind|status|operation|state)$/.test(name(node.parent?.discriminant))) {
      return;
    }
    if (node.consequent?.some((item) => item.type === "ReturnStatement" &&
      !(item.argument?.type === "CallExpression" && /^(?:assertNever|unreachable)$/.test(name(item.argument.callee))))) {
        report(node);
      }
  },
}));

export default {
  rules: {
    "no-static-namespace-class": staticContainers,
    "no-identity-wrapper": identityWrapper,
    "no-reimplemented-standard-parser": parserReview,
    "no-semantic-primitive-widening": semanticPrimitive,
    "no-implementation-derived-contract": derivedContract,
    "no-unbounded-request-cleanup": cleanup,
    "no-volatile-index-cutoff": volatileCutoff,
    "no-quadratic-accumulation": quadratic,
    "no-silent-infrastructure-failure": silenced,
    "no-cross-feature-implementation-types": crossFeature,
    "no-undocumented-policy-literals": literals,
    "exhaustive-domain-dispatch": exhaustive,
    "semantic-ports": transport,
    "named-settings": namedSettings,
    "narrow-accounts-fields": semanticFields,
    "provider-status": statusCodes,
    "accounts-bff-response-factory": responseFactory,
    "accounts-typed-persistence": typedPersistence,
    "accounts-strict-object-boundaries": strictObjects,
    "accounts-request-method-boundary": methodBoundary,
    "accounts-postgres-target-boundary": postgresTarget,
    "accounts-route-registry": routeRegistry,
  },
};
