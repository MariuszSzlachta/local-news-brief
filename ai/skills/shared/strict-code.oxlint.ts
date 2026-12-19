import { realpathSync } from "node:fs";
import { resolve } from "node:path";

interface Node {
  readonly type: string;
  readonly kind?: string;
  readonly name?: string;
  readonly value?: string | number | boolean | bigint | RegExp | Node | null;
  readonly regex?: { readonly pattern: string; readonly flags: string };
  readonly key?: Node;
  readonly body?: Node | readonly Node[];
  readonly declaration?: Node;
  readonly declarations?: readonly Node[];
  readonly exported?: Node | null;
  readonly specifiers?: readonly Node[];
  readonly params?: readonly Node[];
  readonly arguments?: readonly Node[];
  readonly local?: Node;
  readonly source?: Node | null;
  readonly exportKind?: string;
  readonly callee?: Node;
  readonly left?: Node;
  readonly object?: Node;
  readonly property?: Node;
  readonly properties?: readonly Node[];
  readonly argument?: Node;
  readonly expression?: Node;
  readonly parent?: Node;
  readonly computed?: boolean;
  readonly method?: boolean;
  readonly static?: boolean;
  readonly superClass?: Node | null;
  readonly operator?: string;
  readonly definite?: boolean;
  readonly init?: Node;
  readonly id?: Node;
  readonly typeAnnotation?: Node;
  readonly typeArguments?: Node;
  readonly returnType?: Node;
  readonly typeName?: Node;
  readonly expressions?: readonly Node[];
  readonly elements?: readonly (Node | null)[];
  readonly quasis?: readonly { value: { cooked: string | null } }[];
}

interface Comment {
  readonly value: string;
}

interface Context {
  readonly filename: string;
  readonly report: (diagnostic: { node: Node | Comment; message: string }) => void;
  readonly sourceCode: {
    getAllComments: () => readonly Comment[];
    getScope: (node: Node) => Scope;
  };
}

interface Scope {
  readonly set: ReadonlyMap<string, Binding>;
  readonly upper: Scope | null;
}

interface Binding {
  readonly defs: readonly Definition[];
  readonly references: readonly { readonly identifier: Node; readonly isValueReference: boolean }[];
}

interface Definition {
  readonly node: Node;
  readonly name: Node;
  readonly isTypeDefinition: boolean;
  readonly isVariableDefinition: boolean;
}

type BindingNamespace = "type" | "value";

const dateMutators = new Set([
  "setDate", "setFullYear", "setHours", "setMilliseconds", "setMinutes", "setMonth", "setSeconds",
  "setTime", "setUTCDate", "setUTCFullYear", "setUTCHours", "setUTCMilliseconds", "setUTCMinutes",
  "setUTCMonth", "setUTCSeconds", "setYear",
]);
const objectMutators = new Set([
  "assign", "defineProperty", "defineProperties", "setPrototypeOf", "freeze", "seal", "preventExtensions",
]);
const reflectMutators = new Set(["set", "deleteProperty", "defineProperty", "setPrototypeOf", "preventExtensions"]);
const collectionMutators = new Map([
  ["Array", new Set(["push", "pop", "shift", "unshift", "splice", "reverse", "fill", "copyWithin"])],
  ["Date", dateMutators],
  ["Storage", new Set(["setItem", "removeItem", "clear"])],
  ["Map", new Set(["set", "delete", "clear"])],
  ["Set", new Set(["add", "delete", "clear"])],
  ["WeakMap", new Set(["set", "delete"])],
  ["WeakSet", new Set(["add", "delete"])],
  ["URLSearchParams", new Set(["append", "set", "delete"])],
  ["FormData", new Set(["append", "set", "delete"])],
] as const);
type CollectionName = Parameters<typeof collectionMutators.get>[0];
const suppression = /^\s*(?:eslint|oxlint)-(?:disable(?:-next-line|-line)?|enable)\b|(?:^|\n)\s*\*?\s*@ts-(?:ignore|expect-error|nocheck)\b/i;

const memberName = (node: Node): string | undefined => {
  const property = node.property;
  if (!node.computed && property?.type === "Identifier") {
    return property.name;
  }

  if (node.computed && property?.type === "Literal" && typeof property.value === "string") {
    return property.value;
  }

  if (node.computed && property?.type === "TemplateLiteral" && property.expressions?.length === 0) {
    return property.quasis?.[0]?.value.cooked ?? undefined;
  }

  return undefined;
};

const namespacedBinding = (
  scope: Scope | null,
  name: string,
  namespace: BindingNamespace,
): Readonly<{ binding: Binding; definition: Definition }> | undefined => {
  if (!scope) {
    return undefined;
  }

  const binding = scope.set.get(name);
  const definition = binding?.defs.find((candidate) =>
    namespace === "type" ? candidate.isTypeDefinition : candidate.isVariableDefinition);
  return binding && definition ? { binding, definition } : namespacedBinding(scope.upper, name, namespace);
};

const bindingDefinition = (
  scope: Scope | null,
  name: string,
  namespace?: BindingNamespace,
): Definition | undefined => {
  if (namespace) {
    return namespacedBinding(scope, name, namespace)?.definition;
  }
  if (!scope) {
    return undefined;
  }

  const binding = scope.set.get(name);
  return binding ? binding.defs[0] : bindingDefinition(scope.upper, name);
};

const regexpPatternFile = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    if (/\.(?:pattern\.ts|test\.tsx?)$/.test(context.filename)) {
      return {};
    }

    const isGlobalValue = (scope: Scope | null, name: string): boolean => {
      if (!scope) {
        return true;
      }

      const localValue = scope.set.get(name)?.defs.some((definition) => definition.isVariableDefinition);
      return !localValue && isGlobalValue(scope.upper, name);
    };
    const report = (node: Node): void => context.report({ node, message: "Construct regular expressions in a .pattern.ts unit." });
    const checkConstruction = (node: Node): void => {
      const { callee } = node;
      if (!callee) {
        return;
      }

      if (callee.type === "Identifier" && callee.name === "RegExp" &&
        isGlobalValue(context.sourceCode.getScope(callee), "RegExp")) {
        report(node);
      }

      const { object } = callee;
      if (callee.type === "MemberExpression" && memberName(callee) === "RegExp" &&
        object?.type === "Identifier" && object.name === "globalThis" &&
        isGlobalValue(context.sourceCode.getScope(object), "globalThis")) {
        report(node);
      }
    };

    return {
      Literal: (node: Node): void => {
        if (node.regex !== undefined) {
          report(node);
        }
      },
      NewExpression: checkConstruction,
      CallExpression: checkConstruction,
    };
  },
};

const constructedType = (node: Node | undefined): string | undefined => {
  if (node?.type === "ArrayExpression") {
    return "Array";
  }

  if (node?.type === "NewExpression" && node.callee?.type === "Identifier") {
    return node.callee.name;
  }

  if (node?.type === "CallExpression" && node.callee?.type === "MemberExpression" &&
    node.callee.object?.name === "Array") {
    const method = memberName(node.callee);
    return method === "from" || method === "of" || method === "fromAsync" ? "Array" : undefined;
  }

  return undefined;
};

const annotatedType = (annotation: Node | undefined): string | undefined => {
  const type = annotation?.typeAnnotation;
  if (type?.type === "TSArrayType" || type?.type === "TSTupleType") {
    return "Array";
  }

  return type?.typeName?.name;
};

const collectionName = (receiver: Node | undefined, context: Context): string | undefined => {
  if (receiver?.type !== "Identifier" || !receiver.name) {
    return constructedType(receiver);
  }

  const definition = bindingDefinition(context.sourceCode.getScope(receiver), receiver.name);
  if (!definition && (receiver.name === "localStorage" || receiver.name === "sessionStorage")) {
    return "Storage";
  }

  return constructedType(definition?.node.init) ??
    annotatedType(definition?.name.typeAnnotation ?? definition?.node.id?.typeAnnotation);
};

type AliasCollectionResolution =
  | { readonly state: "resolved"; readonly collection: CollectionName }
  | { readonly state: "continue"; readonly identifier: Node }
  | { readonly state: "terminal" };

const collectionNameFrom = (name: string): CollectionName | undefined => {
  for (const knownName of collectionMutators.keys()) {
    if (knownName === name) {
      return knownName;
    }
  }
  return undefined;
};

const visibleBindingCount = (scope: Scope | null): number =>
  scope ? scope.set.size + visibleBindingCount(scope.upper) : 0;

const classifyAliasInitializer = (definition: Definition, context: Context): AliasCollectionResolution => {
  const declarator = definition.node;
  if (declarator.type === "VariableDeclarator" && declarator.id?.type !== "Identifier") {
    return { state: "terminal" };
  }

  const { init: initializer } = definition.node;
  if (initializer?.type === "ArrayExpression") {
    return { state: "resolved", collection: "Array" };
  }

  if (initializer?.type === "NewExpression" && initializer.callee?.type === "Identifier") {
    const constructorName = initializer.callee.name;
    const localConstructor = constructorName
      ? bindingDefinition(context.sourceCode.getScope(initializer.callee), constructorName, "value")
      : undefined;
    const collection = localConstructor ? undefined : collectionNameFrom(constructorName ?? "");
    if (collection) {
      return { state: "resolved", collection };
    }
  }

  if (initializer?.type === "CallExpression" && initializer.callee?.type === "MemberExpression") {
    const { object } = initializer.callee;
    const arrayFactory = object?.type === "Identifier" && object.name === "Array" &&
      bindingDefinition(context.sourceCode.getScope(object), "Array", "value") === undefined &&
      ["from", "of", "fromAsync"].includes(memberName(initializer.callee) ?? "");
    if (arrayFactory) {
      return { state: "resolved", collection: "Array" };
    }
  }

  const annotation = definition.name.typeAnnotation ?? definition.node.id?.typeAnnotation;
  if (annotation) {
    const type = annotation.typeAnnotation;
    if (type?.type === "TSArrayType" || type?.type === "TSTupleType") {
      return { state: "resolved", collection: "Array" };
    }

    const typeName = type?.typeName;
    if (typeName?.type === "Identifier" && typeName.name) {
      const localType = bindingDefinition(context.sourceCode.getScope(typeName), typeName.name, "type");
      const collection = localType ? undefined : collectionNameFrom(typeName.name);
      if (collection) {
        return { state: "resolved", collection };
      }
    }
  }

  if (definition.node.parent?.kind === "const" && initializer?.type === "Identifier") {
    return { state: "continue", identifier: initializer };
  }
  return { state: "terminal" };
};

const resolveAliasStep = (identifier: Node, context: Context): AliasCollectionResolution => {
  if (!identifier.name) {
    return { state: "terminal" };
  }

  const scope = context.sourceCode.getScope(identifier);
  const definition = bindingDefinition(scope, identifier.name, "value");
  if (!definition && (identifier.name === "localStorage" || identifier.name === "sessionStorage")) {
    return { state: "resolved", collection: "Storage" };
  }
  return definition ? classifyAliasInitializer(definition, context) : { state: "terminal" };
};

type AliasWalk = Readonly<{
  current: AliasCollectionResolution;
  lookahead: AliasCollectionResolution;
}>;

const advanceAlias = (cursor: AliasCollectionResolution, context: Context): AliasCollectionResolution =>
  cursor.state === "continue" ? resolveAliasStep(cursor.identifier, context) : cursor;

// The faster cursor meets the current identifier on a cycle. Unrelated bindings cannot extend the lookup.
const followAliases = (walk: AliasWalk, context: Context): AliasWalk => {
  if (walk.current.state !== "continue") {
    return walk;
  }

  const current = advanceAlias(walk.current, context);
  if (current.state !== "continue") {
    return { current, lookahead: current };
  }

  const lookahead = advanceAlias(advanceAlias(walk.lookahead, context), context);
  if (lookahead.state !== "continue") {
    return { current: lookahead, lookahead };
  }

  return current.identifier === lookahead.identifier
    ? { current: { state: "terminal" }, lookahead }
    : { current, lookahead };
};

// Divide the maximum number of lexical steps so a valid long chain needs only a logarithmic call stack.
const walkAliasBindings = (walk: AliasWalk, budget: number, context: Context): AliasWalk => {
  if (walk.current.state !== "continue" || budget === 0) {
    return walk;
  }
  if (budget === 1) {
    return followAliases(walk, context);
  }

  const half = Math.floor(budget / 2);
  return walkAliasBindings(walkAliasBindings(walk, half, context), budget - half, context);
};

const collectionNameForMutation = (receiver: Node | undefined, context: Context): CollectionName | undefined => {
  if (receiver?.type !== "Identifier") {
    return collectionNameFrom(constructedType(receiver) ?? "");
  }

  const first = resolveAliasStep(receiver, context);
  if (first.state !== "continue") {
    return first.state === "resolved" ? first.collection : undefined;
  }

  const budget = visibleBindingCount(context.sourceCode.getScope(receiver));
  const { current } = walkAliasBindings({ current: first, lookahead: first }, budget, context);
  return current.state === "resolved" ? current.collection : undefined;
};

const isCollectionMutatorName = (name: string): boolean => {
  for (const mutators of collectionMutators.values()) {
    if (mutators.has(name)) {
      return true;
    }
  }
  return false;
};

const isMutatingCall = (callee: Node | undefined, context: Context): boolean => {
  if (callee?.type !== "MemberExpression") {
    return false;
  }

  const name = memberName(callee);
  if (!name) {
    return false;
  }

  const owner = callee.object?.type === "Identifier" ? callee.object.name : undefined;
  if ((owner === "Object" && objectMutators.has(name)) || (owner === "Reflect" && reflectMutators.has(name))) {
    return true;
  }
  if (!isCollectionMutatorName(name)) {
    return false;
  }

  const collection = collectionNameForMutation(callee.object, context);
  return collection !== undefined && collectionMutators.get(collection)?.has(name) === true;
};

const isUnsafeSort = (node: Node, context: Context): boolean => {
  if (memberName(node) !== "sort") {
    return false;
  }

  const receiver = node.object;
  if (node.parent?.type === "CallExpression" && node.parent.callee === node) {
    return receiver?.type !== "ArrayExpression" || receiver.elements?.length !== 1 ||
      receiver.elements[0]?.type !== "SpreadElement";
  }

  if (receiver?.type === "MemberExpression" && receiver.object?.name === "Array" &&
    memberName(receiver) === "prototype") {
    return true;
  }

  const parentMember = node.parent?.type === "MemberExpression" && node.parent.object === node
    ? memberName(node.parent)
    : undefined;
  return collectionName(receiver, context) === "Array" ||
    parentMember === "call" || parentMember === "apply" || parentMember === "bind";
};

// Only append to a fresh function-local array. A closure cannot append to its parent's list.
const localAppend = (callee: Node | undefined, context: Context): boolean => {
  const array = callee?.object;
  if (!callee || memberName(callee) !== "push" || array?.type !== "Identifier" || !array.name) {
    return false;
  }
  const resolved = namespacedBinding(context.sourceCode.getScope(array), array.name, "value");
  const declaration = resolved?.definition.node;
  if (declaration?.init?.type !== "ArrayExpression" || declaration.parent?.kind !== "const") {
    return false;
  }
  const owner = (node: Node | undefined): Node | undefined =>
    !node || node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression" ? node : owner(node.parent);
  const sameOwner = Boolean(owner(declaration)) && owner(declaration) === owner(array);
  return sameOwner && Boolean(resolved?.binding.references.every(({ identifier, isValueReference }) => {
    if (!isValueReference) {
      return true;
    }
    const parent = identifier.parent;
    if (parent === declaration || parent?.type === "ReturnStatement") {
      return true;
    }
    return parent?.type === "MemberExpression" && parent.object === identifier &&
      (memberName(parent) === "length" || memberName(parent) === "push");
  }));
};

const readerLifecycleOwnerPath = "src/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition.ts";
const boundedBodyOwnerPath = "src/backend/accounts/presentation/bounded-form/bounded-body.service.ts";

const owningInstanceMethod = (node: Node | undefined): Node | undefined => {
  if (!node || node.type === "ArrowFunctionExpression" || node.type === "FunctionDeclaration" ||
    node.type === "PropertyDefinition" || node.type === "ClassBody") {
    return undefined;
  }
  if (node.type === "FunctionExpression") {
    const method = node.parent;
    return method?.type === "MethodDefinition" && !method.static ? method : undefined;
  }
  return owningInstanceMethod(node.parent);
};

const isNodeList = (value: Node | readonly Node[] | undefined): value is readonly Node[] => Array.isArray(value);
const statementsOf = (node: Node): readonly Node[] => isNodeList(node.body) ? node.body : [];

const readerLifecycleCapabilities = new Set(["core", "delivery", "close"]);

const returnsLifecycleCapabilities = (factory: Node): boolean => {
  const block = factory.body;
  if (block === undefined || isNodeList(block) || block.type !== "BlockStatement") {
    return false;
  }

  const statements = statementsOf(block);
  const returned = statements.at(-1);
  const capabilities = returned?.type === "ReturnStatement" && returned.argument?.type === "ObjectExpression"
    ? returned.argument.properties ?? []
    : [];
  const declaredContract = factory.returnType?.typeAnnotation;
  return declaredContract?.type === "TSTypeReference" &&
    declaredContract.typeName?.name === "ReaderRuntimeOwner" &&
    statements.slice(0, -1).every((statement) => statement.type === "VariableDeclaration" && statement.kind === "const") &&
    capabilities.length === readerLifecycleCapabilities.size &&
    new Set(capabilities.map((property) => property.key?.name)).size === readerLifecycleCapabilities.size &&
    capabilities.every((property) => property.type === "Property" && !property.computed &&
      property.key?.name !== undefined && readerLifecycleCapabilities.has(property.key.name) &&
      typeof property.value === "object" && property.value !== null &&
      "type" in property.value && property.value.type === "ArrowFunctionExpression");
};

type PrivateOwnerEntry = "createReaderRuntimeOwner" | "readBoundedBody";
const soleOwnerEntry = (program: Node, name: PrivateOwnerEntry): Node | undefined => {
  const values = statementsOf(program).filter((statement) => runtimeExports(statement) > 0);
  const entry = values[0];
  const declaration = entry?.declaration;
  if (values.length !== 1 || entry?.type !== "ExportNamedDeclaration" ||
    declaration?.type !== "VariableDeclaration" || declaration.kind !== "const" ||
    declaration.declarations?.length !== 1) {
    return undefined;
  }

  const factory = declaration.declarations[0];
  return factory?.id?.name === name && factory.init?.type === "ArrowFunctionExpression" ? factory.init : undefined;
};

const declaredInstanceField = (owningClass: Node, field: Node): boolean =>
  statementsOf(owningClass).some((member) => member.type === "PropertyDefinition" && !member.static &&
    member.key?.type === "PrivateIdentifier" && member.key.name === field.name);

const physicalOwnerPath = (filename: string, ownerPath: typeof readerLifecycleOwnerPath | typeof boundedBodyOwnerPath): boolean => {
  const claimed = resolve(filename);
  if (claimed !== resolve(ownerPath)) {
    return false;
  }

  try {
    return realpathSync(claimed) === claimed;
  } catch {
    return false;
  }
};

const readerRuntimeOwnsField = (program: Node): boolean => {
  const factory = soleOwnerEntry(program, "createReaderRuntimeOwner");
  return factory !== undefined && returnsLifecycleCapabilities(factory);
};

const declaresBoundedBodyResult = (program: Node): boolean => {
  const declaration = soleOwnerEntry(program, "readBoundedBody")?.returnType?.typeAnnotation;
  const annotations = declaration?.typeArguments?.params ?? [];
  const result = annotations[0];
  return declaration?.type === "TSTypeReference" && declaration.typeName?.name === "Promise" &&
    annotations.length === 1 && result?.type === "TSTypeReference" &&
    result.typeName?.name === "BoundedBodyOutcome";
};

const boundedReadOwnsCounter = (program: Node, owner: Node, method: Node, field: Node): boolean =>
  owner.id?.name === "BoundedBodyAccumulator" && method.kind === "method" && method.key?.type === "Identifier" && !method.computed &&
  method.key.name === "append" && (field.name === "bytesRead" || field.name === "emptyReads") &&
  declaresBoundedBodyResult(program);

const ownsPrivateAssignment = (assignment: Node, context: Context): boolean => {
  if (assignment.operator !== "=") {
    return false;
  }
  const target = assignment.left;
  const privateField = target?.property;
  if (target?.type !== "MemberExpression" || target.object?.type !== "ThisExpression" ||
    privateField?.type !== "PrivateIdentifier") {
    return false;
  }

  const lifecycleOwner = physicalOwnerPath(context.filename, readerLifecycleOwnerPath);
  const formOwner = physicalOwnerPath(context.filename, boundedBodyOwnerPath);
  if (!lifecycleOwner && !formOwner) {
    return false;
  }

  const method = owningInstanceMethod(assignment.parent);
  const owningClass = method?.parent;
  const owner = owningClass?.parent;
  const program = owner?.parent;
  if (method === undefined || owningClass?.type !== "ClassBody" || owner?.type !== "ClassDeclaration" ||
    program?.type !== "Program" || !declaredInstanceField(owningClass, privateField)) {
    return false;
  }

  return lifecycleOwner
    ? readerRuntimeOwnsField(program)
    : boundedReadOwnsCounter(program, owner, method, privateField);
};

const noMutation = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    const report = (node: Node): void => context.report({ node, message: "Use an immutable operation." });
    const checkLoop = (node: Node): void => {
      if (node.left?.type !== "VariableDeclaration") {
        report(node);
      }
    };
    return {
      VariableDeclaration: (node: Node): void => {
        if (node.kind === "let" || node.kind === "var") {
          report(node);
        }
      },
      AssignmentExpression: (node: Node): void => {
        if (!ownsPrivateAssignment(node, context)) {
          report(node);
        }
      },
      UpdateExpression: report,
      ForInStatement: checkLoop,
      ForOfStatement: checkLoop,
      UnaryExpression: (node: Node): void => {
        if (node.operator === "delete") {
          report(node);
        }
      },
      CallExpression: (node: Node): void => {
        if (isMutatingCall(node.callee, context) && !localAppend(node.callee, context)) {
          report(node);
        }
      },
    };
  },
};

const sortArrayCopy = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    return {
      MemberExpression: (node: Node): void => {
        if (isUnsafeSort(node, context)) {
          context.report({ node, message: "Call sort directly on a fresh spread copy: [...items].sort(compare)." });
        }
      },
    };
  },
};

const bindingCount = (pattern: Node | null | undefined): number => {
  if (!pattern) {
    return 0;
  }

  switch (pattern.type) {
    case "Identifier":
      return 1;
    case "ArrayPattern":
      return pattern.elements?.reduce((count, element) => count + bindingCount(element), 0) ?? 0;
    case "ObjectPattern":
      return pattern.properties?.reduce((count, property) => count + bindingCount(property), 0) ?? 0;
    case "Property": {
      const value = pattern.value;
      return value && typeof value === "object" && !(value instanceof RegExp) ? bindingCount(value) : 0;
    }
    case "RestElement":
      return bindingCount(pattern.argument);
    case "AssignmentPattern":
      return bindingCount(pattern.left);
    default:
      return 0;
  }
};

const exportCount = (statement: Node): number => {
  if (statement.type === "ExportDefaultDeclaration" || statement.type === "TSExportAssignment") {
    return 1;
  }

  if (statement.type === "ExportNamedDeclaration") {
    if (statement.declaration?.type === "VariableDeclaration") {
      return statement.declaration.declarations?.reduce((count, declaration) => count + bindingCount(declaration.id), 0) ?? 0;
    }

    return statement.declaration ? 1 : statement.specifiers?.length ?? 0;
  }

  if (statement.type === "ExportAllDeclaration") {
    return statement.exported ? 1 : 2;
  }

  return 0;
};

const runtimeExports = (statement: Node): number => {
  if (statement.exportKind === "type" || statement.declaration?.type === "TSTypeAliasDeclaration" ||
      statement.declaration?.type === "TSInterfaceDeclaration") {
        return 0;
      }
  if (statement.type === "ExportNamedDeclaration" && !statement.declaration) {
    return statement.specifiers?.filter((item) => item.exportKind !== "type").length ?? 0;
  }
  return exportCount(statement);
};

const oneSourceExport = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    return {
      Program: (node: Node): void => {
        const total = statementsOf(node).reduce((count, statement) => count + exportCount(statement), 0);
        const runtime = statementsOf(node).reduce((count, item) => count + runtimeExports(item), 0) ?? 0;
        if (!total || runtime > 1 || statementsOf(node).some((item) => item.type === "ExportAllDeclaration" && !item.exported)) {
          context.report({ node, message: "Keep one runtime entry with its associated types or a type-only contract." });
        }
      },
    };
  },
};

const exportedNames = (statement: Node): readonly string[] => {
  if (statement.type === "ExportDefaultDeclaration" && statement.declaration?.name) {
    return [statement.declaration.name];
  }

  if (statement.type === "ExportNamedDeclaration" && !statement.declaration && !statement.source &&
    statement.exportKind !== "type") {
    return statement.specifiers?.flatMap((specifier) => specifier.local?.name && specifier.exportKind !== "type"
      ? [specifier.local.name]
      : []) ?? [];
  }

  return [];
};

const oneModuleConst = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    return {
      Program: (node: Node): void => {
        const statements = statementsOf(node);
        const publicBindings = new Set(statements.flatMap(exportedNames));
        const entries = statements.flatMap((item) => {
          const declaration = item.type === "ExportNamedDeclaration" ? item.declaration : item;
          if (declaration?.type !== "VariableDeclaration" || declaration.kind !== "const") {
            return [];
          }
          if (declaration.declarations?.length !== 1) {
            context.report({ node: declaration, message: "Give each module constant its own declaration." });
          }
          return declaration.declarations?.filter((binding) =>
            item !== declaration || publicBindings.has(binding.id?.name ?? "")) ?? [];
        });
        if (entries[1]) {
          context.report({ node: entries[1], message: "Keep one public runtime binding." });
        }
      },
    };
  },
};

const noFunctionKeyword = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    const report = (node: Node): void => context.report({ node, message: "Use an arrow or method syntax." });
    return {
      FunctionDeclaration: report,
      TSDeclareFunction: report,
      FunctionExpression: (node: Node): void => {
        if (node.parent?.type !== "MethodDefinition" &&
          !(node.parent?.type === "Property" && (node.parent.kind === "get" || node.parent.kind === "set" || node.parent.method))) {
          report(node);
        }
      },
    };
  },
};

const decoderModule = /\.(?:consumer|guard|parser|schema|validator)\.[cm]?tsx?$/;
const transportModule = /(?:\.(?:adapter|client|controller)\.[cm]?tsx?|(?:^|[/\\])route\.ts)$/;
const errorModule = /\.error\.[cm]?tsx?$/;
const rawInputType = new Set(["TSArrayType", "TSTypeOperator", "TSTypeParameterInstantiation", "TSTypeReference"]);
const parameterWrapper = new Set(["AssignmentPattern", "RestElement", "TSParameterProperty"]);
const inputBinding = new Set(["Identifier", "ObjectPattern", "ArrayPattern"]);
const runtimeFunction = new Set(["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"]);

const outermostWrappedNode = (node: Node, wrapperTypes: ReadonlySet<string>): Node => {
  const parent = node.parent;
  return parent && wrapperTypes.has(parent.type) ? outermostWrappedNode(parent, wrapperTypes) : node;
};

const isRejectionParameter = (handler: Node, parameter: Node): boolean => {
  const call = handler.parent;
  const callee = call?.callee;
  if (handler.params?.[0] !== parameter || call?.type !== "CallExpression" || callee?.type !== "MemberExpression") {
    return false;
  }

  const method = memberName(callee);
  return (method === "catch" && call.arguments?.[0] === handler) ||
    (method === "then" && call.arguments?.[1] === handler);
};

const isFailureCauseParameter = (owner: Node, binding: Node, filename: string): boolean => {
  const constructor = owner.parent;
  return errorModule.test(filename) && constructor?.type === "MethodDefinition" &&
    constructor.kind === "constructor" && Boolean(constructor.parent?.parent?.superClass) &&
    /^(?:cause|[a-z][a-zA-Z]*Cause)$/.test(binding.name ?? "");
};

const isJustifiedUnknown = (node: Node, filename: string): boolean => {
  const annotation = outermostWrappedNode(node, rawInputType).parent;
  const binding = annotation?.type === "TSTypeAnnotation" ? annotation.parent : undefined;
  if (!binding || !inputBinding.has(binding.type)) {
    return false;
  }

  const parameter = outermostWrappedNode(binding, parameterWrapper);
  const owner = parameter.parent;
  if (owner?.type === "CatchClause") {
    return true;
  }

  if (owner && runtimeFunction.has(owner.type) && owner.params?.includes(parameter)) {
    return decoderModule.test(filename) || isFailureCauseParameter(owner, binding, filename) ||
      isRejectionParameter(owner, parameter);
  }

  const declaration = owner?.parent;
  return (decoderModule.test(filename) || transportModule.test(filename)) &&
    owner?.type === "VariableDeclarator" && owner.init !== undefined &&
    declaration?.kind === "const" && declaration.parent?.type === "BlockStatement";
};

const noUnknownType = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    return {
      TSUnknownKeyword: (node: Node): void => {
        if (!isJustifiedUnknown(node, context.filename)) {
          context.report({ node, message: "Use a concrete contract. Keep unknown at the decoding boundary or in failure causes." });
        }
      },
    };
  },
};

const noAssertions = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    const report = (node: Node): void => context.report({ node, message: "Use an inferred type or prove the type by narrowing." });
    const checkDefinite = (node: Node): void => {
      if (node.definite) {
        report(node);
      }
    };
    return {
      TSAsExpression: (node: Node): void => {
        if (node.typeAnnotation?.type !== "TSTypeReference" || node.typeAnnotation.typeName?.name !== "const") {
          report(node);
        }
      },
      TSTypeAssertion: report,
      TSNonNullExpression: report,
      PropertyDefinition: checkDefinite,
      VariableDeclarator: checkDefinite,
    };
  },
};

const noSuppressions = {
  meta: { type: "problem", schema: [] },
  create(context: Context) {
    return {
      Program: (): void => {
        for (const comment of context.sourceCode.getAllComments()) {
          if (suppression.test(comment.value)) {
            context.report({ node: comment, message: "Fix the violation at its source. Suppression directives are prohibited." });
          }
        }
      },
    };
  },
};

export default {
  rules: {
    "no-mutation": noMutation,
    "sort-array-copy": sortArrayCopy,
    "one-source-export": oneSourceExport,
    "one-module-const": oneModuleConst,
    "regexp-pattern-file": regexpPatternFile,
    "no-function-keyword": noFunctionKeyword,
    "no-unknown-type": noUnknownType,
    "no-assertions": noAssertions,
    "no-suppressions": noSuppressions,
  },
};
