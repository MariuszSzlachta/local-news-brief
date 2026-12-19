import { DatabaseSync } from "node:sqlite";

export const readRetrospective = (document: string, expectedSession: string, expectedAgent: string): {
  readonly whatWorked: string;
  readonly problemsOrOmissions: string;
  readonly nextImprovement: string;
} => {
  const db = new DatabaseSync(":memory:");
  try {
    if (db.prepare("SELECT json_valid(?) AS valid").get(document)?.["valid"] !== 1 ||
      db.prepare("SELECT json_type(?) AS kind").get(document)?.["kind"] !== "object") {
      throw new Error("The retrospective must contain one valid JSON object.");
    }

    const fields = db.prepare("SELECT key, value, type FROM json_each(?)").all(document);
    const expectedKeys = new Set(["schemaVersion", "sessionId", "agentId", "whatWorked", "problemsOrOmissions", "nextImprovement"]);
    if (fields.length !== expectedKeys.size || new Set(fields.map((entry) => entry["key"])).size !== expectedKeys.size ||
      fields.some((entry) => typeof entry["key"] !== "string" || !expectedKeys.has(entry["key"]))) {
      throw new Error("Use exactly the six fields in the retrospective schema; duplicate and extra fields are invalid.");
    }

    const version = fields.find((entry) => entry["key"] === "schemaVersion");
    if (version?.["value"] !== 1 || (version["type"] !== "integer" && version["type"] !== "real")) {
      throw new Error("The retrospective schemaVersion must be 1.");
    }

    const field = (name: string): string => {
      const entry = fields.find((candidate) => candidate["key"] === name);
      const value = entry?.["value"];
      if (entry?.["type"] !== "text" || typeof value !== "string" || !value.trim() ||
        Array.from(value).length > 8000 || value.includes("\0")) {
        throw new Error(`Pass nonempty text without NUL in ${name}, with at most 8000 characters.`);
      }

      return value;
    };

    if (field("sessionId") !== expectedSession || field("agentId") !== expectedAgent) {
      throw new Error("The retrospective sessionId and agentId must match the targeted journal participant.");
    }

    return {
      whatWorked: field("whatWorked").trim(),
      problemsOrOmissions: field("problemsOrOmissions").trim(),
      nextImprovement: field("nextImprovement").trim(),
    };
  } finally {
    db.close();
  }
};
