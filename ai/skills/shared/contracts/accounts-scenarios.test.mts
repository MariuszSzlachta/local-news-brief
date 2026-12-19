import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import { isAdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.guard";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createPasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";
import { readBoundedForm } from "@/backend/accounts/presentation/bounded-form/bounded-form.middleware";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { createReaderFormController } from "@/backend/accounts/presentation/reader-form/reader-form.controller";
import { buildAccessForm } from "@/features/accounts/model/access-form/access-form.view-model";

const retryAfterSeconds = 30;
assert.ok(isAdmissionRetrySeconds(retryAfterSeconds));

const origin = "http://127.0.0.1:3100";
const settings = {
  appOrigin: origin,
  publicRegistration: true,
  resolveTrustedSource: (headers: Headers) => readTrustedSource(headers.get("x-brief-client-ip"), "loopback-only"),
} as const;
const request = (body: string): Request => new Request(origin + "/api/accounts/register", {
  method: "POST",
  headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded", "x-brief-client-ip": "127.0.0.1" },
  body,
});

await test("byte-limit", async () => {
  const results = await Promise.all([8191, 8192, 8193].map((size) => readBoundedForm(request("a".repeat(size)))));
  assert.deepEqual(results.map(({ status }) => status), ["accepted", "accepted", "too-large"], "[byte-limit]");
});

const observeLogin = async (state: "verified" | "pending"): Promise<readonly string[]> => {
  const record = mock.fn((_effect: "attempt" | "uncertain" | "definite"): void => {});
  const session = createPasswordSession({
    reservation: {
      runExclusive: async (_email, work) => {
        const outcome = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
        record(outcome.status);
        return outcome.status === "definite" ? { status: "completed", value: outcome.value } : { status: "unavailable" };
      },
    },
    identity: {
      mailboxState: async () => state,
      openSession: async () => {
        record("attempt");
        return { status: "uncertain" };
      },
    },
  });
  const input = decodeAccountForm({ operation: "sign-in", body: "email=reader%40example.test&password=fixture-password" });
  assert.ok(input.ok && input.value.operation === "sign-in");
  const result = await session.signIn(input.value);
  return [...record.mock.calls.map((call) => call.arguments[0]), result.status];
};

await test("pending-reader", async () => {
  assert.deepEqual(await observeLogin("pending"), ["definite", "invalid"], "[pending-reader]");
});

await test("lost-reply", async () => {
  assert.deepEqual(await observeLogin("verified"), ["attempt", "uncertain", "unavailable"], "[lost-reply]");
});

const observeEnrollment = async (limited: boolean): Promise<readonly number[]> => {
  const write = mock.fn();
  const controller = createReaderFormController({
    readSettings: () => settings,
    resolveSignOutDependencies: async () => assert.fail("Unexpected sign-out"),
    resolveDependencies: async () => ({
      ensureIssuanceReady: async () => "ready",
      enrollment: { register: async () => {
        write();
        return { operation: "register", status: "sent" };
      }, confirm: async () => assert.fail("Unexpected confirmation") },
      recovery: { recover: async () => assert.fail("Unexpected recovery"), reset: async () => assert.fail("Unexpected reset") },
      passwordSession: {
        signIn: async () => assert.fail("Unexpected sign-in"),
        signOut: async () => assert.fail("Unexpected sign-out"),
      },
      admission: { admit: async () => limited ? { status: "limited", retryAfterSeconds } : { status: "admitted" } },
    }),
  });
  const response = await controller(request("email=reader%40example.test"), "register");
  return [response.status, write.mock.callCount()];
};

await test("limited", async () => {
  assert.deepEqual(await observeEnrollment(false), [303, 1]);
  assert.deepEqual(await observeEnrollment(true), [429, 0], "[limited]");
});

await test("recover-fields", () => {
  assert.deepEqual(buildAccessForm("reset", polishAccounts).fields.map(({ name }) => name), ["email", "code", "password"]);
  assert.deepEqual(buildAccessForm("recover", polishAccounts).fields.map(({ name }) => name), ["email"], "[recover-fields]");
});
