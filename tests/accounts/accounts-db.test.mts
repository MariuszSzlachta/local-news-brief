import { assertPostgresAdmission } from "#accounts-admission-integration";
import { assertPostgresMailboxReservationDiagnostics, observeReservationWarnings } from "#accounts-integration/p05-mailbox-reservation.integration";
import { readerFixtures } from "#accounts-test-inputs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { after, describe, mock, test } from "node:test";
import { resolve } from "node:path";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { escapeLiteral, Pool } from "pg";
import { Kysely, PostgresDialect } from "kysely";
import nodemailer from "nodemailer";
import { z } from "zod";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import { runAccountsTransaction, transactionFailureCause } from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import { createAccountsDatabase } from "@/backend/accounts/infrastructure/accounts-database-access/accounts-database-access.adapter";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { createIdentityDatabase, type IdentityDatabase } from "@/backend/accounts/infrastructure/identity-database/identity-database.config";
import { buildIdentityOptions } from "@/backend/accounts/infrastructure/identity-options/identity-options.config";
import { createMailboxProvider } from "@/backend/accounts/infrastructure/mailbox-provider/mailbox-provider.adapter";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { createPasswordProof } from "@/backend/accounts/infrastructure/password-proof/password-proof.adapter";
import { createPostgresAdmission } from "@/backend/accounts/infrastructure/postgres-admission/postgres-admission.repository";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";
import { createPasswordRecovery } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";
import { createPasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";
import { createEnrollment } from "@/backend/accounts/application/enrollment/enrollment.use-case";
import { createReaderFormController } from "@/backend/accounts/presentation/reader-form/reader-form.controller";
import { normalizeMailbox } from "@/backend/accounts/presentation/mailbox-address/mailbox-address.rule";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { handleReaderCommand } from "@/backend/accounts/composition/reader-commands/reader-commands.composition";
import { getReaderRuntime } from "@/backend/accounts/composition/reader-runtime/reader-runtime.composition";
import { createReaderRuntimeOwner } from "@/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition";
import { readDatabaseSettings, type DatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import type { ReaderIdentitySettings } from "@/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config";
import type { DailyMailCap } from "@/backend/accounts/infrastructure/reader-ingress-settings/reader-ingress-settings.config";
import { readReaderSettings } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";
import { createCodeDelivery } from "@/backend/accounts/infrastructure/code-delivery/code-delivery.adapter";
import { readDeliverySettings, type DeliverySettings } from "@/backend/accounts/infrastructure/delivery-settings/delivery-settings.config";
import { createReaderRetention } from "@/backend/accounts/infrastructure/reader-retention/reader-retention.repository";
import type { CanonicalMailboxKey } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { MailboxOperationId, MailboxReservation, ReservationWork } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import { startAccountsTestMail } from "#accounts-test-mail";


const databaseUrl = process.env["ACCOUNTS_TEST_DATABASE_URL"];
const authSecret = randomBytes(32).toString("base64url");
const rateKeyText = randomBytes(32).toString("base64url");
const rateKey = Buffer.from(rateKeyText, "base64url");
type ReaderFixtureSettings = Readonly<{
  identity: ReaderIdentitySettings;
  database: DatabaseSettings;
  dailyMailCap: DailyMailCap;
}>;
type AccountsDatabase = ReturnType<typeof createAccountsDatabase>;
type CodeDelivery = ReturnType<typeof createCodeDelivery>;
type CodeMessage = Parameters<CodeDelivery["deliver"]>[0];

type Deferred<Value> = Readonly<{ promise: Promise<Value>; resolve: (value: Value) => void }>;
type MessageCapture = Readonly<{
  delivery: CodeDelivery;
  codeAt: (index: number, mailbox: string) => Promise<string>;
}>;
type Fixture = Readonly<{
  admin: Pool;
  peerPool: Pool;
  appDatabase: AccountsDatabase;
  peerDatabase: AccountsDatabase;
  identityDatabase: ReturnType<typeof createIdentityDatabase>;
  identityResources: AsyncDisposableStack;
  settings: ReaderFixtureSettings;
  roleName: string;
}>;

const registerCase = async (name: string, run: () => Promise<void>): Promise<void> => {
  await test(name, run).catch(() => undefined);
};

const createDeferred = <Value,>(): Deferred<Value> => Promise.withResolvers<Value>();
const createMessageCapture = (messageCount: number): MessageCapture => {
  const messages = Array.from({ length: messageCount }, () => createDeferred<CodeMessage>());
  const pendingMessages = messages.values();
  const deliver: CodeDelivery["deliver"] = async (message) => {
    pendingMessages.next().value?.resolve(message);
    return "sent";
  };
  const delivery: CodeDelivery = { deliver, close: async () => {} };
  const codeAt = async (index: number, mailbox: string): Promise<string> => {
    const message = await messages.at(index)?.promise;
    assert.ok(message, "expected captured message " + index);
    assert.equal(message.email === mailbox, true, "captured proof recipient matches its requested mailbox");
    return message.code;
  };
  return { delivery, codeAt };
};

const failOnDb = (): string => {
  if (!databaseUrl || !(databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://"))) {
    throw new Error("Set ACCOUNTS_TEST_DATABASE_URL to a disposable accounts_test_* PostgreSQL database.");
  }
  const parsed = new URL(databaseUrl);
  if (!decodeURIComponent(parsed.pathname.slice(1)).startsWith("accounts_test_")) {
    throw new Error("The test database name must begin with accounts_test_.");
  }
  return databaseUrl;
};

const appConnectionString = (base: string, user: string, password: string): string => {
  const parsed = new URL(base);
  const credentials = encodeURIComponent(user) + ":" + encodeURIComponent(password) + "@";
  return parsed.protocol + "//" + credentials + parsed.host + parsed.pathname + parsed.search;
};
const fixtureEnvironment = (connectionString: string): NonNullable<Parameters<typeof readReaderSettings>[0]> => ({
    ACCOUNTS_TIER: "local",
    ACCOUNTS_APP_ORIGIN: "http://localhost:3000",
    ACCOUNTS_PUBLIC_REGISTRATION: "true",
    ACCOUNTS_DATABASE_URL: connectionString,
    ACCOUNTS_DATABASE_CA: "",
    ACCOUNTS_SMTP_HOST: "127.0.0.1",
    ACCOUNTS_SMTP_PORT: "2525",
    ACCOUNTS_SMTP_USER: "",
    ACCOUNTS_SMTP_SECRET: "",
    ACCOUNTS_SMTP_SENDER: "brief@example.test",
    BETTER_AUTH_SECRET: authSecret,
    ACCOUNTS_RATE_KEY: rateKeyText,
    ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X-Verified-Client-IP",
    ACCOUNTS_DAILY_MAIL_CAP: "50",
});
const readFixtureDelivery = (port: number): DeliverySettings => {
  const delivery = readDeliverySettings({
    ACCOUNTS_SMTP_HOST: "127.0.0.1",
    ACCOUNTS_SMTP_PORT: String(port),
    ACCOUNTS_SMTP_SENDER: "brief@example.test",
  }, readAccountsTier({ ACCOUNTS_TIER: "local" }));
  assert.equal(delivery.status, "valid");
  return delivery.settings;
};
const createFixtureDelivery = (port: number): CodeDelivery => createCodeDelivery(readFixtureDelivery(port));
const readFixtureSettings = (connectionString: string): ReaderFixtureSettings => {
  const result = readReaderSettings(fixtureEnvironment(connectionString));
  assert.ok(result.identity && result.admission && result.database.status === "valid",
    "Test reader settings failed validation for: " + result.issues.map(({ field, code }) => field + "/" + code).join(", "));
  return { identity: result.identity, database: result.database.settings, dailyMailCap: result.admission.dailyMailCap };
};
const withoutPostgresUriPort = (connectionString: string): string => {
  const target = new URL(connectionString);
  const credentials = target.password.length > 0
    ? target.username + ":" + target.password + "@"
    : target.username + "@";
  return target.protocol + "//" + credentials + target.hostname + target.pathname + target.search + target.hash;
};
const verifyPortlessPostgresTarget = (
  connectionString: string,
  expectedDatabase: string,
  port: number,
): void => {
  const portlessTarget = new URL(withoutPostgresUriPort(connectionString));
  assert.equal(portlessTarget.port, "");
  const source = `
    import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
    import { readDatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";
    import { createIdentityDatabase } from "@/backend/accounts/infrastructure/identity-database/identity-database.config";
    const result = readDatabaseSettings({
      connectionString: process.env["ACCOUNTS_DATABASE_URL"],
      connectionStringField: "ACCOUNTS_DATABASE_URL",
    }, readAccountsTier({ ACCOUNTS_TIER: "local" }));
    if (result.status !== "valid") throw new Error("portless fixture settings were rejected");
    if (new URL(result.settings.target.connectionString).port !== "") {
      throw new Error("validated settings added a port to the portless target");
    }
    await using resources = new AsyncDisposableStack();
    const database = createIdentityDatabase(result.settings, resources);
    try {
      const { rows } = await database.pool.query("SELECT current_database() AS name");
      if (rows.at(0)?.name !== process.env["ACCOUNTS_TEST_EXPECTED_DATABASE"]) {
        throw new Error("portless fixture connected to an unexpected database");
      }
    } finally {
      await resources.disposeAsync();
    }
  `;
  try {
    execFileSync(process.execPath, [
      "--conditions=react-server",
      "--import",
      "./ai/skills/shared/contracts/node-source-aliases.ts",
      "--input-type=module",
      "-e",
      source,
    ], {
      encoding: "utf8",
      env: {
        ...process.env,
        ACCOUNTS_DATABASE_URL: portlessTarget.toString(),
        ACCOUNTS_TIER: "local",
        ACCOUNTS_TEST_EXPECTED_DATABASE: expectedDatabase,
        PGPORT: String(port),
      },
    });
  } catch {
    assert.fail("Validated portless PostgreSQL settings did not resolve through the child PGPORT.");
  }
};
const newMailbox = (): string => "reader-" + randomBytes(8).toString("hex") + "@example.test";
const definiteWork = <Value,>(value: Value): Readonly<{ status: "definite"; value: Value }> => ({ status: "definite", value });
const uncertainWork = (): Readonly<{ status: "uncertain" }> => ({ status: "uncertain" });
const cookiePair = (cookie: string): string => { const separator = cookie.indexOf(";"); return separator < 0 ? cookie : cookie.slice(0, separator); };

const dropFixtureObjects = async (admin: Pool, roleName: string): Promise<void> => {
  try {
    await admin.query("DROP SCHEMA IF EXISTS accounts CASCADE");
    await admin.query("DROP ROLE IF EXISTS \"" + roleName + "\"");
  } finally {
    await admin.end();
  }
};

const createFixture = async (): Promise<Fixture> => {
  const admin = new Pool({ connectionString: failOnDb(), max: 4, connectionTimeoutMillis: 3000 });
  const roleName = "brief_test_" + randomBytes(8).toString("hex");
  try {
    const { rows } = await admin.query<{ readonly name: string; readonly exists: boolean }>(
      "SELECT current_database() AS name, EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name='accounts') AS exists",
    );
    assert.match(rows[0]?.name ?? "", /^accounts_test_/);
    assert.equal(rows[0]?.exists, false, "fixture schema must be absent before migration");
  } catch (error: unknown) {
    await admin.end();
    throw error;
  }
  const appPassword = randomBytes(24).toString("hex");
  try {
    await admin.query("CREATE ROLE \"" + roleName + "\" LOGIN PASSWORD '" + appPassword + "'");
    const migration = await readFile(resolve(process.cwd(), "db/migrations/001-accounts.sql"), "utf8");
    await admin.query(migration);
    await admin.query(await readFile(resolve(process.cwd(), "db/migrations/002-accounts-retention.sql"), "utf8"));
    await admin.query("GRANT USAGE ON SCHEMA accounts TO \"" + roleName + "\"");
    await admin.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA accounts TO \"" + roleName + "\"");
    await admin.query(await readFile(resolve(process.cwd(), "db/migrations/003-accounts-installation.sql"), "utf8"));
  } catch (error: unknown) {
    await dropFixtureObjects(admin, roleName);
    throw error;
  }
  const settings = readFixtureSettings(appConnectionString(failOnDb(), roleName, appPassword));
  const targetUrl = new URL(settings.database.target.connectionString);
  const databaseName = decodeURIComponent(targetUrl.pathname.slice(1));
  const pgPort = settings.database.target.port ?? Number(process.env["PGPORT"] ?? "5432");
  if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535) {
    throw new Error("Test PostgreSQL port must be a valid loopback port.");
  }
  const appPool = new Pool({ connectionString: settings.database.target.connectionString, max: 4, connectionTimeoutMillis: 3000, options: "-c search_path=accounts" });
  const peerPool = new Pool({ connectionString: settings.database.target.connectionString, max: 4, connectionTimeoutMillis: 3000, options: "-c search_path=accounts" });
  const appDatabase = createAccountsDatabase(appPool);
  const peerDatabase = createAccountsDatabase(peerPool);
  const identityResources = new AsyncDisposableStack();
  try {
    const identityDatabase = createIdentityDatabase(settings.database, identityResources);
    verifyPortlessPostgresTarget(settings.database.target.connectionString, databaseName, pgPort);
    const { rows: privileges } = await admin.query<{ readonly canCreate: boolean }>(
      "SELECT has_schema_privilege($1, 'accounts', 'CREATE') AS \"canCreate\"", [roleName],
    );
    assert.equal(privileges[0]?.canCreate, false);
    return {
      admin, peerPool, appDatabase, peerDatabase, identityDatabase, identityResources,
      settings, roleName,
    };
  } catch (error: unknown) {
    await Promise.allSettled([identityResources.disposeAsync(), appDatabase.close(), peerDatabase.close()]);
    await dropFixtureObjects(admin, roleName);
    throw error;
  }
};

const closeFixture = async (fixture: Fixture): Promise<void> => {
  await Promise.allSettled([
    fixture.identityResources.disposeAsync(),
    fixture.appDatabase.close(),
    fixture.peerDatabase.close(),
  ]);
  await dropFixtureObjects(fixture.admin, fixture.roleName);
};
type MaintenanceConnection = Readonly<{
  readonly pool: Pool;
  readonly database: AccountsDatabase["client"];
  readonly connectionString: string;
  readonly close: () => Promise<void>;
}>;
const createMaintenanceConnection = async (admin: Pool): Promise<MaintenanceConnection> => {
  const roleName = "brief_maintenance_" + randomBytes(6).toString("hex");
  const password = randomBytes(24).toString("hex");
  const connectionString = appConnectionString(failOnDb(), roleName, password);
  await admin.query("CREATE ROLE \"" + roleName + "\" LOGIN PASSWORD '" + password + "'");
  try {
    await admin.query("GRANT USAGE ON SCHEMA accounts TO \"" + roleName + "\"");
    await admin.query('GRANT SELECT, DELETE ON accounts."user", accounts.session, accounts.verification, accounts.admission_bucket, accounts.mailbox_operation TO "' + roleName + '"');
    await admin.query('GRANT SELECT ON accounts.pending_retention_cursor, accounts.installation TO "' + roleName + '"');
    await admin.query("GRANT INSERT ON accounts.mailbox_operation TO \"" + roleName + "\"");
    await admin.query("GRANT UPDATE ON accounts.pending_retention_cursor TO \"" + roleName + "\"");
    const pool = new Pool({
      connectionString,
      max: 2,
      connectionTimeoutMillis: 3000,
      options: "-c search_path=accounts",
    });
    const database = createAccountsDatabase(pool);
    return {
      pool,
      database: database.client,
      connectionString,
      close: async () => {
        try {
          await database.close();
        } finally {
          await admin.query("DROP OWNED BY \"" + roleName + "\"");
          await admin.query("DROP ROLE \"" + roleName + "\"");
        }
      },
    };
  } catch (error: unknown) {
    await admin.query("DROP OWNED BY \"" + roleName + "\"");
    await admin.query("DROP ROLE IF EXISTS \"" + roleName + "\"");
    throw error;
  }
};

await describe("Accounts storage integration", { concurrency: false }, async () => {
  const fixture = await createFixture();
  after(async () => closeFixture(fixture));
  const { admin, peerPool, appDatabase, peerDatabase, settings, identityDatabase, roleName } = fixture;

await registerCase("uninitialized identity database closes its pool", async () => {
  await using unopenedResources = new AsyncDisposableStack();
  const unopened = createIdentityDatabase(settings.database, unopenedResources);
  try {
    assert.equal(unopened.pool.totalCount, 0);
    await unopenedResources.disposeAsync();
    assert.equal(unopened.pool.totalCount, 0);
    await assert.rejects(unopened.pool.query("SELECT 1"));
  } finally {
    await unopenedResources.disposeAsync();
  }
});

await registerCase("active and partial runtime resources have one owner", async () => {
  type OpenCore = Readonly<{ database: IdentityDatabase; pid: number }>;
  await using resources = new AsyncDisposableStack();
  const mail = await startAccountsTestMail();
  resources.defer(mail.close);

  const connectionCount = async (pid: number): Promise<number> => {
    const result = await admin.query<{ readonly count: number }>(
      "SELECT count(*)::int AS count FROM pg_stat_activity WHERE pid=$1",
      [pid],
    );
    return result.rows[0]?.count ?? 0;
  };
  const waitForDisconnect = async ({ database, pid }: OpenCore): Promise<void> => {
    assert.equal(database.pool.totalCount, 0, "the owner drained all clients in this pool");
    const deadline = AbortSignal.timeout(2000);
    while (!deadline.aborted) {
      if (await connectionCount(pid) === 0) {
        return;
      }
      await delay(20);
    }
    assert.fail("PostgreSQL still reports a live backend after owner disposal");
  };
  const partiallyOpened = Promise.withResolvers<OpenCore>();
  const failFirstAcquisition = Promise.withResolvers<void>();
  const attempts = (["fail-after-checkout", "ready"] as const).values();
  const openPool = mock.fn(async (ownedResources: AsyncDisposableStack): Promise<OpenCore> => {
    const attempt = attempts.next();
    assert.equal(attempt.done, false, "there are only two allowed core allocations");
    const database = createIdentityDatabase(settings.database, ownedResources);
    const backend = await database.pool.query<{ readonly pid: number }>("SELECT pg_backend_pid() AS pid");
    const pid = backend.rows[0]?.pid;
    assert.ok(pid, "pool acquired one independently observable PostgreSQL connection");
    if (attempt.value === "fail-after-checkout") {
      partiallyOpened.resolve({ database, pid });
      await failFirstAcquisition.promise;
      throw new Error("Controlled fixture failure after PostgreSQL checkout");
    }
    return { database, pid };
  });
  const closeTransport = mock.fn((transport: CodeDelivery): Promise<void> => transport.close());
  const openTransport = mock.fn((ownedResources: AsyncDisposableStack): CodeDelivery => {
    const transport = createFixtureDelivery(mail.port);
    ownedResources.defer(() => closeTransport(transport));
    return transport;
  });
  const owner = createReaderRuntimeOwner({ acquireCore: openPool, acquireDelivery: openTransport });
  try {
    const coldAttempt = Promise.all(Array.from({ length: 32 }, () => owner.core()));
    const partial = await Promise.race([
      partiallyOpened.promise,
      coldAttempt.then(() => assert.fail("the first attempt must acquire a real PostgreSQL backend")),
    ]);
    assert.equal(openPool.mock.callCount(), 1);
    assert.equal(await connectionCount(partial.pid), 1);
    failFirstAcquisition.resolve();
    assert.ok((await coldAttempt).every(({ status }) => status === "unavailable"));
    await waitForDisconnect(partial);
    assert.equal(openTransport.mock.callCount(), 0, "core failure never constructs SMTP");

    const coreReads = await Promise.all(Array.from({ length: 32 }, () => owner.core()));
    const core = coreReads[0];
    assert.equal(core?.status, "ready");
    assert.ok(coreReads.every((read) => read.status === "ready" && read.value === core.value));
    assert.equal(await connectionCount(core.value.pid), 1);

    const deliveryReads = await Promise.all(Array.from({ length: 32 }, () => owner.delivery()));
    const mailResource = deliveryReads[0];
    assert.equal(mailResource?.status, "ready");
    assert.ok(deliveryReads.every((read) => read.status === "ready" && read.value === mailResource.value));
    const mailbox = newMailbox();
    assert.equal(await mailResource.value.deliver({ email: mailbox, code: "12345678", expiresInSeconds: 600 }), "sent");
    assert.deepEqual(await readdir(mail.directory), [mailbox]);

    const closing = owner.close();
    assert.equal(owner.close(), closing);
    assert.deepEqual(await closing, { status: "closed" });
    await waitForDisconnect(core.value);
    assert.deepEqual(await owner.core(), { status: "unavailable" });
    assert.deepEqual(await owner.delivery(), { status: "unavailable" });
    assert.equal(openPool.mock.callCount(), 2);
    assert.equal(openTransport.mock.callCount(), 1);
    assert.equal(closeTransport.mock.callCount(), 1);
  } finally {
    failFirstAcquisition.resolve();
    await owner.close();
  }
});

const trustedCa = process.env["ACCOUNTS_TEST_TLS_TRUSTED_CA"];
const unrelatedCa = process.env["ACCOUNTS_TEST_TLS_UNRELATED_CA"];
if (trustedCa !== undefined || unrelatedCa !== undefined) {
  assert.ok(trustedCa && unrelatedCa, "both test certificate authorities are required");
  await registerCase("PostgreSQL connects only with the intended trust", async () => {
    const openIdentityDatabase = (ca: string, resources: AsyncDisposableStack): ReturnType<typeof createIdentityDatabase> => {
      const decoded = readDatabaseSettings({
        connectionString: settings.database.target.connectionString,
        connectionStringField: "ACCOUNTS_DATABASE_URL",
        ca,
      }, readAccountsTier({ ACCOUNTS_TIER: "staging" }));
      assert.equal(decoded.status, "valid");
      return createIdentityDatabase(decoded.settings, resources);
    };
    await using resources = new AsyncDisposableStack();
    const trusted = openIdentityDatabase(trustedCa, resources);
    const untrusted = openIdentityDatabase(unrelatedCa, resources);
    const actual = await trusted.pool.query<{ readonly name: string; readonly ssl: boolean }>(
      "SELECT current_database() AS name, ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
    );
    assert.deepEqual(actual.rows, [{ name: decodeURIComponent(new URL(failOnDb()).pathname.slice(1)), ssl: true }]);
    await assert.rejects(untrusted.pool.query("SELECT current_database()"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
    assert.equal(untrusted.pool.totalCount, 0, "an unrelated CA does not establish a usable PostgreSQL connection");
  });
}

await registerCase("maintenance prunes only eligible bounded rows", async () => {
  const capture = createMessageCapture(5);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const enrollmentReservation = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const fixturePrefix = "retention-" + randomBytes(5).toString("hex");
  const pendingMailbox = fixturePrefix + "-renewed@example.test";
  const selectedRenewalMailbox = fixturePrefix + "-selected-renewal@example.test";
  const selectedVerificationMailbox = fixturePrefix + "-selected-verification@example.test";
  const recentMailbox = fixturePrefix + "-recent@example.test";
  const reservedMailbox = fixturePrefix + "-reserved@example.test";
  const uncertainMailbox = fixturePrefix + "-uncertain@example.test";
  const activeMailbox = fixturePrefix + "-active@example.test";
  const password = "retention-active-password!8";
  const legacyMailbox = fixturePrefix + "-old-001!legacy@example.test";
  assert.deepEqual(normalizeMailbox(legacyMailbox), { status: "invalid" }, "legacy fixture is outside current registration grammar");
  const oldMailboxes = Array.from({ length: 260 }, (_, index) => index === 0
    ? legacyMailbox
    : fixturePrefix + "-old-" + String(index + 1).padStart(3, "0") + "@example.test");

  const renewedPending = await provider.createPending(readerFixtures.mailbox(pendingMailbox));
  assert.equal(renewedPending.status, "completed");
  if (renewedPending.status !== "completed") { throw new Error("renewed pending fixture was not created"); }
  const recentPending = await provider.createPending(readerFixtures.mailbox(recentMailbox));
  assert.equal(recentPending.status, "completed");
  if (recentPending.status !== "completed") { throw new Error("recent pending fixture was not created"); }
  const reservedPending = await provider.createPending(readerFixtures.mailbox(reservedMailbox));
  assert.equal(reservedPending.status, "completed");
  if (reservedPending.status !== "completed") { throw new Error("reserved pending fixture was not created"); }
  const uncertainPending = await provider.createPending(readerFixtures.mailbox(uncertainMailbox));
  assert.equal(uncertainPending.status, "completed");
  if (uncertainPending.status !== "completed") { throw new Error("uncertain pending fixture was not created"); }
  const activePending = await provider.createPending(readerFixtures.mailbox(activeMailbox));
  assert.equal(activePending.status, "completed");
  if (activePending.status !== "completed") { throw new Error("active fixture was not created"); }
  const selectedRenewalPending = await provider.createPending(readerFixtures.mailbox(selectedRenewalMailbox));
  assert.equal(selectedRenewalPending.status, "completed");
  if (selectedRenewalPending.status !== "completed") { throw new Error("post-selection renewal fixture was not created"); }
  const selectedVerificationPending = await provider.createPending(readerFixtures.mailbox(selectedVerificationMailbox));
  assert.equal(selectedVerificationPending.status, "completed");
  if (selectedVerificationPending.status !== "completed") { throw new Error("post-selection verification fixture was not created"); }

  await admin.query(
    'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'25 hours\' WHERE email IN ($1, $2)',
    [pendingMailbox, reservedMailbox],
  );
  await admin.query(
    'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'25 hours\' WHERE email=$1',
    [uncertainMailbox],
  );
  await admin.query(
    'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'25 hours\' WHERE email IN ($1, $2)',
    [selectedRenewalMailbox, selectedVerificationMailbox],
  );
  const { rows: agingStartRows } = await admin.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
  const agingStart = agingStartRows.at(0)?.timestamp;
  assert.ok(agingStart);

  const activeConfirmationIssued = await provider.requestConfirmation(readerFixtures.mailbox(activeMailbox));
  assert.equal(activeConfirmationIssued, "accepted");
  const activeConfirmation = await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox: activeMailbox,
    code: await capture.codeAt(0, activeMailbox), newPassword: password,
  }));
  assert.equal(activeConfirmation.status, "accepted");
  assert.equal(await provider.requestRecovery(readerFixtures.mailbox(activeMailbox)), "accepted");
  const activeSignIn = await provider.openSession(readerFixtures.credentials(activeMailbox, password));
  assert.equal(activeSignIn.status, "confirmed");
  if (activeSignIn.status !== "confirmed") { throw new Error("active fixture did not sign in"); }
  const activeCookie = activeSignIn.receipt.artifact.line;
  assert.ok(activeCookie);
  const activeContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(activeCookie)]];
  assert.equal((await provider.bindCurrentReader(activeContext)()).status, "authenticated");

  await admin.query(
    `INSERT INTO accounts."user" (name,email,"emailVerified","createdAt","updatedAt")
     SELECT 'Reader', email, false,
       clock_timestamp()-interval '26 hours' - ((261 - ordinal) * interval '1 hour'),
       clock_timestamp()-interval '26 hours' - ((261 - ordinal) * interval '1 hour')
     FROM unnest($1::text[]) WITH ORDINALITY AS fixture(email, ordinal)`,
    [oldMailboxes],
  );
  await admin.query(
    `INSERT INTO accounts.session ("expiresAt",token,"createdAt","updatedAt","userId")
     SELECT clock_timestamp()-interval '1 hour', $2 || '-' || item::text,
       clock_timestamp()-interval '13 hours', clock_timestamp()-interval '13 hours', $1
     FROM generate_series(1,260) AS fixture(item)`,
    [activePending.value.readerId, fixturePrefix + "-expired-session"],
  );
  const expiredProofIdentifiers = Array.from({ length: 260 }, (_, index) =>
    fixturePrefix + "-expired-proof-" + String(index + 1).padStart(3, "0"));
  await admin.query(
    `INSERT INTO accounts.verification (identifier,value,"expiresAt","createdAt","updatedAt")
     SELECT identifier, 'expired-fixture', clock_timestamp()-interval '1 hour',
       clock_timestamp()-interval '13 hours', clock_timestamp()-interval '13 hours'
     FROM unnest($1::text[]) AS fixture(identifier)`,
    [expiredProofIdentifiers],
  );

  const enrollment = createEnrollment({ enrollmentOpen: true, reservation: enrollmentReservation, identity: provider });
  const renewalAdmission = await createPostgresAdmission(appDatabase.client, rateKey, settings.dailyMailCap).admit({
    operation: "register",
    trustedSource: readerFixtures.source("198.51.100.241"),
    mailbox: readerFixtures.mailbox(pendingMailbox),
  });
  assert.equal(renewalAdmission.status, "admitted");
  const renewal = await enrollment.register(readerFixtures.command({ operation: "register", email: pendingMailbox }));
  assert.equal(renewal.status, "sent");
  const renewedPendingAfterEnrollment = await admin.query<{
    readonly id: string;
    readonly updatedAt: Date;
    readonly verified: boolean;
  }>(
    'SELECT id,"updatedAt" AS "updatedAt","emailVerified" AS verified FROM accounts."user" WHERE email=$1',
    [pendingMailbox],
  );
  assert.equal(renewedPendingAfterEnrollment.rows.at(0)?.id, renewedPending.value.readerId,
    "a real admitted enrollment reissue preserves the same UUID");
  assert.equal(renewedPendingAfterEnrollment.rows.at(0)?.verified, false);
  assert.ok((renewedPendingAfterEnrollment.rows.at(0)?.updatedAt.getTime() ?? 0) > agingStart.getTime(),
    "real enrollment reissue persists new pending activity");
  assert.equal(await capture.codeAt(2, pendingMailbox).then((code) => code.length), 8);
  assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(selectedVerificationMailbox)), "accepted");
  assert.equal(await capture.codeAt(3, selectedVerificationMailbox).then((code) => code.length), 8);
  const expiredAdmissionKeys = Array.from({ length: 260 }, () => randomBytes(32));
  await admin.query(
    `INSERT INTO accounts.admission_bucket (scope,pseudonymous_key,bucket_start,expires_at,count)
     SELECT $1, key, clock_timestamp()-interval '2 hours', clock_timestamp()-interval '1 hour', 1
     FROM unnest($2::bytea[]) AS fixture(key)`,
    [fixturePrefix + "-expired", expiredAdmissionKeys],
  );
  assert.equal((await admin.query(
    "SELECT 1 FROM accounts.admission_bucket WHERE scope=$1 AND expires_at<=clock_timestamp()",
    [fixturePrefix + "-expired"],
  )).rowCount, 260, "the fixture contains more than one expired-admission batch");
  const liveAdmissionKey = randomBytes(32);
  await admin.query(
    "INSERT INTO accounts.admission_bucket (scope,pseudonymous_key,bucket_start,expires_at,count) VALUES ($1,$2,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour',1)",
    [fixturePrefix + "-current", liveAdmissionKey],
  );

  const maintenanceConnection = await createMaintenanceConnection(admin);
  const maintenanceReservation = createPostgresMailboxReservation(maintenanceConnection.database, rateKey);
  const interleavedReservation: MailboxReservation = {
    async runExclusive<Value>(
      mailbox: CanonicalMailboxKey,
      work: ReservationWork<Value>,
    ): Promise<
      | Readonly<{ readonly status: "completed"; readonly value: Value }>
      | Readonly<{ readonly status: "busy" }>
      | Readonly<{ readonly status: "unavailable" }>
    > {
      if (mailbox === selectedRenewalMailbox) {
        const renewed = await enrollment.register(readerFixtures.command({ operation: "register", email: selectedRenewalMailbox }));
        assert.equal(renewed.status, "sent", "a real application renewal can run after candidate selection");
        assert.equal(await capture.codeAt(4, selectedRenewalMailbox).then((code) => code.length), 8);
      }
      if (mailbox === selectedVerificationMailbox) {
        const confirmed = await enrollment.confirm(readerFixtures.command({
          operation: "confirm",
          email: selectedVerificationMailbox,
          code: await capture.codeAt(3, selectedVerificationMailbox),
          password: "retention-selected-verification-password!8",
        }));
        assert.equal(confirmed.status, "confirmed", "a real confirmation can complete after candidate selection");
        await admin.query(
          'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'25 hours\' WHERE email=$1',
          [selectedVerificationMailbox],
        );
      }
      return maintenanceReservation.runExclusive(mailbox, work);
    },
  };
  const retention = createReaderRetention(maintenanceConnection.database, interleavedReservation);
  const inFlightEntered = Promise.withResolvers<void>();
  const releaseInFlight = Promise.withResolvers<Readonly<{ readonly status: "definite"; readonly value: boolean }>>();
  const heldReservation = createPostgresMailboxReservation(peerDatabase.client, rateKey).runExclusive(readerFixtures.mailbox(reservedMailbox), async () => {
    inFlightEntered.resolve();
    return releaseInFlight.promise;
  });
  try {
    await inFlightEntered.promise;
    const uncertainReservation = await enrollmentReservation.runExclusive(readerFixtures.mailbox(uncertainMailbox), async () => uncertainWork());
    assert.equal(uncertainReservation.status, "unavailable");

    const firstCounts = await retention.prune();
    assert.deepEqual(firstCounts, {
      pendingAccounts: 250,
      verificationRecords: 250,
      sessions: 250,
      admissionBuckets: 250,
    }, "each cleanup category removes one bounded batch independently");
    const firstPendingRows = await admin.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts."user" WHERE email=ANY($1::text[])', [oldMailboxes],
    );
    assert.equal(firstPendingRows.rows.at(0)?.count, 10);
    const firstSurvivingPendingRows = await admin.query<{ readonly email: string }>(
      'SELECT email FROM accounts."user" WHERE email=ANY($1::text[]) ORDER BY "updatedAt", id',
      [oldMailboxes],
    );
    assert.deepEqual(firstSurvivingPendingRows.rows.map(({ email }) => email), oldMailboxes.slice(250));
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email=$1 AND "emailVerified"=false', [reservedMailbox],
    )).rowCount, 1, "an in-flight reservation protects its old pending reader");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email=$1 AND "emailVerified"=false', [uncertainMailbox],
    )).rowCount, 1, "an uncertain reservation protects its old pending reader");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts.mailbox_operation WHERE mailbox_key=$1',
      [createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(uncertainMailbox).digest()],
    )).rowCount, 1, "uncertain ownership remains durable for operator reconciliation");

    const secondCounts = await retention.prune();
    assert.deepEqual(secondCounts, {
      pendingAccounts: 10,
      verificationRecords: 10,
      sessions: 10,
      admissionBuckets: 10,
    }, "the second run removes the remaining eligible rows while both reservations remain held");
    const renewedAfterSelection = await admin.query<{ readonly updatedAt: Date; readonly verified: boolean }>(
      'SELECT "updatedAt" AS "updatedAt", "emailVerified" AS verified FROM accounts."user" WHERE email=$1',
      [selectedRenewalMailbox],
    );
    assert.equal(renewedAfterSelection.rows.at(0)?.verified, false);
    assert.ok((renewedAfterSelection.rows.at(0)?.updatedAt.getTime() ?? 0) > agingStart.getTime(),
      "post-selection application renewal protects the refreshed pending reader");
    const verifiedAfterSelection = await admin.query<{ readonly updatedAt: Date; readonly verified: boolean }>(
      'SELECT "updatedAt" AS "updatedAt", "emailVerified" AS verified FROM accounts."user" WHERE email=$1',
      [selectedVerificationMailbox],
    );
    assert.equal(verifiedAfterSelection.rows.at(0)?.verified, true);
    assert.ok((verifiedAfterSelection.rows.at(0)?.updatedAt.getTime() ?? Number.POSITIVE_INFINITY) < agingStart.getTime(),
      "an aged verified reader survives even after it was selected while pending");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email=ANY($1::text[])', [oldMailboxes],
    )).rowCount, 0);
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts.mailbox_operation WHERE mailbox_key IN ($1,$2)',
      [
        createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(reservedMailbox).digest(),
        createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(uncertainMailbox).digest(),
      ],
    )).rowCount, 2);
    releaseInFlight.resolve(definiteWork(true));
    assert.equal((await heldReservation).status, "completed");

    const uncertainMailboxKey = createHmac("sha256", rateKey)
      .update("accounts/mailbox-reservation/v1\0").update(uncertainMailbox).digest();
    const uncertainOperation = await admin.query<{ readonly operation_id: string }>(
      "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [uncertainMailboxKey],
    );
    assert.ok(uncertainOperation.rows.at(0)?.operation_id);
    assert.equal((await admin.query(
      "DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2",
      [uncertainMailboxKey, uncertainOperation.rows.at(0)?.operation_id],
    )).rowCount, 1, "the fixture removes the uncertainty marker only after authorized state review");

    const finalCounts = await retention.prune();
    assert.deepEqual(finalCounts, {
      pendingAccounts: 2,
      verificationRecords: 0,
      sessions: 0,
      admissionBuckets: 0,
    });
    const legacy = await admin.query('SELECT id FROM accounts."user" WHERE email=$1', [legacyMailbox]);
    assert.equal(legacy.rowCount, 0, "retention accepts the stored canonical key without applying current registration grammar");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email=ANY($1::text[])', [[pendingMailbox, recentMailbox, activeMailbox]],
    )).rowCount, 3, "renewed, recent, and active account states survive cleanup");
    assert.equal((await admin.query(
      "SELECT 1 FROM accounts.session WHERE token=$1",
      [fixturePrefix + "-expired-session-260"],
    )).rowCount, 0);
    assert.equal((await provider.bindCurrentReader(activeContext)()).status, "authenticated",
      "the active reader session survives the expired-session batch deletes");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts.verification WHERE identifier LIKE \'%\' || $1 || \'%\' AND "expiresAt">clock_timestamp()',
      [activeMailbox],
    )).rowCount, 1, "the active reader's current proof survives expired-proof cleanup");
    assert.equal((await admin.query(
      "SELECT 1 FROM accounts.admission_bucket WHERE scope=$1 AND pseudonymous_key=$2",
      [fixturePrefix + "-current", liveAdmissionKey],
    )).rowCount, 1, "the current admission bucket survives expired-bucket cleanup");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email IN ($1,$2)', [reservedMailbox, uncertainMailbox],
    )).rowCount, 0, "reserved candidates become eligible only after their claims are released or reconciled");
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE email=ANY($1::text[])',
      [[selectedRenewalMailbox, selectedVerificationMailbox]],
    )).rowCount, 2, "post-selection renewal and verification are preserved");
    const installation = await admin.query<{ readonly installation_id: string }>(
      "SELECT installation_id FROM accounts.installation",
    );
    const installationId = installation.rows.at(0)?.installation_id;
    assert.ok(installationId);
    const cliOutput = execFileSync("npm", ["run", "--silent", "accounts:prune"], {
      encoding: "utf8",
      env: {
        ...process.env,
        ACCOUNTS_DATABASE_URL: settings.database.target.connectionString,
        ACCOUNTS_MAINTENANCE_DATABASE_URL: maintenanceConnection.connectionString,
        ACCOUNTS_MAINTENANCE_INSTALLATION_ID: installationId,
        ACCOUNTS_RATE_KEY: rateKeyText,
        ACCOUNTS_TIER: "local",
        ACCOUNTS_DATABASE_CA: "",
      },
    });
    assert.equal(cliOutput.trim(), JSON.stringify({
      pendingAccounts: 0,
      verificationRecords: 0,
      sessions: 0,
      admissionBuckets: 0,
    }), "the explicit CLI reports aggregate counts against the disposable maintenance role");
  } finally {
    releaseInFlight.resolve(definiteWork(true));
    try {
      assert.equal((await heldReservation).status, "completed");
    } finally {
      await maintenanceConnection.close();
    }
  }
});

await registerCase("maintenance keeps output private on transaction failure", async () => {
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, createMessageCapture(0).delivery.deliver);
  const mailbox = newMailbox();
  const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.equal(pending.status, "completed");
  if (pending.status !== "completed") { throw new Error("Pending account setup failed."); }
  await admin.query(
    'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'28 hours\' WHERE id=$1',
    [pending.value.readerId],
  );

  const maintenanceConnection = await createMaintenanceConnection(admin);
  const reservation = createPostgresMailboxReservation(maintenanceConnection.database, rateKey);
  const pendingDeleteObserved = Promise.withResolvers<boolean>();
  const commitAcknowledgementLost = Promise.withResolvers<boolean>();
  const retentionDatabase = new Kysely<AccountsDatabaseSchema>({
    dialect: new PostgresDialect({ pool: maintenanceConnection.pool }),
    log: async (event) => {
      if (event.level !== "query") { return; }
      const statement = event.query.sql.toLowerCase();
      if (statement.includes('delete from "accounts"."user"')) {
        pendingDeleteObserved.resolve(true);
      }
      const deleteWasObserved = await Promise.race([
        pendingDeleteObserved.promise,
        Promise.resolve(false),
      ]);
      if (statement === "commit" && deleteWasObserved) {
        commitAcknowledgementLost.resolve(true);
        throw new Error("fixture lost pending-delete commit acknowledgement");
      }
    },
  });
  const retention = createReaderRetention(retentionDatabase, reservation);
  const mailboxKey = createHmac("sha256", rateKey)
    .update("accounts/mailbox-reservation/v1\0")
    .update(mailbox)
    .digest();
  try {
    await assert.rejects(() => retention.prune());
    assert.equal(await Promise.race([pendingDeleteObserved.promise, Promise.resolve(false)]), true);
    assert.equal(await Promise.race([commitAcknowledgementLost.promise, Promise.resolve(false)]), true);
    assert.equal((await admin.query(
      'SELECT 1 FROM accounts."user" WHERE id=$1', [pending.value.readerId],
    )).rowCount, 0);
    assert.equal((await admin.query(
      "SELECT 1 FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey],
    )).rowCount, 1);
    const competingWorkRan = Promise.withResolvers<boolean>();
    const competingReservation = await createPostgresMailboxReservation(peerDatabase.client, rateKey)
      .runExclusive(readerFixtures.mailbox(mailbox), async () => {
        competingWorkRan.resolve(true);
        return definiteWork(true);
      });
    assert.equal(competingReservation.status, "busy");
    assert.equal(await Promise.race([competingWorkRan.promise, Promise.resolve(false)]), false);

    const failBeforeCommitMailbox = readerFixtures.mailbox(newMailbox());
    const rollbackWitness = await provider.createPending(failBeforeCommitMailbox);
    assert.equal(rollbackWitness.status, "completed");
    const workFailure = new Error("primary fixture lost result");
    const rollbackFailure = new Error("secondary fixture lost rollback acknowledgement");
    const rollbackDatabase = new Kysely<AccountsDatabaseSchema>({
      dialect: new PostgresDialect({ pool: maintenanceConnection.pool }),
      log: (event) => {
        if (event.level !== "query") { return; }
        const statement = event.query.sql.toLowerCase();
        if (statement.startsWith('delete from "accounts"."user"')) {
          throw workFailure;
        }
        if (statement === "rollback") {
          throw rollbackFailure;
        }
      },
    });
    const doubleFailure = await runAccountsTransaction(rollbackDatabase, async (transaction) => {
      await transaction.withSchema("accounts").deleteFrom("user")
        .where("id", "=", rollbackWitness.value.readerId)
        .executeTakeFirst();
      return { finish: "commit", value: true };
    });
    assert.equal(doubleFailure.status, "failed");
    assert.equal(doubleFailure.stage, "work");
    assert.equal(doubleFailure.disposition, "uncertain");
    const cause = transactionFailureCause(doubleFailure);
    assert.ok(cause instanceof AggregateError);
    assert.deepEqual(cause.errors, [
      new Error("Accounts transaction work failed.", { cause: workFailure }),
      new Error("Accounts transaction rollback was not confirmed.", { cause: rollbackFailure }),
    ]);
    assert.equal((await peerPool.query('SELECT 1 FROM accounts."user" WHERE id=$1', [rollbackWitness.value.readerId])).rowCount, 1,
      "an independent connection still sees the row after the lost rollback acknowledgement");
  } finally {
    try {
      await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey]);
    } finally {
      await maintenanceConnection.close();
    }
  }
});

await registerCase("compatible schema and prior identity", async () => {
  const capture = createMessageCapture(4);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const mailbox = newMailbox();
  const password = "😀😀😀😀😀😀😀😀";
  const chosenPassword = "new-provider-password!8";
  const previousAuth = betterAuth({
    appName: "Brief",
    baseURL: settings.identity.appOrigin,
    secret: settings.identity.authSecret,
    database: kyselyAdapter(identityDatabase.kysely, { type: "postgres", transaction: true }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: 15,
      maxPasswordLength: 128,
    },
    emailVerification: { sendOnSignUp: false, autoSignInAfterVerification: false },
    user: { modelName: "user" },
    session: { modelName: "session", expiresIn: 12 * 60 * 60, updateAge: 0, cookieCache: { enabled: false } },
    account: { modelName: "account" },
    verification: { modelName: "verification" },
    advanced: { database: { generateId: "uuid" satisfies "uuid" }, cookiePrefix: "brief", useSecureCookies: false },
    plugins: [emailOTP({
      otpLength: 8,
      expiresIn: 600,
      allowedAttempts: 5,
      storeOTP: "encrypted",
      resendStrategy: "rotate",
      sendVerificationOnSignUp: false,
      disableSignUp: true,
      sendVerificationOTP: async ({ email, otp }) => {
        await capture.delivery.deliver({ email, code: otp, expiresInSeconds: 600 });
      },
    })],
  });
  const created = await previousAuth.api.signUpEmail({ body: {
    name: "Reader",
    email: mailbox,
    password,
    rememberMe: false,
  } });
  const { rows } = await admin.query<{ readonly id: string; readonly emailVerified: boolean }>(
    'SELECT id, "emailVerified" FROM accounts."user" WHERE email=$1', [mailbox],
  );
  assert.equal(rows[0]?.id, created.user.id);
  assert.equal(rows[0]?.emailVerified, false);
  const { rows: sessionRows } = await admin.query<{ readonly session_table: string | null }>("SELECT to_regclass('accounts.session') AS session_table");
  assert.equal(sessionRows[0]?.session_table, "accounts.session");
  await admin.query('UPDATE accounts."user" SET "emailVerified"=true WHERE id=$1', [created.user.id]);
  const oldLogin = await previousAuth.api.signInEmail({ body: { email: mailbox, password, rememberMe: false }, returnHeaders: true });
  const legacyCookie = oldLogin.headers.getSetCookie().find((line) => line.startsWith("brief.session_token="));
  assert.ok(legacyCookie);
  const live = await provider.bindCurrentReader([["cookie", cookiePair(legacyCookie)]])();
  assert.deepEqual(live, { status: "authenticated", readerId: created.user.id });
  const compatibleSignIn = await provider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(compatibleSignIn.status, "confirmed");
  if (compatibleSignIn.status !== "confirmed") { throw new Error("new provider rejected prior password"); }
  const compatibleCookie = compatibleSignIn.receipt.artifact.line;
  assert.ok(compatibleCookie);
  assert.deepEqual(
    await provider.bindCurrentReader([["cookie", cookiePair(compatibleCookie)]])(),
    { status: "authenticated", readerId: created.user.id },
  );
  await previousAuth.api.requestPasswordResetEmailOTP({ body: { email: mailbox } });
  const reset = await provider.completeRecovery(readerFixtures.proof("reset", {
    mailbox, code: await capture.codeAt(0, mailbox), newPassword: chosenPassword,
  }));
  assert.equal(reset.status, "accepted");
  assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, password))).status, "rejected-without-effect");
  const chosenLogin = await provider.openSession(readerFixtures.credentials(mailbox, chosenPassword));
  assert.equal(chosenLogin.status, "confirmed");
  if (chosenLogin.status !== "confirmed") { throw new Error("new provider rejected chosen password"); }

  const historicalMailboxes = [
    `prior+tag-${randomBytes(8).toString("hex")}@example.test`,
    `${"r".repeat(64)}@example.test`,
    `reader@${"d".repeat(63)}.example.test`,
  ];
  for (const [index, email] of historicalMailboxes.entries()) {
    const historical = await previousAuth.api.signUpEmail({
      body: { name: "Reader", email, password, rememberMe: false },
    });
    const verified = await admin.query('UPDATE accounts."user" SET "emailVerified"=true WHERE id=$1', [historical.user.id]);
    assert.equal(verified.rowCount, 1);
    assert.equal((await provider.openSession(readerFixtures.credentials(email, password))).status, "confirmed");
    await previousAuth.api.requestPasswordResetEmailOTP({ body: { email } });
    assert.equal((await provider.completeRecovery(readerFixtures.proof("reset", {
      mailbox: email, code: await capture.codeAt(index + 1, email), newPassword: chosenPassword,
    }))).status, "accepted");
    assert.equal((await provider.openSession(readerFixtures.credentials(email, password))).status, "rejected-without-effect");
    const replacement = await provider.openSession(readerFixtures.credentials(email, chosenPassword));
    assert.equal(replacement.status, "confirmed");
    assert.deepEqual(await provider.bindCurrentReader([["cookie", cookiePair(replacement.receipt.artifact.line)]])(),
      { status: "authenticated", readerId: historical.user.id });
  }
});

await registerCase("activation marker read failure reports unavailable after reset", async () => {
  const capture = createMessageCapture(1);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const mailbox = newMailbox();
  const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.equal(pending.status, "completed");
  if (pending.status !== "completed") { throw new Error("Pending account setup failed."); }

  const auth = betterAuth(buildIdentityOptions(settings.identity, identityDatabase.kysely, capture.delivery.deliver));
  await using markerDatabaseResources = new AsyncDisposableStack();
  const markerDatabase = createIdentityDatabase(settings.database, markerDatabaseResources);
  const proof = createPasswordProof(auth, markerDatabase.kysely);
  const newPassword = "activation-marker-proof-password!8";
  try {
    await markerDatabaseResources.disposeAsync();
    assert.equal(markerDatabase.pool.totalCount, 0);
    assert.equal(await proof.requestConfirmation(readerFixtures.mailbox(mailbox)), "accepted");
    const result = await proof.completeConfirmation(readerFixtures.proof("confirm", {
      mailbox,
      code: await capture.codeAt(0, mailbox), newPassword,
    }));
    assert.deepEqual(result, { status: "unavailable" });
    assert.equal(markerDatabase.pool.totalCount, 0);
    assert.equal(await provider.mailboxState(readerFixtures.mailbox(mailbox)), "verified");
    assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, newPassword))).status, "confirmed");
  } finally {
    await markerDatabaseResources.disposeAsync();
  }
});

await registerCase("uncertain activation marker fails closed", async () => {
  const capture = createMessageCapture(5);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const mailbox = newMailbox();
  const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.equal(pending.status, "completed");
  if (pending.status !== "completed") { throw new Error("pending identity was not created"); }
  const wrong = await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox, code: "00000000", newPassword: "confirmed-fixture-password!8",
  }));
  assert.equal(wrong.status, "invalid-proof");
  assert.equal((await provider.bindCurrentReader([])()).status, "anonymous");
  assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(mailbox)), "accepted");
  const firstCode = await capture.codeAt(0, mailbox);
  await admin.query(
    "UPDATE accounts.verification SET \"expiresAt\"=clock_timestamp()-interval '1 second' WHERE value LIKE '%' || $1 || '%' OR identifier LIKE '%' || $2 || '%'",
    [firstCode, mailbox],
  );
  assert.equal((await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox, code: firstCode, newPassword: "confirmed-fixture-password!8",
  }))).status, "invalid-proof");
  assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(mailbox)), "accepted");
  const rotatedCode = await capture.codeAt(1, mailbox);
  assert.equal(rotatedCode !== firstCode, true, "proof rotation issues a distinct confirmation code");
  assert.equal((await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox, code: firstCode, newPassword: "confirmed-fixture-password!8",
  }))).status, "invalid-proof");
  await admin.query("CREATE SEQUENCE accounts.marker_attempts START WITH 1");
  await admin.query("GRANT USAGE ON SEQUENCE accounts.marker_attempts TO " + roleName);
  await admin.query("CREATE FUNCTION accounts.reject_email_verification() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN IF NEW.\"emailVerified\" AND NOT OLD.\"emailVerified\" THEN PERFORM nextval('accounts.marker_attempts'); RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $fixture$; CREATE TRIGGER reject_email_verification BEFORE UPDATE ON accounts.\"user\" FOR EACH ROW EXECUTE FUNCTION accounts.reject_email_verification()");
  const failedConfirmation = await provider.completeConfirmation(readerFixtures.proof("confirm", { mailbox, code: rotatedCode, newPassword: "confirmed-fixture-password!8" }));
  assert.equal(failedConfirmation.status, "unavailable");
  const { rows: markerAttempts } = await admin.query<{ readonly last_value: string; readonly is_called: boolean }>(
    "SELECT last_value, is_called FROM accounts.marker_attempts",
  );
  assert.equal(markerAttempts.at(0)?.is_called, true);
  assert.equal(markerAttempts.at(0)?.last_value, "1");
  assert.equal(await provider.mailboxState(readerFixtures.mailbox(mailbox)), "pending");
  assert.equal((await provider.bindCurrentReader([])()).status, "anonymous");
  const partialPasswordSignIn = await provider.openSession(readerFixtures.credentials(mailbox, "confirmed-fixture-password!8"));
  assert.equal(partialPasswordSignIn.status, "rejected-without-effect", "the password from a failed partial activation cannot issue a session");
  assert.equal((await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox, code: rotatedCode, newPassword: "confirmed-fixture-password!8",
  }))).status, "invalid-proof", "the failed activation proof cannot be replayed before reconciliation");
  await admin.query("DROP TRIGGER reject_email_verification ON accounts.\"user\"; DROP FUNCTION accounts.reject_email_verification(); DROP SEQUENCE accounts.marker_attempts");
  assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(mailbox)), "accepted");
  const freshCode = await capture.codeAt(2, mailbox);
  const verified = await provider.completeConfirmation(readerFixtures.proof("confirm", { mailbox, code: freshCode, newPassword: "confirmed-fixture-password!8" }));
  assert.equal(verified.status, "accepted");
  assert.equal(await provider.mailboxState(readerFixtures.mailbox(mailbox)), "verified");
  const confirmedLogin = await provider.openSession(readerFixtures.credentials(mailbox, "confirmed-fixture-password!8"));
  assert.equal(confirmedLogin.status, "confirmed");
  if (confirmedLogin.status !== "confirmed") { throw new Error("new provider rejected confirmation password"); }
  assert.equal((await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox, code: freshCode, newPassword: "confirmed-fixture-password!8",
  }))).status, "invalid-proof");
  const { rows } = await admin.query<{ readonly id: string }>('SELECT id FROM accounts."user" WHERE email=$1', [mailbox]);
  assert.equal(rows[0]?.id, pending.value.readerId);
});

await registerCase("p01 partial activation can resume after the retained reservation is reconciled", async () => {
  const capture = createMessageCapture(2);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const completeConfirmation = mock.fn(provider.completeConfirmation);
  const identity = { ...provider, completeConfirmation };
  const enrollment = createEnrollment({
    enrollmentOpen: true,
    reservation: createPostgresMailboxReservation(appDatabase.client, rateKey),
    identity,
  });
  const peer = createEnrollment({
    enrollmentOpen: true,
    reservation: createPostgresMailboxReservation(peerDatabase.client, rateKey),
    identity,
  });

  const mailbox = newMailbox();
  const password = "partial-activation-fixture-password!8";
  const signup = readerFixtures.command({ operation: "register", email: mailbox });
  assert.equal((await enrollment.register(signup)).status, "sent");
  const originalProof = readerFixtures.command({
    operation: "confirm", email: mailbox, code: await capture.codeAt(0, mailbox), password,
  });
  const mailboxKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();

  const before = await admin.query<{ readonly password: string }>(
    `SELECT a.password FROM accounts.account a JOIN accounts."user" u ON u.id = a."userId"
     WHERE u.email = $1 AND a."providerId" = 'credential'`,
    [mailbox],
  );
  const previousHash = before.rows.at(0)?.password;
  assert.ok(previousHash, "pending signup has a placeholder credential");

  // Acknowledge the second statement without applying the activation flag.
  await admin.query(`
    CREATE FUNCTION accounts.suppress_activation() RETURNS trigger LANGUAGE plpgsql AS $fixture$
    BEGIN
      IF OLD.email = TG_ARGV[0] THEN NEW."emailVerified" := OLD."emailVerified"; END IF;
      RETURN NEW;
    END $fixture$;
    CREATE TRIGGER suppress_activation BEFORE UPDATE OF "emailVerified" ON accounts."user"
      FOR EACH ROW WHEN (NEW."emailVerified" AND NOT OLD."emailVerified")
      EXECUTE FUNCTION accounts.suppress_activation(${escapeLiteral(mailbox)})
  `);
  try {
    assert.equal((await enrollment.confirm(originalProof)).status, "unavailable");
    assert.deepEqual(await completeConfirmation.mock.calls.at(0)?.result, { status: "credential-updated-unverified" });
    const partial = await admin.query<{ readonly verified: boolean; readonly password_changed: boolean; readonly proof_retained: boolean }>(
      `SELECT u."emailVerified" AS verified,
         EXISTS(SELECT 1 FROM accounts.account a
                WHERE a."userId" = u.id AND a."providerId" = 'credential' AND a.password IS NOT NULL AND a.password IS DISTINCT FROM $2) AS password_changed,
         EXISTS(SELECT 1 FROM accounts.verification v WHERE v.identifier LIKE '%' || u.email || '%') AS proof_retained
       FROM accounts."user" u WHERE u.email = $1`,
      [mailbox, previousHash],
    );
    assert.deepEqual(partial.rows, [{ verified: false, password_changed: true, proof_retained: false }]);
    assert.equal((await peer.confirm(originalProof)).status, "busy");
    assert.equal(completeConfirmation.mock.callCount(), 1, "the competing pool cannot repeat credential work");
    assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, password))).status, "rejected-without-effect");
  } finally {
    await admin.query('DROP TRIGGER suppress_activation ON accounts."user"; DROP FUNCTION accounts.suppress_activation()');
  }

  const retained = await admin.query<{ readonly operation_id: string }>(
    "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey],
  );
  const operationId = retained.rows.at(0)?.operation_id;
  assert.ok(operationId, "confirmation leaves an exact marker for reconciliation");
  const reconciled = await admin.query(
    "DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2", [mailboxKey, operationId],
  );
  assert.equal(reconciled.rowCount, 1);
  assert.equal((await peer.register(signup)).status, "sent");
  const freshCode = await capture.codeAt(1, mailbox);
  assert.equal((await peer.confirm(readerFixtures.command({
    operation: "confirm", email: mailbox, code: freshCode, password,
  }))).status, "confirmed");
  assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, password))).status, "confirmed");
  assert.equal((await admin.query("SELECT 1 FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey])).rowCount, 0);
});

await registerCase("pending activity refresh is persisted and confined to pending rows", async () => {
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, createMessageCapture(0).delivery.deliver);
  const reservation = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const mailbox = newMailbox();
  const verifiedMailbox = newMailbox();
  const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.equal(pending.status, "completed");
  if (pending.status !== "completed") { throw new Error("pending identity was not created"); }
  const verified = await provider.createPending(readerFixtures.mailbox(verifiedMailbox));
  assert.equal(verified.status, "completed");
  if (verified.status !== "completed") { throw new Error("verified identity was not created"); }
  assert.notEqual(pending.value.readerId, verified.value.readerId);
  await admin.query('UPDATE accounts."user" SET "emailVerified"=true WHERE id=$1', [verified.value.readerId]);
  const { rows: verifiedBeforeRows } = await peerPool.query<{
    readonly id: string;
    readonly updatedAt: Date;
    readonly verified: boolean;
    readonly password: string | null;
    readonly credentialUpdatedAt: Date | null;
  }>(
    'SELECT u.id, u."updatedAt" AS "updatedAt", u."emailVerified" AS verified, a.password AS password, a."updatedAt" AS "credentialUpdatedAt" FROM accounts."user" u LEFT JOIN accounts.account a ON a."userId"=u.id AND a."providerId"=\'credential\' WHERE u.email=$1',
    [verifiedMailbox],
  );
  const verifiedBefore = verifiedBeforeRows.at(0);
  assert.ok(verifiedBefore);
  assert.equal(verifiedBefore.id, verified.value.readerId);
  assert.equal(verifiedBefore.verified, true);

  await admin.query(
    'UPDATE accounts."user" SET "updatedAt" = clock_timestamp() - interval \'25 hours\' WHERE id=$1',
    [pending.value.readerId],
  );
  const { rows: agedRows } = await peerPool.query<{
    readonly id: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
    readonly verified: boolean;
    readonly password: string | null;
    readonly credentialUpdatedAt: Date | null;
    readonly count: number;
  }>(
    'SELECT u.id, u."createdAt" AS "createdAt", u."updatedAt" AS "updatedAt", u."emailVerified" AS verified, a.password AS password, a."updatedAt" AS "credentialUpdatedAt", count(*) OVER ()::int AS count FROM accounts."user" u LEFT JOIN accounts.account a ON a."userId"=u.id AND a."providerId"=\'credential\' WHERE u.email=$1',
    [mailbox],
  );
  const aged = agedRows.at(0);
  assert.ok(aged);
  const duplicate = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.deepEqual(duplicate, { status: "unavailable" }, "synthetic duplicate SDK success is not a persisted creation receipt");
  const duplicateState = await peerPool.query<{ id: string; updatedAt: Date; password: string | null }>(
    'SELECT u.id, u."updatedAt" AS "updatedAt", a.password FROM accounts."user" u JOIN accounts.account a ON a."userId"=u.id WHERE u.email=$1',
    [mailbox],
  );
  assert.deepEqual(duplicateState.rows, [{ id: aged.id, updatedAt: aged.updatedAt, password: aged.password }]);
  assert.equal(aged.count, 1);
  assert.equal(aged.id, pending.value.readerId);
  assert.equal(aged.verified, false);
  const { rows: agedClockRows } = await peerPool.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
  assert.ok(aged.updatedAt.getTime() < (agedClockRows.at(0)?.timestamp.getTime() ?? 0) - 24 * 60 * 60 * 1000);

  const { rows: beforeClockRows } = await admin.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
  const refreshed = await reservation.runExclusive(readerFixtures.mailbox(mailbox), async () =>
    definiteWork(await provider.refreshPendingEnrollment(readerFixtures.mailbox(mailbox))));
  const { rows: afterClockRows } = await admin.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
  assert.deepEqual(refreshed, { status: "completed", value: "refreshed" });
  const { rows: refreshedRows } = await peerPool.query<{
    readonly id: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
    readonly verified: boolean;
    readonly password: string | null;
    readonly credentialUpdatedAt: Date | null;
  }>(
    'SELECT u.id, u."createdAt" AS "createdAt", u."updatedAt" AS "updatedAt", u."emailVerified" AS verified, a.password AS password, a."updatedAt" AS "credentialUpdatedAt" FROM accounts."user" u LEFT JOIN accounts.account a ON a."userId"=u.id AND a."providerId"=\'credential\' WHERE u.email=$1',
    [mailbox],
  );
  const updated = refreshedRows.at(0);
  assert.ok(updated);
  assert.equal(updated.id, aged.id);
  assert.equal(updated.createdAt.getTime(), aged.createdAt.getTime());
  assert.ok(updated.updatedAt.getTime() >= (beforeClockRows.at(0)?.timestamp.getTime() ?? Number.MAX_SAFE_INTEGER));
  assert.ok(updated.updatedAt.getTime() <= (afterClockRows.at(0)?.timestamp.getTime() ?? 0));
  assert.equal(updated.verified, false);
  assert.equal(updated.password === aged.password, true, "pending reissue does not change the credential hash");
  assert.equal(updated.credentialUpdatedAt?.getTime(), aged.credentialUpdatedAt?.getTime());

  const verifiedAttempt = await reservation.runExclusive(readerFixtures.mailbox(verifiedMailbox), async () =>
    definiteWork(await provider.refreshPendingEnrollment(readerFixtures.mailbox(verifiedMailbox))));
  assert.deepEqual(verifiedAttempt, { status: "completed", value: "not-pending" });

  const absentMailbox = newMailbox();
  const absentAttempt = await reservation.runExclusive(readerFixtures.mailbox(absentMailbox), async () =>
    definiteWork(await provider.refreshPendingEnrollment(readerFixtures.mailbox(absentMailbox))));
  assert.deepEqual(absentAttempt, { status: "completed", value: "not-pending" });
  const { rows: verifiedAfterRows } = await peerPool.query<{
    readonly id: string;
    readonly updatedAt: Date;
    readonly verified: boolean;
    readonly password: string | null;
    readonly credentialUpdatedAt: Date | null;
  }>(
    'SELECT u.id, u."updatedAt" AS "updatedAt", u."emailVerified" AS verified, a.password AS password, a."updatedAt" AS "credentialUpdatedAt" FROM accounts."user" u LEFT JOIN accounts.account a ON a."userId"=u.id AND a."providerId"=\'credential\' WHERE u.email=$1',
    [verifiedMailbox],
  );
  const verifiedAfter = verifiedAfterRows.at(0);
  assert.ok(verifiedAfter);
  assert.equal(verifiedAfter.id, verifiedBefore.id);
  assert.equal(verifiedAfter.updatedAt.getTime(), verifiedBefore.updatedAt.getTime());
  assert.equal(verifiedAfter.verified, verifiedBefore.verified);
  assert.equal(verifiedAfter.password === verifiedBefore.password, true,
    "an attempted pending refresh does not change the credential hash");
  assert.equal(verifiedAfter.credentialUpdatedAt?.getTime(), verifiedBefore.credentialUpdatedAt?.getTime());
  const { rows: stillPendingRows } = await peerPool.query<{ readonly id: string; readonly verified: boolean }>(
    'SELECT id, "emailVerified" AS verified FROM accounts."user" WHERE email=$1', [mailbox],
  );
  assert.equal(stillPendingRows.at(0)?.id, pending.value.readerId);
  assert.equal(stillPendingRows.at(0)?.verified, false);
});

await registerCase("verified reset revokes exactly its reader sessions", async () => {
  const capture = createMessageCapture(4);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const mailbox = newMailbox();
  const initialPassword = "confirmed-fixture-password!8";
  const password = "durable-fixture-password!8";
  const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
  assert.equal(pending.status, "completed");
  await provider.requestConfirmation(readerFixtures.mailbox(mailbox));
  const confirmation = await provider.completeConfirmation(readerFixtures.proof("confirm", { mailbox, code: await capture.codeAt(0, mailbox), newPassword: initialPassword }));
  assert.equal(confirmation.status, "accepted");
  const issuedRecovery = await provider.requestRecovery(readerFixtures.mailbox(mailbox));
  assert.equal(issuedRecovery, "accepted");
  const reset = await provider.completeRecovery(readerFixtures.proof("reset", { mailbox, code: await capture.codeAt(1, mailbox), newPassword: password }));
  assert.equal(reset.status, "accepted");
  const signedIn = await provider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(signedIn.status, "confirmed");
  if (signedIn.status !== "confirmed") { throw new Error("sign-in did not complete"); }
  const cookie = signedIn.receipt.artifact.line;
  assert.ok(cookie);
  const cookieContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(cookie)]];
  assert.equal(/Max-Age=43200/i.test(cookie), true, "session cookie has its configured expiry");
  assert.equal(/HttpOnly/i.test(cookie), true, "session cookie is HTTP only");
  assert.equal(/SameSite=Lax/i.test(cookie), true, "session cookie has its same-site policy");
  assert.equal(/Path=\//i.test(cookie), true, "session cookie is scoped to the site path");
  assert.equal(/;\s*Domain=/i.test(cookie), false, "session cookie is host only");
  assert.equal(/;\s*Secure(?:;|$)/i.test(cookie), false, "loopback fixture cookie does not require secure transport");
  const live = await provider.bindCurrentReader(cookieContext)();
  assert.equal(live.status, "authenticated");
  if (live.status === "authenticated") {
    const { rows: expiryBeforeRows } = await admin.query<{ readonly expiresAt: Date }>(
      'SELECT "expiresAt" FROM accounts.session WHERE "userId"=$1 ORDER BY "createdAt" DESC LIMIT 1',
      [live.readerId],
    );
    const expiryBeforeRead = expiryBeforeRows.at(0)?.expiresAt;
    assert.ok(expiryBeforeRead);
    assert.equal((await provider.bindCurrentReader(cookieContext)()).status, "authenticated");
    const { rows: expiryAfterRows } = await admin.query<{ readonly expiresAt: Date }>(
      'SELECT "expiresAt" FROM accounts.session WHERE "userId"=$1 ORDER BY "createdAt" DESC LIMIT 1',
      [live.readerId],
    );
    assert.equal(expiryAfterRows.at(0)?.expiresAt.valueOf(), expiryBeforeRead.valueOf());
    const lifetime = await admin.query<{ readonly lifetime_seconds: number }>(
      'SELECT EXTRACT(EPOCH FROM ("expiresAt" - "createdAt"))::integer AS lifetime_seconds FROM accounts.session WHERE "userId"=$1 ORDER BY "createdAt" DESC LIMIT 1',
      [live.readerId],
    );
    assert.equal(lifetime.rows.at(0)?.lifetime_seconds, 43200);
    const expired = await admin.query('UPDATE accounts.session SET "expiresAt"=clock_timestamp()-interval \'1 second\' WHERE "userId"=$1', [live.readerId]);
    assert.equal(expired.rowCount, 1);
    assert.equal((await provider.bindCurrentReader(cookieContext)()).status, "anonymous");
  }
  const signInAgain = await provider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(signInAgain.status, "confirmed");
  if (signInAgain.status !== "confirmed") { throw new Error("second sign-in did not complete"); }
  const activeCookie = signInAgain.receipt.artifact.line;
  assert.ok(activeCookie);
  const activeContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(activeCookie)]];
  const secondSignIn = await provider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(secondSignIn.status, "confirmed");
  if (secondSignIn.status !== "confirmed") { throw new Error("second session did not complete"); }
  const secondCookie = secondSignIn.receipt.artifact.line;
  assert.ok(secondCookie);
  const secondContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(secondCookie)]];
  const thirdSignIn = await provider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(thirdSignIn.status, "confirmed");
  if (thirdSignIn.status !== "confirmed") { throw new Error("third session did not complete"); }
  const thirdCookie = thirdSignIn.receipt.artifact.line;
  assert.ok(thirdCookie);
  const thirdContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(thirdCookie)]];
  const unrelatedMailbox = newMailbox();
  const unrelatedPending = await provider.createPending(readerFixtures.mailbox(unrelatedMailbox));
  assert.equal(unrelatedPending.status, "completed");
  if (unrelatedPending.status !== "completed") { throw new Error("unrelated identity was not created"); }
  assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(unrelatedMailbox)), "accepted");
  const unrelatedConfirmation = await provider.completeConfirmation(readerFixtures.proof("confirm", {
    mailbox: unrelatedMailbox,
    code: await capture.codeAt(2, unrelatedMailbox), newPassword: password,
  }));
  assert.equal(unrelatedConfirmation.status, "accepted");
  const unrelatedSignIn = await provider.openSession(readerFixtures.credentials(unrelatedMailbox, password));
  assert.equal(unrelatedSignIn.status, "confirmed");
  if (unrelatedSignIn.status !== "confirmed") { throw new Error("unrelated session did not complete"); }
  const unrelatedCookie = unrelatedSignIn.receipt.artifact.line;
  assert.ok(unrelatedCookie);
  const unrelatedContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(unrelatedCookie)]];
  await admin.query("CREATE FUNCTION accounts.reject_session_delete() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN RAISE EXCEPTION 'fixture failure'; END $fixture$; CREATE TRIGGER reject_session_delete BEFORE DELETE ON accounts.session FOR EACH ROW EXECUTE FUNCTION accounts.reject_session_delete()");
  const failedSignOut = await provider.bindSessionRevocation(activeContext)();
  assert.equal(failedSignOut.status, "uncertain");
  assert.equal((await provider.bindCurrentReader(activeContext)()).status, "authenticated");
  await admin.query("DROP TRIGGER reject_session_delete ON accounts.session; DROP FUNCTION accounts.reject_session_delete()");
  const signedOut = await provider.bindSessionRevocation(activeContext)();
  assert.equal(signedOut.status, "confirmed");
  if (signedOut.status !== "confirmed") { throw new Error("sign-out did not complete"); }
  assert.equal(signedOut.receipt.operation, "revoke");
  assert.equal(/Max-Age=0/i.test(signedOut.receipt.artifact.line), true,
    "sign-out expires the session cookie");
  assert.equal((await provider.bindCurrentReader(activeContext)()).status, "anonymous");
  assert.equal((await provider.bindCurrentReader(secondContext)()).status, "authenticated");

  const secureProvider = createMailboxProvider({ ...settings.identity, useSecureCookies: true }, identityDatabase.kysely, capture.delivery.deliver);
  const secureSession = await secureProvider.openSession(readerFixtures.credentials(mailbox, password));
  assert.equal(secureSession.status, "confirmed");
  const secureCookie = secureSession.receipt.artifact.line;
  assert.ok(secureCookie);
  assert.ok(secureCookie.startsWith("__Secure-brief.session_token="));
  assert.ok(secureCookie.includes("; Secure;"));
  const secureContext = [["cookie", cookiePair(secureCookie) + "; __Secure-brief.session_data.0=historical-chunk; __Secure-brief.session_data=historical-base"]] as const;
  assert.equal((await secureProvider.bindCurrentReader(secureContext)()).status, "authenticated");
  const secureClearing = await secureProvider.bindSessionRevocation(secureContext)();
  assert.equal(secureClearing.status, "confirmed");
  assert.deepEqual(secureClearing.receipt.artifact.line,
    "__Secure-brief.session_token=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax");
  assert.equal((await secureProvider.bindCurrentReader(secureContext)()).status, "anonymous");

  assert.equal(await provider.requestRecovery(readerFixtures.mailbox(mailbox)), "accepted");
  const retryCode = await capture.codeAt(3, mailbox);
  const resetState = async (): Promise<Readonly<{ readonly password: string; readonly sessions: number; readonly proofs: number }>> => {
    const { rows } = await admin.query<{ readonly password: string; readonly sessions: number; readonly proofs: number }>(
      `SELECT a.password,
        (SELECT count(*)::int FROM accounts.session s WHERE s."userId"=u.id) AS sessions,
        (SELECT count(*)::int FROM accounts.verification v WHERE v.identifier LIKE '%' || $2 || '%') AS proofs
       FROM accounts."user" u
       JOIN accounts.account a ON a."userId"=u.id AND a."providerId"='credential'
       WHERE u.email=$1`,
      [mailbox, mailbox],
    );
    const state = rows.at(0);
    assert.ok(state);
    return state;
  };
  const resetBeforeFailure = await resetState();
  assert.equal(resetBeforeFailure.sessions, 2);
  assert.equal(resetBeforeFailure.proofs, 1);
  await admin.query("CREATE FUNCTION accounts.reject_password_update() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN IF NEW.password IS DISTINCT FROM OLD.password THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $fixture$; CREATE TRIGGER reject_password_update BEFORE UPDATE ON accounts.account FOR EACH ROW EXECUTE FUNCTION accounts.reject_password_update()");
  const recovery = createPasswordRecovery({
    reservation: createPostgresMailboxReservation(appDatabase.client, rateKey),
    identity: provider,
  });
  const reconciliationWarning = Promise.withResolvers<string>();
  const warningListener = (warning: Error): void => {
    if ("code" in warning && warning.code === "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED") {
      reconciliationWarning.resolve(warning.code);
    }
  };
  process.on("warning", warningListener);
  try {
    const rejectedReset = await recovery.reset(readerFixtures.command({
      operation: "reset", email: mailbox, code: retryCode, password: "replacement-fixture-password!8",
    }));
    assert.equal(rejectedReset.status, "unavailable", "an uncertain provider reset exposes no success");
    assert.equal(await reconciliationWarning.promise, "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED");
    const mailboxKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();
    const retained = await admin.query<{ readonly operation_id: string }>(
      "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey],
    );
    assert.equal(retained.rowCount, 1, "uncertain reset retains its durable reservation for reconciliation");
    assert.ok(retained.rows.at(0)?.operation_id);
    assert.equal((await createPostgresMailboxReservation(peerDatabase.client, rateKey).runExclusive(readerFixtures.mailbox(mailbox), async () => definiteWork(true))).status, "busy");
  } finally {
    process.off("warning", warningListener);
  }
  const resetAfterFailure = await resetState();
  assert.equal(resetAfterFailure.password === resetBeforeFailure.password, true,
    "a failed credential write rolls back the password hash");
  assert.equal(resetAfterFailure.sessions, resetBeforeFailure.sessions, "a failed credential write retains prior sessions");
  assert.equal(resetAfterFailure.proofs, resetBeforeFailure.proofs, "a failed credential write retains the reset proof");
  assert.equal((await provider.bindCurrentReader(secondContext)()).status, "authenticated");
  assert.equal((await provider.bindCurrentReader(thirdContext)()).status, "authenticated");
  assert.equal((await provider.bindCurrentReader(unrelatedContext)()).status, "authenticated");
  await admin.query("DROP TRIGGER reject_password_update ON accounts.account; DROP FUNCTION accounts.reject_password_update()");
  const mailboxKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();
  const retained = await admin.query<{ readonly operation_id: string }>(
    "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey],
  );
  assert.equal(retained.rowCount, 1);
  const retainedOperationId = retained.rows.at(0)?.operation_id;
  assert.ok(retainedOperationId);
  const reconciled = await admin.query(
    "DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2",
    [mailboxKey, retainedOperationId],
  );
  assert.equal(reconciled.rowCount, 1, "fixture reconciliation removes only the retained operation after the write trigger is repaired");
  const retriedReset = await recovery.reset(readerFixtures.command({
    operation: "reset", email: mailbox, code: retryCode, password: "replacement-fixture-password!8",
  }));
  assert.equal(retriedReset.status, "password-reset");
  const resetAfterRetry = await resetState();
  assert.equal(resetAfterRetry.password !== resetBeforeFailure.password, true,
    "a successful reset changes the credential hash");
  assert.equal(resetAfterRetry.sessions, 0, "successful reset revokes all prior sessions for this reader");
  assert.equal(resetAfterRetry.proofs, 0, "successful reset consumes the proof");
  assert.equal((await provider.bindCurrentReader(secondContext)()).status, "anonymous");
  assert.equal((await provider.bindCurrentReader(thirdContext)()).status, "anonymous");
  assert.equal((await provider.bindCurrentReader(unrelatedContext)()).status, "authenticated");
  assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, password))).status, "rejected-without-effect");
  const replacementSignIn = await provider.openSession(readerFixtures.credentials(mailbox, "replacement-fixture-password!8"));
  assert.equal(replacementSignIn.status, "confirmed");
  if (replacementSignIn.status !== "confirmed") { throw new Error("replacement password sign-in did not complete"); }
  const replacementCookie = replacementSignIn.receipt.artifact.line;
  assert.ok(replacementCookie);
  const replacementContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(replacementCookie)]];
  await admin.query('UPDATE accounts."user" SET "emailVerified"=false WHERE email=$1', [mailbox]);
  assert.equal((await provider.bindCurrentReader(replacementContext)()).status, "anonymous");
  assert.equal((await provider.openSession(readerFixtures.credentials(mailbox, "replacement-fixture-password!8"))).status, "rejected-without-effect");
  const unavailableSettings = readFixtureSettings("postgresql://fixture:fixture@127.0.0.1:1/accounts_test_unavailable");
  await using unavailableDatabaseResources = new AsyncDisposableStack();
  const unavailableDatabase = createIdentityDatabase(unavailableSettings.database, unavailableDatabaseResources);
  try {
    const unavailableProvider = createMailboxProvider(settings.identity, unavailableDatabase.kysely, createMessageCapture(0).delivery.deliver);
    assert.equal((await unavailableProvider.bindCurrentReader(activeContext)()).status, "unavailable");
  } finally {
    await unavailableDatabaseResources.disposeAsync();
  }
});

await registerCase("reset and sign-in serialize in both orderings", async () => {
  const capture = createMessageCapture(4);
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
  const leftReservation = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const rightReservation = createPostgresMailboxReservation(peerDatabase.client, rateKey);
  const passwordSession = createPasswordSession({ reservation: leftReservation, identity: provider });
  const recovery = createPasswordRecovery({ reservation: rightReservation, identity: provider });
  const firstMailbox = newMailbox();
  const secondMailbox = newMailbox();
  const originalPassword = "ordered-original-password!8";
  const firstReplacement = "ordered-first-replacement!8";
  const secondReplacement = "ordered-second-replacement!8";

  const verifyMailbox = async (mailbox: string, confirmationIndex: number): Promise<void> => {
    const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
    assert.equal(pending.status, "completed");
    await provider.requestConfirmation(readerFixtures.mailbox(mailbox));
    const confirmation = await provider.completeConfirmation(readerFixtures.proof("confirm", {
      mailbox,
      code: await capture.codeAt(confirmationIndex, mailbox), newPassword: originalPassword,
    }));
    assert.equal(confirmation.status, "accepted");
  };

  await verifyMailbox(firstMailbox, 0);
  await verifyMailbox(secondMailbox, 1);
  assert.equal(await provider.requestRecovery(readerFixtures.mailbox(firstMailbox)), "accepted");
  const firstRecoveryCode = await capture.codeAt(2, firstMailbox);
  assert.equal(await provider.requestRecovery(readerFixtures.mailbox(secondMailbox)), "accepted");
  const secondRecoveryCode = await capture.codeAt(3, secondMailbox);

  const unrelatedSessionOne = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: secondMailbox, password: originalPassword,
  }));
  assert.equal(unrelatedSessionOne.status, "signed-in");
  if (unrelatedSessionOne.status !== "signed-in") { throw new Error("unrelated first session did not complete"); }
  const unrelatedCookieOne = unrelatedSessionOne.receipt.artifact.line;
  assert.ok(unrelatedCookieOne);
  const unrelatedContextOne: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(unrelatedCookieOne)]];
  const unrelatedSessionTwo = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: secondMailbox, password: originalPassword,
  }));
  assert.equal(unrelatedSessionTwo.status, "signed-in");
  if (unrelatedSessionTwo.status !== "signed-in") { throw new Error("unrelated second session did not complete"); }
  const unrelatedCookieTwo = unrelatedSessionTwo.receipt.artifact.line;
  assert.ok(unrelatedCookieTwo);
  const unrelatedContextTwo: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(unrelatedCookieTwo)]];

  const signInEntered = Promise.withResolvers<void>();
  const allowSignIn = Promise.withResolvers<void>();
  const delayedSignInIdentity = {
    mailboxState: provider.mailboxState,
    openSession: async (command: Parameters<typeof provider.openSession>[0]) => {
      signInEntered.resolve();
      await allowSignIn.promise;
      return provider.openSession(command);
    },
  };
  const delayedPasswordSession = createPasswordSession({
    reservation: leftReservation,
    identity: delayedSignInIdentity,
  });
  const signInBeforeReset = delayedPasswordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: firstMailbox, password: originalPassword,
  }));
  await signInEntered.promise;
  const resetContendingWithSignIn = await recovery.reset(readerFixtures.command({
    operation: "reset", email: firstMailbox, code: firstRecoveryCode, password: firstReplacement,
  }));
  assert.equal(resetContendingWithSignIn.status, "busy", "reset cannot pass an in-flight sign-in reservation");
  allowSignIn.resolve();
  const signInCompletedFirst = await signInBeforeReset;
  assert.equal(signInCompletedFirst.status, "signed-in");
  if (signInCompletedFirst.status !== "signed-in") { throw new Error("the first ordered sign-in did not complete"); }
  const firstCookie = signInCompletedFirst.receipt.artifact.line;
  assert.ok(firstCookie);
  const firstContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(firstCookie)]];
  assert.equal((await provider.bindCurrentReader(firstContext)()).status, "authenticated");

  const resetAfterSignIn = await recovery.reset(readerFixtures.command({
    operation: "reset", email: firstMailbox, code: firstRecoveryCode, password: firstReplacement,
  }));
  assert.equal(resetAfterSignIn.status, "password-reset");
  assert.equal((await provider.bindCurrentReader(firstContext)()).status, "anonymous",
    "reset after sign-in revokes the session that was already committed");
  const firstMailboxSessions = await admin.query<{ readonly count: number }>(
    'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1',
    [firstMailbox],
  );
  assert.equal(firstMailboxSessions.rows.at(0)?.count, 0);
  assert.equal((await provider.bindCurrentReader(unrelatedContextOne)()).status, "authenticated");
  assert.equal((await provider.bindCurrentReader(unrelatedContextTwo)()).status, "authenticated");

  const resetEntered = Promise.withResolvers<void>();
  const allowReset = Promise.withResolvers<void>();
  const delayedResetIdentity = {
    mailboxState: provider.mailboxState,
    requestRecovery: provider.requestRecovery,
    completeRecovery: async (command: Parameters<typeof provider.completeRecovery>[0]) => {
      resetEntered.resolve();
      await allowReset.promise;
      return provider.completeRecovery(command);
    },
  };
  const delayedRecovery = createPasswordRecovery({
    reservation: rightReservation,
    identity: delayedResetIdentity,
  });
  const resetBeforeSignIn = delayedRecovery.reset(readerFixtures.command({
    operation: "reset", email: secondMailbox, code: secondRecoveryCode, password: secondReplacement,
  }));
  await resetEntered.promise;
  const signInContendingWithReset = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: secondMailbox, password: originalPassword,
  }));
  assert.equal(signInContendingWithReset.status, "busy", "sign-in cannot pass an in-flight reset reservation");
  allowReset.resolve();
  const resetCompletedFirst = await resetBeforeSignIn;
  assert.equal(resetCompletedFirst.status, "password-reset");
  assert.equal((await provider.bindCurrentReader(unrelatedContextOne)()).status, "anonymous");
  assert.equal((await provider.bindCurrentReader(unrelatedContextTwo)()).status, "anonymous",
    "reset revokes every prior session for its own reader");
  const oldPasswordAfterReset = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: secondMailbox, password: originalPassword,
  }));
  assert.equal(oldPasswordAfterReset.status, "invalid", "old-password sign-in after reset does not create a session");
  const replacementSignIn = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: secondMailbox, password: secondReplacement,
  }));
  assert.equal(replacementSignIn.status, "signed-in");
  assert.equal((await provider.bindCurrentReader(firstContext)()).status, "anonymous");
  const firstReplacementLogin = await passwordSession.signIn(readerFixtures.command({
    operation: "sign-in", email: firstMailbox, password: firstReplacement,
  }));
  assert.equal(firstReplacementLogin.status, "signed-in");
  if (replacementSignIn.status !== "signed-in") { throw new Error("second replacement sign-in did not complete"); }
  if (firstReplacementLogin.status !== "signed-in") { throw new Error("first replacement sign-in did not complete"); }
  const replacementCookie = replacementSignIn.receipt.artifact.line;
  assert.ok(replacementCookie);
  const replacementContext: readonly (readonly ["cookie", string])[] = [["cookie", cookiePair(replacementCookie)]];
  assert.equal((await provider.bindCurrentReader(replacementContext)()).status, "authenticated");
  const remainingSessions = await admin.query<{ readonly first: number; readonly second: number }>(
    'SELECT count(*) FILTER (WHERE u.email=$1)::int AS first, count(*) FILTER (WHERE u.email=$2)::int AS second FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId"',
    [firstMailbox, secondMailbox],
  );
  assert.equal(remainingSessions.rows.at(0)?.first, 1);
  assert.equal(remainingSessions.rows.at(0)?.second, 1);
});

await registerCase("atomic admission and mailbox reservation", async () => {
  await assertPostgresAdmission({
    admin, appDatabase, peerDatabase, rateKey, newMailbox, connectionString: settings.database.target.connectionString,
  });
  const mailbox = newMailbox();
  const owner = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const peer = createPostgresMailboxReservation(peerDatabase.client, rateKey);
  const legacyMailboxKey = createHash("sha256").update(mailbox).digest();
  const legacyOperationId = randomUUID();
  await admin.query(
    "INSERT INTO accounts.mailbox_operation (mailbox_key, operation_id) VALUES ($1, $2)",
    [legacyMailboxKey, legacyOperationId],
  );
  const legacyConflict = await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => definiteWork("must not run"));
  assert.equal(legacyConflict.status, "busy");
  const preservedLegacyMarker = await admin.query<{ readonly operation_id: string }>(
    "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1",
    [legacyMailboxKey],
  );
  assert.equal(preservedLegacyMarker.rows.at(0)?.operation_id, legacyOperationId);
  await admin.query(
    "DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2",
    [legacyMailboxKey, legacyOperationId],
  );
  const workGate = Promise.withResolvers<Readonly<{ status: "definite"; value: string }>>();
  const claimantReady = Promise.withResolvers<void>();
  const waiting = owner.runExclusive<string>(readerFixtures.mailbox(mailbox), async () => {
    claimantReady.resolve();
    return workGate.promise;
  });
  await claimantReady.promise;
  assert.equal((await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => ({ status: "definite", value: "wrong" }))).status, "busy");
  assert.equal((await peer.runExclusive(readerFixtures.mailbox(newMailbox()), async () => ({ status: "definite", value: "other" }))).status, "completed");
  workGate.resolve({ status: "definite", value: "done" });
  assert.equal((await waiting).status, "completed");
});

await registerCase("uncertain credential write blocks overlapping work", async () => {
  const mailbox = newMailbox();
  const owner = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const peer = createPostgresMailboxReservation(peerDatabase.client, rateKey);
  const warningGate = Promise.withResolvers<string>();
  const warningListener = (warning: Error): void => {
    if ("code" in warning && warning.code === "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED") {
      warningGate.resolve(warning.code);
    }
  };
  process.on("warning", warningListener);
  try {
    const uncertain = await owner.runExclusive(readerFixtures.mailbox(mailbox), async () => uncertainWork());
    assert.equal(uncertain.status, "unavailable");
    assert.equal(await warningGate.promise, "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED");
    assert.equal((await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => definiteWork(true))).status, "busy");
    const mailboxKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();
    const retained = await admin.query<{ readonly operation_id: string }>("SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey]);
    assert.equal(retained.rowCount, 1);
    await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2", [mailboxKey, retained.rows[0]?.operation_id]);
    assert.equal((await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => definiteWork(true))).status, "completed");

    const capture = createMessageCapture(1);
    const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, capture.delivery.deliver);
    const pending = await provider.createPending(readerFixtures.mailbox(mailbox));
    assert.equal(pending.status, "completed");
    assert.equal(await provider.requestConfirmation(readerFixtures.mailbox(mailbox)), "accepted");
    const password = "session-without-cookie-witness";
    assert.equal((await provider.completeConfirmation(readerFixtures.proof("confirm", {
      mailbox, code: await capture.codeAt(0, mailbox), newPassword: password,
    }))).status, "accepted");

    const countSessions = async (): Promise<number | undefined> => (await admin.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session WHERE "userId"=$1', [pending.value.readerId],
    )).rows.at(0)?.count;
    assert.equal(await countSessions(), 0);

    const opened = mock.fn(provider.openSession);
    const identity = { mailboxState: provider.mailboxState, openSession: opened };
    const admissionKey = randomBytes(32);
    const handler = createReaderFormController({
      readSettings: () => ({
        appOrigin: settings.identity.appOrigin,
        publicRegistration: true,
        resolveTrustedSource: (headers) => readTrustedSource(headers.get("x-verified-client-ip"), "loopback-only"),
      }),
      resolveSignOutDependencies: async () => assert.fail("unexpected sign-out dependency"),
      resolveDependencies: async () => ({
        admission: createPostgresAdmission(appDatabase.client, admissionKey, settings.dailyMailCap),
        enrollment: { register: async () => assert.fail("unexpected registration"), confirm: async () => assert.fail("unexpected confirmation") },
        recovery: { recover: async () => assert.fail("unexpected recovery"), reset: async () => assert.fail("unexpected reset") },
        passwordSession: createPasswordSession({ reservation: owner, identity }),
        ensureIssuanceReady: async () => assert.fail("unexpected proof delivery"),
      }),
    });
    const signIn = async (): Promise<Response> => handler(new Request(
      new URL("/api/accounts/sign-in", settings.identity.appOrigin),
      {
        method: "POST",
        headers: { Origin: settings.identity.appOrigin, "x-verified-client-ip": "127.0.0.1" },
        body: new URLSearchParams({ email: mailbox, password }),
      },
    ), "sign-in");

    const getSetCookie = z.custom<Headers["getSetCookie"]>((method) => typeof method === "function")
      .parse(Object.getOwnPropertyDescriptor(Headers.prototype, "getSetCookie")?.value);
    const malformedVersions = [
      { pattern: /=[^;]+;/u, replacement: "=;", validShape: false },
      { pattern: /(=[^.]+)\.[^;]+;/u, replacement: "$1.%ZZ;", validShape: true },
    ];
    for (const [index, { pattern, replacement, validShape }] of malformedVersions.entries()) {
      const observedCorruption = mock.fn<(valid: boolean) => void>();
      const malformedCookie = mock.method(Headers.prototype, "getSetCookie", new Proxy(getSetCookie, {
        apply(read, headers: Headers): string[] {
          return read.call(headers).map((wire) => {
            if (!wire.startsWith("brief.session_token=")) {
              return wire;
            }
            const altered = wire.replace(pattern, replacement);
            observedCorruption(wire !== altered &&
              (decodeAccountsSessionCookie("issue", false, [altered]) !== undefined) === validShape);
            return altered;
          });
        },
      }));
      try {
        const withheld = await signIn();
        assert.ok(observedCorruption.mock.calls.some(({ arguments: [valid] }) => valid),
          "the live SDK cookie was corrupted in the intended way");
        assert.equal(withheld.status, 503);
        assert.equal(withheld.headers.get("location"), null);
        assert.deepEqual(withheld.headers.getSetCookie(), []);
        assert.equal(await withheld.text(), "");
        assert.deepEqual(await opened.mock.calls.at(index)?.result, { status: "confirmed-without-receipt" });
      } finally {
        malformedCookie.mock.restore();
      }

      assert.equal(await countSessions(), index + 1, "the live provider committed the session despite the unusable cookie");
      assert.equal((await peer.runExclusive(readerFixtures.mailbox(mailbox), async () =>
        assert.fail("the protected mailbox must remain busy"))).status, "busy");
      assert.equal((await signIn()).status, 503, "an immediate retry cannot publish a replacement session");
      assert.equal(opened.mock.callCount(), index + 1);
      assert.equal(await countSessions(), index + 1);
      assert.equal((await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey])).rowCount, 1);
    }

    await admin.query("CREATE FUNCTION accounts.reject_session_release() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN RAISE EXCEPTION 'fixture deferred session release failure'; END $fixture$; CREATE CONSTRAINT TRIGGER reject_session_release AFTER DELETE ON accounts.mailbox_operation DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounts.reject_session_release()");
    try {
      const withheld = await signIn();
      assert.equal(withheld.status, 503);
      assert.equal(withheld.headers.get("location"), null);
      assert.deepEqual(withheld.headers.getSetCookie(), []);
      assert.equal((await opened.mock.calls.at(malformedVersions.length)?.result)?.status, "confirmed");
      assert.equal(await countSessions(), malformedVersions.length + 1);
      assert.equal((await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => assert.fail("failed release must preserve the marker"))).status, "busy");
    } finally {
      await admin.query("DROP TRIGGER reject_session_release ON accounts.mailbox_operation; DROP FUNCTION accounts.reject_session_release()");
      await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey]);
    }
  } finally {
    process.off("warning", warningListener);
  }
});

await registerCase("reservation commit failures stay unavailable and reconcilable", async () => {
  const owner = createPostgresMailboxReservation(appDatabase.client, rateKey);
  const peer = createPostgresMailboxReservation(peerDatabase.client, rateKey);
  const claimMailbox = newMailbox();
  const claimKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(claimMailbox).digest();
  await admin.query("CREATE FUNCTION accounts.reject_claim_commit() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN RAISE EXCEPTION 'fixture deferred claim commit failure'; END $fixture$; CREATE CONSTRAINT TRIGGER reject_claim_commit AFTER INSERT ON accounts.mailbox_operation DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounts.reject_claim_commit()");
  try {
    using warnings = observeReservationWarnings();
    const claimWork = mock.fn(async () => definiteWork(true));
    const failedClaim = await owner.runExclusive(readerFixtures.mailbox(claimMailbox), claimWork);
    assert.equal(failedClaim.status, "unavailable");
    const messages = await warnings.messages();
    assert.equal(messages.length, 1, "an uncertain claim emits one warning");
    assert.match(messages.at(0) ?? "",
      /^Accounts reservation [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12} requires reconciliation \(claim: uncertain\)$/);
    assert.equal(claimWork.mock.callCount(), 0);
    assert.equal((await admin.query("SELECT 1 FROM accounts.mailbox_operation WHERE mailbox_key=$1", [claimKey])).rowCount, 0);
  } finally {
    await admin.query("DROP TRIGGER reject_claim_commit ON accounts.mailbox_operation; DROP FUNCTION accounts.reject_claim_commit()");
  }

  const releaseMailbox = newMailbox();
  const releaseKey = createHmac("sha256", rateKey).update("accounts/mailbox-reservation/v1\0").update(releaseMailbox).digest();
  await admin.query("CREATE FUNCTION accounts.reject_release_commit() RETURNS trigger LANGUAGE plpgsql AS $fixture$ BEGIN RAISE EXCEPTION 'fixture deferred release commit failure'; END $fixture$; CREATE CONSTRAINT TRIGGER reject_release_commit AFTER DELETE ON accounts.mailbox_operation DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION accounts.reject_release_commit()");
  try {
    using warnings = observeReservationWarnings();
    const releaseWork = mock.fn(async (operationId: MailboxOperationId) => definiteWork(operationId));
    const failedRelease = await owner.runExclusive(readerFixtures.mailbox(releaseMailbox), releaseWork);
    assert.equal(failedRelease.status, "unavailable");
    assert.equal(releaseWork.mock.callCount(), 1);
    const retained = await admin.query<{ readonly operation_id: string }>(
      "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [releaseKey],
    );
    const operationId = retained.rows.at(0)?.operation_id;
    assert.ok(operationId, "a failed release retains the completed work's marker");
    assert.equal(operationId, releaseWork.mock.calls.at(0)?.arguments[0]);
    assert.deepEqual(await warnings.messages(),
      [`Accounts reservation ${operationId} requires reconciliation (release: unconfirmed)`],
      "the release warning identifies the retained owner");
    assert.equal((await peer.runExclusive(readerFixtures.mailbox(releaseMailbox), async () => definiteWork("must stay blocked"))).status, "busy");
  } finally {
    await admin.query("DROP TRIGGER reject_release_commit ON accounts.mailbox_operation; DROP FUNCTION accounts.reject_release_commit()");
    await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1", [releaseKey]);
  }
});

await registerCase("p05 reconciliation warning identifies the retained reservation", () =>
  assertPostgresMailboxReservationDiagnostics({
    admin, appDatabase, newMailbox: () => readerFixtures.mailbox(newMailbox()),
  }));

await registerCase("lost reservation commit acknowledgement keeps the marker owned", async () => {
  const mailbox = newMailbox();
  const mailboxKey = createHmac("sha256", rateKey)
    .update("accounts/mailbox-reservation/v1\0")
    .update(mailbox)
    .digest();
  const pool = new Pool({
    connectionString: settings.database.target.connectionString,
    max: 1,
    connectionTimeoutMillis: 3000,
    options: "-c search_path=accounts",
  });
  const database = new Kysely<AccountsDatabaseSchema>({
    dialect: new PostgresDialect({ pool }),
    log: (event) => {
      if (event.level === "query" && event.query.sql.toLowerCase() === "commit") {
        throw new Error("fixture lost commit acknowledgement");
      }
    },
  });
  const owner = createPostgresMailboxReservation(database, rateKey);
  const peer = createPostgresMailboxReservation(peerDatabase.client, rateKey);
  const workInvoked = Promise.withResolvers<boolean>();
  try {
    using warnings = observeReservationWarnings();
    const uncertainClaim = await owner.runExclusive(readerFixtures.mailbox(mailbox), async () => {
      workInvoked.resolve(true);
      return definiteWork(true);
    });
    assert.equal(uncertainClaim.status, "unavailable");
    assert.equal(await Promise.race([workInvoked.promise, Promise.resolve(false)]), false);

    const durableMarker = await admin.query<{ readonly operation_id: string }>(
      "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1",
      [mailboxKey],
    );
    const operationId = durableMarker.rows.at(0)?.operation_id;
    assert.ok(operationId, "lost acknowledgement retains a committed owner");
    assert.deepEqual(await warnings.messages(),
      [`Accounts reservation ${operationId} requires reconciliation (claim: uncertain)`],
      "the claim warning identifies the committed owner despite lost acknowledgement");
    const competingClaim = await peer.runExclusive(readerFixtures.mailbox(mailbox), async () => {
      workInvoked.resolve(true);
      return definiteWork(true);
    });
    assert.equal(competingClaim.status, "busy");
    assert.equal(await Promise.race([workInvoked.promise, Promise.resolve(false)]), false);
  } finally {
    try {
      await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1", [mailboxKey]);
    } finally {
      await database.destroy();
    }
  }
});

await registerCase("deployed SMTP transport requires its configured TLS mode", async () => {
  await using resources = new AsyncDisposableStack();
  const mail = await startAccountsTestMail();
  resources.defer(mail.close);
  const remote = { ACCOUNTS_SMTP_HOST: "smtp.example.test", ACCOUNTS_SMTP_SENDER: "brief@example.test" };
  const implicit = readDeliverySettings({
    ...remote,
    ACCOUNTS_SMTP_PORT: "465",
    ACCOUNTS_SMTP_USER: " transport-user ",
    ACCOUNTS_SMTP_SECRET: " transport-secret ",
  }, readAccountsTier({ ACCOUNTS_TIER: "staging" }));
  const startTls = readDeliverySettings({
    ...remote,
    ACCOUNTS_SMTP_PORT: "587",
  }, readAccountsTier({ ACCOUNTS_TIER: "production" }));
  assert.equal(implicit.status, "valid");
  assert.equal(startTls.status, "valid");

  const construct = mock.method(nodemailer, "createTransport");
  resources.defer(() => construct.mock.restore());
  const implicitDelivery = createCodeDelivery(implicit.settings);
  resources.defer(implicitDelivery.close);
  const startTlsDelivery = createCodeDelivery(startTls.settings);
  resources.defer(startTlsDelivery.close);
  const commonOptions = {
    host: "smtp.example.test",
    tls: { rejectUnauthorized: true },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  };
  assert.deepEqual(construct.mock.calls.map(({ arguments: args }) => args[0]), [
    { ...commonOptions, port: 465, secure: true, requireTLS: false, auth: { user: " transport-user ", pass: " transport-secret " } },
    { ...commonOptions, port: 587, secure: false, requireTLS: true },
  ]);

  const loopback = readFixtureDelivery(mail.port);
  const requiredOnLoopback = createCodeDelivery({ ...loopback, tlsMode: startTls.settings.tlsMode });
  resources.defer(requiredOnLoopback.close);
  const rejected = newMailbox();
  assert.equal(await requiredOnLoopback.deliver({ email: rejected, code: "12345678", expiresInSeconds: 600 }), "failed");
  assert.deepEqual(await readdir(mail.directory), [], "a peer without STARTTLS received no mail in the deployed TLS mode");

  const localDelivery = createCodeDelivery(loopback);
  resources.defer(localDelivery.close);
  const accepted = newMailbox();
  assert.equal(await localDelivery.deliver({ email: accepted, code: "12345678", expiresInSeconds: 600 }), "sent");
  assert.deepEqual(await readdir(mail.directory), [accepted], "the same loopback peer accepts locally configured delivery");
});

await registerCase("SDK acknowledgement does not witness delivery after a late callback rejection", async () => {
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, createMessageCapture(0).delivery.deliver);
  await using resources = new AsyncDisposableStack();
  const mail = await startAccountsTestMail();
  resources.defer(mail.close);
  const delivery = createFixtureDelivery(mail.port);
  resources.defer(delivery.close);
  const control = newMailbox();
  const failureDetails = randomUUID();
  const persistedProofs = async (mailbox: string): Promise<number | undefined> => {
    const result = await admin.query<{ readonly proofs: number }>(
      "SELECT count(*)::int AS proofs FROM accounts.verification WHERE identifier=$1",
      ["forget-password-otp-" + mailbox],
    );
    return result.rows.at(0)?.proofs;
  };
  const observeProofAtRejection = mock.fn(persistedProofs);
  const send = mock.fn(delivery.deliver);
  const rejectDelivery = async (message: CodeMessage): Promise<"sent"> => {
    await observeProofAtRejection(message.email);
    if (await send(message) === "failed") {
      throw new Error(failureDetails);
    }
    return "sent";
  };
  const options = buildIdentityOptions(settings.identity, identityDatabase.kysely, rejectDelivery);
  const rawClient = betterAuth({
    ...options,
    plugins: [emailOTP({
      otpLength: 8,
      expiresIn: 600,
      storeOTP: "encrypted",
      sendVerificationOTP: async ({ email, otp }) => {
        await rejectDelivery({ email, code: otp, expiresInSeconds: 600 });
      },
    })],
  });
  const accountsClient = betterAuth(options);
  const observeDeliveryWarning = mock.fn((_message: string) => {});
  const receiveWarning = (diagnostic: Error): void => {
    if ("code" in diagnostic && diagnostic.code === "ACCOUNTS_PROOF_DELIVERY_FAILED") {
      observeDeliveryWarning(diagnostic.message);
    }
  };
  process.on("warning", receiveWarning);
  try {
    // The loopback fixture rejects recipients outside example.test with SMTP 550.
    const cases = [
      { auth: rawClient, email: newMailbox().replace("@example.test", "@example.invalid"), warnings: 0, inbox: [] },
      { auth: accountsClient, email: newMailbox().replace("@example.test", "@example.invalid"), warnings: 1, inbox: [] },
      { auth: accountsClient, email: control, warnings: 1, inbox: [control] },
    ];
    for (const { auth, email, warnings, inbox } of cases) {
      const pending = await provider.createPending(readerFixtures.mailbox(email));
      assert.equal(pending.status, "completed");
      assert.equal((await admin.query('UPDATE accounts."user" SET "emailVerified"=true WHERE email=$1', [email])).rowCount, 1);
      assert.equal(await persistedProofs(email), 0);
      assert.deepEqual(await auth.api.requestPasswordResetEmailOTP({ body: { email } }), { success: true });
      assert.equal(await persistedProofs(email), 1, "an independently observed proof survives SDK acknowledgement");
      await setImmediate();
      assert.equal(observeDeliveryWarning.mock.callCount(), warnings, "only the rejected Accounts callback emits its delivery warning");
      assert.deepEqual(await readdir(mail.directory), inbox, "only the positive control reaches the SMTP inbox");
    }
    assert.equal(observeProofAtRejection.mock.callCount(), cases.length);
    for (const call of observeProofAtRejection.mock.calls) {
      assert.equal(await call.result, 1, "the proof was already committed when delivery was called");
    }
    assert.deepEqual(await Promise.all(send.mock.calls.map(async ({ result }) => result)), ["failed", "failed", "sent"]);
    assert.deepEqual(observeDeliveryWarning.mock.calls.map(({ arguments: args }) => args), [["Accounts proof delivery failed"]]);
  } finally {
    process.off("warning", receiveWarning);
  }
});

await registerCase("rejected ingress leaves the real runtime resource owner cold", async () => {
  const source = `
    import assert from "node:assert/strict";
    import { mock } from "node:test";
    import { createRequire } from "node:module";
    import nodemailer from "nodemailer";
import { z } from "zod";

    const profile = process.argv[1];
    const origin = "http://localhost:3000";
    const mail = mock.method(nodemailer, "createTransport");
    // Observe the CommonJS Pool before pg's ESM bridge captures the constructor.
    const pg = createRequire(import.meta.url)("pg");
    let poolAllocations = 0;
    pg.Pool = class extends pg.Pool {
      constructor(...options) {
        super(...options);
        poolAllocations += 1;
      }
    };
    const { handleReaderCommand } = await import("@/backend/accounts/composition/reader-commands/reader-commands.composition");
    const { getReaderRuntime } = await import("@/backend/accounts/composition/reader-runtime/reader-runtime.composition");
    const validBody = "email=reader%40example.test";
    const open = [
      { path: "/api/accounts/unrelated", response: 404 },
      { method: "GET", response: 405 },
      { origin: "http://foreign.example.test", response: 403 },
      { source: "invalid-ip", response: 403 },
      { mediaType: "application/json", response: 415 },
      { body: "email=not-an-address", response: 303, location: "/access?mode=register&status=invalid" },
    ];
    const closed = [
      { response: 303, location: "/access?mode=sign-in" },
      { operation: "confirm", body: validBody + "&code=12345678&password=fixture-confirm-password",
        response: 303, location: "/access?mode=sign-in" },
    ];
    const checks = profile === "open" ? open : profile === "closed" ? closed : [{ response: 503 }];
    try {
      for (const check of checks) {
        const operation = check.operation ?? "register";
        const method = check.method ?? "POST";
        const request = new Request(new URL(check.path ?? "/api/accounts/" + operation, origin), {
          method,
          headers: {
            Origin: check.origin ?? origin,
            "Content-Type": check.mediaType ?? "application/x-www-form-urlencoded",
            "x-verified-client-ip": check.source ?? "127.0.0.1",
          },
          ...(method === "POST" ? { body: check.body ?? validBody } : {}),
        });
        const response = await handleReaderCommand(request, operation);
        assert.equal(response.status, check.response, "cold HTTP status");
        assert.equal(response.headers.get("location"), check.location ?? null);
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.equal(response.headers.get("referrer-policy"), "no-referrer");
        assert.deepEqual(response.headers.getSetCookie(), []);
        assert.equal(await response.text(), "");
      }
    } finally {
      assert.deepEqual(await getReaderRuntime().close(), { status: "closed" });
    }
    process.stdout.write(JSON.stringify({
      poolAllocations,
      transportAllocations: mail.mock.callCount(),
    }));
  `;
  for (const profile of ["open", "closed", "invalid-header"]) {
    const observed = execFileSync(process.execPath, [
      "--conditions=react-server",
      "--import",
      "./ai/skills/shared/contracts/node-source-aliases.ts",
      "--input-type=module",
      "-e",
      source,
      profile,
    ], {
      env: {
        ...process.env,
        ...fixtureEnvironment(settings.database.target.connectionString),
        ACCOUNTS_PUBLIC_REGISTRATION: profile === "closed" ? "false" : "true",
        ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: profile === "invalid-header" ? "Bad Header" : "X-Verified-Client-IP",
      },
      timeout: 10_000,
      stdio: "pipe",
      encoding: "utf8",
    });
    assert.deepEqual(JSON.parse(observed), { poolAllocations: 0, transportAllocations: 0 },
      `${profile} rejections construct neither even an unused pool nor a mail transport`);
  }
});

await registerCase("issuing transport construction failure leaves Accounts state unchanged", async () => {
  const provider = createMailboxProvider(settings.identity, identityDatabase.kysely, createMessageCapture(0).delivery.deliver);
  const verifiedMailbox = newMailbox();
  const pending = await provider.createPending(readerFixtures.mailbox(verifiedMailbox));
  assert.equal(pending.status, "completed");
  assert.equal((await admin.query('UPDATE accounts."user" SET "emailVerified"=true WHERE email=$1', [verifiedMailbox])).rowCount, 1);

  const committedSnapshot = async (): Promise<string> => {
    const result = await admin.query<{ readonly snapshot: string }>(`
      SELECT md5(ARRAY[
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts.admission_bucket entry),
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts.mailbox_operation entry),
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts."user" entry),
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts.account entry),
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts.verification entry),
        (SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY to_jsonb(entry))::text, '[]') FROM accounts.session entry)
      ]::text) AS snapshot
    `);
    const snapshot = result.rows.at(0)?.snapshot;
    assert.ok(snapshot, "the independent observer obtained a committed Accounts snapshot");
    return snapshot;
  };
  await using resources = new AsyncDisposableStack();
  const mail = await startAccountsTestMail();
  resources.defer(mail.close);
  const before = await committedSnapshot();
  const previousEnvironment = process.env;
  const environment = fixtureEnvironment(settings.database.target.connectionString);
  const fixtureProcessEnvironment = mock.property(process, "env", {
    ...previousEnvironment,
    ...environment,
    ACCOUNTS_SMTP_PORT: String(mail.port),
    ACCOUNTS_RATE_KEY: randomBytes(32).toString("base64url"),
  });
  const post = (operation: "register" | "recover", email: string): Promise<Response> =>
    handleReaderCommand(new Request(new URL(`/api/accounts/${operation}`, settings.identity.appOrigin), {
      method: "POST",
      headers: {
        Origin: settings.identity.appOrigin,
        "Content-Type": "application/x-www-form-urlencoded",
        "x-verified-client-ip": "127.0.0.1",
      },
      body: new URLSearchParams({ email }),
    }), operation);
  try {
    const constructTransport = mock.method(nodemailer, "createTransport", () => {
      throw new Error("Controlled fixture transport constructor failure");
    });
    try {
      const cases = [
        { operation: "register", email: newMailbox() },
        { operation: "recover", email: verifiedMailbox },
      ] as const;
      for (const [index, { operation, email }] of cases.entries()) {
        const response = await post(operation, email);
        assert.equal(constructTransport.mock.callCount(), index + 1, "the request reached the failing transport constructor");
        assert.equal(response.status, 503);
        assert.equal(await response.text(), "");
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.deepEqual(response.headers.getSetCookie(), []);
        assert.equal(await committedSnapshot(), before, `${operation} did not change Accounts records`);
        assert.deepEqual(await readdir(mail.directory), [], `${operation} did not deliver mail`);
      }
    } finally {
      constructTransport.mock.restore();
    }
    const observeTransport = mock.method(nodemailer, "createTransport");
    resources.defer(() => observeTransport.mock.restore());
    const recovered = await post("recover", verifiedMailbox);
    assert.equal(recovered.status, 303, "the same runtime can issue a recovery proof after the constructor recovers");
    assert.deepEqual(await readdir(mail.directory), [verifiedMailbox], "the healthy request reaches the same SMTP capture");
    assert.equal(observeTransport.mock.callCount(), 1);
    const transport = observeTransport.mock.calls[0]?.result;
    assert.ok(transport, "the healthy production request constructed a real transporter");
    const closeTransport = mock.method(transport, "close");
    resources.defer(() => closeTransport.mock.restore());
    const closing = getReaderRuntime().close();
    assert.equal(getReaderRuntime().close(), closing);
    assert.deepEqual(await closing, { status: "closed" });
    assert.equal(closeTransport.mock.callCount(), 1, "production runtime close releases the transporter it constructed");
  } finally {
    fixtureProcessEnvironment.mock.restore();
    assert.deepEqual(await getReaderRuntime().close(), { status: "closed" });
  }
});

await registerCase("identity provider logger redacts SDK arguments", async () => {
  const logger = buildIdentityOptions(settings.identity, identityDatabase.kysely, createMessageCapture(0).delivery.deliver).logger;
  assert.ok(logger);
  if (!logger.log) { throw new Error("identity provider logger must expose a log boundary"); }
  const sentinelEmail = "sdk-log-sentinel-" + randomBytes(6).toString("hex") + "@example.test";
  const sentinelSql = "SQL DETAIL sentinel " + randomBytes(8).toString("hex");
  const warningGate = Promise.withResolvers<Readonly<{ message: string; code: string }>>();
  const warningListener = (warning: Error): void => {
    if ("code" in warning && typeof warning.code === "string" && warning.code === "ACCOUNTS_IDENTITY_PROVIDER_WARNING") {
      warningGate.resolve({ message: warning.message, code: warning.code });
    }
  };
  process.on("warning", warningListener);
  try {
    logger.log("error", "raw SDK failure for " + sentinelEmail, { detail: sentinelSql, secret: authSecret });
    const warning = await warningGate.promise;
    assert.equal(warning.message, "Accounts identity provider warning");
    assert.equal(warning.code, "ACCOUNTS_IDENTITY_PROVIDER_WARNING");
    const emittedWarning = JSON.stringify(warning);
    assert.doesNotMatch(emittedWarning, new RegExp(sentinelEmail));
    assert.doesNotMatch(emittedWarning, new RegExp(sentinelSql));
    assert.doesNotMatch(emittedWarning, new RegExp(authSecret));
  } finally {
    process.off("warning", warningListener);
  }
});
});
