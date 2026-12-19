import assert from "node:assert/strict";
import test from "node:test";
import type { AccountAdmission } from "@/backend/accounts/application/account-admission/account-admission.port";
import type { createEnrollment } from "@/backend/accounts/application/enrollment/enrollment.use-case";
import type { createPasswordRecovery } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";
import { createReaderFormController } from "@/backend/accounts/presentation/reader-form/reader-form.controller";
import type { ReaderFormDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";

const origin = "http://127.0.0.1:3100";
const settings = {
  appOrigin: origin,
  publicRegistration: true,
  resolveTrustedSource: (headers: Headers) => readTrustedSource(headers.get("x-brief-client-ip"), "loopback-only"),
} as const;
const cookie = "brief.session_token=opaque; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax";

const makeController = (input: Readonly<{
  calls: string[];
  runtimeCalls?: string[];
  readinessCalls?: string[];
  issuanceStatus?: "ready" | "unavailable";
  admissionOperations?: string[];
  publicRegistration?: boolean;
}>): ReturnType<typeof createReaderFormController> => {
  const admission: AccountAdmission = {
    admit: async (request) => {
      input.calls.push("admission");
      input.admissionOperations?.push(request.operation);
      return { status: "admitted" };
    },
  };
  const controllerSettings = { ...settings, publicRegistration: input.publicRegistration ?? settings.publicRegistration };
  const enrollment: ReturnType<typeof createEnrollment> = {
    register: async ({ operation }) => {
      input.calls.push("enrollment");
      return { operation, status: "sent" };
    },
    confirm: async ({ operation }) => {
      input.calls.push("enrollment");
      return { operation, status: "confirmed" };
    },
  };
  const issued = decodeAccountsSessionCookie("issue", false, [cookie]);
  const cleared = decodeAccountsSessionCookie("clear", false, ["brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"]);
  assert.ok(issued);
  assert.ok(cleared);
  const passwordSession: ReaderFormDependencies["passwordSession"] = {
    signIn: async () => {
      input.calls.push("sign-in");
      return { status: "signed-in", receipt: { operation: "open", artifact: issued } };
    },
    signOut: async (revoke) => {
      const result = await revoke();
      assert.equal(result.status, "confirmed");
      return { status: "signed-out", receipt: result.receipt };
    },
  };
  const recovery: ReturnType<typeof createPasswordRecovery> = {
    recover: async ({ operation }) => {
      input.calls.push(operation);
      return { operation, status: "sent" };
    },
    reset: async ({ operation }) => {
      input.calls.push(operation);
      return { operation, status: "password-reset" };
    },
  };
  const dependencies: ReaderFormDependencies = {
    admission,
    enrollment,
    recovery,
    passwordSession,
    ensureIssuanceReady: async () => {
      input.readinessCalls?.push("issuance");
      return input.issuanceStatus ?? "ready";
    },
  };
  return createReaderFormController({
    readSettings: () => controllerSettings,
    resolveSignOutDependencies: async () => ({
      admission,
      bindSessionRevocation: () => async () => ({
        status: "confirmed",
        receipt: { operation: "revoke", artifact: cleared },
      }),
    }),
    resolveDependencies: async () => {
      input.runtimeCalls?.push("runtime");
      return dependencies;
    },
  });
};

const requestFor = (operation: string, body: BodyInit, originValue = origin, contentEncoding?: string): Request => new Request(`${origin}/api/accounts/${operation}`, {
  method: "POST",
  headers: {
    Origin: originValue,
    "Content-Type": "application/x-www-form-urlencoded",
    "x-brief-client-ip": "127.0.0.1",
    ...(contentEncoding === undefined ? {} : { "Content-Encoding": contentEncoding }),
  },
  body,
});

await test("accepts: normal case", async () => {
  const calls: string[] = [];
  const runtimeCalls: string[] = [];
  const controller = makeController({ calls, runtimeCalls });

  const response = await controller(requestFor("register", "email=reader%40example.test"), "register");

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/access?mode=confirm&status=sent");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(await response.text(), "");
  assert.deepEqual(calls, ["admission", "enrollment"]);
  assert.deepEqual(runtimeCalls, ["runtime"]);

  const recoveryCalls: string[] = [];
  const admissionOperations: string[] = [];
  const recoveryController = makeController({ calls: recoveryCalls, admissionOperations, publicRegistration: false });
  const recoveryResponse = await recoveryController(
    requestFor("recover", "email=reader%40example.test"),
    "recover",
  );
  assert.equal(recoveryResponse.status, 303);
  assert.equal(recoveryResponse.headers.get("location"), "/access?mode=reset&status=sent");
  assert.equal(recoveryResponse.headers.getSetCookie().length, 0);
  assert.deepEqual(recoveryCalls, ["admission", "recover"]);
  assert.deepEqual(admissionOperations, ["recovery-request"]);
});

await test("handles: boundary case", async () => {
  const legacyUnicodePassword = "🧭".repeat(8);
  assert.equal(legacyUnicodePassword.length, 16);
  assert.equal(Array.from(legacyUnicodePassword).length, 8);
  const confirmationFields = new URLSearchParams({
    email: "reader@example.test",
    code: "12345678",
    password: legacyUnicodePassword,
  }).toString();
  const signInFields = new URLSearchParams({
    email: "reader@example.test",
    password: legacyUnicodePassword,
  }).toString();
  assert.equal(
    decodeAccountForm({ operation: "confirm", body: confirmationFields }).ok,
    true,
    "confirm accepts the legacy 16 UTF-16-unit password",
  );
  assert.equal(
    decodeAccountForm({ operation: "reset", body: confirmationFields }).ok,
    true,
    "reset accepts the legacy 16 UTF-16-unit password",
  );
  assert.equal(
    decodeAccountForm({ operation: "sign-in", body: signInFields }).ok,
    true,
    "sign-in accepts the legacy 16 UTF-16-unit password",
  );
  const maxPassword = "m".repeat(128);
  assert.equal(
    decodeAccountForm({
      operation: "sign-in",
      body: new URLSearchParams({ email: "reader@example.test", password: maxPassword }).toString(),
    }).ok,
    true,
    "sign-in accepts exactly 128 UTF-16 units",
  );
  assert.equal(
    decodeAccountForm({
      operation: "sign-in",
      body: new URLSearchParams({ email: "reader@example.test", password: maxPassword + "m" }).toString(),
    }).ok,
    false,
    "sign-in rejects 129 UTF-16 units",
  );
  assert.equal(
    decodeAccountForm({
      operation: "sign-in",
      body: new URLSearchParams({ email: "reader@example.test", password: "a".repeat(14) + "\u0000" }).toString(),
    }).ok,
    false,
    "password controls remain invalid",
  );

  const calls: string[] = [];
  const controller = makeController({ calls });
  const response = await controller(requestFor("sign-in", signInFields), "sign-in");

  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), "/account");
  assert.equal(response.headers.getSetCookie().length, 1);
  assert.deepEqual(calls, ["admission", "sign-in"]);

  const recoveryCalls: string[] = [];
  const admissionOperations: string[] = [];
  const resetController = makeController({
    calls: recoveryCalls,
    admissionOperations,
    publicRegistration: false,
  });
  const resetResponse = await resetController(
    requestFor("reset", "email=reader%40example.test&code=12345678&password=new+reader+password%218"),
    "reset",
  );
  assert.equal(resetResponse.status, 303);
  assert.equal(resetResponse.headers.get("location"), "/access?mode=sign-in&status=reset");
  assert.equal(resetResponse.headers.getSetCookie().length, 0);
  assert.deepEqual(recoveryCalls, ["admission", "reset"]);
  assert.deepEqual(admissionOperations, ["recovery-reset"]);
});

const noRuntimeInitialization = createReaderFormController({
  readSettings: () => { throw new Error("a rejected route or method must not need settings"); },
  resolveSignOutDependencies: async () => assert.fail("a rejected request must not resolve sign-out"),
  resolveDependencies: async () => { throw new Error("a rejected request must not resolve the runtime"); },
});

await test("rejects: invalid case", async () => {
  const calls: string[] = [];
  const runtimeCalls: string[] = [];
  const controller = makeController({ calls, runtimeCalls });
  const foreign = await controller(requestFor("register", "email=reader%40example.test", "https://foreign.example.test"), "register");
  assert.equal(foreign.status, 403);
  const missingSource = new Request(`${origin}/api/accounts/register`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: "email=reader%40example.test",
  });
  assert.equal((await controller(missingSource, "register")).status, 403);

  const encoded = await controller(requestFor("register", "email=reader%40example.test", origin, "gzip"), "register");
  assert.equal(encoded.status, 415);

  const tooLarge = await controller(requestFor("register", "a".repeat(8193)), "register");
  assert.equal(tooLarge.status, 413);
  assert.deepEqual(calls, []);

  const invalidResetController = makeController({ calls, runtimeCalls });
  const forbiddenResetField = await invalidResetController(
    requestFor("reset", "email=reader%40example.test&code=12345678&password=new+reader+password%218&returnTo=https%3A%2F%2Fforeign.example.test"),
    "reset",
  );
  assert.equal(forbiddenResetField.status, 303);
  assert.equal(forbiddenResetField.headers.get("location"), "/access?mode=reset&status=invalid");
  assert.equal(forbiddenResetField.headers.getSetCookie().length, 0);
  assert.deepEqual(calls, []);

  const malformedResetCode = await invalidResetController(
    requestFor("reset", "email=reader%40example.test&code=bad&password=new+reader+password%218"),
    "reset",
  );
  assert.equal(malformedResetCode.status, 303);
  assert.equal(malformedResetCode.headers.get("location"), "/access?mode=reset&status=invalid");
  assert.equal(malformedResetCode.headers.getSetCookie().length, 0);
  assert.deepEqual(calls, []);

  const closed = makeController({ calls, runtimeCalls, publicRegistration: false });
  const closedResponse = await closed(requestFor("register", "email=reader%40example.test"), "register");
  assert.equal(closedResponse.status, 303);
  assert.equal(closedResponse.headers.get("location"), "/access?mode=sign-in");
  const closedConfirmation = await closed(
    requestFor("confirm", "email=reader%40example.test&code=12345678&password=reader+chosen+password"),
    "confirm",
  );
  assert.equal(closedConfirmation.status, 303);
  assert.equal(closedConfirmation.headers.get("location"), "/access?mode=sign-in");
  assert.deepEqual(runtimeCalls, []);
  assert.deepEqual(calls, []);

  const wrongMethod = await noRuntimeInitialization(new Request(`${origin}/api/accounts/register`, { method: "GET" }), "register");
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get("allow"), "POST");
  assert.equal(wrongMethod.headers.get("cache-control"), "private, no-store");
  assert.equal(wrongMethod.headers.get("referrer-policy"), "no-referrer");
  assert.equal(wrongMethod.headers.get("location"), null);
  assert.equal(wrongMethod.headers.get("retry-after"), null);
  assert.equal(wrongMethod.headers.getSetCookie().length, 0);
  assert.equal(await wrongMethod.text(), "");

  const unknownOperation = await noRuntimeInitialization(requestFor("unknown", ""), "unknown");
  assert.equal(unknownOperation.status, 404);
  assert.equal(unknownOperation.headers.get("allow"), null);
  assert.equal(unknownOperation.headers.get("cache-control"), "private, no-store");
  assert.equal(unknownOperation.headers.get("referrer-policy"), "no-referrer");
  assert.equal(unknownOperation.headers.get("location"), null);
  assert.equal(unknownOperation.headers.getSetCookie().length, 0);
  assert.equal(await unknownOperation.text(), "");

  const noncanonicalPath = await noRuntimeInitialization(
    new Request(`${origin}/api/accounts/register/`, { method: "POST" }),
    "register",
  );
  assert.equal(noncanonicalPath.status, 404);
  assert.equal(noncanonicalPath.headers.get("allow"), null);
  assert.equal(await noncanonicalPath.text(), "");

  const unavailableController = createReaderFormController({ readSettings: () => settings, resolveSignOutDependencies: async () => undefined, resolveDependencies: async () => undefined });
  const missingRuntime = await unavailableController(
    requestFor("register", "email=reader%40example.test"),
    "register",
  );
  assert.equal(missingRuntime.status, 503);
  assert.equal(missingRuntime.headers.get("cache-control"), "private, no-store");
  assert.equal(missingRuntime.headers.get("referrer-policy"), "no-referrer");
  assert.equal(missingRuntime.headers.get("allow"), null);
  assert.equal(missingRuntime.headers.get("retry-after"), null);
  assert.equal(missingRuntime.headers.get("location"), null);
  assert.equal(missingRuntime.headers.getSetCookie().length, 0);
  assert.equal(await missingRuntime.text(), "");

  const throwingController = createReaderFormController({
    readSettings: () => settings,
    resolveSignOutDependencies: async () => assert.fail("unrelated sign-out"),
    resolveDependencies: async () => { throw new Error("runtime fixture unavailable"); },
  });
  const thrownRuntime = await throwingController(
    requestFor("register", "email=reader%40example.test"),
    "register",
  );
  assert.equal(thrownRuntime.status, 503);
  assert.equal(thrownRuntime.headers.get("cache-control"), "private, no-store");
  assert.equal(thrownRuntime.headers.get("referrer-policy"), "no-referrer");
  assert.equal(await thrownRuntime.text(), "");
});

await test("rejects: unavailable delivery stops issuance before admission", async () => {
  const blockedCalls: string[] = [];
  const readinessCalls: string[] = [];
  const noDelivery = makeController({
    calls: blockedCalls, readinessCalls, issuanceStatus: "unavailable",
  });
  for (const operation of ["register", "recover"]) {
    const blocked = await noDelivery(requestFor(operation, "email=reader%40example.test"), operation);
    assert.equal(blocked.status, 503);
    assert.equal(await blocked.text(), "");
  }
  assert.deepEqual(blockedCalls, []);
  assert.deepEqual(readinessCalls, ["issuance", "issuance"]);
  const existingProof = await noDelivery(
    requestFor("confirm", "email=reader%40example.test&code=12345678&password=reader+chosen+password"),
    "confirm",
  );
  assert.equal(existingProof.status, 303);
  assert.deepEqual(blockedCalls, ["admission", "enrollment"]);
  assert.deepEqual(readinessCalls, ["issuance", "issuance"]);
});
