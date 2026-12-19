import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";

type Row = Record<string, SQLOutputValue>;

export const captureSessionOutput = (
  db: DatabaseSync,
  currentRevision: string | null,
  blockers: readonly string[],
): string => {
  const rows = (sql: string, ...args: readonly SQLInputValue[]): readonly Row[] => db.prepare(sql).all(...args);
  const row = (sql: string, ...args: readonly SQLInputValue[]): Row | undefined => db.prepare(sql).get(...args);
  const text = (value: SQLOutputValue | undefined): string => {
    if (typeof value !== "string") {
      throw new Error("The structured session snapshot contains invalid text.");
    }

    return value;
  };

  const optionalText = (value: SQLOutputValue | undefined): string | null => value === null ? null : text(value);
  const integer = (value: SQLOutputValue | undefined): number => {
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      throw new Error("The structured session snapshot contains an invalid integer.");
    }

    return value;
  };

  const elapsed = (start: string, end: string | null): number | null => {
    if (end === null) {
      return null;
    }

    const duration = Date.parse(end) - Date.parse(start);
    if (!Number.isSafeInteger(duration)) {
      throw new Error("The session journal contains an invalid UTC timestamp.");
    }

    return Math.max(0, duration);
  };

  const session = row("SELECT id, task, started FROM session");
  if (!session) {
    throw new Error("The journal has no registered session.");
  }

  const sessionId = text(session["id"]);
  const startedAt = text(session["started"]);
  const agents = rows("SELECT id,parent,role,assignment,started FROM agent ORDER BY started,id").map((agent) => {
    const agentId = text(agent["id"]);
    const joined = text(agent["started"]);
    const runtime = row("SELECT platform,platform_session_id,bound FROM runtime_binding WHERE agent = ?", agentId);
    const notes = rows("SELECT kind,subject,detail,alternative,reason,recorded FROM note WHERE agent = ? ORDER BY sequence", agentId);
    const hadNote = (kind: string, subject: SQLOutputValue | undefined): Row | undefined =>
      notes.find((note) => note["kind"] === kind && note["subject"] === subject);
    const plannedSkills = rows("SELECT name,verifier FROM skill WHERE agent = ? ORDER BY name", agentId).map((skill) => {
      const skillId = text(skill["name"]);
      return {
        skillId,
        verifier: text(skill["verifier"]),
        inputs: rows("SELECT value FROM skill_argument WHERE agent = ? AND skill = ? ORDER BY position", agentId, skillId)
          .map(({ value }) => text(value)),
      };
    });
    const retrospectives = rows(`SELECT r.worked,r.problems,r.improvement,r.ended,s.reason,s.resumed
      FROM retrospective r LEFT JOIN resumption s ON s.retrospective = r.sequence WHERE r.agent = ? ORDER BY r.sequence`, agentId)
      .map((retro) => ({
        endedAt: text(retro["ended"]),
        whatWorked: text(retro["worked"]),
        problemsOrOmissions: text(retro["problems"]),
        nextImprovement: text(retro["improvement"]),
        resumedAt: optionalText(retro["resumed"]),
        resumeReason: optionalText(retro["reason"]),
      }));
    const lastRetrospective = retrospectives.at(-1);
    const endedAt = lastRetrospective?.resumedAt === null ? lastRetrospective.endedAt : null;

    return {
      agentId,
      parentAgentId: optionalText(agent["parent"]),
      role: text(agent["role"]),
      assignment: text(agent["assignment"]),
      startedAt: joined,
      endedAt,
      elapsedMs: elapsed(joined, endedAt),
      runtime: runtime ? {
        platform: text(runtime["platform"]),
        platformSessionId: text(runtime["platform_session_id"]),
        boundAt: text(runtime["bound"]),
      } : null,
      plannedSkills,
      usedSkills: notes.filter((note) => note["kind"] === "used").map((note) => ({
        skillId: text(note["subject"]),
        evidence: text(note["detail"]),
        recordedAt: text(note["recorded"]),
      })),
      omittedSkills: notes.filter((note) => note["kind"] === "skipped").map((note) => ({
        skillId: text(note["subject"]),
        reasonAndImpact: text(note["detail"]),
        recordedAt: text(note["recorded"]),
        violationId: `skill:${text(note["subject"])}`,
      })),
      pendingSkillIds: plannedSkills.filter(({ skillId }) => !hadNote("used", skillId) && !hadNote("skipped", skillId))
        .map(({ skillId }) => skillId),
      decisions: notes.filter((note) => note["kind"] === "decision").map((note) => ({
        decisionId: text(note["subject"]),
        chosenApproach: text(note["detail"]),
        rejectedAlternatives: text(note["alternative"]),
        rationale: text(note["reason"]),
        recordedAt: text(note["recorded"]),
      })),
      noDecisionDeclarations: notes.filter((note) => note["kind"] === "no-decisions").map((note) => ({
        reason: text(note["detail"]), recordedAt: text(note["recorded"]),
      })),
      violations: notes.filter((note) => note["kind"] === "violation").map((note) => {
        const recovery = hadNote("recovered", note["subject"]);
        return {
          violationId: text(note["subject"]),
          description: text(note["detail"]),
          recordedAt: text(note["recorded"]),
          recovery: recovery ? { evidence: text(recovery["detail"]), recordedAt: text(recovery["recorded"]) } : null,
        };
      }),
      checks: rows("SELECT sequence,name,skill,revision,status,evidence,recorded FROM gate WHERE agent = ? ORDER BY sequence", agentId)
        .map((check) => ({
          checkId: integer(check["sequence"]),
          command: text(check["name"]),
          skillId: optionalText(check["skill"]),
          revision: text(check["revision"]),
          exitCode: integer(check["status"]),
          evidence: text(check["evidence"]),
          recordedAt: text(check["recorded"]),
        })),
      retrospectives,
    };
  });

  const endedAt = agents.length > 0 && agents.every((agent) => agent.endedAt !== null)
    ? agents.reduce((latest, agent) => agent.endedAt && agent.endedAt > latest ? agent.endedAt : latest, startedAt)
    : null;
  const reviews = rows(`SELECT a.id,a.round,a.revision,v.result,v.evidence FROM agent a LEFT JOIN verdict v ON v.reviewer = a.id
    WHERE a.role = 'reviewer' ORDER BY a.round`).map((review) => ({
    round: integer(review["round"]),
    reviewerAgentId: text(review["id"]),
    revision: text(review["revision"]),
    verdict: optionalText(review["result"]),
    evidence: optionalText(review["evidence"]),
  }));
  const findings = rows(`SELECT f.id,f.reviewer,f.severity,f.location,f.mistake,f.effect,r.agent,r.cause,r.change,r.prevention
    FROM finding f LEFT JOIN response r ON r.finding = f.id JOIN agent a ON a.id = f.reviewer ORDER BY a.round,f.id`)
    .map((finding) => ({
      findingId: text(finding["id"]),
      reviewerAgentId: text(finding["reviewer"]),
      severity: text(finding["severity"]),
      location: text(finding["location"]),
      mistake: text(finding["mistake"]),
      impact: text(finding["effect"]),
      response: finding["agent"] === null ? null : {
        agentId: text(finding["agent"]), rootCause: text(finding["cause"]),
        correction: text(finding["change"]), prevention: text(finding["prevention"]),
      },
      confirmations: rows(`SELECT c.reviewer,c.evidence FROM confirmation c JOIN agent a ON a.id = c.reviewer
        WHERE c.finding = ? ORDER BY a.round`, text(finding["id"]))
        .map((confirmation) => ({ reviewerAgentId: text(confirmation["reviewer"]), evidence: text(confirmation["evidence"]) })),
    }));
  const checks = agents.flatMap((agent) => agent.checks);
  const omissions = agents.flatMap((agent) => agent.omittedSkills);
  const violations = agents.flatMap((agent) => agent.violations);
  const status = (): "open" | "blocked" | "complete" => {
    if (endedAt === null) {
      return "open";
    }

    return blockers.length > 0 ? "blocked" : "complete";
  };
  const report = {
    schemaVersion: 1,
    sessionId,
    task: text(session["task"]),
    kind: currentRevision === null ? "notes" : "implementation",
    status: status(),
    startedAt,
    endedAt,
    elapsedMs: elapsed(startedAt, endedAt),
    scope: { paths: rows("SELECT path FROM scope ORDER BY path").map(({ path }) => text(path)), currentRevision },
    summary: {
      agents: agents.length,
      subagents: agents.filter((agent) => agent.parentAgentId !== null).length,
      reviewRounds: reviews.length,
      findings: findings.length,
      skillUses: agents.flatMap((agent) => agent.usedSkills).length,
      skillOmissions: omissions.length,
      violations: violations.length,
      recoveredViolations: violations.filter((violation) => violation.recovery !== null).length,
      checks: checks.length,
      failedChecks: checks.filter((check) => check.exitCode !== 0).length,
    },
    agents,
    reviews,
    findings,
    blockers,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
};
