import { decodeAdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/admission-retry-seconds.decoder";
import assert from "node:assert/strict";
import { createAccountsHttpResponse } from "@/backend/accounts/presentation/accounts-http-response/accounts-http-response.factory";
import { accountsFeedback } from "@/i18n/accounts-feedback";
import { buildAccessScreen } from "@/features/accounts/model/access-screen/access-screen.view-model";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";
import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";

const allAvailable: AccessAvailability = {
  register: "open",
  confirm: "open",
  "sign-in": "open",
  recover: "open",
  reset: "open",
};

const unavailableByMode: readonly (readonly [keyof AccessAvailability, AccessAvailability])[] = [
  ["register", { ...allAvailable, register: "unavailable" }],
  ["confirm", { ...allAvailable, confirm: "unavailable" }],
  ["recover", { ...allAvailable, recover: "unavailable" }],
  ["reset", { ...allAvailable, reset: "unavailable" }],
  ["sign-in", { ...allAvailable, "sign-in": "unavailable" }],
];

export const assertUnavailableAccessModes = async (): Promise<void> => {
  for (const [mode, availability] of unavailableByMode) {
    const screen = buildAccessScreen({ mode }, availability, polishAccounts);
    assert.equal(screen.form, null, `${mode} has no usable form when a required service is unavailable`);
    assert.deepEqual(screen.status, {
      role: "status",
      text: "Nie możemy teraz wykonać tej operacji. Spróbuj ponownie.",
    });
    assert.ok(screen.navigation.links.some(({ href }) => href === "/"));
    if (mode !== "sign-in") {
      assert.ok(screen.navigation.links.some(({ href }) => href === "/access?mode=sign-in"));
    }
  }

  const mailUnavailable: AccessAvailability = {
    ...allAvailable,
    register: "unavailable",
    recover: "unavailable",
  };
  assert.equal(buildAccessScreen({ mode: "sign-in" }, mailUnavailable, polishAccounts).form?.action,
    "/api/accounts/sign-in", "SMTP failure must leave sign-in usable");
  assert.equal(buildAccessScreen({ mode: "confirm" }, mailUnavailable, polishAccounts).form?.action,
    "/api/accounts/confirm", "an issued confirmation proof remains usable without SMTP");
};

export const assertNativeRetryFeedback = async (): Promise<void> => {
  const delay = decodeAdmissionRetrySeconds(30);
  assert.ok(delay);
  for (const status of [429, 503] as const) {
    const request = new Request("https://accounts.example.test/api/accounts/register", {
      method: "POST",
      headers: { accept: "text/html", "sec-fetch-mode": "navigate" },
      body: "email=reader%40example.test&password=private-value",
    });
    const response: Response = status === 429
      ? createAccountsHttpResponse({ kind: "limited", retryAfterSeconds: delay }, { request, copy: accountsFeedback })
      : createAccountsHttpResponse({ kind: "empty", status }, { request, copy: accountsFeedback });
    const html = await response.text();
    assert.equal(response.status, status);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html; charset=utf-8$/);
    assert.match(html, /<main>/);
    assert.match(html, /href="\/access"/);
    assert.equal(html.includes("private-value"), false);
    assert.equal(html.includes("reader@example.test"), false);
  }
};
