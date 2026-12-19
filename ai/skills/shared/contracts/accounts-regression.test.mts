import { assertAccessAvailabilityScenarios } from "#accounts-integration/p04-access-availability.integration";
import { assertNativeRetryFeedback, assertUnavailableAccessModes } from "#accounts-integration/p03-access-availability.integration";
import { createTranslator } from "use-intl/core";
import en from "@/features/accounts/i18n/en.json" with { type: "json" };
import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import type { ReaderFormDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";
import { isAdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.guard";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { z } from "zod";
import { createPasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";
import { normalizeMailbox } from "@/backend/accounts/presentation/mailbox-address/mailbox-address.rule";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { createReaderFormController } from "@/backend/accounts/presentation/reader-form/reader-form.controller";
import { presentReaderResponse } from "@/backend/accounts/presentation/reader-response/reader-response.presenter";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { buildAccessScreen } from "@/features/accounts/model/access-screen/access-screen.view-model";

const retryAfterSeconds = 30;
assert.ok(isAdmissionRetrySeconds(retryAfterSeconds));

const origin = "http://127.0.0.1:3100";
const settings = {
  appOrigin: origin,
  publicRegistration: true,
  resolveTrustedSource: (headers: Headers) => readTrustedSource(headers.get("x-brief-client-ip"), "loopback-only"),
} as const;

await test("A1", () => {
  const values = ["reader+1@example.com", "a!b@example.com", "a@b.c"];
  assert.deepEqual(values.map((value) => normalizeMailbox(value).status === "valid"),
    values.map((value) => z.email().safeParse(value).success), "Accepted fixtures must reach the provider parser");
});

await test("A2", () => {
  assert.deepEqual(normalizeMailbox("K@example.com"), { status: "valid", mailbox: "k@example.com" });
  assert.equal(normalizeMailbox("K@example.com").status, "invalid", "Reject non-ASCII before folding case");
});

await test("A4", async () => {
  const record = mock.fn((_decision: "uncertain" | "definite"): void => {});
  const session = createPasswordSession({
    reservation: {
      runExclusive: async (_email, work) => {
        const outcome = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
        record(outcome.status);
        return outcome.status === "definite" ? { status: "completed", value: outcome.value } : { status: "unavailable" };
      },
    },
    identity: {
      mailboxState: async () => "verified",
      openSession: async () => {
        const artifact = decodeAccountsSessionCookie("issue", false, [
          "brief.session_token=; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax",
        ]);
        return artifact === undefined
          ? { status: "confirmed-without-receipt" }
          : { status: "confirmed", receipt: { operation: "open", artifact } };
      },
    },
  });
  const input = decodeAccountForm({ operation: "sign-in", body: "email=reader%40example.test&password=fixture-password" });
  assert.ok(input.ok && input.value.operation === "sign-in");
  const result = await session.signIn(input.value);
  assert.deepEqual([record.mock.calls[0]?.arguments[0], result.status], ["uncertain", "unavailable"]);
});

await test("B3", async () => {
  for (const [decision, status, retry] of [
    [{ status: "limited", retryAfterSeconds }, 429, "30"],
    [{ status: "unavailable" }, 503, null],
  ] as const) {
    const signOut = mock.fn();
    const bindRevocation = mock.fn();
    const admit = mock.fn(async (_input: Parameters<ReaderFormDependencies["admission"]["admit"]>[0]) => decision);
    const controller = createReaderFormController({
      readSettings: () => settings,
      resolveDependencies: async () => assert.fail("sign-out must not resolve the other workflows"),
      resolveSignOutDependencies: async () => ({
        bindSessionRevocation: () => {
          bindRevocation();
          return async () => {
            signOut();
            return { status: "uncertain" };
          };
        },
        admission: { admit },
      }),
    });
    const response = await controller(new Request(origin + "/api/accounts/sign-out", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded", "x-brief-client-ip": "127.0.0.1" },
      body: "",
    }), "sign-out");
    assert.deepEqual(admit.mock.calls.map(({ arguments: args }) => args), [[{ operation: "sign-out", trustedSource: "127.0.0.1" }]]);
    assert.deepEqual([bindRevocation.mock.callCount(), signOut.mock.callCount(), response.status], [0, 0, status]);
    assert.deepEqual([response.headers.get("retry-after"), response.headers.getSetCookie().length, await response.text()],
      [retry, 0, ""]);
  }
});

const openAccess = {
  register: "open",
  confirm: "open",
  "sign-in": "open",
  recover: "open",
  reset: "open",
} as const;

const closedEnrollmentAccess = { ...openAccess, register: "closed", confirm: "closed" } as const;

await test("C4", assertAccessAvailabilityScenarios);
await test("E1", () => {
  const intent = presentReaderResponse({ status: "invalid", operation: "recover" });
  assert.equal(intent.kind, "redirect");
  const query = Object.fromEntries(new URL(intent.location, origin).searchParams);
  const screen = buildAccessScreen(query, openAccess, polishAccounts);
  assert.deepEqual([screen.form?.action, screen.form?.fields.map(({ name }) => name)], ["/api/accounts/recover", ["email"]]);
});

await test("E2", () => {
  const query = { mode: "confirm", status: "sent" };
  assert.ok(buildAccessScreen(query, openAccess, polishAccounts).form);
  const t = createTranslator({ locale: "en", messages: { accounts: en }, namespace: "accounts" });
  const screen = buildAccessScreen(query, openAccess, t);
  assert.equal(screen.header.title, "Confirm email address");
  assert.equal(screen.form?.fields[0]?.label, "Email address");
  assert.equal(screen.status?.text, "If this address needs confirmation, you may receive a message with a code. Check your inbox.");
  assert.equal(screen.navigation.label, "Account navigation");
  assert.equal(buildAccessScreen(query, closedEnrollmentAccess, polishAccounts).form, null, "A closed operation must not invite submission");
});

await test("E3", assertUnavailableAccessModes);
await test("E4", assertNativeRetryFeedback);
