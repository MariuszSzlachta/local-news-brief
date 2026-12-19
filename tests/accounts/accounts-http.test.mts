import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { text } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { isAbsolute, join } from "node:path";
import { after, before, describe, test, type TestContext } from "node:test";
import pg from "pg";
import { z } from "zod";
import { isAccountsTestMailRecipient, waitForAccountsTestMail, type AccountsTestMailRecipient } from "#accounts-test-mail";

const originValue = process.env["ACCOUNTS_TEST_HTTP_ORIGIN"];
const unconfiguredOriginValue = process.env["ACCOUNTS_TEST_HTTP_UNCONFIGURED_ORIGIN"];
const outageOriginValue = process.env["ACCOUNTS_TEST_HTTP_OUTAGE_ORIGIN"];
const closedOriginValue = process.env["ACCOUNTS_TEST_HTTP_CLOSED_ORIGIN"];
const withoutMailOriginValue = process.env["ACCOUNTS_TEST_HTTP_WITHOUT_MAIL_ORIGIN"];
const invalidQuotaOriginValue = process.env["ACCOUNTS_TEST_HTTP_INVALID_QUOTA_ORIGIN"];
const databaseValue = process.env["ACCOUNTS_TEST_DATABASE_URL"];
const smtpPort = Number(process.env["ACCOUNTS_TEST_SMTP_PORT"]);
const trustedSourceHeader = process.env["ACCOUNTS_TRUSTED_CLIENT_IP_HEADER"] ?? "x-brief-client-ip";
const appDatabaseValue = process.env["ACCOUNTS_DATABASE_URL"];
const parseUrl = (value: string | undefined): URL | null => {
  try { return value ? new URL(value) : null; } catch { return null; }
};
const appDatabase = parseUrl(appDatabaseValue);
const origin = parseUrl(originValue);
const unconfiguredOrigin = parseUrl(unconfiguredOriginValue);
const outageOrigin = parseUrl(outageOriginValue);
const closedOrigin = parseUrl(closedOriginValue);
const database = parseUrl(databaseValue);
const withoutMailOrigin = parseUrl(withoutMailOriginValue);
const invalidQuotaOrigin = parseUrl(invalidQuotaOriginValue);

if (!origin || origin.origin !== originValue || origin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(origin.hostname) ||
  !unconfiguredOrigin || unconfiguredOrigin.origin !== unconfiguredOriginValue || unconfiguredOrigin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(unconfiguredOrigin.hostname) || unconfiguredOrigin.origin === originValue ||
  !outageOrigin || outageOrigin.origin !== outageOriginValue || outageOrigin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(outageOrigin.hostname) || outageOrigin.origin === originValue ||
  outageOrigin.origin === unconfiguredOriginValue ||
  !closedOrigin || closedOrigin.origin !== closedOriginValue || closedOrigin.protocol !== "http:" ||
  !["127.0.0.1", "[::1]"].includes(closedOrigin.hostname) ||
  [originValue, unconfiguredOriginValue, outageOriginValue].includes(closedOrigin.origin) ||
  !withoutMailOrigin || withoutMailOrigin.origin !== withoutMailOriginValue || withoutMailOrigin.protocol !== "http:" ||
  !invalidQuotaOrigin || invalidQuotaOrigin.origin !== invalidQuotaOriginValue || invalidQuotaOrigin.protocol !== "http:" ||
  ![withoutMailOrigin, invalidQuotaOrigin].every((target) => ["127.0.0.1", "[::1]"].includes(target.hostname)) ||
  new Set([originValue, unconfiguredOriginValue, outageOriginValue, closedOriginValue, withoutMailOriginValue, invalidQuotaOriginValue]).size !== 6 ||
  !database || !["postgres:", "postgresql:"].includes(database.protocol) ||
  !["127.0.0.1", "[::1]"].includes(database.hostname) ||
  !/^\/accounts_test_[a-z0-9_]+$/.test(database.pathname) || database.search || database.hash ||
  !appDatabase || !["127.0.0.1", "[::1]"].includes(appDatabase.hostname) ||
  appDatabase.hostname !== database.hostname || appDatabase.port !== database.port ||
  appDatabase.pathname !== database.pathname || appDatabase.search || appDatabase.hash ||
  process.env["ACCOUNTS_APP_ORIGIN"] !== originValue || process.env["ACCOUNTS_TIER"] !== "local" ||
  process.env["ACCOUNTS_PUBLIC_REGISTRATION"] !== "true" || process.env["ACCOUNTS_SMTP_HOST"] !== "127.0.0.1" ||
  Number(process.env["ACCOUNTS_SMTP_PORT"]) !== smtpPort ||
  Boolean(process.env["ACCOUNTS_SMTP_USER"]) || Boolean(process.env["ACCOUNTS_SMTP_SECRET"]) ||
  !Number.isInteger(smtpPort) || smtpPort < 1024 || smtpPort > 65535) {
  throw new Error("Configure the loopback app, closed and outage origins, SMTP capture, and disposable accounts_test_ database and port.");
}

const pool = new pg.Pool({ connectionString: database.href, ssl: false, max: 1 });
const captureDirectory = process.env["ACCOUNTS_TEST_MAIL_DIRECTORY"];
if (!captureDirectory || !isAbsolute(captureDirectory)) {
  throw new Error("Configure the absolute isolated Accounts test mail directory.");
}
const observationDirectory = process.env["ACCOUNTS_TEST_OBSERVATION_DIRECTORY"];
if (!observationDirectory || !isAbsolute(observationDirectory)) {
  throw new Error("Configure the absolute isolated Accounts test observation directory.");
}

const observationSchema = z.strictObject({
  sequence: z.number().int().nonnegative(),
  requestPath: z.enum(["", "/", "/access", "/account"]),
  pools: z.number().int().nonnegative(),
  checkouts: z.number().int().nonnegative(),
  transports: z.number().int().nonnegative(),
  sessionQueries: z.number().int().nonnegative(),
});
type Observation = z.output<typeof observationSchema>;
type ObservedProfile = "without-mail" | "invalid-quota";
type ObservedRequestPath = "/" | "/access" | "/account";
type ResourceCounts = Omit<Observation, "sequence" | "requestPath">;
const untouchedCounts: ResourceCounts = { pools: 0, checkouts: 0, transports: 0, sessionQueries: 0 };

const withoutMailConnections = async (): Promise<number> => {
  const { rows } = await pool.query<{ readonly count: number }>(
    "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND application_name=$1",
    ["brief-accounts-without-mail"],
  );
  return rows.at(0)?.count ?? 0;
};

const pollObservation = async (
  profile: ObservedProfile,
  ready: (parsed: Observation) => boolean,
): Promise<Observation> => {
  const file = join(observationDirectory, profile + ".json");
  const deadline = AbortSignal.timeout(3000);
  for (;;) {
    const parsed = observationSchema.parse(JSON.parse(await readFile(file, "utf8")));
    if (ready(parsed)) {
      return parsed;
    }
    await delay(10, undefined, { signal: deadline });
  }
};

const readObservationAfter = async (
  profile: ObservedProfile,
  expectedPath: ObservedRequestPath,
  afterSequence: number,
): Promise<Observation> => {
  const observed = await pollObservation(profile, (parsed) => parsed.sequence > afterSequence);
  assert.equal(observed.sequence, afterSequence + 1, "each observed HTTP request advances the sequence by one");
  assert.equal(observed.requestPath, expectedPath, "the recorded observation matches the requested path");
  return observed;
};

const readLatestObservation = (profile: ObservedProfile): Promise<Observation> =>
  pollObservation(profile, (parsed) => parsed.sequence > 0 && parsed.requestPath !== "");

const observeAuthenticatedRead = async (
  scenario: TestContext,
  path: "/access" | "/account",
  profile: ObservedProfile,
  read: () => Promise<Observation>,
): Promise<Observation | undefined> => {
  const observation = Promise.withResolvers<Observation | undefined>();
  await scenario.test(`GET ${path} with a valid cookie (${profile})`, async () => {
    observation.resolve(await read());
  });
  // Node resolves the subtest promise even when it records a failed assertion.
  observation.resolve(undefined);
  return observation.promise;
};

const toResourceCounts = ({ pools, checkouts, transports, sessionQueries }: Observation): ResourceCounts =>
  ({ pools, checkouts, transports, sessionQueries });

const base = origin.origin;
const unconfiguredBase = unconfiguredOrigin.origin;
const outageBase = outageOrigin.origin;
const closedBase = closedOrigin.origin;
const withoutMailBase = withoutMailOrigin.origin;
const invalidQuotaBase = invalidQuotaOrigin.origin;
const password = "reader chosen password";
const runId = randomBytes(5).toString("hex");
const mailbox = (name: string): AccountsTestMailRecipient => `${runId}-${name}@example.test`;
const localFetch = (path: string, init?: RequestInit): Promise<Response> =>
  fetch(new URL(path, base), { ...init, redirect: "manual", signal: AbortSignal.timeout(6000) });
const unconfiguredFetch = (path: string, init?: RequestInit): Promise<Response> =>
  fetch(new URL(path, unconfiguredBase), { ...init, redirect: "manual", signal: AbortSignal.timeout(6000) });
const outageFetch = (path: string, cookie: string): Promise<Response> =>
  fetch(new URL(path, outageBase), {
    headers: { Cookie: cookie },
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
  });
const chunkedPost = (path: string, body: string): Promise<Response> => new Promise((resolve, reject) => {
  const request = httpRequest(new URL(path, base), {
    method: "POST",
    headers: {
      Origin: base,
      "Content-Type": "application/x-www-form-urlencoded",
      "Transfer-Encoding": "chunked",
      [trustedSourceHeader]: "127.0.0.1",
    },
  }, (response) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      if (typeof value === "string") {
        headers.set(name, value);
      } else if (Array.isArray(value)) {
        value.forEach((entry) => headers.append(name, entry));
      }
    }
    const status = response.statusCode;
    if (status === undefined) {
      reject(new Error("Chunked request response did not include a status code."));
      return;
    }
    void text(response)
      .then((body) => new Response(body, { status, headers }))
      .then(resolve, reject);
  });
  request.once("error", reject);
  request.end(body);
});
const postAt = (
  targetBase: string,
  operation: string,
  fields: Record<string, string>,
  cookie?: string,
  sourceOrigin = targetBase,
): Promise<Response> => {
  const headers = new Headers({
    Origin: sourceOrigin,
    "Content-Type": "application/x-www-form-urlencoded",
    [trustedSourceHeader]: "127.0.0.1",
  });
  if (cookie) { headers.set("Cookie", cookie); }
  return fetch(new URL(`/api/accounts/${operation}`, targetBase), {
    method: "POST",
    headers,
    body: new URLSearchParams(fields),
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
  });
};
const post = (operation: string, fields: Record<string, string>, cookie?: string, sourceOrigin = base): Promise<Response> =>
  postAt(base, operation, fields, cookie, sourceOrigin);
const closedPost = (operation: string, fields: Record<string, string>): Promise<Response> =>
  postAt(closedBase, operation, fields);
type DynamicAccountsHeader = "allow" | "retry-after" | "location" | "set-cookie";

const assertNoUnexpectedDynamicHeaders = (
  response: Response,
  allowedHeaders: readonly DynamicAccountsHeader[],
): void => {
  if (!allowedHeaders.includes("allow")) { assert.equal(response.headers.get("allow"), null); }
  if (!allowedHeaders.includes("retry-after")) { assert.equal(response.headers.get("retry-after"), null); }
  if (!allowedHeaders.includes("location")) { assert.equal(response.headers.get("location"), null); }
  if (!allowedHeaders.includes("set-cookie")) { assert.equal(response.headers.getSetCookie().length, 0); }
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("access-control-allow-methods"), null);
  assert.equal(response.headers.get("access-control-allow-headers"), null);
};

const redirectTo = async (
  response: Response,
  target: string,
  extraAllowedHeaders: readonly DynamicAccountsHeader[] = [],
): Promise<void> => {
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), target);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assertNoUnexpectedDynamicHeaders(response, ["location", ...extraAllowedHeaders]);
  assert.equal(await response.text(), "");
};
const resetAdmission = async (): Promise<void> => {
  await pool.query("TRUNCATE accounts.admission_bucket");
};
const readDatabaseMilliseconds = async (): Promise<number> => {
  const { rows } = await pool.query<{ readonly milliseconds: string }>(
    "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text AS milliseconds",
  );
  const milliseconds = Number(rows.at(0)?.milliseconds);
  assert.ok(Number.isSafeInteger(milliseconds), "PostgreSQL clock returns a finite millisecond timestamp");
  return milliseconds;
};
const waitForAdmissionMinuteHeadroom = async (): Promise<number> => {
  const currentMilliseconds = await readDatabaseMilliseconds();
  const nextMinute = Math.floor(currentMilliseconds / 60_000) * 60_000 + 60_000;
  if (nextMinute - currentMilliseconds >= 20_000) { return Math.floor(currentMilliseconds / 60_000); }
  const deadline = Date.now() + 25_000;
  const targetMilliseconds = nextMinute + 100;
  while (Date.now() < deadline) {
    const databaseMilliseconds = await readDatabaseMilliseconds();
    if (databaseMilliseconds >= targetMilliseconds) { return Math.floor(databaseMilliseconds / 60_000); }
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, targetMilliseconds - databaseMilliseconds)));
  }
  assert.fail("PostgreSQL clock did not provide a fresh admission minute for the throttling assertion.");
};
const messagesFor = async (email: AccountsTestMailRecipient): Promise<readonly string[]> => {
  const raw = await readFile(join(captureDirectory, email), "utf8").catch(() => "");
  return raw.split("\n---MESSAGE---\n").filter(Boolean);
};
const mutationSnapshot = async (): Promise<Readonly<{
  readonly admissionRows: number;
  readonly admissionFingerprint: Buffer;
  readonly mailboxRows: number;
  readonly sessionRows: number;
  readonly capturedMessages: number;
  readonly proofRows: number;
  readonly reservationRows: number;
}>> => {
  const [admissions, mailboxes, sessions, proofs, reservations, capturedEmails] = await Promise.all([
    pool.query<{ readonly count: number; readonly fingerprint: Buffer }>(
      `SELECT count(*)::int AS count,
              sha256(convert_to(
                coalesce(jsonb_agg(to_jsonb(bucket) ORDER BY scope, pseudonymous_key, bucket_start)::text, '[]'),
                'UTF8'
              )) AS fingerprint
         FROM accounts.admission_bucket AS bucket`,
    ),
    pool.query<{ readonly count: number }>('SELECT count(*)::int AS count FROM accounts."user"'),
    pool.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM accounts.session"),
    pool.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM accounts.verification"),
    pool.query<{ readonly count: number }>("SELECT count(*)::int AS count FROM accounts.mailbox_operation"),
    readdir(captureDirectory),
  ]);
  const mailRecipients = capturedEmails.filter(isAccountsTestMailRecipient);
  assert.equal(mailRecipients.length, capturedEmails.length, "captured files are named by validated test recipients");
  const messages = await Promise.all(mailRecipients.map(async (email) => (await messagesFor(email)).length));
  const admission = admissions.rows.at(0);
  assert.ok(admission, "the aggregate includes one admission snapshot");
  return {
    admissionRows: admission.count,
    admissionFingerprint: admission.fingerprint,
    mailboxRows: mailboxes.rows.at(0)?.count ?? 0,
    sessionRows: sessions.rows.at(0)?.count ?? 0,
    proofRows: proofs.rows.at(0)?.count ?? 0,
    reservationRows: reservations.rows.at(0)?.count ?? 0,
    capturedMessages: messages.reduce((total, count) => total + count, 0),
  };
};
const assertPrivateEmptyResponse = async (
  response: Response,
  status: number,
  allowedHeaders: readonly DynamicAccountsHeader[] = [],
): Promise<void> => {
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assertNoUnexpectedDynamicHeaders(response, allowedHeaders);
  assert.equal(await response.text(), "");
};
const codeAt = async (email: AccountsTestMailRecipient, index = 0): Promise<string> => {
  const message = await waitForAccountsTestMail(captureDirectory, email, index);
  const code = /(?:Tw=C3=B3j|Twój) kod:?\s*(\d{8})/i.exec(message)?.[1];
  assert.ok(code, "local SMTP capture contains the requested mailbox's proof code");
  return code;
};
const signIn = async (email: string, credential = password): Promise<string> => {
  const response = await post("sign-in", { email, password: credential });
  await redirectTo(response, "/account", ["set-cookie"]);
  const lines = response.headers.getSetCookie();
  assert.equal(lines.length, 1);
  const line = lines.at(0) ?? "";
  const pair = line.split(";", 1).at(0) ?? "";
  const value = pair.slice("brief.session_token=".length);
  assert.equal(pair.startsWith("brief.session_token="), true, "sign-in returns the compatible local session cookie");
  assert.equal(value.length > 0, true, "session cookie has a nonempty token value");
  assert.equal(/^(?:[A-Za-z0-9._~!*'()-]|%[0-9A-Fa-f]{2})+$/i.test(value), true,
    "session cookie value uses safe characters or complete percent escapes");
  assert.equal(/;\s*Path=\/(?:;|$)/i.test(line), true, "session cookie is scoped to the origin root");
  assert.equal(/;\s*HttpOnly\b/i.test(line), true, "session cookie is HttpOnly");
  assert.equal(/;\s*SameSite=Lax\b/i.test(line), true, "session cookie uses SameSite=Lax");
  assert.equal(/;\s*Max-Age=43200\b/i.test(line), true, "session cookie expires after twelve hours");
  assert.equal(/;\s*Domain=/i.test(line), false, "session cookie is host-only");
  return line.split(";", 1)[0] ?? "";
};

const assertClearedSessionCookie = (response: Response): void => {
  const lines = response.headers.getSetCookie();
  assert.equal(lines.length, 1);
  const line = lines.at(0) ?? "";
  assert.equal(line.startsWith("brief.session_token=;"), true, "sign-out clears the local session cookie");
  assert.equal(/;\s*Path=\/(?:;|$)/i.test(line), true, "cleared session cookie is scoped to the origin root");
  assert.equal(/;\s*HttpOnly\b/i.test(line), true, "cleared session cookie is HttpOnly");
  assert.equal(/;\s*SameSite=Lax\b/i.test(line), true, "cleared session cookie uses SameSite=Lax");
  assert.equal(/;\s*Max-Age=0\b/i.test(line), true, "sign-out expires the session cookie immediately");
  assert.equal(/;\s*Domain=/i.test(line), false, "cleared session cookie is host-only");
};
const accountRequest = (cookie?: string): Promise<Response> => localFetch("/account", cookie
  ? { headers: { Cookie: cookie } }
  : undefined);
const assertAnonymousAccount = async (response: Response, email: string): Promise<void> => {
  const body = await response.text();
  if ([302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("location");
    assert.ok(location);
    const target = new URL(location, base);
    assert.equal(target.pathname, "/access");
    assert.equal(target.searchParams.get("mode"), "sign-in");
  } else {
    assert.equal(response.status, 200, "streamed account redirects use a neutral response");
    assert.ok(
      /<meta[^>]+http-equiv=["']?refresh[^>]+url=\/access\?mode=sign-in/i.test(body) || body.includes("Zaloguj się"),
      "a streamed redirect exposes a safe sign-in destination",
    );
  }
  assert.doesNotMatch(body, /Konto aktywne|Wyloguj/);
  assert.doesNotMatch(body, new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
};

await describe("Accounts mutation HTTP contract", { concurrency: false }, async () => {
  before(async () => {
    const { rows } = await pool.query<{ readonly name: string; readonly schemaExists: boolean }>(
      "SELECT current_database() AS name, EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name='accounts') AS \"schemaExists\"",
    );
    assert.match(rows.at(0)?.name ?? "", /^accounts_test_/);
    assert.equal(rows.at(0)?.schemaExists, true, "the disposable database must already be migrated");
  });
  after(async () => {
    await pool.end();
  });

  await test("unsupported mailbox syntax is rejected before any committed effect", async () => {
    await resetAdmission();
    const before = await mutationSnapshot();
    for (const email of ["a!b@example.com", "a@b.c", "a@b.123", "K@example.com"]) {
      await redirectTo(await post("register", { email }), "/access?mode=register&status=invalid");
      assert.deepEqual(await mutationSnapshot(), before, "invalid mailbox has no durable or mail effect");
    }
    const email: AccountsTestMailRecipient = `${runId}-provider+news@example.test`;
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    const code = await codeAt(email);
    const persisted = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts."user" WHERE email=$1', [email],
    );
    assert.equal(persisted.rows.at(0)?.count, 1, "the provider persisted the exact plus-tagged mailbox");
    await redirectTo(await post("confirm", { email, code, password }), "/access?mode=sign-in&status=confirmed");
  });

  await test("pending mailbox reissues and confirms without the initiating browser", async () => {
    await resetAdmission();
    const email = mailbox("pending-http");
    const issueMinute = await waitForAdmissionMinuteHeadroom();
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    const firstCode = await codeAt(email);
    const firstIdentity = await pool.query<{ readonly id: string }>(
      'SELECT id FROM accounts."user" WHERE email=$1', [email],
    );
    await pool.query(
      'UPDATE accounts."user" SET "updatedAt"=clock_timestamp()-interval \'25 hours\' WHERE email=$1 AND "emailVerified"=false',
      [email],
    );
    const aged = await pool.query<{ readonly updatedAt: Date }>(
      'SELECT "updatedAt" AS "updatedAt" FROM accounts."user" WHERE email=$1', [email],
    );
    assert.ok(aged.rows.at(0));
    assert.equal(Math.floor((await readDatabaseMilliseconds()) / 60_000), issueMinute,
      "the throttle witness runs in the same PostgreSQL minute as its initial proof issuance");
    const throttled = await post("register", { email });
    await assertPrivateEmptyResponse(throttled, 429, ["retry-after"]);
    assert.equal(/^[1-9]\d*$/.test(throttled.headers.get("retry-after") ?? ""), true);
    const afterLimited = await pool.query<{ readonly updatedAt: Date }>(
      'SELECT "updatedAt" AS "updatedAt" FROM accounts."user" WHERE email=$1', [email],
    );
    assert.equal(afterLimited.rows.at(0)?.updatedAt.getTime(), aged.rows.at(0)?.updatedAt.getTime(), "limited request does not refresh pending activity");
    const { rows: requestStartRows } = await pool.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
    await resetAdmission();
    const admittedReissue = await post("register", { email });
    await redirectTo(admittedReissue, "/access?mode=confirm&status=sent");
    assert.equal(admittedReissue.headers.getSetCookie().length, 0);
    const { rows: requestEndRows } = await pool.query<{ readonly timestamp: Date }>("SELECT clock_timestamp() AS timestamp");
    const afterReissue = await pool.query<{ readonly id: string; readonly updatedAt: Date; readonly verified: boolean; readonly count: number }>(
      'SELECT id, "updatedAt" AS "updatedAt", "emailVerified" AS verified, count(*) OVER ()::int AS count FROM accounts."user" WHERE email=$1',
      [email],
    );
    const renewed = afterReissue.rows.at(0);
    assert.ok(renewed);
    assert.ok(renewed.updatedAt.getTime() >= (requestStartRows.at(0)?.timestamp.getTime() ?? Number.MAX_SAFE_INTEGER));
    assert.ok(renewed.updatedAt.getTime() <= (requestEndRows.at(0)?.timestamp.getTime() ?? 0));
    assert.equal(renewed.verified, false, "activity advances before confirmation");
    assert.equal(renewed.count, 1);
    assert.equal(renewed.id, firstIdentity.rows.at(0)?.id);
    const latestCode = await codeAt(email, 1);
    assert.ok(firstCode !== latestCode, "reissue rotates the proof");
    await redirectTo(
      await post("confirm", { email, code: firstCode, password }),
      "/access?mode=confirm&status=invalid",
    );
    const confirmed = await post("confirm", { email, code: latestCode, password });
    await redirectTo(confirmed, "/access?mode=sign-in&status=confirmed");
    assert.equal(confirmed.headers.getSetCookie().length, 0);
    const { rows } = await pool.query<{ readonly id: string; readonly verified: boolean; readonly count: number }>(
      'SELECT id, "emailVerified" AS verified, count(*) OVER ()::int AS count FROM accounts."user" WHERE email = $1', [email],
    );
    assert.ok(rows.at(0)?.id === firstIdentity.rows.at(0)?.id, "reissue and confirmation preserve the mailbox UUID");
    assert.equal(rows.at(0)?.verified, true);
    assert.equal(rows.at(0)?.count, 1);
    await signIn(email);
  });

  await test("registration keeps one neutral response for missing, pending, and verified mailboxes", async () => {
    await resetAdmission();
    const missingEmail = mailbox("missing-http");
    const pendingEmail = mailbox("pending-neutral-http");
    const verifiedEmail = mailbox("verified-http");
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [missingEmail])).rowCount, 0,
      "missing fixture has no existing account before the compared registration request");
    assert.equal((await messagesFor(missingEmail)).length, 0, "missing fixture has no earlier delivery");
    await redirectTo(await post("register", { email: pendingEmail }), "/access?mode=confirm&status=sent");
    await codeAt(pendingEmail);
    assert.deepEqual(
      (await pool.query<{ readonly verified: boolean }>('SELECT "emailVerified" AS verified FROM accounts."user" WHERE email=$1', [pendingEmail])).rows,
      [{ verified: false }],
      "pending fixture is unverified before the compared registration request",
    );
    await redirectTo(await post("register", { email: verifiedEmail }), "/access?mode=confirm&status=sent");
    const activation = await codeAt(verifiedEmail);
    await redirectTo(
      await post("confirm", { email: verifiedEmail, code: activation, password }),
      "/access?mode=sign-in&status=confirmed",
    );
    assert.deepEqual(
      (await pool.query<{ readonly verified: boolean }>('SELECT "emailVerified" AS verified FROM accounts."user" WHERE email=$1', [verifiedEmail])).rows,
      [{ verified: true }],
      "verified fixture is confirmed before the compared registration request",
    );
    const before = await pool.query<{ readonly id: string; readonly passwordHash: string | null; readonly identityUpdatedAt: Date; readonly credentialUpdatedAt: Date }>(
      'SELECT u.id, u."updatedAt" AS "identityUpdatedAt", a.password AS "passwordHash", a."updatedAt" AS "credentialUpdatedAt" FROM accounts."user" u JOIN accounts.account a ON a."userId"=u.id WHERE u.email=$1 AND a."providerId"=$2',
      [verifiedEmail, "credential"],
    );
    assert.equal(before.rows.length, 1);
    await resetAdmission();
    const responses = await Promise.all([
      post("register", { email: missingEmail }),
      post("register", { email: pendingEmail }),
      post("register", { email: verifiedEmail }),
    ]);
    for (const response of responses) { await redirectTo(response, "/access?mode=confirm&status=sent"); }
    assert.deepEqual(responses.map(({ status, headers }) => [status, headers.get("location"), headers.getSetCookie().length]),
      Array.from({ length: 3 }, () => [303, "/access?mode=confirm&status=sent", 0]),
      "missing, pending, and verified starting states have the same public response");
    assert.equal((await messagesFor(missingEmail)).length, 1);
    assert.equal((await messagesFor(pendingEmail)).length, 2);
    assert.equal((await messagesFor(verifiedEmail)).length, 1);
    assert.deepEqual(
      (await pool.query<{ readonly verified: boolean }>('SELECT "emailVerified" AS verified FROM accounts."user" WHERE email=$1', [missingEmail])).rows,
      [{ verified: false }],
      "missing address becomes one pending account when registration is requested",
    );
    const verifiedConfirm = await post("confirm", { email: verifiedEmail, code: activation, password: "different reader password" });
    await redirectTo(verifiedConfirm, "/access?mode=confirm&status=invalid");
    const after = await pool.query<{ readonly id: string; readonly passwordHash: string | null; readonly identityUpdatedAt: Date; readonly credentialUpdatedAt: Date }>(
      'SELECT u.id, u."updatedAt" AS "identityUpdatedAt", a.password AS "passwordHash", a."updatedAt" AS "credentialUpdatedAt" FROM accounts."user" u JOIN accounts.account a ON a."userId"=u.id WHERE u.email=$1 AND a."providerId"=$2',
      [verifiedEmail, "credential"],
    );
    assert.ok(before.rows.at(0)?.id === after.rows.at(0)?.id, "enrollment leaves the verified mailbox identity unchanged");
    assert.ok(before.rows.at(0)?.passwordHash === after.rows.at(0)?.passwordHash, "enrollment leaves verified credentials unchanged");
    assert.ok(before.rows.at(0)?.identityUpdatedAt.getTime() === after.rows.at(0)?.identityUpdatedAt.getTime(), "enrollment leaves verified identity activity unchanged");
    assert.ok(before.rows.at(0)?.credentialUpdatedAt.getTime() === after.rows.at(0)?.credentialUpdatedAt.getTime(), "enrollment leaves credential activity unchanged");
    await signIn(verifiedEmail);
  });

  await test("enrollment closed with live recovery", async () => {
    await resetAdmission();
    const unknownEmail = mailbox("closed-register-http");
    const closedRegistration = await closedPost("register", { email: unknownEmail });
    await redirectTo(closedRegistration, "/access?mode=sign-in");
    assert.equal(closedRegistration.headers.getSetCookie().length, 0);
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [unknownEmail])).rowCount, 0);
    assert.equal((await messagesFor(unknownEmail)).length, 0);

    const verifiedEmail = mailbox("closed-recovery-http");
    await redirectTo(await post("register", { email: verifiedEmail }), "/access?mode=confirm&status=sent");
    const confirmationCode = await codeAt(verifiedEmail);
    await redirectTo(
      await post("confirm", { email: verifiedEmail, code: confirmationCode, password }),
      "/access?mode=sign-in&status=confirmed",
    );

    await resetAdmission();
    const closedRecovery = await closedPost("recover", { email: verifiedEmail });
    await redirectTo(closedRecovery, "/access?mode=reset&status=sent");
    assert.equal(closedRecovery.headers.getSetCookie().length, 0);
    assert.equal((await messagesFor(verifiedEmail)).length, 2,
      "verified password recovery remains available while public registration is closed");
    assert.equal((await pool.query('SELECT "emailVerified" FROM accounts."user" WHERE email=$1', [verifiedEmail])).rowCount, 1);
  });

  await test("form transport applies fixed same-origin and bounded body responses", async () => {
    const path = "/api/accounts/register";
    const get = await localFetch(path);
    await assertPrivateEmptyResponse(get, 405, ["allow"]);
    assert.equal(get.headers.get("allow"), "POST");
    const foreign = await post("register", { email: mailbox("origin-http") }, undefined, "https://foreign.example.test");
    await assertPrivateEmptyResponse(foreign, 403);
    const mediaType = await localFetch(path, {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/json", [trustedSourceHeader]: "127.0.0.1" },
      body: "{}",
    });
    await assertPrivateEmptyResponse(mediaType, 415);
    const encodedMailbox = mailbox("encoded-http");
    const encodedBody = await localFetch(path, {
      method: "POST",
      headers: {
        Origin: base,
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Encoding": "gzip",
        [trustedSourceHeader]: "127.0.0.1",
      },
      body: new URLSearchParams({ email: encodedMailbox }),
    });
    await assertPrivateEmptyResponse(encodedBody, 415);
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [encodedMailbox])).rowCount, 0);
    const tooLarge = await localFetch(path, {
      method: "POST",
      headers: { Origin: base, "Content-Type": "application/x-www-form-urlencoded", [trustedSourceHeader]: "127.0.0.1" },
      body: "a".repeat(8193),
    });
    await assertPrivateEmptyResponse(tooLarge, 413);
    const chunkedTooLarge = await chunkedPost(path, "email=" + encodeURIComponent(mailbox("chunked-http")) + "&value=" + "a".repeat(8193));
    await assertPrivateEmptyResponse(chunkedTooLarge, 413);
    await redirectTo(
      await localFetch(path, {
        method: "POST",
        headers: { Origin: base, "Content-Type": "application/x-www-form-urlencoded", [trustedSourceHeader]: "127.0.0.1" },
        body: "email=first%40example.test&email=second%40example.test",
      }),
      "/access?mode=register&status=invalid",
    );
    await assertPrivateEmptyResponse(await post("unknown", {}), 404);
    const futureRecovery = mailbox("future-http");
    await redirectTo(await post("recover", { email: futureRecovery }), "/access?mode=reset&status=sent");
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [futureRecovery])).rowCount, 0);
    assert.equal((await messagesFor(mailbox("origin-http"))).length, 0);
    assert.equal((await messagesFor(futureRecovery)).length, 0);
    assert.equal((await messagesFor(mailbox("chunked-http"))).length, 0);
    assert.equal((await messagesFor(encodedMailbox)).length, 0);
  });

  await test("native Accounts routes reject non-POST methods", async () => {
    await resetAdmission();
    const before = await mutationSnapshot();
    const operations: readonly string[] = ["register", "confirm", "sign-in", "recover", "reset", "sign-out"];
    const requests: readonly Readonly<{ readonly method: "GET" | "HEAD" | "PUT" | "PATCH" | "DELETE" | "OPTIONS"; readonly body: boolean; readonly preflight: boolean }>[] = [
      { method: "GET", body: false, preflight: false },
      { method: "HEAD", body: false, preflight: false },
      { method: "PUT", body: true, preflight: false },
      { method: "PATCH", body: true, preflight: false },
      { method: "DELETE", body: true, preflight: false },
      { method: "OPTIONS", body: false, preflight: true },
    ];
    for (const operation of operations) {
      for (const routeRequest of requests) {
        const email = mailbox(`method-${operation}-${routeRequest.method.toLowerCase()}`);
        const headers = new Headers({
          Origin: base,
          [trustedSourceHeader]: "127.0.0.1",
          ...(routeRequest.body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(routeRequest.preflight ? {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type, " + trustedSourceHeader,
          } : {}),
        });
        const response = await localFetch(`/api/accounts/${operation}`, {
          method: routeRequest.method,
          headers,
          ...(routeRequest.body ? { body: new URLSearchParams({ email }).toString() } : {}),
        });
        await assertPrivateEmptyResponse(response, 405, ["allow"]);
        assert.equal(response.headers.get("allow"), "POST");
        if (routeRequest.preflight) {
          assert.equal(response.headers.get("access-control-allow-origin"), null);
        }
        assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [email])).rowCount, 0);
        assert.equal((await messagesFor(email)).length, 0);
      }
    }
    assert.deepEqual(await mutationSnapshot(), before);
  });

  await test("native account route keeps unknown operations private", async () => {
    await resetAdmission();
    const before = await mutationSnapshot();
    const unknownMailbox = mailbox("unknown-operation");
    const requests: readonly Readonly<{
      readonly method: "GET" | "OPTIONS" | "POST";
      readonly path: string;
      readonly preflight: boolean;
      readonly body: boolean;
    }>[] = [
      { method: "GET", path: "/api/accounts/unknown", preflight: false, body: false },
      { method: "OPTIONS", path: "/api/accounts/unknown", preflight: true, body: false },
      { method: "POST", path: "/api/accounts/unknown", preflight: false, body: true },
      { method: "GET", path: "/api/accounts/%72egister", preflight: false, body: false },
    ];
    for (const routeRequest of requests) {
      const headers = new Headers({
        Origin: base,
        ...(routeRequest.body ? {
          "Content-Type": "application/x-www-form-urlencoded",
          [trustedSourceHeader]: "127.0.0.1",
        } : {}),
        ...(routeRequest.preflight ? {
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        } : {}),
      });
      const response = await localFetch(routeRequest.path, {
        method: routeRequest.method,
        headers,
        ...(routeRequest.body ? { body: new URLSearchParams({ email: unknownMailbox }).toString() } : {}),
      });
      await assertPrivateEmptyResponse(response, 404);
      assert.equal(response.headers.get("allow"), null);
    }
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [unknownMailbox])).rowCount, 0);
    assert.equal((await messagesFor(unknownMailbox)).length, 0);
    assert.deepEqual(await mutationSnapshot(), before);
  });

  await test("native method rejection works before runtime configuration", async () => {
    await resetAdmission();
    const before = await mutationSnapshot();
    const email = mailbox("unconfigured-post");
    const methods: readonly ("OPTIONS" | "GET")[] = ["OPTIONS", "GET"];
    for (const method of methods) {
      const response = await unconfiguredFetch("/api/accounts/register", {
        method,
        headers: {
          Origin: unconfiguredBase,
          ...(method === "OPTIONS" ? {
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
          } : {}),
        },
      });
      await assertPrivateEmptyResponse(response, 405, ["allow"]);
      assert.equal(response.headers.get("allow"), "POST");
      if (method === "OPTIONS") {
        assert.equal(response.headers.get("access-control-allow-origin"), null);
      }
    }
    const unavailable = await unconfiguredFetch("/api/accounts/register", {
      method: "POST",
      headers: { Origin: unconfiguredBase, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email }).toString(),
    });
    await assertPrivateEmptyResponse(unavailable, 503);
    assert.equal(unavailable.headers.get("allow"), null);
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [email])).rowCount, 0);
    assert.equal((await messagesFor(email)).length, 0);
    assert.deepEqual(await mutationSnapshot(), before);

    const beforeConfiguredOutage = await mutationSnapshot();
    const configuredOutage = await postAt(outageBase, "register", { email: mailbox("configured-outage-post") });
    await assertPrivateEmptyResponse(configuredOutage, 503);
    assert.deepEqual(await mutationSnapshot(), beforeConfiguredOutage);

    const beforeAccessReads = await mutationSnapshot();
    const closedAccess = await fetch(new URL("/access?mode=register", closedBase), {
      signal: AbortSignal.timeout(6000),
    });
    assert.equal(closedAccess.status, 200);
    assert.match(await closedAccess.text(), /Rejestracja jest obecnie zamknięta/);
    const unavailableAccess = await unconfiguredFetch("/access?mode=register");
    assert.equal(unavailableAccess.status, 200);
    assert.match(await unavailableAccess.text(), /Nie możemy teraz wykonać tej operacji/);
    assert.deepEqual(await mutationSnapshot(), beforeAccessReads);

    const unavailableAccount = await unconfiguredFetch("/account");
    assert.equal(unavailableAccount.status, 200);
    const unavailableBody = await unavailableAccount.text();
    assert.match(unavailableBody, /Nie możemy teraz sprawdzić sesji\. Spróbuj ponownie\./);
    assert.doesNotMatch(unavailableBody, /Konto aktywne/);
  });

  await test("only verified sign-in issues a cookie and sign-out revokes its persisted session", async () => {
    await resetAdmission();
    const email = mailbox("session-http");
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    const pendingCode = await codeAt(email);
    const pendingSignIn = await post("sign-in", { email, password });
    await redirectTo(pendingSignIn, "/access?mode=sign-in&status=invalid");
    assert.equal(pendingSignIn.headers.getSetCookie().length, 0);
    await redirectTo(
      await post("confirm", { email, code: pendingCode, password }),
      "/access?mode=sign-in&status=confirmed",
    );
    const cookie = await signIn(email);
    const secondCookie = await signIn(email);
    assert.ok(cookie !== secondCookie, "separate sign-ins receive independent sessions");
    const beforeLogout = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1', [email],
    );
    assert.equal(beforeLogout.rows.at(0)?.count, 2);
    const rateKey = process.env["ACCOUNTS_RATE_KEY"];
    assert.ok(rateKey);
    for (const [scope, identity, cap] of [["source", "127.0.0.1", 20], ["deployment", "", 300]] as const) {
      await resetAdmission();
      const bucketKey = createHmac("sha256", Buffer.from(rateKey, "base64url")).update(scope).update("\0").update(identity).digest();
      await pool.query(`INSERT INTO accounts.admission_bucket (scope, pseudonymous_key, bucket_start, expires_at, count)
        SELECT $1, $2, tick, tick + interval '48 hours', $3
        FROM generate_series(date_trunc('minute', statement_timestamp()),
          date_trunc('minute', statement_timestamp()) + interval '1 minute', interval '1 minute') AS tick`,
      [scope, bucketKey, cap]);
      const rejected = await post("sign-out", {}, cookie);
      await assertPrivateEmptyResponse(rejected, 429, ["retry-after"]);
      assert.match(rejected.headers.get("retry-after") ?? "", /^[1-9]\d*$/);
      assert.match(await (await accountRequest(cookie)).text(), /Konto aktywne/,
        "denied sign-out leaves the original cookie usable");
    }
    await resetAdmission();
    const logout = await post("sign-out", {}, cookie);
    await redirectTo(logout, "/access?mode=sign-in", ["set-cookie"]);
    assertClearedSessionCookie(logout);
    const afterFirstLogout = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1', [email],
    );
    assert.equal(afterFirstLogout.rows.at(0)?.count, 1);
    const secondLogout = await post("sign-out", {}, secondCookie);
    await redirectTo(secondLogout, "/access?mode=sign-in", ["set-cookie"]);
    assertClearedSessionCookie(secondLogout);
    const afterLogout = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1', [email],
    );
    assert.equal(afterLogout.rows.at(0)?.count, 0);

    await resetAdmission();
    const legacyEmail = mailbox("legacy-utf16-password");
    const legacyUnicodePassword = "🧭".repeat(8);
    await redirectTo(await post("register", { email: legacyEmail }), "/access?mode=confirm&status=sent");
    await redirectTo(
      await post("confirm", { email: legacyEmail, code: await codeAt(legacyEmail), password: legacyUnicodePassword }),
      "/access?mode=sign-in&status=confirmed",
    );
    await signIn(legacyEmail, legacyUnicodePassword);

    await resetAdmission();
    const maximumEmail = mailbox("maximum-utf16-password");
    const maximumPassword = "m".repeat(128);
    await redirectTo(await post("register", { email: maximumEmail }), "/access?mode=confirm&status=sent");
    await redirectTo(
      await post("confirm", { email: maximumEmail, code: await codeAt(maximumEmail), password: maximumPassword }),
      "/access?mode=sign-in&status=confirmed",
    );
    await signIn(maximumEmail, maximumPassword);

    await resetAdmission();
    const beforeOverlongSignIn = await mutationSnapshot();
    const overlongSignIn = await post("sign-in", { email: maximumEmail, password: maximumPassword + "m" });
    await redirectTo(overlongSignIn, "/access?mode=sign-in&status=invalid");
    assert.equal(overlongSignIn.headers.getSetCookie().length, 0);
    assert.deepEqual(await mutationSnapshot(), beforeOverlongSignIn,
      "129 UTF-16 units are rejected before admission, provider work, or side effects");
  });

  await test("first cold /access without Cookie leaves Accounts counters at zero", async () => {
    assert.equal(await withoutMailConnections(), 0);
    for (const [profile, target] of [
      ["without-mail", withoutMailBase],
      ["invalid-quota", invalidQuotaBase],
    ] as const) {
      const initial = await readObservationAfter(profile, "/", 0);
      assert.deepEqual(toResourceCounts(initial), untouchedCounts,
        "the fresh fixture starts with unused Accounts resources");

      const access = await fetch(new URL("/access", target), {
        signal: AbortSignal.timeout(6000),
        redirect: "manual",
      });
      assert.equal(access.status, 200);
      assert.match(await access.text(), /Zaloguj się/);
      if (profile === "without-mail") {
        assert.equal(await withoutMailConnections(), 0, "the first unauthenticated /access opens no pool connection");
      }

      const observed = await readObservationAfter(profile, "/access", initial.sequence);
      assert.deepEqual(toResourceCounts(observed), untouchedCounts,
        "first /access without Cookie leaves pools, checkouts, transports, and sessionQueries at zero");
    }
  });

  await test("live session reads and sign-out work when issuance is unavailable", async (scenario) => {
    await resetAdmission();
    const email = mailbox("no-smtp-session");
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    await redirectTo(
      await post("confirm", { email, code: await codeAt(email), password }),
      "/access?mode=sign-in&status=confirmed",
    );
    const cookie = await signIn(email);

    assert.equal(await withoutMailConnections(), 0);
    const options = { headers: { Cookie: cookie }, redirect: "manual" as const };
    for (const [profile, target] of [
      ["without-mail", withoutMailBase],
      ["invalid-quota", invalidQuotaBase],
    ] as const) {
      const accessObservation = await observeAuthenticatedRead(scenario, "/access", profile, async () => {
        const prior = await readLatestObservation(profile);
        assert.deepEqual(toResourceCounts(prior), untouchedCounts, "the fresh fixture starts with unused Accounts resources");
        const access = await fetch(new URL("/access?mode=register", target), {
          ...options,
          signal: AbortSignal.timeout(6000),
        });
        assert.equal(access.status, 200);
        const html = await access.text();
        if (profile === "without-mail") {
          assert.match(html, /Nie możemy teraz wykonać tej operacji/);
          assert.equal(await withoutMailConnections(), 0, "the cold access screen opens no pool connection");
        }
        const afterAccess = await readObservationAfter(profile, "/access", prior.sequence);
        assert.deepEqual(toResourceCounts(afterAccess), untouchedCounts,
          "cold /access constructs no resources and performs no checkout or session SELECT");
        return afterAccess;
      });
      if (accessObservation === undefined) { return; }

      const accountObservation = await observeAuthenticatedRead(scenario, "/account", profile, async () => {
        const readLiveAccount = async (afterSequence: number): Promise<Observation> => {
          const account = await fetch(new URL("/account", target), {
            ...options,
            signal: AbortSignal.timeout(6000),
          });
          assert.equal(account.status, 200);
          assert.match(await account.text(), /Konto aktywne/, "the live cookie works without delivery configuration or quota");
          return readObservationAfter(profile, "/account", afterSequence);
        };
        const first = await readLiveAccount(accessObservation.sequence);
        const second = await readLiveAccount(first.sequence);
        // The detached runtime prerender can start its query after the response finishes.
        await delay(250);
        const lateQuerySequences = (await readFile(join(observationDirectory, profile + ".json.late-session-queries"), "utf8"))
          .split("\n");
        for (const observed of [first, second]) {
          const afterResponse = lateQuerySequences.filter((sequence) => sequence === String(observed.sequence)).length;
          assert.equal(afterResponse, 0, "an /account request starts no session SELECT after response finish");
          assert.equal(observed.sessionQueries, 1, "each request with the same valid cookie performs one live session SELECT");
          assert.equal(observed.pools, 1, "the account page initializes one pool");
          assert.ok(observed.checkouts > 0);
          assert.equal(observed.transports, 0);
        }
        return second;
      });
      if (accountObservation === undefined) { return; }
    }
    assert.ok(await withoutMailConnections() > 0);

    await scenario.test("sign-out revokes the same cookie (without-mail)", async () => {
      const otherEmail = mailbox("no-smtp-session-other");
      await redirectTo(await post("register", { email: otherEmail }), "/access?mode=confirm&status=sent");
      await redirectTo(
        await post("confirm", { email: otherEmail, code: await codeAt(otherEmail), password }),
        "/access?mode=sign-in&status=confirmed",
      );
      await signIn(otherEmail);

      const persistedSession = z.strictObject({ id: z.guid().brand<"AccountsTestSessionId">() });
      const readSinglePersistedSessionId = async (
        mailbox: AccountsTestMailRecipient,
      ): Promise<z.output<typeof persistedSession>["id"]> => {
        const { rows } = await pool.query(
          'SELECT s.id FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1',
          [mailbox],
        );
        assert.equal(rows.length, 1, "each freshly signed-in reader has exactly one persisted session before sign-out");
        const session = persistedSession.safeParse(rows.at(0));
        assert.ok(session.success, "the persisted session has a valid row ID");
        return session.data.id;
      };
      const targetSessionId = await readSinglePersistedSessionId(email);
      const otherSessionId = await readSinglePersistedSessionId(otherEmail);

      const logout = await postAt(withoutMailBase, "sign-out", {}, cookie);
      await redirectTo(logout, "/access?mode=sign-in", ["set-cookie"]);
      assertClearedSessionCookie(logout);
      const accountAfterSignOut = await fetch(new URL("/account", withoutMailBase), {
        ...options,
        signal: AbortSignal.timeout(6000),
      });
      await assertAnonymousAccount(accountAfterSignOut, email);
      const { rows } = await pool.query<{
        readonly targetSessionExists: boolean;
        readonly otherSessionExists: boolean;
      }>(
        `SELECT
           EXISTS (SELECT 1 FROM accounts.session WHERE id=$1) AS "targetSessionExists",
           EXISTS (
             SELECT 1 FROM accounts.session s
             JOIN accounts."user" u ON u.id=s."userId"
             WHERE s.id=$2 AND u.email=$3
           ) AS "otherSessionExists"`,
        [targetSessionId, otherSessionId, otherEmail],
      );
      const sessions = rows.at(0);
      assert.ok(sessions, "the persisted-session lookup returned both observations");
      assert.equal(sessions.targetSessionExists, false, "sign-out removes the exact target session");
      assert.equal(sessions.otherSessionExists, true, "sign-out preserves the other reader's exact session");
    });
  });

  await test("unavailable issuance blocks new requests and preserves existing proofs", async () => {
    await resetAdmission();
    const email = mailbox("no-smtp-recovery");
    const pending = mailbox("no-smtp-pending-proof");
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    await redirectTo(
      await post("confirm", { email, code: await codeAt(email), password }),
      "/access?mode=sign-in&status=confirmed",
    );
    await redirectTo(await post("register", { email: pending }), "/access?mode=confirm&status=sent");
    const pendingCode = await codeAt(pending);
    await resetAdmission();
    await redirectTo(await post("recover", { email }), "/access?mode=reset&status=sent");
    const resetCode = await codeAt(email, 1);

    const before = await mutationSnapshot();
    for (const [target, blockedMailbox] of [
      [withoutMailBase, mailbox("no-smtp-blocked")],
      [invalidQuotaBase, mailbox("invalid-quota-blocked")],
    ] as const) {
      const beforeRegistration = await mutationSnapshot();
      await assertPrivateEmptyResponse(await postAt(target, "register", { email: blockedMailbox }), 503);
      assert.deepEqual(await mutationSnapshot(), beforeRegistration, "unavailable registration preserves admission, durable rows and mail");
      const beforeRecovery = await mutationSnapshot();
      assert.ok(beforeRecovery.admissionRows > 0, "preexisting buckets make counter increments observable");
      await assertPrivateEmptyResponse(await postAt(target, "recover", { email }), 503);
      assert.deepEqual(await mutationSnapshot(), beforeRecovery, "unavailable recovery preserves admission, durable rows and mail");
    }

    await redirectTo(
      await postAt(withoutMailBase, "confirm", { email: pending, code: pendingCode, password }),
      "/access?mode=sign-in&status=confirmed",
    );
    await redirectTo(
      await postAt(withoutMailBase, "reset", { email, code: resetCode, password: "replacement-reader-password!8" }),
      "/access?mode=sign-in&status=reset",
    );
    assert.equal((await mutationSnapshot()).capturedMessages, before.capturedMessages);
  });

  await test("same recovery response and separate sign-in", async () => {
    await resetAdmission();
    const missingEmail = mailbox("recover-missing-http");
    const pendingEmail = mailbox("recover-pending-http");
    const verifiedEmail = mailbox("recover-verified-http");
    await redirectTo(await post("register", { email: pendingEmail }), "/access?mode=confirm&status=sent");
    await codeAt(pendingEmail);
    await redirectTo(await post("register", { email: verifiedEmail }), "/access?mode=confirm&status=sent");
    const activation = await codeAt(verifiedEmail);
    await redirectTo(
      await post("confirm", { email: verifiedEmail, code: activation, password }),
      "/access?mode=sign-in&status=confirmed",
    );

    await resetAdmission();
    const missingRecovery = await post("recover", { email: missingEmail });
    await resetAdmission();
    const pendingRecovery = await post("recover", { email: pendingEmail });
    await resetAdmission();
    const verifiedRecovery = await post("recover", { email: verifiedEmail });
    const recoveryRequests = [missingRecovery, pendingRecovery, verifiedRecovery];
    for (const response of recoveryRequests) {
      await redirectTo(response, "/access?mode=reset&status=sent");
      assert.equal(response.headers.getSetCookie().length, 0);
    }

    await resetAdmission();
    await redirectTo(await closedPost("recover", { email: verifiedEmail }), "/access?mode=reset&status=sent");
    assert.equal((await messagesFor(missingEmail)).length, 0);
    assert.equal((await messagesFor(pendingEmail)).length, 1);
    assert.equal((await messagesFor(verifiedEmail)).length, 3,
      "only the verified mailbox receives recovery proof, including with enrollment closed");
    assert.equal((await pool.query('SELECT 1 FROM accounts."user" WHERE email=$1', [missingEmail])).rowCount, 0);
    const pendingState = await pool.query<{ readonly verified: boolean }>(
      'SELECT "emailVerified" AS verified FROM accounts."user" WHERE email=$1',
      [pendingEmail],
    );
    assert.equal(pendingState.rows.at(0)?.verified, false);

    const previousCookies = [await signIn(verifiedEmail), await signIn(verifiedEmail)];
    for (const cookie of previousCookies) {
      const account = await accountRequest(cookie);
      assert.equal(account.status, 200);
      assert.match(await account.text(), /Konto aktywne/);
    }
    const beforeReset = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1',
      [verifiedEmail],
    );
    assert.equal(beforeReset.rows.at(0)?.count, 2);

    const newPassword = "reader recovery password";
    const supersededCode = await codeAt(verifiedEmail, 1);
    const resetCode = await codeAt(verifiedEmail, 2);
    assert.notEqual(supersededCode, resetCode, "separate recovery deliveries carry distinct proofs");
    await resetAdmission();
    const supersededReset = await post("reset", { email: verifiedEmail, code: supersededCode, password: newPassword });
    await redirectTo(supersededReset, "/access?mode=reset&status=invalid");
    assert.equal(supersededReset.headers.getSetCookie().length, 0, "an older proof cannot create a session cookie");
    const afterSupersededAttempt = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1',
      [verifiedEmail],
    );
    assert.equal(afterSupersededAttempt.rows.at(0)?.count, 2, "an older proof cannot revoke existing sessions");
    for (const cookie of previousCookies) {
      const account = await accountRequest(cookie);
      assert.equal(account.status, 200);
      assert.match(await account.text(), /Konto aktywne/);
    }
    await resetAdmission();
    const reset = await post("reset", { email: verifiedEmail, code: resetCode, password: newPassword });
    await redirectTo(reset, "/access?mode=sign-in&status=reset");
    assert.equal(reset.headers.getSetCookie().length, 0, "reset does not create or clear a session cookie");
    const afterReset = await pool.query<{ readonly count: number }>(
      'SELECT count(*)::int AS count FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1',
      [verifiedEmail],
    );
    assert.equal(afterReset.rows.at(0)?.count, 0);
    for (const cookie of previousCookies) {
      await assertAnonymousAccount(await accountRequest(cookie), verifiedEmail);
    }

    await resetAdmission();
    const oldPassword = await post("sign-in", { email: verifiedEmail, password });
    await redirectTo(oldPassword, "/access?mode=sign-in&status=invalid");
    assert.equal(oldPassword.headers.getSetCookie().length, 0);
    await resetAdmission();
    const newCookie = await signIn(verifiedEmail, newPassword);
    const newAccount = await accountRequest(newCookie);
    assert.equal(newAccount.status, 200);
    assert.match(await newAccount.text(), /Konto aktywne/);
  });

  await test("live account authorization fails closed during a session database outage", async () => {
    await resetAdmission();
    const email = mailbox("account-read-http");
    await redirectTo(await post("register", { email }), "/access?mode=confirm&status=sent");
    const code = await codeAt(email);
    await redirectTo(
      await post("confirm", { email, code, password }),
      "/access?mode=sign-in&status=confirmed",
    );

    const activeCookie = await signIn(email);
    const activeResponse = await accountRequest(activeCookie);
    assert.equal(activeResponse.status, 200);
    const activeBody = await activeResponse.text();
    assert.match(activeBody, /Konto aktywne/);
    const signOutForm = /<form\b[^>]*>/.exec(activeBody);
    assert.ok(signOutForm, "authenticated account renders a native sign-out form");
    assert.match(signOutForm[0], /\baction="\/api\/accounts\/sign-out"/,
      "the native sign-out form uses the independently expected endpoint");
    assert.match(signOutForm[0], /\bmethod="post"/,
      "the native sign-out form submits with POST");
    const signOutButton = /<button\b[^>]*>\s*Wyloguj się\s*<\/button>/.exec(activeBody);
    assert.ok(signOutButton, "the native sign-out form keeps its exact Polish button label");
    assert.match(signOutButton[0], /\btype="submit"/,
      "the sign-out control remains a native submit button");
    assert.doesNotMatch(activeBody, /Spróbuj ponownie/);
    assert.doesNotMatch(activeBody, new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"));
    assert.doesNotMatch(activeBody, /brief\.session_token|__Secure-brief\.session_token/);

    const outageResponse = await outageFetch("/account", activeCookie);
    assert.equal(outageResponse.status, 200);
    const outageBody = await outageResponse.text();
    assert.match(outageBody, /Nie możemy teraz sprawdzić sesji\. Spróbuj ponownie\./,
      "a configured runtime with a live cookie renders its safe retry state when session storage is unavailable");
    assert.match(outageBody, /<output\b[^>]*aria-live="polite"[^>]*>Nie możemy teraz sprawdzić sesji\. Spróbuj ponownie\.<\/output>/,
      "the retry notice retains its polite live semantics");
    const retryLink = /<a\b[^>]*>Spróbuj ponownie<\/a>/.exec(outageBody);
    assert.ok(retryLink, "unavailable account reads render the exact retry link label");
    assert.match(retryLink[0], /\bhref="\/account"/,
      "the retry link targets the independently expected account route");
    assert.doesNotMatch(outageBody, /Konto aktywne|Wyloguj|brief\.session_token/);
    const healthyAfterOutage = await accountRequest(activeCookie);
    assert.equal(healthyAfterOutage.status, 200);
    assert.match(await healthyAfterOutage.text(), /Konto aktywne/,
      "the same live session works again against the healthy database after the isolated outage request");

    await assertAnonymousAccount(await accountRequest(), email);
    const unknownCookie = `brief.session_token=${randomBytes(32).toString("base64url")}`;
    await assertAnonymousAccount(await accountRequest(unknownCookie), email);

    const loggedOutCookie = await signIn(email);
    const logout = await post("sign-out", {}, loggedOutCookie);
    await redirectTo(logout, "/access?mode=sign-in", ["set-cookie"]);
    assertClearedSessionCookie(logout);
    await assertAnonymousAccount(await accountRequest(loggedOutCookie), email);

    const expiredCookie = await signIn(email);
    const expired = await pool.query(
      'UPDATE accounts.session SET "expiresAt"=clock_timestamp()-interval \'1 minute\' WHERE id=(SELECT s.id FROM accounts.session s JOIN accounts."user" u ON u.id=s."userId" WHERE u.email=$1 ORDER BY s."createdAt" DESC, s.id DESC LIMIT 1)',
      [email],
    );
    assert.equal(expired.rowCount, 1, "the expired fixture belongs to the test account");
    await assertAnonymousAccount(await accountRequest(expiredCookie), email);
    await assertAnonymousAccount(await accountRequest(loggedOutCookie), email);

    const stillActiveResponse = await accountRequest(activeCookie);
    assert.equal(stillActiveResponse.status, 200);
    assert.match(await stillActiveResponse.text(), /Konto aktywne/);
  });
});
