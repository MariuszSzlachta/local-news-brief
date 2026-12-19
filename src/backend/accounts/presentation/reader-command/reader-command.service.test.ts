import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { dispatchReaderCommand } from "@/backend/accounts/presentation/reader-command/reader-command.service";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";

type RecordCall = (operation: string) => void;

const recover = (record: RecordCall, ready: boolean, admitted: boolean): ReturnType<typeof dispatchReaderCommand> => {
  const request = new Request("https://example.test/api/accounts/recover", {
    method: "POST",
    headers: { origin: "https://example.test" },
    body: new URLSearchParams({ email: "reader@example.test" }),
  });
  const unexpected = (): never => {
    record("unexpected");
    throw new Error("Unrelated handler invoked");
  };
  return dispatchReaderCommand({
    readSettings: () => ({
      appOrigin: "https://example.test", publicRegistration: false,
      resolveTrustedSource: () => readTrustedSource("192.0.2.1", "any-ip"),
    }),
    resolveSignOutDependencies: unexpected,
    resolveDependencies: async () => ({
      admission: { admit: async ({ operation }) => {
        record(operation);
        return admitted ? { status: "admitted" } : { status: "unavailable" };
      } },
      ensureIssuanceReady: async () => {
        record("readiness");
        return ready ? "ready" : "unavailable";
      },
      recovery: {
        recover: async ({ operation }) => {
          record(operation);
          return { operation, status: "sent" };
        },
        reset: unexpected,
      },
      enrollment: { register: unexpected, confirm: unexpected },
      passwordSession: { signIn: unexpected, signOut: unexpected },
    }),
  }, request, "recover");
};

void test("accepts: normal case", async () => {
  const record = mock.fn<RecordCall>();
  assert.deepEqual(await recover(record, true, true), { kind: "redirect", location: "/access?mode=reset&status=sent" });
  assert.deepEqual(record.mock.calls.map(call => call.arguments[0]), ["readiness", "recovery-request", "recover"]);
});

void test("handles: unavailable delivery without consuming admission", async () => {
  const record = mock.fn<RecordCall>();
  assert.deepEqual(await recover(record, false, true), { kind: "empty", status: 503 });
  assert.deepEqual(record.mock.calls.map(call => call.arguments[0]), ["readiness"]);
});

void test("rejects: unavailable admission stops the handler", async () => {
  const record = mock.fn<RecordCall>();
  assert.deepEqual(await recover(record, true, false), { kind: "empty", status: 503 });
  assert.deepEqual(record.mock.calls.map(call => call.arguments[0]), ["readiness", "recovery-request"]);
});

void test("handles: sign-out resolves only admission and revocation", async () => {
  const artifact = decodeAccountsSessionCookie("clear", false, [
    "brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
  ]);
  assert.ok(artifact);
  const admit = mock.fn(async () => ({ status: "admitted" as const }));
  const bind = mock.fn((_cookie: string | null) => async () => ({
    status: "confirmed" as const,
    receipt: { operation: "revoke" as const, artifact },
  }));
  const request = new Request("https://example.test/api/accounts/sign-out", {
    method: "POST",
    headers: { origin: "https://example.test", cookie: "brief.session_token=fixture" },
    body: new URLSearchParams(),
  });
  const result = await dispatchReaderCommand({
    readSettings: () => ({
      appOrigin: "https://example.test",
      publicRegistration: false,
      resolveTrustedSource: () => readTrustedSource("192.0.2.1", "any-ip"),
    }),
    resolveDependencies: async () => assert.fail("sign-out must not resolve sign-in or enrollment"),
    resolveSignOutDependencies: async () => ({ admission: { admit }, bindSessionRevocation: bind }),
  }, request, "sign-out");
  assert.deepEqual(result, { kind: "session-redirect", artifact });
  assert.equal(admit.mock.callCount(), 1);
  assert.deepEqual(bind.mock.calls.at(0)?.arguments, ["brief.session_token=fixture"]);
});
