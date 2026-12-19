import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test } from "node:test";
import { readRetrospective } from "#implementation-retrospective";

await test("a structured retrospective accepts only versioned prose for the targeted participant", () => {
  const identity = { schemaVersion: 1, sessionId: "edition", agentId: "reviewer" };
  const prose = { whatWorked: " A short review. ", problemsOrOmissions: "A missed tie-breaker.", nextImprovement: "Test equal timestamps." };
  const valid = { ...identity, ...prose };
  const read = (document: string): ReturnType<typeof readRetrospective> => readRetrospective(document, "edition", "reviewer");
  const expectedFields = [
    "schemaVersion",
    "sessionId",
    "agentId",
    "whatWorked",
    "problemsOrOmissions",
    "nextImprovement",
  ];
  const db = new DatabaseSync(":memory:");
  try {
    const schema = readFileSync(
      join(import.meta.dirname, "retrospective.schema.json"),
      "utf8",
    );
    const additionalProperties = db.prepare(
      "SELECT json_extract(?, '$.additionalProperties') AS value",
    ).get(schema);
    assert.equal(additionalProperties?.["value"], 0);
    const requiredFields = db.prepare("SELECT value FROM json_each(?, '$.required') ORDER BY key")
      .all(schema)
      .map(({ value }) => String(value));
    const propertyNames = db.prepare("SELECT key FROM json_each(?, '$.properties') ORDER BY key")
      .all(schema)
      .map(({ key }) => String(key));
    assert.deepEqual(requiredFields, expectedFields);
    assert.deepEqual(propertyNames, expectedFields.toSorted());
    const schemaVersion = db.prepare(
      "SELECT json_extract(?, '$.properties.schemaVersion.const') AS value",
    ).get(schema);
    assert.equal(schemaVersion?.["value"], 1);
    const proseSchema = db.prepare(
      "SELECT json_extract(value, '$.type') AS type, json_extract(value, '$.minLength') AS min_length, " +
      "json_extract(value, '$.maxLength') AS max_length FROM json_each(?, '$.properties') WHERE key = ?",
    );
    for (const fieldName of ["whatWorked", "problemsOrOmissions", "nextImprovement"]) {
      const property = proseSchema.get(schema, fieldName);
      assert.equal(property?.["type"], "string");
      assert.equal(property?.["min_length"], 1);
      assert.equal(property?.["max_length"], 8000);
    }
  } finally {
    db.close();
  }
  assert.deepEqual(read(JSON.stringify(valid)), { ...prose, whatWorked: "A short review." });
  assert.deepEqual(read(JSON.stringify(valid).replace('"schemaVersion":1', '"schemaVersion":1.0')),
    { ...prose, whatWorked: "A short review." });
  assert.throws(() => read("[]"), /valid JSON object/);
  assert.throws(() => read('{"agentId":'), /valid JSON object/);
  assert.throws(() => read(JSON.stringify(identity)), /exactly the six fields/);
  assert.throws(() => read(JSON.stringify({ ...valid, endedAt: "2026-12-10" })), /exactly the six fields/);
  assert.throws(() => read(JSON.stringify(valid).replace('"agentId":', '"agentId":"reviewer","agentId":')), /duplicate/);
  assert.throws(() => read(JSON.stringify({ ...valid, schemaVersion: 2 })), /schemaVersion/);
  assert.throws(() => read(JSON.stringify({ ...valid, schemaVersion: "1" })), /schemaVersion/);
  assert.throws(() => read(JSON.stringify({ ...valid, schemaVersion: true })), /schemaVersion/);
  assert.throws(() => read(JSON.stringify({ ...valid, sessionId: "other" })), /targeted journal participant/);
  assert.throws(() => read(JSON.stringify({ ...valid, agentId: "other" })), /targeted journal participant/);
  for (const whatWorked of [" \n ", "\0 evidence", "❄".repeat(8001), ["reviewed"], { result: "reviewed" }, 42]) {
    assert.throws(() => read(JSON.stringify({ ...valid, whatWorked })), /nonempty text/);
  }
});
