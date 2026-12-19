import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const root = process.cwd();
const contracts = join(root, "ai/skills/shared/contracts");
const explanation = z.string().trim().min(20).refine((text) => !/\b(?:todo|tbd|placeholder)\b/i.test(text));
const group = z.enum(["A", "B", "C", "D", "E", "F"]);
const design = z.strictObject({
  group, owner: z.string().trim().min(8), contract: explanation, alternatives: z.array(z.string().trim().min(8)).min(2),
  reuse: explanation, forbidden: explanation, impossible: explanation, failure: explanation, cost: explanation,
});
const session = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const findingId = z.string().regex(/^[A-F][1-9][0-9]*$/);
const evidenceFile = z.string().regex(/^docs\/accounts-evidence\/[a-z0-9-]+\.json$/);
const disposition = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("superseded"), replacement: findingId }),
  z.strictObject({ status: z.literal("deferred"), milestone: z.string().trim().min(3) }),
  z.strictObject({ status: z.literal("not-applicable") }),
]);
const decision = z.strictObject({
  session, file: evidenceFile, disposition, rationale: explanation,
});
const obligation = z.strictObject({
  id: findingId, priority: z.enum(["P0", "P1", "P2"]),
  level: z.enum(["unit", "types", "provider", "database", "http", "browser", "load", "architecture", "tooling"]),
  assertion: explanation,
  evidence: z.strictObject({
    session, file: evidenceFile,
    observation: explanation,
  }).nullable(),
  decision: decision.optional(),
  progress: z.enum(["pending", "implemented", "verified"]).optional(),
});
const designs = design.array().parse(JSON.parse(readFileSync(join(contracts, "accounts-design.json"), "utf8")));
const obligations = obligation.array().parse(JSON.parse(readFileSync(join(contracts, "accounts-obligations.json"), "utf8")));
const inventory = z.strictObject({ id: findingId, priority: obligation.shape.priority }).array()
  .parse(JSON.parse(readFileSync(join(contracts, "accounts-review-inventory.json"), "utf8")));
if (designs.length !== group.options.length || new Set(designs.map((item) => item.group)).size !== designs.length ||
    designs.some((item) => new Set(item.alternatives).size !== item.alternatives.length) ||
    inventory.length === 0 || new Set(inventory.map(({ id }) => id)).size !== inventory.length ||
    new Set(obligations.map((item) => item.assertion)).size !== obligations.length ||
    new Set(obligations.map((item) => item.id)).size !== obligations.length ||
    inventory.some(({ id, priority }) => !obligations.some((item) => item.id === id && item.priority === priority))) {
  throw new Error("Missing or repeated decision, finding, priority or distinguishing observation.");
}

for (const item of obligations) {
  const change = item.decision?.disposition;
  if ((change && item.evidence) || (item.progress && (change || item.evidence))) {
    throw new Error("Conflicting evidence and disposition for " + item.id);
  }
  if (change?.status === "superseded" &&
      !obligations.some((other) => other.id === change.replacement && !other.decision)) {
    throw new Error("Missing active replacement for " + item.id);
  }
}

const approval = z.object({
  sessionId: session, kind: z.literal("implementation"), status: z.literal("complete"),
  scope: z.object({ paths: z.array(z.string()), currentRevision: z.string().min(1) }),
  reviews: z.array(z.object({ verdict: z.string().nullable(), revision: z.string(), evidence: z.string().nullable() })),
});
const reviewed = (id: string): z.infer<typeof approval> => {
  execFileSync(process.execPath, [join(root, "ai/skills/shared/implementation/implementation-session.ts"), "verify-output", id],
    { timeout: 30_000, stdio: "pipe" });
  const parsed = approval.safeParse(JSON.parse(readFileSync(join(root, "sessions", id, "report.json"), "utf8")));
  if (!parsed.success) {
    throw new Error("Missing current independent review for " + id);
  }
  const result = parsed.data;
  const last = result.reviews.at(-1);
  if (result.sessionId !== id || last?.verdict !== "APPROVED" || last.revision !== result.scope.currentRevision) {
    throw new Error("Missing current independent review for " + id);
  }
  return result;
};

// Scoped observations can share a reviewed evidence document. Its code inputs age independently.
const input = z.strictObject({
  path: z.string().regex(/^(?:src|tests|ai|scripts|db)\/(?:[a-zA-Z0-9._@[\]-]+\/)*[a-zA-Z0-9._@[\]-]+$/)
    .refine((path) => path.split("/").every((part) => part !== "." && part !== "..")),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
const claim = z.strictObject({
  id: z.string(), level: obligation.shape.level, assertion: explanation,
  observation: explanation, result: z.literal("passed"),
  inputs: input.array().min(1).optional(),
});
type Obligation = z.infer<typeof obligation>;
type Approval = z.infer<typeof approval>;

const checkFinding = (item: Obligation, report: Approval): void => {
  const proof = item.evidence ?? item.decision;
  if (!proof) {
    throw new Error("Missing independent proof for " + item.id);
  }
  const lines = report.reviews.at(-1)?.evidence?.split(/\r?\n/) ?? [];
  const file = join(root, proof.file);
  const marker = item.decision ? "ACCOUNTS_DECISION " : "ACCOUNTS_APPROVED ";
  const confirmation = marker + item.id + " " + proof.file;
  if (lines.filter((line) => line === confirmation).length !== 1 || !report.scope.paths.includes(file)) {
    throw new Error("Missing explicit scoped reviewer confirmation for " + item.id);
  }
  const raw = readFileSync(file, "utf8");
  if (item.decision) {
    // The independently reviewed document binds the exact assertion, reason and target.
    const expected = obligation.parse(JSON.parse(raw));
    if (JSON.stringify(expected) !== JSON.stringify(item)) {
      throw new Error("Mismatched disposition for " + item.id);
    }
    return;
  }
  const claims = claim.array().parse(JSON.parse(raw)).filter((entry) => entry.id === item.id);
  const recorded = claims[0];
  if (claims.length !== 1 || recorded?.level !== item.level || recorded.assertion !== item.assertion ||
      recorded.observation !== item.evidence?.observation) {
    throw new Error("Missing unique matching observation for " + item.id);
  }
  if (!recorded.inputs && !report.scope.paths.some((path) =>
    path.startsWith(join(root, "src") + "/") || path.startsWith(join(root, "tests") + "/") ||
    path.startsWith(join(root, "ai") + "/") && path.endsWith(".ts"))) {
    throw new Error("Observation has no scoped implementation or input hashes for " + item.id);
  }
  for (const dependency of recorded.inputs ?? []) {
    const path = join(root, dependency.path);
    if (realpathSync(path) !== path || createHash("sha256").update(readFileSync(path)).digest("hex") !== dependency.sha256) {
      throw new Error("Stale observation for " + item.id + " in " + dependency.path);
    }
  }
};

const checkSession = (id: string, items: readonly Obligation[]): readonly string[] => {
  try {
    const report = reviewed(id);
    return items.flatMap((item) => {
      try {
        checkFinding(item, report);
        return [];
      } catch (error) {
        return [item.id + " — " + (error instanceof Error ? error.message : "Invalid evidence")];
      }
    });
  } catch (error) {
    const reason = error instanceof Error && error.message.includes("Missing current independent review")
      ? "Missing current independent review" : "Stale, missing or unverifiable session";
    return [reason + " " + id + " — " + items.map((item) => item.id).join(", ")];
  }
};

const evidenceGaps = (): readonly string[] => {
  const groups = Object.groupBy(obligations, (item) => item.evidence?.session ?? item.decision?.session ?? "");
  return Object.entries(groups).flatMap(([id, entries]) => {
    const items = entries ?? [];
    if (id) {
      return checkSession(id, items);
    }
    const pending = Object.groupBy(items, (item) => item.progress ?? "pending");
    return Object.entries(pending).map(([stage, findings]) =>
      "Missing independent proof for " + stage + " — " + (findings ?? []).map((item) => item.id + " (" + item.priority + ")").join(", "));
  });
};

const mode = process.argv[2];
if (mode === "before-edit") {
  const prior = session.safeParse(process.env["ACCOUNTS_DESIGN_SESSION"]);
  const report = prior.success ? reviewed(prior.data) : undefined;
  if (!report?.scope.paths.includes(join(contracts, "accounts-design.json")) ||
      !report.reviews.at(-1)?.evidence?.split(/\r?\n/).includes("ACCOUNTS_DESIGN_APPROVED")) {
    throw new Error("Set ACCOUNTS_DESIGN_SESSION to the independently reviewed design session before Accounts edits.");
  }
} else if (mode === "accept" || mode === "review") {
  const gaps = evidenceGaps();
  for (const gap of gaps) {
    process.stderr.write(gap + "\n");
  }
  if (gaps.length && mode === "accept") {
    throw new Error("Accounts release blocked by unresolved evidence.");
  }
  if (mode === "review") {
    process.stdout.write("Review inventory only. Release approval was not requested.\n");
  }
} else if (mode) {
  throw new Error("Invalid design check.");
}
process.stdout.write(designs.length + " design groups, " + obligations.length +
  " obligations. Mode " + (mode ?? "structure only") + "\n");
