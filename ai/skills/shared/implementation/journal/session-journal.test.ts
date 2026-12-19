import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openSessionJournal } from "#implementation-journal";
import { captureSessionOutput } from "#implementation-output";

await test("an implementer must resolve findings through a later independent reviewer on the current revision", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-journal-")));
  const db = new DatabaseSync(":memory:");
  try {
    const file = join(root, "edition.ts");
    writeFileSync(file, "first");
    const journal = openSessionJournal(db, root);
    journal.initialize("feature", "owner", "Implement edition rule", [file]);
    assert.throws(() => journal.register("owner", "first-review", "reviewer", "Review initial revision"), /quality gate/);
    assert.throws(() => journal.plan("owner", "off-scope", "verify:edition", [join(root, "outside.ts")]), /approved file scope/);
    assert.throws(() => journal.plan("owner", "wide-lint", "lint", [root]), /approved file scope/);
    journal.plan("owner", "implementation", "verify:edition", [file]);
    journal.note("owner", "used", "implementation", "Created the rule");
    assert.deepEqual(journal.checkCommand("owner", "implementation"), { name: "verify:edition", args: [file] });
    journal.note("owner", "decision", "scope", "Use one adapter", "Add an event bus", "Only one consumer");
    const first = journal.revision();
    journal.check("owner", "verify:edition", first, 0, "Test cases passed", "implementation");
    journal.check("owner", "quality", first, 0, "All checks passed");
    journal.register("owner", "support", "support", "Check input fixtures");
    journal.plan("support", "verification", "verify:edition", [file]);
    journal.note("support", "used", "verification", "Checked input fixtures");
    journal.note("support", "no-decisions", "none", "Used defined fixtures");
    journal.check("support", "verify:edition", first, 0, "Fixture checks passed", "verification");
    journal.retrospective("support", "Ran fixture checks", "No omissions", "Keep input vectors versioned");
    journal.register("owner", "first-review", "reviewer", "Check source scope");
    journal.plan("first-review", "review", "journal");
    journal.note("first-review", "used", "review", "Compared scoped change with contracts");
    journal.note("first-review", "no-decisions", "none", "Review provided evidence only");
    journal.finding("first-review", "missing-guard", "high", "edition.ts:1", "Skipped validation", "Invalid input reaches the model");
    assert.throws(() => journal.verdict("first-review", "APPROVED", "Premature approval"), /all findings/);
    journal.verdict("first-review", "NEEDS_CHANGES", "Guard missing");
    journal.retrospective("first-review", "Found real bug", "No additional omissions", "Add a negative input case to skill");

    journal.response("owner", "missing-guard", "I tested only success", "Validate the input", "Test rejected input at entry");
    writeFileSync(file, "fixed");
    const updated = journal.revision();
    journal.check("owner", "quality", updated, 0, "All checks passed");
    journal.register("owner", "second-review", "reviewer", "Recheck validation");
    journal.plan("second-review", "review", "journal");
    journal.note("second-review", "used", "review", "Rechecked the guard");
    journal.note("second-review", "no-decisions", "none", "Review provided evidence only");
    journal.confirm("second-review", "missing-guard", "Malformed input rejected in the entry test");
    journal.verdict("second-review", "APPROVED", "Verified current revision");
    journal.retrospective("second-review", "Found regression coverage", "No omissions", "Retain the negative fixture");
    assert.ok(journal.issues("verify-loop").some((issue) => issue.includes("rerun verifier")));
    journal.check("owner", "verify:edition", updated, 0, "Retested", "implementation");
    journal.retrospective("owner", "Small change", "Missed boundary guard", "Require a negative input case");
    assert.ok(journal.issues("verify-loop").some((issue) => issue.includes("support: rerun verifier")));
    journal.resume("support", "The reviewed code changed, so rerun the previous skill check.");
    journal.check("support", "verify:edition", updated, 0, "Rechecked test fixtures", "verification");
    journal.retrospective("support", "Rechecked the patch", "Earlier result was stale", "Rerun all affected checks after edits");
    assert.deepEqual(journal.issues("verify-loop"), []);
    assert.match(captureSessionOutput(db, updated, journal.issues("verify-loop")), /Test rejected input at entry/);
    writeFileSync(file, "changed after approval");
    assert.ok(journal.issues("verify-loop").some((issue) => issue.includes("independent APPROVED")));
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

await test("an omitted skill blocks closure and the report preserves the violation after recovery", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-journal-")));
  const db = new DatabaseSync(":memory:");
  try {
    const journal = openSessionJournal(db, root);
    journal.initialize("feature", "owner", "Implement edition rule", [join(root, "edition.ts")]);
    journal.register("owner", "support", "support", "Check the domain model");
    journal.plan("support", "self-check", "journal");
    journal.note("support", "skipped", "self-check", "I missed the validation step");
    assert.throws(() => journal.note("support", "recovered", "skill:self-check", "No evidence"), /execution/);
    assert.ok(journal.issues("verify-agents", "support").some((issue) => issue.includes("unresolved violation")));
    journal.retrospective("support", "Noted the omission", "Initial work blocked", "Resume with the missed check");
    journal.resume("support", "The missing validation can now run.");
    journal.note("support", "used", "self-check", "Ran the required verification");
    journal.note("support", "recovered", "skill:self-check", "Ran the gate and added a checklist entry");
    journal.note("support", "no-decisions", "none", "Verified a fixed contract");
    journal.retrospective("support", "Verified contract", "Missed the first check", "Add it to the checklist");
    assert.deepEqual(journal.issues("verify-agents", "support"), []);
    const report = captureSessionOutput(db, journal.revision(), journal.issues("verify-loop"));
    assert.match(report, /I missed the validation step/);
    assert.match(report, /Initial work blocked/);
    assert.match(report, /The missing validation can now run/);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

await test("an aborted review preserves its notes but cannot confirm a later approval", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "briefs-journal-")));
  const db = new DatabaseSync(":memory:");
  try {
    const file = join(root, "edition.ts");
    writeFileSync(file, "first");
    const journal = openSessionJournal(db, root);
    journal.initialize("feature", "owner", "Implement edition rule", [file]);
    journal.check("owner", "quality", journal.revision(), 0, "First revision checked");
    journal.register("owner", "initial", "reviewer", "Review initial revision");
    journal.finding("initial", "missing-guard", "high", "edition.ts:1", "Validation absent", "Invalid input accepted");
    journal.verdict("initial", "NEEDS_CHANGES", "Validation absent");
    journal.retrospective("initial", "Found issue", "No omission", "Test rejected input");
    journal.response("owner", "missing-guard", "Missed the boundary case", "Add validator", "Exercise invalid input");
    writeFileSync(file, "fixed");
    journal.check("owner", "quality", journal.revision(), 0, "Fixed revision checked");
    journal.register("owner", "aborted", "reviewer", "Check the fix");
    journal.confirm("aborted", "missing-guard", "Saw the new guard");
    journal.verdict("aborted", "ABORTED", "Could not finish reviewing the scope");
    journal.plan("aborted", "handoff", "journal");
    journal.note("aborted", "skipped", "handoff", "Could not write the handoff immediately");
    journal.retrospective("aborted", "Found guard", "Review interrupted", "Recheck in another round");
    journal.resume("aborted", "Complete the missed accounting after the interruption.");
    assert.throws(() => journal.register("aborted", "helper", "support", "Do more review"), /accounting only/);
    assert.throws(() => journal.finding("aborted", "late", "low", "edition.ts:1", "Wrong example", "Confusing output"), /before the review verdict/);
    assert.throws(() => journal.verdict("aborted", "ABORTED", "Attempted second verdict"), /verdict is final/);
    journal.note("aborted", "used", "handoff", "Completed the outstanding note");
    journal.note("aborted", "recovered", "skill:handoff", "Wrote the missed handoff and preserved the original omission");
    journal.note("aborted", "no-decisions", "none", "No architecture decision changed");
    journal.retrospective("aborted", "Completed accounting", "Prior review was interrupted", "New review owns final confirmation");
    assert.deepEqual(journal.issues("verify-agents", "aborted"), []);
    journal.register("owner", "final-review", "reviewer", "Independently recheck current code");
    assert.throws(() => journal.verdict("final-review", "APPROVED", "Relied on aborted review"), /all findings/);
    journal.confirm("final-review", "missing-guard", "Negative case passed on the current revision");
    journal.verdict("final-review", "APPROVED", "Whole revision reviewed");
    assert.match(captureSessionOutput(db, journal.revision(), journal.issues("verify-loop")), /Saw the new guard/);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
