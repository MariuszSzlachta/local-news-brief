import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { createAccountsPool } from "@/backend/accounts/infrastructure/accounts-pool/accounts-pool.config";
import { readDatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";

const database = readDatabaseSettings({
  connectionString: "postgresql://reader:password@127.0.0.1:5432/brief",
  connectionStringField: "ACCOUNTS_DATABASE_URL",
}, readAccountsTier({ ACCOUNTS_TIER: "local" }));
assert.equal(database.status, "valid");

void test("accepts: web and maintenance enforce distinct budgets", async (): Promise<void> => {
  const webPool = createAccountsPool(database.settings, "web-runtime");
  const retentionPool = createAccountsPool(database.settings, "retention");
  try {
    assert.equal(webPool.options.max, 8);
    assert.equal(webPool.options.options, "-c search_path=accounts");
    assert.equal(retentionPool.options.max, 4);
    assert.equal(retentionPool.options.options, undefined);
    for (const pool of [webPool, retentionPool]) {
      assert.equal(pool.options.connectionString, database.settings.target.connectionString);
      assert.equal(pool.options.ssl, false);
      assert.equal(pool.options.connectionTimeoutMillis, 3000);
      assert.equal(pool.options.idleTimeoutMillis, 10000);
      assert.equal(pool.options.statement_timeout, 5000);
      assert.equal(pool.options.query_timeout, 6000);
    }
  } finally {
    await Promise.all([webPool.end(), retentionPool.end()]);
  }
});

void test("handles: a never-used pg pool closes normally", async (): Promise<void> => {
  const pool = createAccountsPool(database.settings, "web-runtime");
  await pool.end();
  assert.equal(pool.ended, true);
  assert.equal(pool.totalCount, 0);
});

void test("rejects: idle pg errors are contained without private messages", async (): Promise<void> => {
  const pool = createAccountsPool(database.settings, "retention");
  const warning = Promise.withResolvers<string>();
  const onWarning = (diagnostic: Error): void => {
    if ("code" in diagnostic && diagnostic.code === "ACCOUNTS_POOL_IDLE_CLIENT_FAILED") {
      warning.resolve(diagnostic.message);
    }
  };
  process.on("warning", onWarning);
  try {
    pool.emit("error", new Error("postgres://private-user:private-password@private-host/private-db"));
    assert.equal(await Promise.race([warning.promise, setImmediate()]), "Accounts retention pool idle client failed");
  } finally {
    process.off("warning", onWarning);
    await pool.end();
  }
});
