import { readerFixtures } from "#accounts-test-inputs";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { Pool } from "pg";
import { createAccountsDatabase } from "@/backend/accounts/infrastructure/accounts-database-access/accounts-database-access.adapter";
import { createPostgresAdmission } from "@/backend/accounts/infrastructure/postgres-admission/postgres-admission.repository";

type AdmissionFixture = Readonly<{
  admin: Pool;
  appDatabase: ReturnType<typeof createAccountsDatabase>;
  peerDatabase: ReturnType<typeof createAccountsDatabase>;
  connectionString: string;
  rateKey: Buffer;
  newMailbox: () => string;
}>;

export const assertPostgresAdmission = async ({
  admin, appDatabase, peerDatabase, connectionString, rateKey, newMailbox,
}: AdmissionFixture): Promise<void> => {
  const left = createPostgresAdmission(appDatabase.client, rateKey, 50);
  const right = createPostgresAdmission(peerDatabase.client, rateKey, 50);
  const signOutRateKey = randomBytes(32);
  const signOutAdmission = createPostgresAdmission(peerDatabase.client, signOutRateKey, 50);
  const signOutRequest = { operation: "sign-out", trustedSource: readerFixtures.source("203.0.113.219") } as const;
  const bucketsBefore = await admin.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM accounts.admission_bucket");
  assert.deepEqual(
    await Reflect.apply(signOutAdmission.admit, undefined, [{ operation: "sign-in", trustedSource: signOutRequest.trustedSource }]),
    { status: "unavailable" },
  );
  assert.deepEqual(
    (await admin.query("SELECT count(*)::int AS count FROM accounts.admission_bucket")).rows,
    bucketsBefore.rows, "invalid untyped admission cannot charge a bucket",
  );
  assert.deepEqual(await signOutAdmission.admit(signOutRequest), { status: "admitted" });
  const bucketsAfter = await admin.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM accounts.admission_bucket");
  const countBefore = bucketsBefore.rows.at(0)?.count;
  assert.ok(countBefore !== undefined);
  assert.equal(bucketsAfter.rows.at(0)?.count, countBefore + 2,
    "admitted sign-out creates only the two common buckets");
  const signOutDeployment = createHmac("sha256", signOutRateKey).update("deployment\0").digest();
  const signOutSource = createHmac("sha256", signOutRateKey).update("source\0").update(signOutRequest.trustedSource).digest();
  const commonBuckets = await admin.query(
    "SELECT scope, count FROM accounts.admission_bucket WHERE pseudonymous_key IN ($1, $2) ORDER BY scope",
    [signOutDeployment, signOutSource],
  );
  assert.deepEqual(commonBuckets.rows, [{ scope: "deployment", count: 1 }, { scope: "source", count: 1 }]);

  for (const [scope, key, nonLimitedScope, nonLimitedKey, cap] of [
    ["source", signOutRequest.trustedSource, "deployment", signOutDeployment, 20],
    ["deployment", "", "source", signOutSource, 300],
  ] as const) {
    await admin.query("DELETE FROM accounts.admission_bucket WHERE pseudonymous_key IN ($1, $2)", [signOutDeployment, signOutSource]);
    await seedPriorAdmissionBucket(admin, signOutRateKey, scope, key, 60, cap, 2);
    const blocked = await signOutAdmission.admit(signOutRequest);
    assert.ok(blocked.status === "limited" && blocked.retryAfterSeconds > 0);
    const partial = await admin.query("SELECT count FROM accounts.admission_bucket WHERE scope=$1 AND pseudonymous_key=$2",
      [nonLimitedScope, nonLimitedKey]);
    assert.equal(partial.rowCount, 0, "denied sign-out rolls back partial charges");
  }

  const digestAnchorKey = Buffer.from("accounts-admission-test-key-v1");
  const digestAdmission = createPostgresAdmission(appDatabase.client, digestAnchorKey, 50);
  for (const trustedSource of [
    "198.51.100.77",
    "::ffff:198.51.100.77",
    "2001:db8:1234:5678::1",
    "2001:db8:1234:5678:abcd::1",
    "2001:db8:1234:5679::1",
  ] as const) {
    assert.deepEqual(await digestAdmission.admit({ operation: "pending-cleanup", trustedSource: readerFixtures.source(trustedSource) }), { status: "admitted" });
  }
  const expectedSourceDigests = [
    { digest: "03cdce5bbad1446a26ab46ef1a3d90455b863415c76f36a699269cbf4040adcf", count: 1 },
    { digest: "360280c0e14e8fa532f39bd69c2c40529a0ff6e390d59a01567225c988fb8cd0", count: 2 },
    { digest: "62ed92f3bf20501c4eed3893eed3a78b8e5a63db3241c96dd760ab295b466d45", count: 2 },
  ];
  const { rows: sourceDigestRows } = await admin.query<{ readonly digest: string; readonly count: number }>(
    "SELECT encode(pseudonymous_key, 'hex') AS digest, SUM(count)::integer AS count FROM accounts.admission_bucket WHERE scope=$1 AND encode(pseudonymous_key, 'hex')=ANY($2::text[]) GROUP BY pseudonymous_key ORDER BY digest",
    ["source", expectedSourceDigests.map(({ digest }) => digest)],
  );
  assert.deepEqual(sourceDigestRows, expectedSourceDigests);

  const ipOctet = Math.floor(Math.random() * 200) + 1;
  const trustedSource = readerFixtures.source(`198.51.100.${ipOctet}`);
  const raceRateKey = randomBytes(32);
  const raceLeft = createPostgresAdmission(appDatabase.client, raceRateKey, 50);
  const raceRight = createPostgresAdmission(peerDatabase.client, raceRateKey, 50);
  const deploymentDigest = createHmac("sha256", raceRateKey).update("deployment").update("\0").update("").digest();
  const sourceDigest = createHmac("sha256", raceRateKey).update("source").update("\0").update(trustedSource).digest();
  const readPersistedCount = async (scope: string, digest: Buffer): Promise<number> => {
    const { rows } = await admin.query<{ readonly count: number }>(
      "SELECT COALESCE(SUM(count), 0)::integer AS count FROM accounts.admission_bucket WHERE scope=$1 AND pseudonymous_key=$2",
      [scope, digest],
    );
    return rows.at(0)?.count ?? 0;
  };
  for (const attempt of Array.from({ length: 19 }, (_, index) => index)) {
    const admission = await raceLeft.admit({ operation: "sign-out", trustedSource });
    assert.equal(admission.status, "admitted", "source admission attempt " + attempt + ": " + JSON.stringify(admission));
  }
  const deploymentCountBeforeRace = await readPersistedCount("deployment", deploymentDigest);
  const sourceCountBeforeRace = await readPersistedCount("source", sourceDigest);
  assert.equal(deploymentCountBeforeRace, 19);
  assert.equal(sourceCountBeforeRace, 19);
  const lastSlot = await Promise.all([
    raceLeft.admit({ operation: "sign-out", trustedSource }),
    raceRight.admit({ operation: "sign-out", trustedSource }),
  ]);
  assert.equal(lastSlot.filter((outcome) => outcome.status === "admitted").length, 1);
  const limitedAdmission = lastSlot.find((outcome) => outcome.status === "limited");
  assert.ok(limitedAdmission);
  assert.ok(limitedAdmission.retryAfterSeconds > 0);
  assert.equal(await readPersistedCount("deployment", deploymentDigest), deploymentCountBeforeRace + 1);
  assert.equal(await readPersistedCount("source", sourceDigest), sourceCountBeforeRace + 1);
  const limitedMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "mail-minute", limitedMailbox, 60, 1);
  const limitedMailIssue = await left.admit({
    operation: "register", trustedSource: readerFixtures.source("198.51.100.201"), mailbox: readerFixtures.mailbox(limitedMailbox),
  });
  assert.equal(limitedMailIssue.status, "limited");
  if (limitedMailIssue.status !== "limited") { throw new Error("prior mail issue bucket was not enforced"); }
  assert.ok(limitedMailIssue.retryAfterSeconds > 0);
  const signInMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "sign-in", signInMailbox, 900, 9);
  assert.equal((await left.admit({
    operation: "sign-in", trustedSource: readerFixtures.source("198.51.100.205"), mailbox: readerFixtures.mailbox(signInMailbox),
  })).status, "admitted");
  const limitedSignIn = await left.admit({
    operation: "sign-in", trustedSource: readerFixtures.source("198.51.100.205"), mailbox: readerFixtures.mailbox(signInMailbox),
  });
  assert.equal(limitedSignIn.status, "limited");
  if (limitedSignIn.status !== "limited") { throw new Error("prior sign-in bucket was not enforced"); }
  assert.ok(limitedSignIn.retryAfterSeconds > 0);
  const proofMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "proof", proofMailbox, 900, 5);
  const limitedProof = await left.admit({
    operation: "confirm", trustedSource: readerFixtures.source("198.51.100.206"), mailbox: readerFixtures.mailbox(proofMailbox),
  });
  assert.equal(limitedProof.status, "limited");
  if (limitedProof.status !== "limited") { throw new Error("prior proof bucket was not enforced"); }
  assert.ok(limitedProof.retryAfterSeconds > 0);
  const hourlyMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "mail-hour", hourlyMailbox, 3600, 3);
  const limitedHourlyIssue = await left.admit({
    operation: "register", trustedSource: readerFixtures.source("198.51.100.202"), mailbox: readerFixtures.mailbox(hourlyMailbox),
  });
  assert.equal(limitedHourlyIssue.status, "limited");
  if (limitedHourlyIssue.status !== "limited") { throw new Error("prior hourly mail bucket was not enforced"); }
  assert.ok(limitedHourlyIssue.retryAfterSeconds > 0);
  const dailyMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "mail-day", "", 86400, 50);
  const limitedDailyIssue = await left.admit({
    operation: "register", trustedSource: readerFixtures.source("198.51.100.203"), mailbox: readerFixtures.mailbox(dailyMailbox),
  });
  assert.equal(limitedDailyIssue.status, "limited");
  if (limitedDailyIssue.status !== "limited") { throw new Error("prior daily mail bucket was not enforced"); }
  assert.ok(limitedDailyIssue.retryAfterSeconds > 0);
  const underCapMailbox = newMailbox();
  await seedPriorAdmissionBucket(admin, rateKey, "mail-day", "", 86400, 49);
  await seedPriorAdmissionBucket(admin, rateKey, "mail-hour", underCapMailbox, 3600, 2);
  assert.equal((await left.admit({
    operation: "register", trustedSource: readerFixtures.source("198.51.100.204"), mailbox: readerFixtures.mailbox(underCapMailbox),
  })).status, "admitted");
  const retainedBucketSource = `203.0.113.${Math.floor(Math.random() * 200) + 1}` as const;
  assert.equal((await left.admit({ operation: "sign-out", trustedSource: readerFixtures.source(retainedBucketSource) })).status, "admitted");
  const retainedBucketKey = createHmac("sha256", rateKey).update("source").update("\0").update(retainedBucketSource).digest();
  const retainedBucket = await admin.query<{ readonly retentionSeconds: number }>(
    "SELECT EXTRACT(EPOCH FROM (expires_at - bucket_start))::integer AS \"retentionSeconds\" FROM accounts.admission_bucket WHERE scope='source' AND pseudonymous_key=$1 ORDER BY bucket_start DESC LIMIT 1",
    [retainedBucketKey],
  );
  assert.equal(retainedBucket.rowCount, 1);
  assert.ok((retainedBucket.rows.at(0)?.retentionSeconds ?? Number.POSITIVE_INFINITY) <= 48 * 60 * 60);
  const timezonePool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 3000,
    options: "-c search_path=accounts -c timezone=America/Los_Angeles",
  });
  const timezoneDatabase = createAccountsDatabase(timezonePool);
  try {
    const { rows: clockRows } = await admin.query<{ readonly now: Date }>("SELECT clock_timestamp() AS now");
    const capturedClock = clockRows.at(0)?.now;
    assert.ok(capturedClock);
    const expectedDailyRetry = Math.max(
      1,
      Math.ceil((Math.floor(capturedClock.valueOf() / 1000 / 86400) + 1) * 86400 - capturedClock.valueOf() / 1000),
    );
    const timezoneAdmission = createPostgresAdmission(timezoneDatabase.client, rateKey, 50);
    const timezoneLimited = await timezoneAdmission.admit({
      operation: "register", trustedSource: readerFixtures.source("198.51.100.207"), mailbox: readerFixtures.mailbox(newMailbox()),
    });
    assert.equal(timezoneLimited.status, "limited");
    if (timezoneLimited.status !== "limited") { throw new Error("prior daily bucket was not enforced across session time zones"); }
    assert.ok(timezoneLimited.retryAfterSeconds > 0);
    const retryDifference = Math.abs(timezoneLimited.retryAfterSeconds - expectedDailyRetry);
    assert.ok(retryDifference <= 3 ||
      (Math.min(timezoneLimited.retryAfterSeconds, expectedDailyRetry) <= 3 &&
        Math.max(timezoneLimited.retryAfterSeconds, expectedDailyRetry) >= 86397));
  } finally {
    await timezoneDatabase.close();
  }
  const priorSource = "198.51.100.202";
  await seedPriorAdmissionBucket(admin, rateKey, "deployment", "", 60, 299);
  await seedPriorAdmissionBucket(admin, rateKey, "source", priorSource, 60, 19);
  assert.equal((await left.admit({ operation: "sign-out", trustedSource: readerFixtures.source(priorSource) })).status, "admitted");
  await seedPriorAdmissionBucket(admin, rateKey, "deployment", "", 60, 300);
  const cappedDeployment = await right.admit({ operation: "sign-out", trustedSource: readerFixtures.source("198.51.100.203") });
  assert.equal(cappedDeployment.status, "limited");
  if (cappedDeployment.status !== "limited") { throw new Error("prior deployment bucket was not enforced"); }
  assert.ok(cappedDeployment.retryAfterSeconds > 0);

  // The deployment minute sorts first. The mail-day window must still determine the delay.
  const key = randomBytes(32);
  await seedPriorAdmissionBucket(admin, key, "deployment", "", 60, 300, 2);
  await seedPriorAdmissionBucket(admin, key, "mail-day", "", 86400, 50, 2);
  const both = createPostgresAdmission(peerDatabase.client, key, 50);
  const before = await readDatabaseEpoch(admin);
  const blocked = await both.admit({
    operation: "register", trustedSource: readerFixtures.source("198.51.100.215"), mailbox: readerFixtures.mailbox(newMailbox()),
  });
  const after = await readDatabaseEpoch(admin);
  assert.ok(blocked.status === "limited");
  const daySeconds = 86400;
  assert.ok([before, after].some((time) => {
    const nextMidnight = (Math.floor(time / daySeconds) + 1) * daySeconds;
    return before + blocked.retryAfterSeconds < nextMidnight + 1 &&
      after + blocked.retryAfterSeconds >= nextMidnight;
  }), "the longest blocking window determines retry using the database clock");
  const sourceKey = createHmac("sha256", key).update("source\0").update("198.51.100.215").digest();
  assert.equal(await readPersistedCount("source", sourceKey), 0);
};

const readDatabaseEpoch = async (admin: Pool): Promise<number> => {
  const { rows } = await admin.query<{ readonly epoch: number }>("SELECT date_part('epoch', clock_timestamp()) AS epoch");
  const epoch = rows.at(0)?.epoch;
  assert.ok(typeof epoch === "number" && Number.isFinite(epoch));
  return epoch;
};

const seedPriorAdmissionBucket = async (
  admin: Pool,
  key: Uint8Array,
  scope: string,
  identity: string,
  windowSeconds: number,
  count: number,
  windows = 1,
): Promise<void> => {
  const pseudonymousKey = createHmac("sha256", key).update(scope).update("\0").update(identity).digest();
  const { rows } = await admin.query<{ readonly bucketStart: string }>(
    "SELECT (floor(extract(epoch from clock_timestamp()) / $1) * $1)::bigint::text AS \"bucketStart\"",
    [windowSeconds],
  );
  const bucketStart = rows.at(0)?.bucketStart;
  assert.ok(bucketStart);
  await admin.query(
    `INSERT INTO accounts.admission_bucket (scope, pseudonymous_key, bucket_start, expires_at, count)
     SELECT $1, $2, to_timestamp($3::double precision + $4 * slot), to_timestamp($3::double precision + $4 * (slot + 1)) + interval '48 hours', $5
     FROM generate_series(0, $6::integer - 1) AS slot
     ON CONFLICT (scope, pseudonymous_key, bucket_start) DO UPDATE SET count=EXCLUDED.count, expires_at=EXCLUDED.expires_at`,
    [scope, pseudonymousKey, bucketStart, windowSeconds, count, windows],
  );
};
