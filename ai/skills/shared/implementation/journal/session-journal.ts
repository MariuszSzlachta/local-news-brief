import { lstatSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import * as ts from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";
import { sessionSchema } from "#implementation-schema";
import { readScopeSnapshot, scopeFingerprint } from "#implementation-fingerprint";
import type { resolveSkillRouting } from "#skill-routing";

type Row = Record<string, SQLOutputValue>;
type Routing = ReturnType<typeof resolveSkillRouting>;

interface SessionJournal {
  initialize: (id: string, agent: string, task: string, paths: readonly string[], notesOnly?: boolean, routing?: Routing) => void;
  register: (parent: string, agent: string, role: string, assignment: string) => void;
  bindRuntime: (agent: string, platform: string, sessionId: string) => void;
  plan: (agent: string, skill: string, verifier: string, args?: readonly string[]) => void;
  startQualityCheck: (agent: string, check: string) => void;
  note: (agent: string, kind: string, subject: string, detail: string, alternative?: string, reason?: string) => void;
  check: (agent: string, name: string, revision: string, status: number, evidence: string, skill?: string) => void;
  finding: (agent: string, id: string, severity: string, location: string, mistake: string, effect: string) => void;
  response: (agent: string, finding: string, cause: string, change: string, prevention: string) => void;
  confirm: (agent: string, finding: string, evidence: string) => void;
  verdict: (agent: string, result: string, evidence: string) => void;
  retrospective: (agent: string, worked: string, problems: string, improvement: string) => void;
  resume: (agent: string, reason: string) => void;
  scope: () => readonly string[];
  revision: () => string;
  checkCommand: (agent: string, skill?: string) => {
    readonly name: string;
    readonly args: readonly string[];
    readonly execution?: { readonly script: string; readonly fixedArguments: readonly string[]; readonly invocations: readonly (readonly string[])[] };
  };
  issues: (mode: string, agent?: string) => readonly string[];
  routing: (agent: string) => {
    readonly schemaVersion: number;
    readonly mapDigest: string;
    readonly operations: readonly string[];
    readonly removedPaths: readonly string[];
    readonly requirements: readonly Row[];
  } | null;
}

const assertionMethods = new Set([
  "ok", "equal", "notEqual", "deepEqual", "notDeepEqual", "strictEqual", "notStrictEqual",
  "deepStrictEqual", "notDeepStrictEqual", "throws", "doesNotThrow", "rejects", "doesNotReject",
  "ifError", "match", "doesNotMatch", "fail", "partialDeepStrictEqual",
]);
const nodeAssertionModules = new Set(["node:assert", "node:assert/strict", "assert", "assert/strict"]);

type AssertionKind = "callable" | "namespace" | "method";
type AssertionBinding = Readonly<{
  kind: AssertionKind;
  symbol: import("typescript/unstable/sync").Symbol;
}>;

const assertionMember = (owner: AssertionKind, name: string | undefined): AssertionKind | undefined => {
  if (owner === "method" || name === undefined) {
    return undefined;
  }
  if (name === "strict" || (owner === "namespace" && name === "default")) {
    return "callable";
  }
  return assertionMethods.has(name) ? "method" : undefined;
};

const importedAssertions = (
  source: ts.SourceFile,
  project: import("typescript/unstable/sync").Project,
): readonly AssertionBinding[] => {
  const bind = (name: ts.Identifier, kind: AssertionKind | undefined): readonly AssertionBinding[] => {
    const symbol = project.checker.getResolvedSymbol(name);
    return kind && symbol ? [{ kind, symbol }] : [];
  };

  return source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
      !nodeAssertionModules.has(statement.moduleSpecifier.text)) {
      return [];
    }

    const clause = statement.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) {
      return [];
    }
    const defaults = clause.name ? bind(clause.name, "callable") : [];
    const named = clause.namedBindings;
    if (!named) {
      return defaults;
    }

    if (ts.isNamespaceImport(named)) {
      return [...defaults, ...bind(named.name, "namespace")];
    }

    return [...defaults, ...named.elements.flatMap((specifier) =>
      specifier.isTypeOnly
        ? []
        : bind(specifier.name, assertionMember("namespace", specifier.propertyName?.text ?? specifier.name.text)))];
  });
};

const assertionCall = (expression: ts.Expression, kind: AssertionKind): ts.CallExpression | undefined => {
  const parent = expression.parent;
  if (ts.isCallExpression(parent) && parent.expression === expression) {
    return kind === "namespace" ? undefined : parent;
  }

  if (ts.isParenthesizedExpression(parent)) {
    return assertionCall(parent, kind);
  }

  if (ts.isPropertyAccessExpression(parent) && parent.expression === expression) {
    const member = assertionMember(kind, parent.name.text);
    return member && assertionCall(parent, member);
  }

  if (ts.isElementAccessExpression(parent) && parent.expression === expression) {
    const key = parent.argumentExpression;
    const name = ts.isStringLiteral(key) || ts.isNoSubstitutionTemplateLiteral(key) ? key.text : undefined;
    const member = assertionMember(kind, name);
    return member && assertionCall(parent, member);
  }

  return undefined;
};

const sourceAnchors = (source: ts.SourceFile, project: import("typescript/unstable/sync").Project): {
  readonly syntax: ReadonlySet<number>;
  readonly assertions: ReadonlySet<number>;
} => {
  const starts = source.getLineStarts();
  const syntaxLines = starts.flatMap((start, index) => {
    const end = starts[index + 1] ?? source.text.length;
    const firstContent = source.text.slice(start, end).search(/\S/);
    if (firstContent < 0) {
      return [];
    }

    const token = ts.getTokenAtPosition(source, start + firstContent);
    const tokenStart = token.getStart(source);
    return tokenStart >= start && tokenStart < end ? [index + 1] : [];
  });
  const assertions = importedAssertions(source, project).flatMap(({ kind, symbol }) =>
    project.checker.getReferencesToSymbolInFile(source.fileName, symbol).flatMap((reference) => {
      const identifier = reference.resolve(project);
      const call = identifier && ts.isIdentifier(identifier) ? assertionCall(identifier, kind) : undefined;
      return call ? [source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1] : [];
    }));

  return { syntax: new Set(syntaxLines), assertions: new Set(assertions) };
};

type SqlQuote = "'" | '"' | `$${string}$`;

type SqlContext =
  | { readonly kind: "code" | "line-comment" }
  | { readonly kind: "block-comment"; readonly depth: number }
  | { readonly kind: "quoted"; readonly end: SqlQuote; readonly escape: "none" | "backslash"; readonly skipNext?: boolean };

const sqlCode = { kind: "code" } as const;

const isDollarQuote = (token: string): token is `$${string}$` =>
  token.startsWith("$") && token.endsWith("$") && token.length > 1;

const isSqlIdentifierCharacter = (character: string | undefined): boolean =>
  character !== undefined && /[A-Za-z_0-9$\u0080-\u{10FFFF}]/u.test(character);

const scanSqlCode = (token: string, prefix: string): SqlContext => {
  const preceding = Array.from(prefix);
  const last = preceding.at(-1);
  switch (token) {
    case "--": return { kind: "line-comment" };
    case "/*": return { kind: "block-comment", depth: 1 };
    case '"': return { kind: "quoted", end: token, escape: "none" };
    case "'": return { kind: "quoted", end: token,
      escape: (last === "e" || last === "E") && !isSqlIdentifierCharacter(preceding.at(-2)) ? "backslash" : "none" };
    default: return isDollarQuote(token) && !isSqlIdentifierCharacter(last)
      ? { kind: "quoted", end: token, escape: "none" }
      : sqlCode;
  }
};

const scanSqlQuoted = (
  context: Extract<SqlContext, { kind: "quoted" }>,
  token: string,
  next: string | undefined,
): SqlContext => {
  if (context.skipNext) {
    return { ...context, skipNext: false };
  }
  if (token === context.end) {
    return token === next ? { ...context, skipNext: true } : sqlCode;
  }
  return context.escape === "backslash" && token === "\\" ? { ...context, skipNext: true } : context;
};

const scanSqlToken = (
  context: SqlContext,
  token: string,
  prefix: string,
  next: string | undefined,
): SqlContext => {
  switch (context.kind) {
    case "code": return scanSqlCode(token, prefix);
    case "line-comment": return token === "\n" ? sqlCode : context;
    case "quoted": return scanSqlQuoted(context, token, next);
    case "block-comment":
      if (token === "/*") {
        return { ...context, depth: context.depth + 1 };
      }
      if (token === "*/") {
        return context.depth === 1 ? sqlCode : { ...context, depth: context.depth - 1 };
      }
      return context;
  }
};

// The source anchor is lexical. The cited test supplies runtime evidence.
const isSqlCodeLine = (lines: readonly string[], target: number): boolean => {
  if (lines[target - 1]?.trim()) {
    const prefix = lines.slice(0, target).join("\n");
    // PostgreSQL admits high-bit characters in unquoted identifiers and dollar tags.
    const tokens = prefix.matchAll(/--|\/\*|\*\/|\$(?:[A-Za-z_\u0080-\u{10FFFF}][A-Za-z_0-9\u0080-\u{10FFFF}]*)?\$|[A-Za-z_0-9\u0080-\u{10FFFF}]+|[^\S\n]+|./gsu);
    const state = tokens.reduce<Readonly<{ context: SqlContext; codeFound: boolean; line: number }>>(
      ({ context, codeFound, line }, match) => {
        const [token] = match;
        const offset = match.index;
        return { context: scanSqlToken(context, token, prefix.slice(Math.max(0, offset - 3), offset), prefix[offset + token.length]),
          codeFound: codeFound || (line === target && context.kind === "code" && /^["'\p{L}\p{N}_]/u.test(token)),
          line: line + Number(token === "\n") };
      }, { context: sqlCode, codeFound: false, line: 1 });
    return state.codeFound;
  }
  return false;
};

const contractVectorLines = (db: DatabaseSync, text: string): readonly string[] => {
  const valid = db.prepare(`SELECT CASE WHEN json_valid(?) THEN NOT EXISTS (
    SELECT 1 FROM json_tree(?) WHERE key IS NOT NULL GROUP BY parent, key HAVING count(*) > 1
  ) ELSE 0 END AS valid`).get(text, text);
  return valid?.["valid"] === 1 ? text.split(/\r\n?|\n/) : [];
};

// Test anchors count only when a parsed Node assert call starts on the cited line.
const scopedAnchors = (
  db: DatabaseSync,
  root: string,
  captured: ReadonlyMap<string, string | null>,
): (reason: string) => readonly string[] => {
  const files = [...captured].flatMap(([file, text]) => /\.(?:tsx?|mts)$/.test(file) && text !== null ? [file] : []);
  const sql = new Map([...captured].flatMap(([file, text]) =>
    file.endsWith(".sql") && text !== null ? [[relative(root, file), text.split(/\r\n?|\n/)] as const] : []));
  const vectors = new Map([...captured].flatMap(([file, text]) =>
    file.startsWith(resolve(root, "tests/contracts") + "/") && file.endsWith(".json") && text !== null
      ? [[relative(root, file), contractVectorLines(db, text)] as const] : []));
  const api = new API({ cwd: root, fs: { readFile: (file) => captured.get(file) } });
  const sources = (() => {
    try {
      const snapshot = api.updateSnapshot({ openFiles: files });
      try {
        return new Map(files.flatMap((file) => {
          const project = snapshot.getDefaultProjectForFile(file);
          const source = project?.program.getSourceFile(file);
          return source && project?.program.getSyntacticDiagnostics(file).length === 0
            ? [[relative(root, file), sourceAnchors(source, project)] as const]
            : [];
        }));
      } finally {
        snapshot.dispose();
      }
    } finally {
      api.close();
    }
  })();

  return (reason) => [...reason.matchAll(/(?:^|\s)(\S+):([1-9]\d*)(?=\s|$)/g)].flatMap(([, path, line]) => {
    const file = path ?? "";
    const source = sources.get(file);
    const sqlLines = sql.get(file);
    const locations = /\.test\.(?:tsx?|mts)$/.test(file) ? source?.assertions : source?.syntax;
    const vectorLine = vectors.get(file)?.[Number(line) - 1];
    const anchored = sqlLines ? isSqlCodeLine(sqlLines, Number(line))
      : locations?.has(Number(line)) || (vectorLine !== undefined && /["0-9a-z-]/i.test(vectorLine));
    return anchored ? [resolve(root, file)] : [];
  });
};

export const openSessionJournal = (db: DatabaseSync, root: string, readOnly = false): SessionJournal => {
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  const rows = (sql: string, ...args: readonly SQLInputValue[]): readonly Row[] => db.prepare(sql).all(...args);
  const row = (sql: string, ...args: readonly SQLInputValue[]): Row | undefined => db.prepare(sql).get(...args);
  const write = (sql: string, ...args: readonly SQLInputValue[]): void => {
    db.prepare(sql).run(...args);
  };

  const transaction = (action: () => void): void => {
    db.exec("BEGIN IMMEDIATE");
    try {
      action();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  if (row("SELECT name FROM sqlite_schema WHERE name = 'session'")) {
    const version = (): number => Number(row("PRAGMA user_version")?.["user_version"]);
    if ([0, 1, 2, 3, 4].includes(version()) && !readOnly) {
      transaction(() => {
        if (version() === 0) {
          db.exec(sessionSchema.upgrade);
        }

        if (version() === 1) {
          db.exec(sessionSchema.addRuntimeBinding);
        }

        if (version() === 2) {
          db.exec(sessionSchema.addRouting);
        }

        if (version() === 3) {
          db.exec(sessionSchema.addRoutingExecution);
        }

        if (version() === 4) {
          db.exec(sessionSchema.revisionBoundDecisions);
        }
      });
    }

    if (version() !== 5 && !(readOnly && [2, 3, 4].includes(version()))) {
      throw new Error("This journal needs a supported schema. Open it for recording to upgrade before verification.");
    }
  }

  const getAgent = (id: string): Row => {
    const agent = row("SELECT * FROM agent WHERE id = ?", id);
    if (!agent) {
      throw new Error(`Unregistered agent: ${id}`);
    }

    return agent;
  };

  const closed = (id: string): Row | undefined => row(`SELECT r.sequence FROM retrospective r
    WHERE r.agent = ? AND r.sequence = (SELECT max(last.sequence) FROM retrospective last WHERE last.agent = r.agent)
    AND NOT EXISTS (SELECT 1 FROM resumption WHERE retrospective = r.sequence)`, id);

  const active = (id: string, role?: string): Row => {
    const agent = getAgent(id);
    if (closed(id) || (role && agent["role"] !== role)) {
      throw new Error(`Agent ${id} is closed or lacks the required role.`);
    }

    return agent;
  };

  const scope = (): readonly string[] => rows("SELECT path FROM scope ORDER BY path").map(({ path }) => String(path));
  const revision = (): string => scopeFingerprint(root, scope());
  const hasRouting = (): boolean => Number(row("PRAGMA user_version")?.["user_version"]) >= 3;
  const hasExecution = (): boolean => Number(row("PRAGMA user_version")?.["user_version"]) >= 4;
  const removals = (): readonly string[] => hasExecution() ? rows("SELECT path FROM routing_removal ORDER BY path").map(({ path }) => String(path)) : [];
  const primaryArguments = (agent: string, skill: string): readonly string[] =>
    rows("SELECT value FROM skill_argument WHERE agent = ? AND skill = ? ORDER BY position", agent, skill).map(({ value }) => String(value));

  const verifier = (agent: string, skill: string): string => {
    const planned = row("SELECT verifier FROM skill WHERE agent = ? AND name = ?", agent, skill);
    if (!planned) {
      throw new Error(`Register skill ${skill} for ${agent} before use.`);
    }

    return String(planned["verifier"]);
  };

  const decisionIssues = (agent: string): readonly string[] => {
    const written = row("SELECT subject FROM note WHERE agent = ? AND kind IN ('decision','no-decisions')", agent);
    return written ? [] : [`${agent}: record decisions or declare that no decision was taken.`];
  };

  // Mirrored path requirements are pinned at open. Older journals have no such pairs.
  const requireDesignEvidence = (agent: string, expectedRevision: string): void => {
    const obligations = rows(`SELECT i.skill, i.input FROM routing_requirement i
      JOIN routing_requirement r ON r.role = 'reviewer' AND r.skill = i.skill AND r.input = i.input
      WHERE i.role = 'implementer' AND i.verifier = 'journal' AND i.input != ''
      ORDER BY i.skill, i.input`);
    if (!obligations.length) {
      return;
    }

    const decisions = rows(`SELECT n.subject,n.reason FROM note n JOIN note usage
      ON usage.agent = n.agent AND usage.subject = n.subject AND usage.kind = 'used'
      WHERE n.agent = ? AND n.kind = 'decision' AND trim(n.detail) != trim(n.alternative)
      AND trim(n.alternative) != '' AND n.revision = ?`, agent, expectedRevision);
    const staleDecisions = rows(`SELECT DISTINCT n.subject FROM note n JOIN note usage
      ON usage.agent = n.agent AND usage.subject = n.subject AND usage.kind = 'used'
      WHERE n.agent = ? AND n.kind = 'decision' AND trim(n.detail) != trim(n.alternative)
      AND trim(n.alternative) != '' AND (n.revision IS NULL OR n.revision != ?)`, agent, expectedRevision)
      .map(({ subject }) => String(subject));
    const snapshot = readScopeSnapshot(root, scope());
    if (snapshot.revision !== expectedRevision) {
      throw new Error("Scoped files changed during decision evidence verification. Run the quality gate again.");
    }
    const anchors = scopedAnchors(db, root, snapshot.files);
    if (revision() !== expectedRevision) {
      throw new Error("Scoped files changed during decision evidence verification. Run the quality gate again.");
    }

    for (const [skill, inputs] of Object.entries(Object.groupBy(obligations, (item) => String(item["skill"])))) {
      const covered = new Set(decisions.filter((item) => item["subject"] === skill)
        .map((item) => anchors(String(item["reason"])))
        .filter((references) => references.some((file) => /\.test\.(?:tsx?|mts)$/.test(file)))
        .flat());
      const paths = inputs?.map((item) => String(item["input"])) ?? [];
      const missing = paths.filter((path) => !covered.has(path));
      if (missing.length && (skill === "trace-contract-flow" || missing.length === paths.length)) {
        const hasCurrentDecision = decisions.some((item) => item["subject"] === skill);
        if (!hasCurrentDecision && staleDecisions.includes(skill)) {
          throw new Error(`${agent}: decision evidence for ${skill} belongs to a previous scoped revision. Record fresh evidence for the current revision.`);
        }

        throw new Error(`${agent}: record use and decision ${skill} with a distinct alternative and scoped source and test path:line evidence for ${relative(root, missing[0] ?? root)}.`);
      }
    }
  };

  const reviewIssues = (agent: string): readonly string[] => {
    const participant = getAgent(agent);
    if (participant["role"] !== "reviewer") {
      return [`${agent}: review verification requires a reviewer.`];
    }

    return row("SELECT reviewer FROM verdict WHERE reviewer = ?", agent) ? [] : [`${agent}: review verdict missing.`];
  };

  const agentIssues = (agent: string): readonly string[] => {
    const participant = getAgent(agent);
    const pending = rows(`SELECT s.name FROM skill s WHERE s.agent = ? AND NOT EXISTS (
      SELECT 1 FROM note n WHERE n.agent = s.agent AND n.subject = s.name AND n.kind IN ('used','skipped')
    ) ORDER BY s.name`, agent);
    const unchecked = rows(`SELECT s.name FROM skill s WHERE s.agent = ? AND s.verifier != 'journal'
      AND EXISTS (SELECT 1 FROM note n WHERE n.agent = s.agent AND n.subject = s.name AND n.kind = 'used')
      AND NOT EXISTS (SELECT 1 FROM gate g WHERE g.agent = s.agent AND g.skill = s.name AND g.status = 0
        AND g.sequence = (SELECT max(last.sequence) FROM gate last WHERE last.agent = s.agent AND last.skill = s.name))
      ORDER BY s.name`, agent);
    const violations = rows(`SELECT v.subject FROM note v WHERE v.agent = ? AND v.kind = 'violation' AND NOT EXISTS (
      SELECT 1 FROM note r WHERE r.agent = v.agent AND r.subject = v.subject AND r.kind = 'recovered'
    ) ORDER BY v.sequence`, agent);
    const planned = row("SELECT name FROM skill WHERE agent = ?", agent);
    const mandatory = hasRouting() ? rows(`
      SELECT DISTINCT required.skill FROM routing_requirement required
      WHERE required.role = ? AND (required.input = '' OR required.verifier = 'journal') AND NOT EXISTS (
        SELECT 1 FROM skill s JOIN note n ON n.agent = s.agent AND n.subject = s.name AND n.kind = 'used'
        WHERE s.agent = ? AND s.name = required.skill AND s.verifier = required.verifier
      ) ORDER BY required.skill`, participant["role"] ?? null, agent) : [];
    return [
      ...(planned ? [] : [`${agent}: register the skills applicable to this participant.`]),
      ...mandatory.map(({ skill }) => `${agent}: use required skill ${String(skill)} from the saved routing plan.`),
      ...pending.map(({ name }) => `${agent}: missing disposition for skill ${String(name)}.`),
      ...unchecked.map(({ name }) => `${agent}: missing a successful verifier run for skill ${String(name)}.`),
      ...violations.map(({ subject }) => `${agent}: unresolved violation ${String(subject)}.`),
      ...decisionIssues(agent),
      ...(closed(agent) ? [] : [`${agent}: retrospective missing for the open participant.`]),
      ...(participant["role"] === "reviewer" ? reviewIssues(agent) : []),
    ];
  };

  const finalIssues = (): readonly string[] => {
    if (scope().length === 0) {
      return ["This notes-only journal has no implementation scope. Verify participant records instead."];
    }

    const current = revision();
    const gate = row("SELECT status, revision FROM gate WHERE name = 'quality' ORDER BY sequence DESC LIMIT 1");
    const review = row(`SELECT a.id, a.revision, v.result FROM agent a LEFT JOIN verdict v ON v.reviewer = a.id
      WHERE a.role = 'reviewer' ORDER BY a.round DESC LIMIT 1`);
    const findings = rows(`SELECT f.id FROM finding f LEFT JOIN response r ON r.finding = f.id
      LEFT JOIN confirmation c ON c.finding = f.id AND c.reviewer = ? WHERE r.finding IS NULL OR c.finding IS NULL ORDER BY f.id`,
      review?.["id"] ?? null);
    const staleSkills = rows(`SELECT s.agent, s.name FROM skill s JOIN agent a ON a.id = s.agent
      WHERE a.role != 'reviewer' AND s.verifier != 'journal'
      AND EXISTS (SELECT 1 FROM note n WHERE n.agent = s.agent AND n.subject = s.name AND n.kind = 'used')
      AND NOT EXISTS (SELECT 1 FROM gate g WHERE g.agent = s.agent AND g.skill = s.name AND g.status = 0 AND g.revision = ?
        AND g.sequence = (SELECT max(last.sequence) FROM gate last WHERE last.agent = s.agent AND last.skill = s.name))
      ORDER BY s.name`, current);
    const additionalInvocations = hasExecution() ? `
        OR EXISTS (
          SELECT 1 FROM skill_invocation q, json_each(q.arguments) arg
          WHERE q.agent = s.agent AND q.skill = s.name AND arg.value = required.input
            AND (required.input_position = -1 OR arg.key = required.input_position)
        )
    ` : "";
    const missingCoverage = hasRouting() ? rows(`
      SELECT required.skill,required.input FROM routing_requirement required
      WHERE required.input != '' AND required.verifier != 'journal' AND NOT EXISTS (
        SELECT 1 FROM skill s
        JOIN agent a ON a.id = s.agent AND a.role IN ('implementer','support')
        JOIN note n ON n.agent = s.agent AND n.subject = s.name AND n.kind = 'used'
        WHERE s.name = required.skill AND s.verifier = required.verifier
          AND (EXISTS (
            SELECT 1 FROM skill_argument arg
            WHERE arg.agent = s.agent AND arg.skill = s.name AND arg.value = required.input
              AND (required.input_position = -1 OR arg.position = required.input_position)
          ) ${additionalInvocations})
      ) ORDER BY required.skill,required.input`) : [];
    return [
      ...(gate?.["status"] === 0 && gate["revision"] === current ? [] : ["Current scoped files need a successful quality gate."]),
      ...(review?.["result"] === "APPROVED" && review["revision"] === current ? [] : ["Current scoped files need an independent APPROVED review."]),
      ...findings.map(({ id }) => `Finding ${String(id)} needs an implementer response and reviewer confirmation.`),
      ...staleSkills.map(({ agent, name }) => `${String(agent)}: rerun verifier for ${String(name)} on the current revision.`),
      ...missingCoverage.map(({ skill, input }) => `Missing routed skill ${String(skill)} for scoped input ${String(input)}.`),
      ...removals().filter((path) => lstatSync(path, { throwIfNoEntry: false }))
        .map((path) => `The approved removal still exists: ${path}.`),
    ];
  };

  return {
    initialize(id, implementer, task, files, notesOnly = false, routing) {
      if (!notesOnly) {
        scopeFingerprint(root, files);
      } else if (files.length > 0) {
        throw new Error("A notes-only session cannot declare a code scope.");
      }

      db.exec(sessionSchema.initial);
      transaction(() => {
        write("INSERT INTO session(id,task) VALUES (?,?)", id, task);
        write("INSERT INTO agent(id,role,assignment) VALUES (?,'implementer',?)", implementer, task);
        for (const file of files) {
          write("INSERT INTO scope(path) VALUES (?)", file);
        }

        if (routing) {
          write("INSERT INTO routing_run(schema_version,map_digest) VALUES (?,?)", routing.schemaVersion, routing.mapDigest);
          for (const operation of routing.operations) {
            write("INSERT INTO routing_operation(id) VALUES (?)", operation);
          }

          for (const requirement of routing.requirements) {
            write("INSERT INTO routing_requirement(role,skill,skill_file,verifier,input,input_position) VALUES (?,?,?,?,?,?)",
              requirement.role, requirement.skillId, requirement.skillFile, requirement.verifier, requirement.input, requirement.inputPosition);
          }

          for (const [skill, execution] of new Map(routing.requirements.map((requirement) =>
            [requirement.skillId, requirement.execution]))) {
            if (execution) {
              write("INSERT INTO routing_command(skill,script,fixed_arguments) VALUES (?,?,?)",
                skill, execution.script, JSON.stringify(execution.fixedArguments));
            }
          }

          for (const path of routing.removedPaths) {
            write("INSERT INTO routing_removal(path) VALUES (?)", path);
          }
        }
      });
    },
    register(parent, agent, role, assignment) {
      transaction(() => {
        const owner = active(parent);
        if (owner["role"] === "reviewer" && row("SELECT reviewer FROM verdict WHERE reviewer = ?", parent)) {
          throw new Error("A resumed reviewer can complete accounting only. Register new work from an active review round.");
        }

        if (role === "support") {
          write("INSERT INTO agent(id,parent,role,assignment) VALUES (?,?,'support',?)", agent, parent, assignment);
          return;
        }

        active(parent, "implementer");
        const current = revision();
        const gate = row("SELECT status, revision FROM gate WHERE name = 'quality' ORDER BY sequence DESC LIMIT 1");
        if (gate?.["status"] !== 0 || gate["revision"] !== current) {
          throw new Error("Run the quality gate on the exact current revision before registering a reviewer.");
        }

        requireDesignEvidence(parent, current);
        const last = row(`SELECT a.id, a.round, a.revision, v.result FROM agent a
          LEFT JOIN verdict v ON v.reviewer = a.id
          WHERE a.role = 'reviewer' ORDER BY a.round DESC LIMIT 1`);
        if (last && (!closed(String(last["id"])) || (last["revision"] === current && last["result"] === "APPROVED"))) {
          throw new Error("Close the previous reviewer first. The same approved revision needs no second review.");
        }

        const round = Number(last?.["round"] ?? 0) + 1;
        if (round > 4) {
          throw new Error("Four review rounds exhausted. Escalate the outstanding findings.");
        }

        write("INSERT INTO agent(id,parent,role,assignment,round,revision) VALUES (?,?,'reviewer',?,?,?)", agent, parent, assignment, round, current);
      });
    },
    plan(agent, skill, command, args = []) {
      transaction(() => {
        active(agent);
        const files = scope();
        const absolute = args.filter(isAbsolute);
        const directoryCheck = command === "verify:unit-layout";
        if (absolute.some((path) => path !== resolve(path) || !path.startsWith(`${root}/`) ||
            !files.some((file) => file === path || (directoryCheck && file.startsWith(`${path}/`)))) ||
          ((command.startsWith("verify:") || command === "lint" || isAbsolute(command)) && absolute.length === 0) ||
          ((command === "journal" || command === "typecheck" || command === "test:rules") && args.length > 0)) {
          throw new Error("Record the verifier inputs from the approved file scope before running the skill.");
        }

        const existing = row("SELECT verifier FROM skill WHERE agent = ? AND name = ?", agent, skill);
        if (existing) {
          if (!hasExecution() || !row("SELECT skill FROM routing_command WHERE skill = ?", skill) ||
            existing["verifier"] !== command || row("SELECT sequence FROM note WHERE agent = ? AND subject = ? AND kind = 'used'", agent, skill)) {
            throw new Error("Plan distinct verifier invocations for a routed skill before recording its use.");
          }

          const argumentList = JSON.stringify(args);
          if (JSON.stringify(primaryArguments(agent, skill)) === argumentList ||
            row("SELECT sequence FROM skill_invocation WHERE agent = ? AND skill = ? AND arguments = ?", agent, skill, argumentList)) {
            throw new Error("This verifier invocation is already planned.");
          }

          write("INSERT INTO skill_invocation(agent,skill,arguments) VALUES (?,?,?)", agent, skill, argumentList);
          return;
        }

        write("INSERT INTO skill(agent,name,verifier) VALUES (?,?,?)", agent, skill, command);
        for (const [position, value] of args.entries()) {
          write("INSERT INTO skill_argument(agent,skill,position,value) VALUES (?,?,?,?)", agent, skill, position, value);
        }
      });
    },
    bindRuntime(agent, platform, sessionId) {
      transaction(() => {
        active(agent);
        write("INSERT INTO runtime_binding(agent,platform,platform_session_id) VALUES (?,?,?)", agent, platform, sessionId);
      });
    },
    note(agent, kind, subject, detail, alternative, reason) {
      transaction(() => {
        if (kind === "violation" || kind === "recovered") {
          getAgent(agent);
        } else {
          active(agent);
        }

        if (kind === "used" || kind === "skipped") {
          verifier(agent, subject);
        }

        if (kind === "recovered") {
          const violation = row("SELECT alternative FROM note WHERE agent = ? AND kind = 'violation' AND subject = ?", agent, subject);
          if (!violation || (violation["alternative"] &&
            !row("SELECT sequence FROM note WHERE agent = ? AND kind = 'used' AND subject = ?", agent, violation["alternative"]))) {
            throw new Error("Recovery requires an open violation and execution of any skipped skill.");
          }
        }

        const currentRevision = kind === "decision" && scope().length > 0 ? revision() : null;
        write(`INSERT INTO note(agent,kind,subject,detail,alternative,reason,revision) VALUES (?,?,?,?,?,?,?)`,
          agent, kind, subject, detail, alternative ?? null, reason ?? null, currentRevision);
        if (kind === "skipped") {
          write("INSERT INTO note(agent,kind,subject,detail,alternative) VALUES (?,'violation',?,?,?)",
            agent, `skill:${subject}`, detail, subject);
        }
      });
    },
    startQualityCheck(agent, check) {
      transaction(() => {
        active(agent);
        verifier(agent, check);
        if (!row("SELECT sequence FROM note WHERE agent = ? AND subject = ? AND kind = 'used'", agent, check)) {
          write("INSERT INTO note(agent,kind,subject,detail) VALUES (?,'used',?,?)",
            agent, check, "Started the registered quality check.");
        }
      });
    },
    check(agent, name, checked, status, evidence, skill) {
      transaction(() => {
        active(agent, skill ? undefined : "implementer");
        if (skill) {
          verifier(agent, skill);
        }

        if (checked !== revision()) {
          throw new Error("Scoped files changed during the check. Run it again.");
        }

        write("INSERT INTO gate(agent,name,skill,revision,status,evidence) VALUES (?,?,?,?,?,?)",
          agent, name, skill ?? null, checked, status, evidence);
      });
    },
    finding(agent, id, severity, location, mistake, effect) {
      transaction(() => {
        active(agent, "reviewer");
        if (row("SELECT reviewer FROM verdict WHERE reviewer = ?", agent)) {
          throw new Error("Record findings before the review verdict.");
        }

        write("INSERT INTO finding(id,reviewer,severity,location,mistake,effect) VALUES (?,?,?,?,?,?)",
          id, agent, severity, location, mistake, effect);
      });
    },
    response(agent, id, cause, change, prevention) {
      transaction(() => {
        active(agent, "implementer");
        write("INSERT INTO response(finding,agent,cause,change,prevention) VALUES (?,?,?,?,?)", id, agent, cause, change, prevention);
      });
    },
    confirm(agent, id, evidence) {
      transaction(() => {
        const reviewer = active(agent, "reviewer");
        const finding = row(`SELECT a.round FROM finding f JOIN agent a ON a.id = f.reviewer
          JOIN response r ON r.finding = f.id WHERE f.id = ?`, id);
        if (!finding || Number(finding["round"]) >= Number(reviewer["round"]) ||
          row("SELECT reviewer FROM verdict WHERE reviewer = ?", agent)) {
          throw new Error("A later reviewer must confirm an implementer response before giving a verdict.");
        }

        write("INSERT INTO confirmation(finding,reviewer,evidence) VALUES (?,?,?)", id, agent, evidence);
      });
    },
    verdict(agent, result, evidence) {
      transaction(() => {
        const reviewer = active(agent, "reviewer");
        if (row("SELECT reviewer FROM verdict WHERE reviewer = ?", agent)) {
          throw new Error("A recorded review verdict is final. Register a new round to reassess the work.");
        }

        const reviewedRevision = String(reviewer["revision"]);
        if (result !== "ABORTED" && reviewedRevision !== revision()) {
          throw new Error("The reviewed files changed. Record an ABORTED verdict and start a fresh review.");
        }

        const openFindings = row(`SELECT f.id FROM finding f WHERE NOT EXISTS (
          SELECT 1 FROM confirmation c WHERE c.finding = f.id AND c.reviewer = ?
        )`, agent);
        if ((result === "APPROVED" && openFindings) || (result === "NEEDS_CHANGES" && !openFindings)) {
          throw new Error("A rejected review needs an open finding. Approval requires all findings to be confirmed.");
        }

        if (result === "APPROVED") {
          requireDesignEvidence(agent, reviewedRevision);
        }

        write("INSERT INTO verdict(reviewer,result,evidence) VALUES (?,?,?)", agent, result, evidence);
      });
    },
    retrospective(agent, worked, problems, improvement) {
      transaction(() => {
        active(agent);
        write("INSERT INTO retrospective(agent,worked,problems,improvement) VALUES (?,?,?,?)", agent, worked, problems, improvement);
      });
    },
    resume(agent, reason) {
      transaction(() => {
        const participant = getAgent(agent);
        const end = closed(agent);
        if (!end || (participant["role"] === "reviewer" && !row("SELECT reviewer FROM verdict WHERE reviewer = ?", agent))) {
          throw new Error("Only a closed participant can resume. A reviewer needs a recorded verdict before resuming accounting.");
        }

        write("INSERT INTO resumption(retrospective,reason) VALUES (?,?)", end["sequence"] ?? null, reason);
      });
    },
    scope,
    revision,
    routing(agent) {
      const owner = getAgent(agent);
      const record = hasRouting() ? row("SELECT schema_version,map_digest FROM routing_run") : undefined;
      if (!record) {
        return null;
      }

      return {
        schemaVersion: Number(record["schema_version"]),
        mapDigest: String(record["map_digest"]),
        operations: rows("SELECT id FROM routing_operation ORDER BY id").map(({ id }) => String(id)),
        removedPaths: removals(),
        requirements: rows(`SELECT skill AS skillId,skill_file AS skillFile,verifier,input,input_position AS inputPosition
          FROM routing_requirement WHERE role = ? OR (? = 'support' AND input != '') ORDER BY skill,input`,
        owner["role"] ?? null, owner["role"] ?? null),
      };
    },
    checkCommand(agent, skill) {
      const participant = active(agent, skill ? undefined : "implementer");
      if (!skill) {
        return { name: "quality", args: [] };
      }

      if (!row("SELECT sequence FROM note WHERE agent = ? AND subject = ? AND kind = 'used'", agent, skill)) {
        throw new Error("Record what the skill produced before checking it.");
      }

      if (participant["role"] === "reviewer" && participant["revision"] !== revision()) {
        throw new Error("The review revision is stale. Record missing evidence explicitly and use a new round for code checks.");
      }

      const name = verifier(agent, skill);
      const args = primaryArguments(agent, skill);
      const pinned = hasExecution() ? row("SELECT script,fixed_arguments FROM routing_command WHERE skill = ?", skill) : undefined;
      if (!pinned) {
        return { name, args };
      }

      const readArguments = (json: SQLOutputValue | undefined): readonly string[] =>
        rows("SELECT value FROM json_each(?) ORDER BY key", json ?? null).map(({ value }) => String(value));
      const additional = rows("SELECT arguments FROM skill_invocation WHERE agent = ? AND skill = ? ORDER BY sequence", agent, skill)
        .map(({ arguments: invocation }) => readArguments(invocation));
      return {
        name, args,
        execution: { script: String(pinned["script"]), fixedArguments: readArguments(pinned["fixed_arguments"]), invocations: [args, ...additional] },
      };
    },
    issues(mode, agent) {
      if (agent) {
        getAgent(agent);
      }

      const agents = agent ? [agent] : rows("SELECT id FROM agent ORDER BY id").map(({ id }) => String(id));
      if (mode === "verify-decisions") {
        return agents.flatMap(decisionIssues);
      }

      if (mode === "verify-retrospective") {
        return agents.flatMap((id) => closed(id) ? [] : [`${id}: retrospective missing for the open participant.`]);
      }

      if (mode === "verify-review" && agent) {
        return reviewIssues(agent);
      }

      const accountable = agents.flatMap(agentIssues);
      return mode === "verify-loop" ? [...accountable, ...finalIssues()] : accountable;
    },
  };
};
