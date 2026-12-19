import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { captureSessionOutput } from "#implementation-output";
import { sessionSchema } from "#implementation-schema";

await test("the versioned report contract describes the example and generated snapshots", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const schema = readFileSync(join(import.meta.dirname, "session-report.schema.json"), "utf8");
    const example = readFileSync(join(import.meta.dirname, "fixtures", "session-report.example.json"), "utf8");
    const at = db.prepare("SELECT json_extract(?,?) AS value");
    const entry = db.prepare("SELECT json_type(?) AS kind, json_extract(?,'$') AS value");
    const fields = db.prepare("SELECT key, ? -> fullkey AS json FROM json_each(?)");
    const extract = (json: string, path: string): string => {
      const { value } = at.get(json, path) ?? {};
      assert.equal(typeof value, "string", path);
      return String(value);
    };
    const verify = (value: string, spec: string, path: string): void => {
      const node = entry.get(spec, spec);
      assert.equal(node?.["kind"], "object", path);
      const properties = new Map(fields.all(spec, spec).map(({ key, json }) => [String(key), String(json)]));
      const link = properties.get("$ref");
      if (link !== undefined) {
        const pointer = extract(link, "$");
        assert.match(pointer, /^#\/\$defs\/[a-zA-Z]+$/);
        verify(value, extract(schema, `$.$defs.${pointer.slice(8)}`), path);
        return;
      }

      const alternatives = properties.get("anyOf");
      if (alternatives !== undefined) {
        const errors = fields.all(alternatives, alternatives).flatMap(({ json }) => {
          try {
            verify(value, String(json), path);
            return [];
          } catch (error) {
            return [String(error)];
          }
        });
        assert.ok(errors.length < fields.all(alternatives, alternatives).length, errors.join("\n"));
        return;
      }

      const actual = entry.get(value, value);
      const sort = properties.get("type");
      if (sort !== undefined) {
        assert.equal(actual?.["kind"] === "text" ? "string" : actual?.["kind"], extract(sort, "$"), path);
      }

      const enumeration = properties.get("enum");
      if (enumeration !== undefined) {
        assert.ok(fields.all(enumeration, enumeration).some(({ json }) => json === value), `Enum at ${path}`);
      }

      const literal = properties.get("const");
      if (literal !== undefined) {
        assert.equal(value, literal, path);
      }

      const pattern = properties.get("pattern");
      if (pattern !== undefined) {
        assert.match(extract(value, "$"), new RegExp(extract(pattern, "$")), path);
      }

      const named = properties.get("properties");
      const item = properties.get("items");
      if (named !== undefined) {
        const expected = fields.all(named, named);
        const expectedKeys = expected.map(({ key }) => String(key));
        const actualFields = new Map(fields.all(value, value).map(({ key, json }) => [String(key), String(json)]));
        assert.equal(properties.get("additionalProperties"), "false", path);
        assert.deepEqual([...actualFields.keys()].sort(), [...expectedKeys].sort(), path);
        const required = properties.get("required");
        assert.ok(required, path);
        const requiredKeys = fields.all(required, required).map(({ json }) => extract(String(json), "$"));
        assert.deepEqual([...requiredKeys].sort(), [...actualFields.keys()].sort(), path);
        for (const { key, json } of expected) {
          verify(String(actualFields.get(String(key))), String(json), `${path}.${String(key)}`);
        }
      } else if (item !== undefined) {
        for (const { key, json } of fields.all(value, value)) {
          verify(String(json), item, `${path}[${String(key)}]`);
        }
      }
    };

    verify(example, schema, "$");
    assert.throws(() => verify(example.replace('"status": "complete"', '"status": "invalid"'), schema, "$"));
    db.exec(sessionSchema.initial);
    db.exec(`INSERT INTO session VALUES ('edition','Order the editions','2026-12-10T12:00:00.000Z');
      INSERT INTO agent(id,role,assignment,started) VALUES ('owner','implementer','Implement','2026-12-10T12:00:00.000Z');
      INSERT INTO agent(id,parent,role,assignment,started) VALUES ('helper','owner','support','Check','2026-12-10T12:00:01.000Z');
      INSERT INTO runtime_binding VALUES ('helper','codex','observed-help-id','2026-12-10T12:00:01.000Z');
      INSERT INTO skill VALUES ('owner','implement-in-loop','journal');
      INSERT INTO retrospective(agent,worked,problems,improvement,ended)
        VALUES ('helper','Found the failure','A tie was missed','Test equal timestamps','2026-12-10T12:00:03.000Z');`);
    const first = captureSessionOutput(db, null, ["owner: retrospective missing"]);
    assert.equal(first, captureSessionOutput(db, null, ["owner: retrospective missing"]));
    verify(first, schema, "$");
    assert.equal(extract(first, "$.status"), "open");
    assert.equal(extract(first, "$.agents[1].parentAgentId"), "owner");
    assert.equal(extract(first, "$.agents[1].runtime.platformSessionId"), "observed-help-id");
    assert.equal(at.get(first, "$.agents[1].elapsedMs")?.["value"], 2000);
    assert.equal(extract(first, "$.agents[0].pendingSkillIds[0]"), "implement-in-loop");
    db.exec(`INSERT INTO resumption VALUES (1,'Confirm the correction','2026-12-10T12:00:04.000Z');`);
    const resumed = captureSessionOutput(db, null, []);
    verify(resumed, schema, "$");
    assert.equal(at.get(resumed, "$.agents[1].endedAt")?.["value"], null);
    assert.equal(extract(resumed, "$.agents[1].retrospectives[0].resumedAt"), "2026-12-10T12:00:04.000Z");
  } finally {
    db.close();
  }
});
