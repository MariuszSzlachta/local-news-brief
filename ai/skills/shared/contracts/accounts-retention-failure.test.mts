import { verifyIndependentRetentionFailure } from "#accounts-integration/p02-retention.integration";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Pool } from "pg";

await test("D7", async () => {
  const endpoint = new URL(process.env["ACCOUNTS_PROGRESS_FIXTURE"] ?? "");
  if (endpoint.protocol !== "postgresql:" || endpoint.hostname !== "127.0.0.1" ||
      endpoint.pathname !== "/accounts_test_progress" || endpoint.search || !endpoint.port) {
    throw new Error("Use the disposable progress runner.");
  }
  const database = new Pool({ connectionString: endpoint.href, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  try {
    await database.query(readFileSync("db/migrations/001-accounts.sql", "utf8"));
    await database.query(readFileSync("db/migrations/002-accounts-retention.sql", "utf8"));
  } finally {
    await database.end();
  }
  await verifyIndependentRetentionFailure(endpoint);
});
