import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Kysely, PostgresDialect } from "kysely";
import { Pool } from "pg";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";
import {
  createReaderRetention,
} from "@/backend/accounts/infrastructure/reader-retention/reader-retention.repository";
import { ReaderRetentionFailure } from "@/backend/accounts/infrastructure/reader-retention/reader-retention-failure.contract";

/** Invoked by the P02 integration runner against its disposable progress database. */
export const verifyIndependentRetentionFailure = async (endpoint: URL): Promise<void> => {
  assert.equal(endpoint.protocol, "postgresql:");
  assert.equal(endpoint.hostname, "127.0.0.1");
  assert.equal(endpoint.pathname, "/accounts_test_progress");
  assert.ok(endpoint.port);
  assert.equal(endpoint.search, "");
  const pool = new Pool({ connectionString: endpoint.href, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  const database = new Kysely<AccountsDatabaseSchema>({ dialect: new PostgresDialect({ pool }) });
  const suffix = randomUUID();
  const key = randomBytes(32);
  const mailbox = `p02-${suffix}@example.test`;
  const token = `p02-${suffix}`;
  try {
    const user = await pool.query<{ id: string }>(`INSERT INTO accounts."user"(name,email,"emailVerified","createdAt","updatedAt")
      VALUES ('P02 fixture',$1,true,now()-interval '2 days',now()-interval '2 days') RETURNING id`, [mailbox]);
    const userId = user.rows[0]?.id;
    assert.ok(userId);
    await pool.query(`INSERT INTO accounts.session("expiresAt",token,"createdAt","updatedAt","userId")
      VALUES (now()-interval '1 day',$1,now(),now(),$2)`, [token, userId]);
    await pool.query(`INSERT INTO accounts.verification(identifier,value,"expiresAt","createdAt","updatedAt")
      VALUES ($1,'fixture',now()-interval '1 day',now(),now())`, [token]);
    await pool.query(`INSERT INTO accounts.admission_bucket(scope,pseudonymous_key,bucket_start,expires_at,count)
      VALUES ('p02-fixture',$1,now()-interval '2 days',now()-interval '1 day',1)`, [key]);
    await pool.query(`CREATE FUNCTION accounts.p02_reject_session_delete() RETURNS trigger LANGUAGE plpgsql
      AS $fixture$ BEGIN RAISE EXCEPTION 'fixture failure'; END $fixture$;
      CREATE TRIGGER p02_reject_session_delete BEFORE DELETE ON accounts.session
      FOR EACH ROW EXECUTE FUNCTION accounts.p02_reject_session_delete()`);

    const retention = createReaderRetention(database, createPostgresMailboxReservation(database, key));
    const outcome = await retention.prune().then((): undefined => undefined, (error: Error): Error => error);
    assert.ok(outcome instanceof ReaderRetentionFailure, "one failed category is reported after independent categories run");
    assert.deepEqual(outcome.failures, [{ family: "sessions" }]);
    assert.deepEqual(outcome.confirmed, {
      pendingAccounts: 0, verificationRecords: 1, sessions: 0, admissionBuckets: 1,
    });
    assert.equal((await pool.query("SELECT 1 FROM accounts.session WHERE token=$1", [token])).rowCount, 1);
    assert.equal((await pool.query("SELECT 1 FROM accounts.verification WHERE identifier=$1", [token])).rowCount, 0);
    assert.equal((await pool.query("SELECT 1 FROM accounts.admission_bucket WHERE scope='p02-fixture' AND pseudonymous_key=$1", [key])).rowCount, 0);

    await pool.query("DROP TRIGGER p02_reject_session_delete ON accounts.session; DROP FUNCTION accounts.p02_reject_session_delete()");
    const retry = await retention.prune();
    assert.equal(retry.sessions, 1, "retry safely completes the category that failed earlier");
    assert.equal((await pool.query("SELECT 1 FROM accounts.session WHERE token=$1", [token])).rowCount, 0);
  } finally {
    await pool.query("DROP TRIGGER IF EXISTS p02_reject_session_delete ON accounts.session; DROP FUNCTION IF EXISTS accounts.p02_reject_session_delete()")
      .catch(() => undefined);
    await database.destroy();
  }
};
