import { execFile, execFileSync, fork, spawnSync, type ChildProcess, type Serializable } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { z } from "zod";

const hostname = "127.0.0.1";
const databaseName = "accounts_test_progress";
const testRunLabel = "brief.accounts.test-run";
const testRunId = randomBytes(8).toString("hex");
const suiteTimeoutMs = 180_000;
const workerTimeoutMs = 150_000;
const startupTimeoutMs = 30_000;
const shutdownTimeoutMs = 5_000;
const testPaths = {
  database: "tests/accounts/accounts-db.test.mts",
  http: "tests/accounts/accounts-http.test.mts",
  browser: "tests/accounts/accounts-browser.test.mts",
} as const;

const environment: NodeJS.ProcessEnv = {
  NODE_ENV: process.env.NODE_ENV,
  ...Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(?:ACCOUNTS_|BETTER_AUTH_|PG|NODE_TEST_CONTEXT)/.test(name))),
};

const requiredSystemCases = {
  database: [
    "uninitialized identity database closes its pool",
    "active and partial runtime resources have one owner",
    "PostgreSQL connects only with the intended trust",
    "maintenance prunes only eligible bounded rows",
    "maintenance keeps output private on transaction failure",
    "compatible schema and prior identity",
    "activation marker read failure reports unavailable after reset",
    "uncertain activation marker fails closed",
    "p01 partial activation can resume after the retained reservation is reconciled",
    "pending activity refresh is persisted and confined to pending rows",
    "verified reset revokes exactly its reader sessions",
    "reset and sign-in serialize in both orderings",
    "atomic admission and mailbox reservation",
    "uncertain credential write blocks overlapping work",
    "reservation commit failures stay unavailable and reconcilable",
    "p05 reconciliation warning identifies the retained reservation",
    "lost reservation commit acknowledgement keeps the marker owned",
    "SDK acknowledgement does not witness delivery after a late callback rejection",
    "deployed SMTP transport requires its configured TLS mode",
    "issuing transport construction failure leaves Accounts state unchanged",
    "rejected ingress leaves the real runtime resource owner cold",
    "identity provider logger redacts SDK arguments",
  ],
  http: [
    "unsupported mailbox syntax is rejected before any committed effect",
    "pending mailbox reissues and confirms without the initiating browser",
    "registration keeps one neutral response for missing, pending, and verified mailboxes",
    "enrollment closed with live recovery",
    "form transport applies fixed same-origin and bounded body responses",
    "native Accounts routes reject non-POST methods",
    "native account route keeps unknown operations private",
    "native method rejection works before runtime configuration",
    "only verified sign-in issues a cookie and sign-out revokes its persisted session",
    "same recovery response and separate sign-in",
    "live account authorization fails closed during a session database outage",
    "first cold /access without Cookie leaves Accounts counters at zero",
    "live session reads and sign-out work when issuance is unavailable",
    "GET /access with a valid cookie (without-mail)",
    "GET /account with a valid cookie (without-mail)",
    "GET /access with a valid cookie (invalid-quota)",
    "GET /account with a valid cookie (invalid-quota)",
    "sign-out revokes the same cookie (without-mail)",
    "unavailable issuance blocks new requests and preserves existing proofs",
  ],
  browser: [
    "closed enrollment and inert preview",
    "password recovery signs in separately and revokes old browsers",
  ],
} as const;

type SuiteRun = Readonly<{ output: string; ok: boolean }>;
const runTests = (options: readonly string[], env: NodeJS.ProcessEnv): Promise<SuiteRun> =>
  new Promise((resolve) => {
    execFile(process.execPath, options, { env, timeout: suiteTimeoutMs, killSignal: "SIGKILL" }, (failure, output) =>
      resolve({ output, ok: failure === null }));
  });

const readHttpFailureDiagnostics = (output: string): readonly string[] =>
  Array.from(output.matchAll(/^([ \t]*)(not ok \d+ - [^\n]+)\n\1  ---\n([\s\S]*?)^\1  \.\.\.$/gm),
    ([, indent, failure, diagnostic]) => {
      if (indent === undefined || failure === undefined || diagnostic === undefined) { return []; }
      const fields = diagnostic.split("\n").map((line) => line.slice(indent.length)).join("\n");
      const code = /^  code: '[A-Z][A-Z\d_]+'$/m.exec(fields)?.[0];
      const stack = /^  stack: \|-\n((?: {4}[^\n]*\n)*)/m.exec(fields)?.[1] ?? "";
      const frames = Array.from(stack.matchAll(
        /^ +(?:async )?(?:[\w.$<>]+ \()?file:\/\/[^\r\n]+\/(tests\/accounts\/accounts-http\.test\.mts:\d+:\d+)\)?$/gm,
      ), ([, frame]) => "      source: " + frame);
      return code === undefined ? [failure, ...frames] : [failure, "    " + code, ...frames];
    }).flat();

const executeSuite = async (
  file: string,
  required: readonly string[],
  env = environment,
): Promise<void> => {
  const aliases = file === testPaths.http || file === testPaths.browser
    ? []
    : ["--conditions=react-server", "--import", join(import.meta.dirname, "node-source-aliases.ts")];
  const { output, ok } = await runTests(
    [...aliases, "--test", `--test-timeout=${workerTimeoutMs}`, "--test-reporter=tap", file], env,
  );
  for (const metric of output.match(/^# admission-sample .+$/gm) ?? []) {
    process.stdout.write(metric + "\n");
  }
  const lines = output.split("\n");
  const passes = Number(/^# pass (\d+)$/m.exec(output)?.[1]);
  const names = Array.from(output.matchAll(
    /^([ \t]*)ok \d+ - ([^\n]+)\n\1 {2}---\n\1 {2}duration_ms: [^\n]+\n\1 {2}type: 'test'$/gm,
  ), ([, , name]) => name);
  const missing = required.filter((name) => names.filter((observed) => observed === name).length !== 1);
  const complete = ok && passes === names.length &&
    ["fail", "skipped", "todo", "cancelled"].every((key) => lines.includes("# " + key + " 0")) &&
    missing.length === 0;
  process.stdout.write(file + " passed " + passes + (complete ? "\n" : " incomplete\n"));
  if (!complete) {
    const diagnostics = file === testPaths.http
      ? readHttpFailureDiagnostics(output)
      : lines.filter((line) => /^(?:\s*not ok |\s*(?:error|message|code|location):|.*Rows Removed by Filter|.*(?:Timeout [0-9]+ms|browserType.launch|locator.waitFor|page.goto))/.test(line));
    process.stderr.write(diagnostics.join("\n") + "\n");
    if (missing.length) {
      process.stderr.write(`Required test cases missing or repeated: ${missing.join(", ")}\n`);
    }
    throw new Error(`Required scenarios did not pass within the test deadline for ${file}.`);
  }
};

const docker = (args: readonly string[], env = environment, input?: string): string =>
  execFileSync("docker", args, { encoding: "utf8", timeout: startupTimeoutMs, env, input, stdio: ["pipe", "pipe", "pipe"] }).trim();

const waitForDatabase = async (container: string): Promise<void> => {
  const deadline = AbortSignal.timeout(startupTimeoutMs);
  while (!deadline.aborted) {
    const ready = spawnSync("docker", ["exec", container, "pg_isready", "-h", hostname, "-U", "postgres"],
      { env: environment, timeout: 3000 });
    if (ready.status === 0) {
      return;
    }
    await delay(250);
  }
  throw new Error("Disposable PostgreSQL did not reach readiness.");
};

const releaseDatabase = (container: string): void => {
  const result = spawnSync("docker", ["rm", "--force", container], {
    encoding: "utf8", timeout: shutdownTimeoutMs, env: environment,
  });
  const absent = result.stderr?.trim().endsWith(`No such container: ${container}`);
  if (result.status !== 0 && !absent) {
    throw new Error(`Could not confirm removal of disposable PostgreSQL container ${container}.`);
  }
};

const withDatabase = async (work: (adminUrl: URL, container: string) => Promise<void>): Promise<void> => {
  const password = randomBytes(24).toString("hex");
  const container = `brief-accounts-${testRunId}-${randomBytes(8).toString("hex")}`;
  await using resources = new AsyncDisposableStack();
  resources.defer(() => releaseDatabase(container));

  docker(["create", "--pull=never", "--name", container, "--label", `${testRunLabel}=${testRunId}`,
    "-e", "POSTGRES_PASSWORD", "-e", `POSTGRES_DB=${databaseName}`, "-p", `${hostname}::5432`, "postgres:16-alpine"],
    { ...environment, POSTGRES_PASSWORD: password });
  docker(["start", container]);

  await waitForDatabase(container);
  const binding = docker(["port", container, "5432/tcp"]);
  const port = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];
  if (!port) {
    throw new Error("Disposable PostgreSQL lacks a single loopback port.");
  }
  process.stdout.write(`Disposable PostgreSQL at ${binding} for ${testRunLabel}=${testRunId}\n`);
  await work(new URL(`postgresql://postgres:${password}@${binding}/${databaseName}`), container);
};

type TlsFixture = Readonly<{ trustedCa: string; unrelatedCa: string }>;
const openssl = (args: readonly string[], dir: string): void => {
  execFileSync("openssl", args, { cwd: dir, timeout: startupTimeoutMs, stdio: "ignore" });
};
const makeTestCa = (name: "root" | "unrelated", directory: string): void => {
  openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", `/CN=Accounts fixture ${name}`, "-addext", "basicConstraints=critical,CA:TRUE",
    "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", `${name}.key`, "-out", `${name}.crt`], directory);
};
const configureFixtureTls = (container: string): TlsFixture => {
  using temporary = mkdtempDisposableSync(join(tmpdir(), "brief-accounts-pg-tls-"));
  const directory = temporary.path;
  makeTestCa("root", directory);
  makeTestCa("unrelated", directory);
  openssl(["req", "-new", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost",
    "-keyout", "server.key", "-out", "server.csr"], directory);
  writeFileSync(join(directory, "server.ext"), "subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n");
  openssl(["x509", "-req", "-in", "server.csr", "-CA", "root.crt", "-CAkey", "root.key",
    "-CAcreateserial", "-out", "server.crt", "-days", "1", "-extfile", "server.ext"], directory);
  docker(["exec", "-i", "-u", "postgres", container, "sh", "-c", 'umask 077; cat > "$PGDATA/accounts-test-server.key"'],
    environment, readFileSync(join(directory, "server.key"), "utf8"));
  docker(["exec", "-i", "-u", "postgres", container, "sh", "-c", 'umask 077; cat > "$PGDATA/accounts-test-server.crt"'],
    environment, readFileSync(join(directory, "server.crt"), "utf8"));
  docker(["exec", container, "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres",
    "-c", "ALTER SYSTEM SET ssl_cert_file = 'accounts-test-server.crt'",
    "-c", "ALTER SYSTEM SET ssl_key_file = 'accounts-test-server.key'",
    "-c", "ALTER SYSTEM SET ssl = on", "-c", "SELECT pg_reload_conf()"]);
  return {
    trustedCa: readFileSync(join(directory, "root.crt"), "utf8"),
    unrelatedCa: readFileSync(join(directory, "unrelated.crt"), "utf8"),
  };
};

const waitForFixtureTls = async (container: string): Promise<void> => {
  const deadline = AbortSignal.timeout(startupTimeoutMs);
  while (!deadline.aborted) {
    if (docker(["exec", container, "psql", "-At", "-U", "postgres", "-c", "SHOW ssl"]) === "on") {
      return;
    }
    await delay(250);
  }
  throw new Error("Disposable PostgreSQL failed to activate the TLS fixture.");
};

const appConnection = async (adminUrl: URL, container: string): Promise<URL> => {
  const password = randomBytes(24).toString("hex");
  const appRole = "review_app";
  const migration = readFileSync("db/migrations/001-accounts.sql", "utf8");
  docker(["exec", "-i", container, "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", databaseName], environment,
    migration + `\nCREATE ROLE ${appRole} LOGIN PASSWORD '${password}';\n` +
    `GRANT USAGE ON SCHEMA accounts TO ${appRole}; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA accounts TO ${appRole};`);
  const appUrl = new URL(`postgresql://${appRole}:${password}@${adminUrl.host}${adminUrl.pathname}`);
  const connection = new pg.Client({ connectionString: appUrl.href, connectionTimeoutMillis: 3000, query_timeout: 3000 });
  try {
    await connection.connect();
    const flags = await connection.query<{ readonly ready: boolean }>(
      `SELECT has_schema_privilege('accounts', 'USAGE') AND count(*) > 0
         AND bool_and(has_table_privilege(format('%I.%I', schemaname, tablename), privilege)) AS ready
       FROM pg_tables CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) privilege
       WHERE schemaname = 'accounts'`,
    );
    if (!flags.rows.at(0)?.ready) {
      throw new Error("Role lacks required grants.");
    }
  } catch {
    throw new Error("Disposable PostgreSQL application role failed its grant check.");
  } finally {
    await connection.end();
  }
  return appUrl;
};

type FixtureExit =
  | { readonly status: "exited"; readonly code: number | null }
  | { readonly status: "spawn-failed" };

const childStopped = (child: ChildProcess): Promise<FixtureExit> => new Promise((resolve) => {
  child.once("exit", (code) => resolve({ status: "exited", code }));
  child.once("error", () => resolve({ status: "spawn-failed" }));
});

const closeFixture = async (
  child: ChildProcess,
  stopped: Promise<FixtureExit>,
  announced: Promise<Serializable | undefined>,
  entry: FixtureEntry,
): Promise<void> => {
  if (child.connected) {
    child.disconnect();
  }
  const exit = await Promise.race([stopped, delay(shutdownTimeoutMs, undefined, { ref: false })]);
  if (!exit) {
    child.kill("SIGKILL");
    await Promise.race([stopped, delay(shutdownTimeoutMs, undefined, { ref: false })]);
    throw new Error(`Accounts fixture process exceeded its shutdown deadline: ${entry}.`);
  }
  const ready = await announced;
  if (ready !== undefined && (exit.status !== "exited" || exit.code !== 0)) {
    throw new Error(`Accounts fixture process exited unsuccessfully during shutdown: ${entry}.`);
  }
};

type ServerProfile = "open" | "closed" | "outage" | "unconfigured" | "without-mail" | "invalid-quota";
type TestOrigin = `http://127.0.0.1:${number}`;
type FixtureEntry = "tests/accounts/accounts-test-server.mts" | "tests/accounts/accounts-test-mail.mts";

const listenerPort = z.number().int().min(1024).max(65_535);
const mailAnnouncement = z.strictObject({
  port: listenerPort,
  directory: z.string().refine(isAbsolute),
});
type MailFixture = z.output<typeof mailAnnouncement>;

const fixtureAnnouncement = (child: ChildProcess): Promise<Serializable> =>
  new Promise((resolve) => {
    child.once("message", (payload: Serializable) => resolve(payload));
  });

const startFixture = (
  entry: FixtureEntry,
  args: readonly "--serve"[],
  env: NodeJS.ProcessEnv,
  resources: AsyncDisposableStack,
): Promise<Serializable | undefined> => {
  const child = fork(entry, args, { env, stdio: ["ignore", "ignore", "ignore", "ipc"], execArgv: [] });
  const stopped = childStopped(child);
  const announced = Promise.race([
    fixtureAnnouncement(child),
    delay(startupTimeoutMs, undefined, { ref: false }),
    stopped.then(() => undefined),
  ]);
  resources.defer(() => closeFixture(child, stopped, announced, entry));
  return announced;
};

const startMail = async (resources: AsyncDisposableStack): Promise<MailFixture> => {
  const announcement = await startFixture("tests/accounts/accounts-test-mail.mts", ["--serve"], environment, resources);
  const mail = mailAnnouncement.safeParse(announcement);
  if (!mail.success) {
    throw new Error("Accounts fixture SMTP capture did not reach readiness.");
  }
  return mail.data;
};

const startServer = async (
  profile: ServerProfile,
  env: NodeJS.ProcessEnv,
  resources: AsyncDisposableStack,
): Promise<TestOrigin> => {
  const deadline = AbortSignal.timeout(startupTimeoutMs);
  try {
    const announcedPort = await startFixture("tests/accounts/accounts-test-server.mts", [], { ...env, PGAPPNAME: `brief-accounts-${profile}` }, resources);
    const port = listenerPort.parse(announcedPort);
    const origin: TestOrigin = `http://${hostname}:${port}`;
    const readiness = await fetch(origin, { signal: deadline, redirect: "error" });
    await readiness.body?.pipeTo(new WritableStream());
    if (readiness.status !== 200) {
      throw new Error("Server readiness GET failed.");
    }
    return origin;
  } catch {
    throw new Error(`Accounts fixture server (${profile}) did not reach readiness.`);
  }
};

const startOrigins = async (
  env: NodeJS.ProcessEnv,
  appUrl: URL,
  resources: AsyncDisposableStack,
): Promise<Readonly<Record<Exclude<ServerProfile, "without-mail" | "invalid-quota">, TestOrigin>>> => {
  const missingDatabase = new URL("/accounts_test_missing", appUrl);
  const [open, closed, outage, unconfigured] = await Promise.all([
    startServer("open", env, resources),
    startServer("closed", { ...env, ACCOUNTS_PUBLIC_REGISTRATION: "false" }, resources),
    startServer("outage", { ...env, ACCOUNTS_DATABASE_URL: missingDatabase.href }, resources),
    startServer("unconfigured", { ...env, ACCOUNTS_TIER: "" }, resources),
  ]);
  return { open, closed, outage, unconfigured };
};

const runFrontendSuite = async (suite: "http" | "browser", adminUrl: URL, container: string): Promise<void> => {
  await using resources = new AsyncDisposableStack();
  const appUrl = await appConnection(adminUrl, container);
  const mail = await startMail(resources);
  const env: NodeJS.ProcessEnv = {
    ...environment,
    NODE_ENV: "production",
    ACCOUNTS_DATABASE_URL: appUrl.href,
    ACCOUNTS_TIER: "local",
    ACCOUNTS_PUBLIC_REGISTRATION: "true",
    ACCOUNTS_DAILY_MAIL_CAP: "1000",
    BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
    ACCOUNTS_RATE_KEY: randomBytes(32).toString("base64url"),
    ACCOUNTS_SMTP_HOST: hostname,
    ACCOUNTS_SMTP_PORT: String(mail.port),
    ACCOUNTS_SMTP_SENDER: "review@example.test",
    ACCOUNTS_SMTP_USER: "",
    ACCOUNTS_SMTP_SECRET: "",
    ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "x-brief-client-ip",
  };
  const origins = await startOrigins(env, appUrl, resources);
  const observation = suite === "http" ? resources.use(mkdtempDisposableSync(join(tmpdir(), "brief-accounts-observation-"))) : undefined;
  const issuanceOrigins = observation === undefined ? [] : await Promise.all([
    startServer("without-mail", {
      ...env,
      ACCOUNTS_SMTP_HOST: "",
      ACCOUNTS_SMTP_PORT: "",
      ACCOUNTS_SMTP_SENDER: "",
      ACCOUNTS_TEST_OBSERVATION_FILE: join(observation.path, "without-mail.json"),
    }, resources),
    startServer("invalid-quota", {
      ...env,
      ACCOUNTS_DAILY_MAIL_CAP: "1e3",
      ACCOUNTS_TEST_OBSERVATION_FILE: join(observation.path, "invalid-quota.json"),
    }, resources),
  ]);
  process.stdout.write(`Accounts ${suite} at ${[...Object.values(origins), ...issuanceOrigins].join(", ")} with SMTP at ${hostname}:${mail.port}\n`);
  await executeSuite(testPaths[suite], requiredSystemCases[suite], {
    ...env,
    ACCOUNTS_TEST_DATABASE_URL: adminUrl.href,
    ACCOUNTS_APP_ORIGIN: origins.open,
    ACCOUNTS_TEST_HTTP_ORIGIN: origins.open,
    ACCOUNTS_TEST_HTTP_CLOSED_ORIGIN: origins.closed,
    ACCOUNTS_TEST_HTTP_OUTAGE_ORIGIN: origins.outage,
    ACCOUNTS_TEST_HTTP_UNCONFIGURED_ORIGIN: origins.unconfigured,
    ACCOUNTS_TEST_OBSERVATION_DIRECTORY: observation?.path,
    ACCOUNTS_TEST_HTTP_WITHOUT_MAIL_ORIGIN: issuanceOrigins[0],
    ACCOUNTS_TEST_HTTP_INVALID_QUOTA_ORIGIN: issuanceOrigins[1],
    ACCOUNTS_TEST_SMTP_PORT: String(mail.port),
    ACCOUNTS_TEST_MAIL_DIRECTORY: mail.directory,
  });
};

const mode = process.argv[2];
switch (mode) {
  case "system":
    await withDatabase(async (adminUrl, container) => {
      const trust = configureFixtureTls(container);
      await waitForFixtureTls(container);
      await executeSuite(testPaths.database, requiredSystemCases.database, {
        ...environment,
        ACCOUNTS_TEST_DATABASE_URL: adminUrl.href,
        ACCOUNTS_TEST_TLS_TRUSTED_CA: trust.trustedCa,
        ACCOUNTS_TEST_TLS_UNRELATED_CA: trust.unrelatedCa,
      });
    });
    await withDatabase((adminUrl, container) => runFrontendSuite("http", adminUrl, container));
    await withDatabase((adminUrl, container) => runFrontendSuite("browser", adminUrl, container));
    break;
  case "progress":
    await withDatabase((adminUrl) =>
      executeSuite(join(import.meta.dirname, "accounts-postgres.test.mts"), ["D1", "D2", "D3", "D4"],
        { ...environment, ACCOUNTS_PROGRESS_FIXTURE: adminUrl.href }));
    await withDatabase((adminUrl) =>
      executeSuite(join(import.meta.dirname, "accounts-retention-failure.test.mts"), ["D7"],
        { ...environment, ACCOUNTS_PROGRESS_FIXTURE: adminUrl.href }));
    await withDatabase((adminUrl) =>
      executeSuite(join(import.meta.dirname, "accounts-maintenance.test.mts"), ["D11"],
        { ...environment, ACCOUNTS_PROGRESS_FIXTURE: adminUrl.href }));
    break;
  case undefined:
    await executeSuite(join(import.meta.dirname, "accounts-regression.test.mts"), ["A1", "A2", "A4", "B3", "C4", "E1", "E2", "E3", "E4"]);
    break;
  default:
    throw new Error("Unknown regression mode.");
}
