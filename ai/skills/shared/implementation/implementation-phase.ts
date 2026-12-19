import { createHash } from "node:crypto";
import { linkSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLOutputValue } from "node:sqlite";
import { scopeFingerprint } from "#implementation-fingerprint";
import { openSessionJournal } from "#implementation-journal";
import { captureSessionOutput } from "#implementation-output";
import { readPhasePlan } from "#phase-plan";
import type { Bullet, PhasePlan } from "#phase-plan";
import { verifyFeaturePlan, plannedJournalIssues, verifyPlannedUnitCases } from "#feature-plan-check";

type Row = Record<string, SQLOutputValue>;

interface JournalEvidence {
  readonly reviewer: string;
  readonly revision: string;
  readonly participants: readonly Participant[];
  readonly report: string;
}

interface Participant {
  readonly actor: string;
  readonly runtime: string | null;
}

const identifier = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const digest = (content: string | Uint8Array): string => createHash("sha256").update(content).digest("hex");

const text = (value: SQLOutputValue | undefined, label: string): string => {
  if (typeof value !== "string" || !value.trim() || value.includes("\0")) {
    throw new Error(`Expected nonempty text for ${label}.`);
  }

  return value;
};

const id = (value: SQLOutputValue | undefined, label: string): string => {
  const parsed = text(value, label);
  if (!identifier.test(parsed)) {
    throw new Error(`Use a kebab-case ID for ${label}.`);
  }

  return parsed;
};

const canonicalFile = (file: string): boolean =>
  lstatSync(file, { throwIfNoEntry: false })?.isFile() === true && realpathSync(file) === file;

const closedJournal = (
  root: string, session: string, paths: readonly string[], notBefore: string, assignment: string | null,
  bullet?: Bullet, documentationTask?: string,
): JournalEvidence => {
  const directory = join(root, "sessions", session);
  const journalFile = join(directory, "journal.sqlite");
  const reportFile = join(directory, "report.json");
  if (!canonicalFile(journalFile) || !canonicalFile(reportFile)) {
    throw new Error(`Session ${session} needs a canonical journal and structured report.`);
  }

  const db = new DatabaseSync(journalFile, { readOnly: true });
  try {
    db.exec("BEGIN");
    const journal = openSessionJournal(db, root, true);
    const entry = db.prepare("SELECT id,started,task FROM session").get();
    if (entry?.["id"] !== session || text(entry["started"], "journal start") < notBefore ||
      JSON.stringify([...journal.scope()].sort()) !== JSON.stringify(paths)) {
      throw new Error(`Session ${session} must start after the previous gate and cover the exact approved paths.`);
    }
    if (bullet && entry["task"] !== bullet.journalTask) {
      throw new Error(`Session ${session} must use the planned task and acceptance criteria.`);
    }
    if (documentationTask !== undefined && entry["task"] !== documentationTask) {
      throw new Error(`Session ${session} must use the planned documentation task.`);
    }

    if (bullet) {
      const owner = db.prepare("SELECT id FROM agent WHERE role = 'implementer'").get();
      const routing = journal.routing(id(owner?.["id"], "bullet implementer"));
      if (JSON.stringify(routing?.operations) !== JSON.stringify(bullet.operations)) {
        throw new Error(`Session ${session} must use the exact planned routing operations.`);
      }

      const planIssues = plannedJournalIssues(db, bullet, routing?.removedPaths ?? []);
      if (planIssues.length > 0) {
        throw new Error(planIssues.join("\n"));
      }
      verifyPlannedUnitCases(root, bullet);
    }

    const revision = journal.revision();
    const issues = journal.issues("verify-loop");
    if (issues.length > 0) {
      throw new Error(`Session ${session} is incomplete. ${issues.join(" ")}`);
    }

    const output = captureSessionOutput(db, revision, issues);
    if (output !== readFileSync(reportFile, "utf8") || revision !== journal.revision()) {
      throw new Error(`Session ${session} needs a current structured report for this revision.`);
    }

    const approval = db.prepare(`SELECT a.id,a.assignment FROM agent a JOIN verdict v ON v.reviewer = a.id
      WHERE a.role = 'reviewer' AND a.revision = ? AND v.result = 'APPROVED'
      ORDER BY a.round DESC LIMIT 1`).get(revision);
    const reviewer = id(approval?.["id"], "approving reviewer");
    if (assignment !== null && approval?.["assignment"] !== assignment) {
      throw new Error(`Session ${session} needs a reviewer registered for ${assignment}.`);
    }

    const participants = db.prepare(`SELECT a.id,b.platform,b.platform_session_id FROM agent a
      LEFT JOIN runtime_binding b ON b.agent = a.id ORDER BY a.id`).all().map((entry): Participant => ({
      actor: id(entry["id"], "participant ID"),
      runtime: entry["platform"] ? JSON.stringify([entry["platform"], entry["platform_session_id"]]) : null,
    }));
    return { reviewer, revision, participants, report: output };
  } finally {
    db.close();
  }
};

const coordinatorIssues = (directory: string, phaseId: string, root: string, after?: string): readonly string[] => {
  const journalFile = join(directory, "journal.sqlite");
  if (!canonicalFile(journalFile)) {
    return [`Open a notes-only coordinator journal with ID ${phaseId}.`];
  }

  const db = new DatabaseSync(journalFile, { readOnly: true });
  try {
    db.exec("BEGIN");
    const journal = openSessionJournal(db, root, true);
    if (journal.scope().length !== 0 || db.prepare("SELECT id FROM session").get()?.["id"] !== phaseId) {
      return [`Use a notes-only coordinator journal with ID ${phaseId}.`];
    }
    if (after === undefined) {
      return [];
    }

    const issues = journal.issues("verify-agents");
    const latest = db.prepare(`SELECT r.ended FROM retrospective r JOIN agent a ON a.id = r.agent
      WHERE a.role = 'implementer' ORDER BY r.sequence DESC LIMIT 1`).get();
    const report = join(directory, "report.json");
    return [
      ...issues,
      ...(typeof latest?.["ended"] === "string" && latest["ended"] >= after
        ? [] : ["Close the coordinator retrospective after the last phase gate."]),
      ...(canonicalFile(report) && captureSessionOutput(db, null, issues) === readFileSync(report, "utf8")
        ? [] : ["Export the current structured report for the phase coordinator."]),
    ];
  } finally {
    db.close();
  }
};

const createLedger = (directory: string, location: string, plan: PhasePlan, root: string): void => {
  const paths = [...plan.scope, ...plan.documentation];
  const before = scopeFingerprint(root, paths);
  const baseline = paths.map((path) => ({ path, revision: scopeFingerprint(root, [path]) }));
  const temporary = mkdtempSync(join(directory, ".phase-"));
  try {
    const draft = join(temporary, "phase.sqlite");
    const db = new DatabaseSync(draft);
    try {
      db.exec(`BEGIN;
        CREATE TABLE phase (digest TEXT NOT NULL, started TEXT NOT NULL) STRICT;
        CREATE TABLE baseline (path TEXT PRIMARY KEY, revision TEXT NOT NULL) STRICT;
        CREATE TABLE receipt (
          ordinal INTEGER PRIMARY KEY,
          gate TEXT NOT NULL CHECK(gate IN ('bullet','architecture','final','documentation')),
          session TEXT NOT NULL UNIQUE,
          reviewer TEXT NOT NULL,
          revision TEXT NOT NULL,
          report TEXT NOT NULL,
          report_digest TEXT NOT NULL,
          recorded TEXT NOT NULL
        ) STRICT;
        CREATE TABLE participant (
          receipt INTEGER NOT NULL REFERENCES receipt(ordinal),
          actor TEXT NOT NULL,
          runtime TEXT,
          PRIMARY KEY(receipt, actor)
        ) STRICT;`);
      db.prepare("INSERT INTO phase VALUES (?, ?)").run(plan.digest, new Date().toISOString());
      const insert = db.prepare("INSERT INTO baseline VALUES (?, ?)");
      for (const { path, revision } of baseline) {
        insert.run(path, revision);
      }

      db.exec("COMMIT");
    } finally {
      db.close();
    }

    if (before !== scopeFingerprint(root, paths)) {
      throw new Error("Planned files changed during phase opening. Retry on a stable worktree.");
    }

    linkSync(draft, location);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
};

const run = (): void => {
  const [action, file, requestedSession, ...extra] = process.argv.slice(2);
  const readOnly = action === "verify" || action === "status" || action === "evidence";
  const accepting = action === "accept-bullet" || action === "accept-architecture" || action === "accept-final" ||
    action === "accept-documentation";
  const usesSession = accepting || action === "evidence";
  if (!file || extra.length > 0 || (usesSession ? !requestedSession : requestedSession !== undefined) ||
    (!accepting && !readOnly && action !== "open" && action !== "verify-plan")) {
    throw new Error("Usage: phase:log -- <open|status|verify|verify-plan|evidence|accept-bullet|accept-architecture|accept-final|accept-documentation> <absolute-plan> [session-id]");
  }

  const root = realpathSync(process.cwd());
  const plan = readPhasePlan(root, file);
  if (action === "verify-plan") {
    verifyFeaturePlan(root, plan);
    process.stdout.write("Feature plan passed verification.\n");
    return;
  }
  const directory = join(root, "sessions", plan.phaseId);
  const location = join(directory, "phase.sqlite");
  if (action === "open") {
    if (plan.schemaVersion === 2) {
      verifyFeaturePlan(root, plan);
    }
    const issues = coordinatorIssues(directory, plan.phaseId, root);
    if (issues.length > 0) {
      throw new Error(issues.join("\n"));
    }

    if (realpathSync(directory) !== directory || lstatSync(location, { throwIfNoEntry: false })) {
      throw new Error("A phase ledger already exists or its directory contains a symbolic link.");
    }
    createLedger(directory, location, plan, root);
    return;
  }
  if (!canonicalFile(location)) {
    throw new Error("Open the phase before using any other phase command.");
  }

  const db = new DatabaseSync(location, { readOnly });
  try {
    db.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    db.exec(readOnly ? "BEGIN" : "BEGIN IMMEDIATE");
    const phase = db.prepare("SELECT digest,started FROM phase").get();
    if (phase?.["digest"] !== plan.digest) {
      throw new Error("The approved phase plan changed. Restore it or open a new phase ID.");
    }

    const receiptReport = (receipt: Row): string => {
      const report = text(receipt["report"], "archived structured report");
      if (digest(report) !== receipt["report_digest"]) {
        throw new Error(`The archived report for ${String(receipt["session"])} does not match its receipt.`);
      }

      return report;
    };
    if (action === "evidence") {
      const receipt = db.prepare("SELECT session,report,report_digest FROM receipt WHERE session = ?")
        .get(id(requestedSession, "evidence session ID"));
      if (!receipt) {
        throw new Error("No accepted phase receipt matches this session.");
      }

      process.stdout.write(receiptReport(receipt));
      return;
    }

    for (const receipt of db.prepare("SELECT session,report,report_digest FROM receipt").iterate()) {
      receiptReport(receipt);
    }
    const receipts = db.prepare("SELECT ordinal,gate,session,reviewer,revision,report_digest,recorded FROM receipt ORDER BY ordinal").all();
    const bullets = receipts.filter((entry) => entry["gate"] === "bullet");
    const next = plan.bullets[bullets.length];
    const current = scopeFingerprint(root, plan.scope);
    const reviewFiles = [...plan.scope.filter(canonicalFile), file];
    const reviewScope = [...reviewFiles].sort();
    const architecture = receipts.findLast((entry) => entry["gate"] === "architecture");
    const final = receipts.findLast((entry) => entry["gate"] === "final" && Number(entry["ordinal"]) > Number(architecture?.["ordinal"]));
    const documentation = receipts.findLast((entry) => entry["gate"] === "documentation" && Number(entry["ordinal"]) > Number(final?.["ordinal"]));
    const architectureReady = architecture?.["revision"] === current;
    const finalReady = architectureReady && final?.["revision"] === current;
    const docsReady = plan.documentation.length === 0 || (plan.documentation.every(canonicalFile) &&
      documentation?.["revision"] === scopeFingerprint(root, plan.documentation));
    const lastGate = plan.documentation.length === 0 ? final : documentation;
    const closure = finalReady && docsReady
      ? coordinatorIssues(directory, plan.phaseId, root, text(lastGate?.["recorded"], "phase completion time")) : [];
    const blockers = [
      ...(next ? [`Accept bullet ${next.sessionId}.`] : []),
      ...(!architectureReady ? ["Require architecture approval on the current complete phase scope."] : []),
      ...(!finalReady ? ["Require final code approval on the architectural revision."] : []),
      ...(!docsReady ? ["Require documentation approval after final code review."] : []),
      ...closure,
    ];

    if (readOnly) {
      if (action === "verify" && blockers.length > 0) {
        throw new Error(blockers.join("\n"));
      }

      process.stdout.write(`${JSON.stringify({ schemaVersion: 1, phaseId: plan.phaseId, revision: current,
        status: blockers.length ? "open" : "approved", nextBullet: next ?? null, phaseScope: plan.scope,
        architecture: plan.architecture,
        reviewScope, documentation: { scope: plan.documentation, journalTask: plan.documentationTask }, blockers, receipts }, null, 2)}\n`);
      return;
    }

    const session = id(requestedSession, "acceptance session ID");
    const phasePaths = [...plan.scope, ...plan.documentation];
    const mutablePhasePaths = plan.schemaVersion === 1 ? plan.scope : plan.bullets.flatMap((item) =>
      item.detail?.files.filter(({ action }) => action !== "reference").map(({ path }) => path) ?? []);
    const accept = (gate: string, scope: readonly string[], after: SQLOutputValue | undefined, bullet?: Bullet): void => {
      const assignment = gate === "architecture" || gate === "final" ? `phase-${gate}:${plan.phaseId}` : null;
      const mutableBulletPaths = scope.filter((path) =>
        !bullet?.detail?.files.some((change) => change.path === path && change.action === "reference"));
      const allowed = assignment === null ? mutableBulletPaths : [...new Set(mutablePhasePaths)];
      const before = scopeFingerprint(root, phasePaths);
      const previous = db.prepare("SELECT path,revision FROM baseline ORDER BY path").all();
      const drift = previous.filter((entry) => {
        const path = text(entry["path"], "baseline path");
        return !allowed.includes(path) && entry["revision"] !== scopeFingerprint(root, [path]);
      });
      if (drift.length > 0) {
        throw new Error(`Files outside the current gate's scope changed: ${drift.map((entry) => String(entry["path"])).join(", ")}.`);
      }

      const evidence = closedJournal(root, session, scope, text(after, "previous gate time"), assignment, bullet,
        gate === "documentation" ? plan.documentationTask : undefined);
      const reviewer = evidence.participants.find(({ actor }) => actor === evidence.reviewer);
      const priorParticipants = assignment === null ? [] : db.prepare(`SELECT p.actor,p.runtime FROM participant p
        JOIN receipt r ON p.receipt = r.ordinal WHERE r.gate = 'bullet' OR (? = 'final' AND r.gate = 'architecture')`).all(gate);
      if (priorParticipants.some((prior) => prior["actor"] === evidence.reviewer ||
        (reviewer?.runtime && prior["runtime"] === reviewer.runtime))) {
        throw new Error("Delegate the phase review to a fresh independent reviewer.");
      }

      const revisedBaselines = allowed.map((path) => ({ path, revision: scopeFingerprint(root, [path]) }));
      if (bullet?.detail && revisedBaselines.some(({ path, revision }) =>
        previous.some((entry) => entry["path"] === path && entry["revision"] === revision))) {
        throw new Error("Every file in a detailed bullet must reach its planned change.");
      }

      if (before !== scopeFingerprint(root, phasePaths) || current !== scopeFingerprint(root, plan.scope) ||
        evidence.revision !== scopeFingerprint(root, scope)) {
        throw new Error("Scoped files changed during phase acceptance.");
      }

      const receipt = db.prepare("INSERT INTO receipt(gate,session,reviewer,revision,report,report_digest,recorded) VALUES(?,?,?,?,?,?,?)")
        .run(gate, session, evidence.reviewer, assignment === null ? evidence.revision : current,
          evidence.report, digest(evidence.report), new Date().toISOString()).lastInsertRowid;
      const participant = db.prepare("INSERT INTO participant VALUES (?, ?, ?)");
      for (const { actor, runtime } of evidence.participants) {
        participant.run(receipt, actor, runtime);
      }
      const update = db.prepare("UPDATE baseline SET revision = ? WHERE path = ?");
      for (const { path, revision } of revisedBaselines) {
        update.run(revision, path);
      }
    };

    if (action === "accept-bullet" && next?.sessionId === session) {
      accept("bullet", next.scope, bullets.at(-1)?.["recorded"] ?? phase["started"], next);
    } else if (action === "accept-architecture" && !next && !architectureReady) {
      accept("architecture", reviewScope, bullets.at(-1)?.["recorded"]);
    } else if (action === "accept-final" && !next && architectureReady && !finalReady) {
      accept("final", reviewScope, architecture?.["recorded"]);
    } else if (action === "accept-documentation" && !next && finalReady && !docsReady && plan.documentation.every(canonicalFile)) {
      accept("documentation", plan.documentation, final?.["recorded"]);
    } else {
      throw new Error(blockers[0] ?? "The current phase revision is already approved.");
    }

    db.exec("COMMIT");
  } finally {
    db.close();
  }
};

try {
  run();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "Phase verification failed."}\n`);
  process.exit(1);
}
