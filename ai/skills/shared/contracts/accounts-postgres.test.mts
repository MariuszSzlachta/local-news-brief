import { readerFixtures } from "#accounts-integration/accounts-test-inputs";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mock, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Kysely, PostgresDialect, type LogEvent } from "kysely";
import { Pool } from "pg";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { createPostgresAdmission } from "@/backend/accounts/infrastructure/postgres-admission/postgres-admission.repository";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";
import { createReaderRetention } from "@/backend/accounts/infrastructure/reader-retention/reader-retention.repository";

const endpoint = new URL(process.env["ACCOUNTS_PROGRESS_FIXTURE"] ?? "");
if (endpoint.protocol !== "postgresql:" || endpoint.hostname !== "127.0.0.1" ||
    endpoint.pathname !== "/accounts_test_progress" || endpoint.search || !endpoint.port) {
  throw new Error("Use the disposable progress runner.");
}
const pool = new Pool({ connectionString: endpoint.href, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
const capture = mock.fn((_event: LogEvent): void => {});
const database = new Kysely<AccountsDatabaseSchema>({ dialect: new PostgresDialect({ pool }), log: capture });
try {
  await pool.query(readFileSync("db/migrations/001-accounts.sql", "utf8"));
  await pool.query(readFileSync("db/migrations/002-accounts-retention.sql", "utf8"));
  const key = randomBytes(32);
  const repo = createReaderRetention(database, createPostgresMailboxReservation(database, key));

  await test("D1", async () => {
    await pool.query(`insert into accounts."user"(name,email,"createdAt","updatedAt")
      select 'test', 'review'||i||'@example.test', now()-interval '10 days', now()-interval '10 days'+i*interval '1 microsecond'
      from generate_series(1,251) as i`);
    const keys = Array.from({ length: 250 }, (_, i) => createHmac("sha256", key)
      .update("accounts/mailbox-reservation/v1\0").update("review" + (i + 1) + "@example.test").digest());
    await pool.query("insert into accounts.mailbox_operation (mailbox_key,operation_id) select k,gen_random_uuid() from unnest($1::bytea[]) k", [keys]);
    const ownersBefore = await pool.query("select mailbox_key, operation_id from accounts.mailbox_operation order by mailbox_key");
    const first = await repo.prune();
    assert.equal(first.pendingAccounts, 0, "the first page contains no free account");
    const nextWorker = new Kysely<AccountsDatabaseSchema>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString: endpoint.href, connectionTimeoutMillis: 5000 }) }),
    });
    try {
      const second = await createReaderRetention(nextWorker, createPostgresMailboxReservation(nextWorker, key)).prune();
      assert.equal(second.pendingAccounts, 1, "an independently constructed worker resumes at the free account");
    } finally {
      await nextWorker.destroy();
    }
    const remaining = await pool.query(`select id from accounts."user" where email = 'review251@example.test'`);
    const protectedRows = await pool.query(`select id from accounts."user" where email <> 'review251@example.test'`);
    const ownersAfter = await pool.query("select mailbox_key, operation_id from accounts.mailbox_operation order by mailbox_key");
    assert.deepEqual([remaining.rowCount, protectedRows.rowCount, ownersAfter.rowCount], [0, 250, 250]);
    assert.deepEqual(ownersAfter.rows, ownersBefore.rows, "both runs preserve all original reservation owners");
    await pool.query("delete from accounts.mailbox_operation where mailbox_key=$1", [keys[0]]);
    const resumed = await repo.prune();
    assert.equal(resumed.pendingAccounts, 1, "the next cycle returns to a formerly reserved account");
    const wrapped = await pool.query(`select id from accounts."user" where email = 'review1@example.test'`);
    assert.equal(wrapped.rowCount, 0);
  });

  await test("D2", async () => {
    await pool.query(`insert into accounts."user"(name,email,"emailVerified","createdAt","updatedAt")
      values ('fixture', 'sessions@example.test', true, now(), now())`);
    await pool.query(`insert into accounts.session("expiresAt",token,"createdAt","updatedAt","userId")
      select now()+interval '1 day', i::text,now(),now(),(select id from accounts."user" where email = 'sessions@example.test')
      from generate_series(1,50000) i; analyze accounts.session;`);
    capture.mock.resetCalls();
    const result = await repo.prune();
    assert.equal(result.sessions, 0);
    const statement = capture.mock.calls.map((call) => call.arguments[0].query)
      .find((query) => /delete from "accounts"\."session"/i.test(query.sql));
    assert.ok(statement, "Capture the production statement before measuring it");
    const plan = await pool.query<{ "QUERY PLAN": string }>("EXPLAIN (ANALYZE, BUFFERS) " + statement.sql, [...statement.parameters]);
    const lines = plan.rows.map((row) => row["QUERY PLAN"]);
    const discarded = lines.flatMap((line) => Array.from(line.matchAll(/Rows Removed by Filter: (\d+)/g), (match) => Number(match[1])));
    assert.ok(lines.some((line) => /Buffers:/.test(line)), "Missing buffer evidence");
    assert.ok(discarded.every((count) => count <= 250) && lines.some((line) => /Index Cond:.*expiresAt/.test(line)), lines.join("\n"));
  });

  await test("D3", async () => {
    const admission = createPostgresAdmission(database, key, 1000);
    capture.mock.resetCalls();
    const before = await admission.admit({ operation: "register", trustedSource: readerFixtures.source("127.0.0.1"), mailbox: readerFixtures.mailbox("baseline@example.test") });
    assert.equal(before.status, "admitted");
    const statements = capture.mock.calls.map(({ arguments: [event] }) => event.query.sql);

    await pool.query(`insert into accounts.admission_bucket (scope,pseudonymous_key,bucket_start,expires_at,count)
      select 'd3-expired', sha256(convert_to(i::text,'UTF8')), now()-interval '2 days', now()-interval '1 day', 1
        from generate_series(1,751) i;
      insert into accounts.admission_bucket (scope,pseudonymous_key,bucket_start,expires_at,count)
        values ('d3-live', sha256(convert_to('live','UTF8')), now(), now()+interval '1 day', 1)`);
    capture.mock.resetCalls();
    const after = await admission.admit({ operation: "register", trustedSource: readerFixtures.source("127.0.0.2"), mailbox: readerFixtures.mailbox("backlog@example.test") });
    assert.equal(after.status, "admitted");

    const countBuckets = async (): Promise<{ readonly expired: number; readonly live: number } | undefined> =>
      (await pool.query<{ readonly expired: number; readonly live: number }>(`select
        count(*) filter (where scope = 'd3-expired')::int as expired,
        count(*) filter (where scope = 'd3-live')::int as live
        from accounts.admission_bucket`)).rows.at(0);
    assert.deepEqual(await countBuckets(), { expired: 751, live: 1 },
      "Request admission must leave unrelated backlog to maintenance");
    assert.deepEqual(capture.mock.calls.map(({ arguments: [event] }) => event.query.sql), statements,
      "Admission runs the same statements with or without expired backlog");

    for (const [deleted, remaining] of [[250, 501], [250, 251], [250, 1], [1, 0]] as const) {
      const cleanup = await repo.prune();
      assert.equal(cleanup.admissionBuckets, deleted);
      assert.deepEqual(await countBuckets(), { expired: remaining, live: 1 });
    }
  });

  await test("D4", async () => {
    // Two independent pools contend on a deployment bucket. This is a local contention sample, not a production SLO.
    const peer = new Kysely<AccountsDatabaseSchema>({
      dialect: new PostgresDialect({ pool: new Pool({ connectionString: endpoint.href, max: 4, connectionTimeoutMillis: 5000 }) }),
    });
    try {
      const first = createPostgresAdmission(database, key, 1000);
      const second = createPostgresAdmission(peer, key, 1000);
      // Keep the sample within one fixed 15-minute window using the database clock.
      const clock = await pool.query<{ seconds: number }>(
        "select (900 - mod(extract(epoch from clock_timestamp()), 900))::float8 as seconds",
      );
      const remaining = clock.rows[0]?.seconds;
      assert.ok(remaining);
      if (remaining < 10) {
        await delay(Math.ceil(remaining * 1000) + 10);
      }
      const started = performance.now();
      const results = await Promise.all(Array.from({ length: 64 }, async (_, index) => {
        const client = index % 2 === 0 ? first : second;
        const before = performance.now();
        const decision = await client.admit({
          operation: "sign-in", trustedSource: readerFixtures.source(`192.0.2.${index + 1}`), mailbox: readerFixtures.mailbox("hot@example.test"),
        });
        return { status: decision.status, ms: performance.now() - before };
      }));
      const elapsed = performance.now() - started;
      const durations = results.map(({ ms }) => ms).toSorted((left, right) => left - right);
      const count = (status: "admitted" | "limited"): number => results.filter((item) => item.status === status).length;
      process.stdout.write("admission-sample " + JSON.stringify({
        admitted: count("admitted"), limited: count("limited"), requestsPerSecond: results.length * 1000 / elapsed,
        p95ms: durations[Math.ceil(durations.length * 0.95) - 1], p99ms: durations[Math.ceil(durations.length * 0.99) - 1],
      }) + "\n");
      assert.deepEqual([count("admitted"), count("limited")], [10, 54]);
    } finally {
      await peer.destroy();
    }
  });
} finally {
  await database.destroy();
}
