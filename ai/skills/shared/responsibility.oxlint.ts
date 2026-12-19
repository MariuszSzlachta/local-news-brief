interface Node {
  readonly type: string;
  readonly name?: string | Node;
  readonly value?: string | number | boolean | null;
  readonly id?: Node;
  readonly body?: Node | readonly Node[];
  readonly init?: Node;
  readonly parent?: Node;
  readonly callee?: Node;
  readonly source?: Node;
  readonly declaration?: Node;
  readonly object?: Node;
  readonly property?: Node;
  readonly argument?: Node;
  readonly arguments?: readonly Node[];
  readonly expression?: Node;
  readonly children?: readonly Node[];
  readonly operator?: string;
  readonly left?: Node;
  readonly right?: Node;
  readonly openingElement?: Node;
  readonly consequent?: Node | readonly Node[];
  readonly alternate?: Node;
  readonly cases?: readonly Node[];
}

interface Context {
  readonly filename: string;
  readonly sourceCode: { readonly getScope: (node: Node) => Scope };
  readonly report: (diagnostic: { readonly node: Node; readonly message: string }) => void;
}

interface Scope {
  readonly set: ReadonlyMap<string, { readonly defs: readonly Definition[] }>;
  readonly upper: Scope | null;
}

interface Definition {
  readonly node: Node;
  readonly isVariableDefinition: boolean;
}

interface Rule {
  readonly meta: { readonly type: string; readonly schema: readonly [] };
  readonly create: (context: Context) => Readonly<Record<string, (node: Node) => void>>;
}

interface LogicalState {
  readonly identifier: string;
  readonly negated: boolean;
  readonly roots: readonly string[];
}

const name = (node: Node | undefined): string | undefined => {
  if (typeof node?.name === "string") {
    return node.name;
  }

  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }

  if (node?.type === "MemberExpression" || node?.type === "JSXMemberExpression") {
    return name(node.property);
  }

  return undefined;
};

const collectionTransforms = new Set(["map", "filter", "flat", "flatMap", "forEach", "reduce", "reduceRight", "sort", "toSorted", "reverse"]);
const networkApis = new Set(["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]);
const globalObjects = new Set(["globalThis", "window", "self"]);
const list = (value: Node | readonly Node[] | undefined): value is readonly Node[] => Array.isArray(value);

const valueDefinition = (scope: Scope | null, identifier: string): Definition | undefined => {
  if (!scope) {
    return undefined;
  }

  const binding = scope.set.get(identifier)?.defs.find((definition) => definition.isVariableDefinition);
  return binding ?? valueDefinition(scope.upper, identifier);
};

const unwrapped = (node: Node | undefined): Node | undefined =>
  node?.type === "TSSatisfiesExpression" || node?.type === "ChainExpression" ? unwrapped(node.expression) : node;

const network = (node: Node | undefined, context: Context): boolean => {
  const callee = unwrapped(node);
  if (!callee || !networkApis.has(name(callee) ?? "")) {
    return false;
  }

  const receiver = callee.type === "MemberExpression" ? unwrapped(callee.object) : callee;
  const receiverName = name(receiver);
  return receiver?.type === "Identifier" && receiverName !== undefined &&
    (receiver === callee || globalObjects.has(receiverName)) &&
    valueDefinition(context.sourceCode.getScope(receiver), receiverName) === undefined;
};

const transformsCollection = (call: Node): boolean => {
  const callee = unwrapped(call.callee);
  if (callee?.type !== "MemberExpression") {
    return false;
  }

  const method = name(callee);
  const receiver = name(callee.object);
  return collectionTransforms.has(method ?? "") || (receiver === "Object" && method === "fromEntries") ||
    (receiver === "Array" && (method === "from" || method === "fromAsync") && (call.arguments?.length ?? 0) > 1);
};

const alternatives = (node: Node): readonly (Node | undefined)[] => {
  if (node.type === "ConditionalExpression") {
    return [list(node.consequent) ? undefined : node.consequent, node.alternate];
  }

  if (node.type === "LogicalExpression") {
    return node.operator === "&&" ? [node.right] : [node.left, node.right];
  }

  return [];
};

const projectionResult = (node: Node | undefined, context: Context, resolveBinding = true): boolean => {
  const value = unwrapped(node);
  if (!value) {
    return false;
  }
  if (value.type === "ObjectExpression" || value.type === "ArrayExpression") {
    return true;
  }

  const binding = value.type === "Identifier" && resolveBinding ? name(value) : undefined;
  if (binding) {
    return projectionResult(valueDefinition(context.sourceCode.getScope(value), binding)?.node.init, context, false);
  }

  return alternatives(value).some((branch) => projectionResult(branch, context, resolveBinding));
};

const transport: Rule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    if (!context.filename.endsWith(".client.ts")) {
      return {};
    }

    const projection = (node: Node): void => context.report({
      node, message: "Move this projection to a mapper. A transport client owns the request and response boundary.",
    });
    const importProjection = (node: Node): void => {
      if (/\.mapper(?:\.ts)?$/.test(name(node.source) ?? "")) {
        projection(node);
      }
    };
    const checkResult = (node: Node | undefined): void => {
      if (node && projectionResult(node, context)) {
        projection(node);
      }
    };

    return {
      ImportDeclaration: importProjection,
      ImportExpression: importProjection,
      ExportNamedDeclaration: importProjection,
      ExportAllDeclaration: importProjection,
      CallExpression: (node): void => {
        if (transformsCollection(node)) {
          projection(node);
        }
      },
      ReturnStatement: (node): void => checkResult(node.argument),
      ArrowFunctionExpression: (node): void => {
        if (!list(node.body)) {
          checkResult(node.body);
        }
      },
    };
  },
};

const inHook = (node: Node | undefined): boolean => {
  if (!node) {
    return false;
  }

  if (node.type === "VariableDeclarator" && unwrapped(node.init)?.type === "ArrowFunctionExpression" &&
    /^use[A-Z0-9]/.test(name(node.id) ?? "")) {
    return true;
  }

  return inHook(node.parent);
};

const orchestration: Rule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    if (/\.test\.tsx?$/.test(context.filename)) {
      return {};
    }

    const delegate = (node: Node): void => {
      if (inHook(node.parent)) {
        context.report({ node, message: "Delegate transport, iteration, data transformations and rendering from the orchestration hook." });
      }
    };

    return {
      CallExpression: (node): void => {
        if (network(node.callee, context) || transformsCollection(node)) {
          delegate(node);
        }
      },
      NewExpression: (node): void => {
        if (network(node.callee, context)) {
          delegate(node);
        }
      },
      ForStatement: delegate,
      ForInStatement: delegate,
      ForOfStatement: delegate,
      WhileStatement: delegate,
      DoWhileStatement: delegate,
      JSXElement: delegate,
      JSXFragment: delegate,
    };
  },
};

const jsxRoot = (node: Node | undefined): string | undefined => {
  if (node?.type === "JSXFragment") {
    return "fragment";
  }

  const tag = node?.openingElement?.name;
  if (node?.type === "JSXElement" && typeof tag !== "string") {
    return name(tag);
  }

  return undefined;
};

const productRoots = (node: Node | undefined, context: Context, resolveBinding = true): readonly string[] => {
  const value = unwrapped(node);
  if (!value) {
    return [];
  }

  const root = jsxRoot(value);
  if (root) {
    return [root];
  }
  const binding = value.type === "Identifier" && resolveBinding ? name(value) : undefined;
  if (binding) {
    return productRoots(valueDefinition(context.sourceCode.getScope(value), binding)?.node.init, context, false);
  }

  return alternatives(value).flatMap((branch) => productRoots(branch, context, resolveBinding));
};

const returnedRoots = (node: Node | undefined, context: Context): readonly string[] => {
  if (node?.type === "ReturnStatement") {
    return productRoots(node.argument, context);
  }

  if (node?.type === "BlockStatement" && list(node.body)) {
    return node.body.flatMap((statement) => returnedRoots(statement, context));
  }

  if (node?.type === "IfStatement") {
    return [...returnedRoots(list(node.consequent) ? undefined : node.consequent, context), ...returnedRoots(node.alternate, context)];
  }

  if (node?.type === "SwitchStatement") {
    return node.cases?.flatMap((branch) => list(branch.consequent)
      ? branch.consequent.flatMap((statement) => returnedRoots(statement, context)) : []) ?? [];
  }

  return productRoots(node, context);
};

const switchesScreenState = (tags: readonly string[]): boolean =>
  tags.some((tag) => tag === "progress" || /(?:Loader|Loading|Spinner|Skeleton)$/.test(tag)) &&
  tags.some((tag) => tag === "form" || tag.endsWith("Form"));

const logicalState = (node: Node, context: Context): readonly LogicalState[] => {
  const expression = node.expression;
  if (expression?.type !== "LogicalExpression" || expression.operator !== "&&") {
    return [];
  }

  const negated = expression.left?.type === "UnaryExpression" && expression.left.operator === "!";
  const condition = negated ? expression.left?.argument : expression.left;
  const identifier = condition?.type === "Identifier" ? name(condition) : undefined;
  return identifier ? [{ identifier, negated, roots: productRoots(expression.right, context) }] : [];
};

const leaf: Rule = {
  meta: { type: "problem", schema: [] },
  create(context) {
    if (!/\.(?:component|form)\.tsx$/.test(context.filename)) {
      return {};
    }

    const relocate = (node: Node): void => context.report({
      node, message: "Select distinct screen states in the view. Keep this component or form on one presentation contract.",
    });
    const checkRoot = (node: Node): void => {
      const arrow = unwrapped(node);
      if (arrow?.type === "ArrowFunctionExpression" && !list(arrow.body) && switchesScreenState(returnedRoots(arrow.body, context)) &&
        arrow.body?.type !== "ConditionalExpression") {
        relocate(arrow);
      }
    };
    const checkNetwork = (node: Node): void => {
      if (network(node.callee, context)) {
        context.report({ node, message: "Delegate transport from this component or form." });
      }
    };
    const checkLogicalSiblings = (node: Node): void => {
      const branches = node.children?.flatMap((child) => logicalState(child, context)) ?? [];
      if (branches.some((branch) => branches.some((other) => branch.identifier === other.identifier &&
        branch.negated !== other.negated && switchesScreenState([...branch.roots, ...other.roots])))) {
        relocate(node);
      }
    };

    return {
      VariableDeclarator: (node): void => {
        if (node.init && /^[A-Z]/.test(name(node.id) ?? "")) {
          checkRoot(node.init);
        }
      },
      ExportDefaultDeclaration: (node): void => {
        if (node.declaration) {
          checkRoot(node.declaration);
        }
      },
      ConditionalExpression: (node): void => {
        if (switchesScreenState(productRoots(node, context))) {
          relocate(node);
        }
      },
      JSXElement: checkLogicalSiblings,
      JSXFragment: checkLogicalSiblings,
      CallExpression: checkNetwork,
      NewExpression: checkNetwork,
    };
  },
};

export default { rules: { "fetch-client": transport, "orchestrating-hook": orchestration, "presentational-component": leaf } };
