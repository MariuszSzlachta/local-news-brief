import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openSessionJournal } from "#implementation-journal";
import { sessionSchema } from "#implementation-schema";

await test("journal storage rejects orphan agents and duplicate review rounds", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(sessionSchema.initial);
    assert.throws(() => db.prepare("INSERT INTO agent(id, parent, role, assignment) VALUES ('child','missing','support','check')").run());
    db.exec("INSERT INTO agent(id, role, assignment) VALUES ('owner','implementer','implement')");
    db.exec("INSERT INTO agent(id, parent, role, assignment, round, revision) VALUES ('first','owner','reviewer','review',1,'revision')");
    assert.throws(() => db.prepare("INSERT INTO agent(id, parent, role, assignment, round, revision) VALUES ('other','owner','reviewer','review',1,'revision')").run());
  } finally {
    db.close();
  }
});

await test("upgrading a bootstrap journal preserves confirmations and retrospectives", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE agent (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE finding (id TEXT PRIMARY KEY) STRICT;
      CREATE TABLE note (agent TEXT NOT NULL, kind TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT NOT NULL,
        alternative TEXT, reason TEXT, recorded TEXT NOT NULL) STRICT;
      CREATE TABLE confirmation (finding TEXT PRIMARY KEY REFERENCES finding(id), reviewer TEXT NOT NULL REFERENCES agent(id), evidence TEXT NOT NULL) STRICT;
      CREATE TABLE retrospective (agent TEXT PRIMARY KEY REFERENCES agent(id), worked TEXT, problems TEXT, improvement TEXT, ended TEXT) STRICT;
      INSERT INTO agent VALUES ('first'), ('second');
      INSERT INTO finding VALUES ('issue');
      INSERT INTO confirmation VALUES ('issue','first','original evidence');
      INSERT INTO retrospective VALUES ('first','original work','original problem','original improvement','2026-12-10');
      BEGIN;
    `);
    db.exec(sessionSchema.upgrade);
    db.exec(sessionSchema.addRuntimeBinding);
    db.exec(sessionSchema.addRouting);
    db.exec(sessionSchema.addRoutingExecution);
    db.exec(sessionSchema.revisionBoundDecisions);
    db.exec("COMMIT;");
    assert.equal(db.prepare("PRAGMA user_version").get()?.["user_version"], 5);
    assert.equal(db.prepare("SELECT count(*) AS total FROM routing_run").get()?.["total"], 0);
    assert.equal(db.prepare("SELECT evidence FROM confirmation WHERE reviewer = 'first'").get()?.["evidence"], "original evidence");
    assert.equal(db.prepare("SELECT worked FROM retrospective WHERE agent = 'first'").get()?.["worked"], "original work");
    db.exec("INSERT INTO confirmation VALUES ('issue','second','new evidence')");
    assert.equal(db.prepare("SELECT count(*) AS total FROM confirmation").get()?.["total"], 2);
    db.exec("INSERT INTO runtime_binding(agent,platform,platform_session_id) VALUES ('first','codex','runtime-id'),('second','codex','runtime-id')");
    assert.equal(db.prepare("SELECT count(*) AS total FROM runtime_binding").get()?.["total"], 2);
  } finally {
    db.close();
  }
});

await test("a legacy decision remains historical across the schema upgrade", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "journal-v4-")));
  const path = join(root, "journal.sqlite");
  const source = join(root, "source.ts");
  writeFileSync(source, "export const revision = 1;\n");
  try {
    const legacy = new DatabaseSync(path);
    try {
      legacy.exec(sessionSchema.initial);
      legacy.exec("ALTER TABLE note DROP COLUMN revision; PRAGMA user_version = 4;");
      legacy.prepare("INSERT INTO session(id,task) VALUES ('legacy','Preserve old decision')").run();
      legacy.prepare("INSERT INTO scope(path) VALUES (?)").run(source);
      legacy.exec("INSERT INTO agent(id,role,assignment) VALUES ('owner','implementer','Implement');");
      legacy.exec("INSERT INTO agent(id,parent,role,assignment,round,revision) VALUES ('reviewer','owner','reviewer','Review',1,'old-scope');");
      legacy.exec("INSERT INTO note(agent,kind,subject,detail,alternative,reason) VALUES ('owner','decision','contract','Old choice','Old alternative','source.ts:1');");
      legacy.exec("INSERT INTO verdict(reviewer,result,evidence) VALUES ('reviewer','APPROVED','Historical approval');");
    } finally {
      legacy.close();
    }

    const historical = new DatabaseSync(path, { readOnly: true });
    try {
      openSessionJournal(historical, root, true);
      assert.equal(historical.prepare("PRAGMA user_version").get()?.["user_version"], 4);
      assert.equal(historical.prepare("SELECT detail FROM note WHERE subject='contract'").get()?.["detail"], "Old choice");
      assert.equal(historical.prepare("SELECT result FROM verdict WHERE reviewer='reviewer'").get()?.["result"], "APPROVED");
    } finally {
      historical.close();
    }

    const upgraded = new DatabaseSync(path);
    try {
      const journal = openSessionJournal(upgraded, root);
      assert.equal(upgraded.prepare("PRAGMA user_version").get()?.["user_version"], 5);
      assert.equal(upgraded.prepare("SELECT revision FROM note WHERE subject='contract'").get()?.["revision"], null);
      journal.note("owner", "decision", "contract", "New choice", "Keep the old choice", `source.ts:1`);
      assert.equal(upgraded.prepare("SELECT revision FROM note WHERE detail='New choice'").get()?.["revision"], journal.revision());
      assert.equal(upgraded.prepare("SELECT count(*) AS total FROM verdict WHERE result='APPROVED'").get()?.["total"], 1);
    } finally {
      upgraded.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
