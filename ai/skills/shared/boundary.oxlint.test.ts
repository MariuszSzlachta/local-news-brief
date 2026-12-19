import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const backend = "src/backend/accounts";
const infrastructure = `${backend}/infrastructure`;
const http = `${backend}/presentation`;
const route = "src/app/api/accounts/[operation]/route.ts";
const examples: readonly (readonly [string, string, string, string])[] = [
  ["no-static-namespace-class", "src/backend/accounts/infrastructure/witness.adapter.ts", "class Catalog { static read() {} }", "class Catalog { read() {} }"],
  ["no-identity-wrapper", "src/backend/accounts/infrastructure/witness.adapter.ts", "const define = (x) => x", "const parse = x => x.trim()"],
  ["no-reimplemented-standard-parser", "src/backend/accounts/infrastructure/witness.adapter.ts", "const parseUuid = x => x.split('-')", "const parseUuid = x => schema.parse(x)"],
  ["no-semantic-primitive-widening", "src/backend/accounts/application/witness.adapter.ts", "type Proof = {mailbox: string}", "type Proof = {mailbox: Address}"],
  ["no-implementation-derived-contract", "src/backend/accounts/infrastructure/witness.adapter.ts", "type Reader = ReturnType<typeof createReader>", "type Reader = LiveReader"],
  ["no-unbounded-request-cleanup", "src/backend/accounts/infrastructure/witness.adapter.ts", "db.deleteFrom('session').where('expiresAt','<',cutoff)", "db.deleteFrom('session').where('id','=',id)"],
  ["no-volatile-index-cutoff", "src/backend/accounts/infrastructure/witness.adapter.ts", "db.where(eb=>eb('expiresAt','<',eb.fn('clock_timestamp',[])))", "db.where('expiresAt','<',stable)"],
  ["no-quadratic-accumulation", "src/backend/accounts/infrastructure/witness.adapter.ts", "parts.reduce((acc, p) => [...acc, p], [])", "const input = [...parts]"],
  ["no-silent-infrastructure-failure", "src/backend/accounts/infrastructure/witness.adapter.ts", "read().catch(() => undefined)", "read().catch(error => unavailable(error))"],
  ["no-cross-feature-implementation-types", "src/backend/accounts/infrastructure/witness.adapter.ts", "import type { X } from '@/backend/other/infrastructure/db.adapter'", "import type { X } from '@/backend/accounts/application/x.port'"],
  ["no-undocumented-policy-literals", "src/backend/accounts/infrastructure/witness.adapter.ts", "const cfg = {connectionTimeoutMillis: 1000}", "const cfg = {connectionTimeoutMillis: budget}"],
  ["exhaustive-domain-dispatch", "src/backend/accounts/infrastructure/witness.adapter.ts", "switch(x.kind){default:return 'invalid'}", "switch(x.kind){default:return assertNever(x)}"],
  ["semantic-ports", `${backend}/application/session.port.ts`,
    'type Transport = readonly ["cookie", string][]', 'type Session = "anonymous" | "active"'],
  ["semantic-ports", "src/backend/briefs/application/save.use-case.ts",
    'const clear = flags.includes("SameSite=Lax")', 'const clear = outcome === "revoked"'],
  ["named-settings", `${infrastructure}/reader-settings.config.ts`,
    'type Raw = Readonly<Record<string, string | undefined>>', 'type Raw = Readonly<{ ACCOUNTS_TIER?: string }>'],
  ["named-settings", `${infrastructure}/reader.config.ts`,
    'class Settings { static parse() {} }', 'class Runtime { close() {} }'],
  ["named-settings", `${infrastructure}/environment.config.ts`,
    'type Input = NodeJS.ProcessEnv', 'type Input = { readonly PORT?: string }'],
  ["narrow-accounts-fields", `${http}/reader-response.presenter.ts`,
    'const invalid = (operation: string) => redirect(operation)', 'const invalid = (operation: SupportedOperation) => redirect(operation)'],
  ["narrow-accounts-fields", `${backend}/application/admission.port.ts`,
    'type Input = { trustedSource: string | undefined }', 'type Input = { trustedSource: TrustedSource }'],
  ["provider-status", `${infrastructure}/session.adapter.ts`,
    '[401, 403, 422].includes(error.statusCode)', '[400, 500].includes(timeoutMs)'],
  ["provider-status", `${infrastructure}/proof.adapter.ts`,
    'statusCode === 409 || statusCode === 422', 'latencyMs >= 500'],
  ["accounts-bff-response-factory", route, 'NextResponse.redirect(path)', 'respond(intent)'],
  ["accounts-bff-response-factory", `${http}/reader.controller.ts`, 'new globalThis.Headers()', 'selectIntent(outcome)'],
  ["accounts-typed-persistence", `${infrastructure}/reader.repository.ts`,
    'import { sql as unsafeSql } from "kysely"', 'db.selectFrom("reader").execute()'],
  ["accounts-typed-persistence", "scripts/prune-accounts.mts", 'client.query(statement)', 'await prune(settings)'],
  ["accounts-strict-object-boundaries", `${http}/form.parser.ts`, 'z.object({})', 'z.strictObject({})'],
  ["accounts-strict-object-boundaries", `${infrastructure}/mail.config.ts`, 'z.coerce.number()', 'z.object({}).strict()'],
  ["accounts-request-method-boundary", route, 'request["method"]', 'policy(request)'],
  ["accounts-request-method-boundary", `${http}/reader.controller.ts`, 'const { method: verb } = req', 'input.method'],
  ["accounts-postgres-target-boundary", `${infrastructure}/database-settings/database-settings.config.ts`,
    'new URL(connectionString)', 'connect(settings.target)'],
  ["accounts-route-registry", "src/features/accounts/ui/access.view.tsx",
    '<a href="/access?mode=register" />', '<a href={routes.register} />'],
  ["accounts-route-registry", route, 'redirect("/account")', 'type Route = Context<"/api/accounts/[operation]">'],
];

const check = (file: string, source: string, expected?: string): void => {
  const root = mkdtempSync(join(tmpdir(), "boundary-rules-"));
  try {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, source);
    const lint = spawnSync(join(process.cwd(), "node_modules/.bin/oxlint"), [
      "--config", join(import.meta.dirname, "boundary.oxlint.json"), "--disable-nested-config",
      "--no-ignore", "--format", "unix", target,
    ], { encoding: "utf8" });
    assert.equal(lint.status, expected ? 1 : 0, [file, source, lint.stderr, lint.stdout].join("\n"));
    if (expected) {
      assert.ok(lint.stdout.includes(`boundary(${expected})`), lint.stdout);
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
};

await test("boundary rules reject shortcuts and accept their typed alternatives in the same file", () => {
  for (const [rule, file, rejected, accepted] of examples) {
    check(file, rejected, rule);
    check(file, accepted);
  }
});

await test("authorized transport owners, independent fixtures and unrelated code retain their responsibilities", () => {
  check(`${http}/reader.controller.ts`, "const parse = (operation: string) => isSupported(operation)");
  check(`${http}/accounts-http-response/accounts-http-response.factory.ts`, "new Response(null)");
  check(`${http}/reader-http-method/reader-http-method.policy.ts`, "request.method");
  check(`${infrastructure}/postgres-target/postgres-target.config.ts`, "new URL(raw)");
  check(`${infrastructure}/provider.adapter.ts`, "new Headers()");
  check(`${backend}/application/sign-in.use-case.test.ts`, 'const expected = "cookie"');
  check("src/features/briefs/ui/main.view.tsx", '<a href="/account" />');
  check("src/shared/core/routing/accounts-routes/accounts-routes.config.ts", 'const url = "/account"');
});

await test("a small mixed-responsibility module exposes its specific forbidden Accounts boundary", () => {
  const subject = `${backend}/application/reader-session.use-case.ts`;
  const mixed = [
    'const admission = (used) => used < 20;',
    'const committed = (reply) => reply.rowsAffected === 1;',
    'const sessionEffect = (credential) => ["Set-Cookie", credential];',
  ].join("\n");
  const cohesive = [
    'const signIn = async (input: SignInInput, ports: SignInPorts): Promise<SignInOutcome> => {',
    '  const decision = await ports.admit(input);',
    '  return decision.kind === "admitted" ? ports.issue(input) : decision;',
    '};',
  ].join("\n");

  check(subject, mixed, "semantic-ports");
  check(subject, cohesive);
});

await test("raw route arguments stop at the request decoder and its guard", () => {
  const middleware = "src/backend/accounts/presentation/reader-request/reader-request.middleware.ts";
  const service = "src/backend/accounts/presentation/reader-command/reader-command.service.ts";
  check(middleware, "const readReaderRequest = (operation: string) => isSupportedOperation(operation)");
  check(middleware, "const isSupportedOperation = (operation: string): operation is Mode => operations.has(operation)");
  check(service, "const dispatchReaderCommand = (operation: string) => readReaderRequest(operation)");
  check(service, "const executeCommand = (operation: string) => run(operation)", "narrow-accounts-fields");
  check(middleware, "type Decoded = { operation: string }", "narrow-accounts-fields");
});

await test("only the email refinement follows standard address parsing", () => {
  const file = "src/shared/core/forms/account-input/account-input.schema.ts";
  const predicate = "(value: string) => value.indexOf('@') <= 64 && value.split('.').length > 1";
  check(file, "const supportedMailbox = z.email().refine(" + predicate + ");");
  check(file, "const supportedMailbox = z.string().refine(" + predicate + ");", "no-reimplemented-standard-parser");
});
