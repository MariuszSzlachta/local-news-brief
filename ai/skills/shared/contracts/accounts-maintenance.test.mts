import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { test } from "node:test";
import { Pool } from "pg";

const migrate = async (database: Pool): Promise<string> => {
  for (const migration of ["001-accounts.sql", "002-accounts-retention.sql", "003-accounts-installation.sql"]) {
    await database.query(readFileSync("db/migrations/" + migration, "utf8"));
  }
  await database.query(`GRANT USAGE ON SCHEMA accounts TO d11_fixture_maintenance;
    GRANT SELECT ON accounts.installation, accounts.pending_retention_cursor TO d11_fixture_maintenance;
    GRANT UPDATE ON accounts.pending_retention_cursor TO d11_fixture_maintenance;
    GRANT INSERT ON accounts.mailbox_operation TO d11_fixture_maintenance;
    GRANT SELECT, DELETE ON accounts."user", accounts.session, accounts.verification, accounts.admission_bucket,
      accounts.mailbox_operation TO d11_fixture_maintenance;
    INSERT INTO accounts."user"(name,email,"createdAt","updatedAt")
      VALUES ('fixture','d11-pending@example.test',now()-interval '2 days',now()-interval '2 days');
    INSERT INTO accounts.verification(identifier,value,"expiresAt","createdAt","updatedAt")
      VALUES ('d11-synthetic','fixture',now()-interval '1 day',now()-interval '2 days',now()-interval '2 days')`);
  const result = await database.query<{ readonly installation_id: string }>(
    "SELECT installation_id FROM accounts.installation",
  );
  const id = result.rows.at(0)?.installation_id;
  assert.ok(id);
  return id;
};

type MaintenanceSnapshot = Readonly<{
  readonly proofs: number;
  readonly pending: number;
  readonly reservations: number;
  readonly cursorVersion: string;
}>;

const snapshot = async (database: Pool): Promise<MaintenanceSnapshot | undefined> =>
  (await database.query<MaintenanceSnapshot>(`SELECT
  (SELECT count(*)::int FROM accounts.verification) AS proofs,
  (SELECT count(*)::int FROM accounts."user") AS pending,
  (SELECT count(*)::int FROM accounts.mailbox_operation) AS reservations,
  (SELECT version FROM accounts.pending_retention_cursor) AS "cursorVersion"`)).rows.at(0);

await test("D11", async () => {
  const valid = new URL(process.env["ACCOUNTS_PROGRESS_FIXTURE"] ?? "");
  assert.equal(valid.hostname, "127.0.0.1");
  assert.equal(valid.pathname, "/accounts_test_progress");
  assert.ok(valid.port);
  const admin = new Pool({ connectionString: valid.href, statement_timeout: 10000 });
  const foreignUrl = new URL("/accounts_test_d11_foreign", valid);
  const foreign = new Pool({ connectionString: foreignUrl.href, statement_timeout: 10000 });
  const secret = randomBytes(24).toString("hex");
  try {
    await admin.query("CREATE DATABASE accounts_test_d11_foreign");
    await admin.query(`CREATE ROLE d11_fixture_app LOGIN PASSWORD '${secret}';
      CREATE ROLE d11_fixture_maintenance LOGIN PASSWORD '${secret}'`);
    const installation = await migrate(admin);
    assert.notEqual(await migrate(foreign), installation);
    const originalBefore = await snapshot(admin);
    const foreignBefore = await snapshot(foreign);
    for (const before of [originalBefore, foreignBefore]) {
      assert.deepEqual([before?.proofs, before?.pending, before?.reservations], [1, 1, 0]);
    }

    const forRole = (base: URL, name: "d11_fixture_app" | "d11_fixture_maintenance"): string =>
      `postgresql://${name}:${secret}@${base.hostname}${base.pathname}`;
    const rateKey = randomBytes(32).toString("base64url");
    const prune = (base: URL, expectedId = installation): SpawnSyncReturns<string> =>
      spawnSync(process.execPath, ["--conditions=react-server", "--import",
        "./ai/skills/shared/contracts/node-source-aliases.ts", "./scripts/prune-accounts.mts"], {
        encoding: "utf8", timeout: 10000,
        env: {
          ...process.env,
          PGPORT: valid.port,
          ACCOUNTS_TIER: "local", ACCOUNTS_DATABASE_CA: "",
          ACCOUNTS_DATABASE_URL: forRole(valid, "d11_fixture_app"),
          ACCOUNTS_MAINTENANCE_DATABASE_URL: forRole(base, "d11_fixture_maintenance"),
          ACCOUNTS_MAINTENANCE_INSTALLATION_ID: expectedId,
          ACCOUNTS_RATE_KEY: rateKey,
        },
      });

    const rejected = async (result: ReturnType<typeof prune>, scenario: string): Promise<void> => {
      assert.deepEqual([result.status, result.stdout.length], [1, 0], scenario);
      assert.match(result.stderr, /Accounts retention/);
      assert.deepEqual(await snapshot(admin), originalBefore, scenario + " preserves the intended database");
      assert.deepEqual(await snapshot(foreign), foreignBefore, scenario + " preserves the other database");
    };
    await rejected(prune(foreignUrl), "wrong database with the same maintenance role and schema");
    await rejected(prune(valid, ""), "missing independent installation identity");
    await admin.query("UPDATE accounts.installation SET schema_version=4");
    await rejected(prune(valid), "incompatible schema");
    await admin.query("UPDATE accounts.installation SET schema_version=3");
    await admin.query("GRANT INSERT ON accounts.installation TO d11_fixture_maintenance");
    await rejected(prune(valid), "overprivileged maintenance role");
    await admin.query("REVOKE INSERT ON accounts.installation FROM d11_fixture_maintenance");

    const intended = prune(valid);
    assert.equal(intended.status, 0, intended.stderr);
    assert.deepEqual(JSON.parse(intended.stdout), {
      pendingAccounts: 1, verificationRecords: 1, sessions: 0, admissionBuckets: 0,
    });
    const after = await snapshot(admin);
    assert.deepEqual([after?.proofs, after?.pending, after?.reservations], [0, 0, 0]);
    assert.notEqual(after?.cursorVersion, originalBefore?.cursorVersion);
    assert.deepEqual(await snapshot(foreign), foreignBefore, "the admitted maintenance leaves the other database unchanged");
  } finally {
    await Promise.all([foreign.end(), admin.end()]);
  }
});
