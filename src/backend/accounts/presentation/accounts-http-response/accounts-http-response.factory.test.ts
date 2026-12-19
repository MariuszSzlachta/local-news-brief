import { z } from "zod";
import { decodeAdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/admission-retry-seconds.decoder";
import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { createAccountsHttpResponse } from "@/backend/accounts/presentation/accounts-http-response/accounts-http-response.factory";

const assertBaseline = async (response: Response, status: number): Promise<void> => {
  assert.equal(response.status, status);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
};

void test("accepts: normal case", async () => {
  const plainIntents: readonly Readonly<{ kind: "empty"; status: 403 | 404 | 413 | 415 | 503 }>[] = [
    { kind: "empty", status: 403 },
    { kind: "empty", status: 404 },
    { kind: "empty", status: 413 },
    { kind: "empty", status: 415 },
    { kind: "empty", status: 503 },
  ];
  for (const intent of plainIntents) {
    await assertBaseline(createAccountsHttpResponse(intent), intent.status);
    assert.equal(createAccountsHttpResponse(intent).headers.get("allow"), null);
    assert.equal(createAccountsHttpResponse(intent).headers.get("retry-after"), null);
    assert.equal(createAccountsHttpResponse(intent).headers.get("location"), null);
    assert.deepEqual(createAccountsHttpResponse(intent).headers.getSetCookie(), []);
  }

  const methodRejection = createAccountsHttpResponse({ kind: "method-not-allowed" });
  await assertBaseline(methodRejection, 405);
  assert.equal(methodRejection.headers.get("allow"), "POST");
  assert.equal(methodRejection.headers.get("retry-after"), null);
  assert.equal(methodRejection.headers.get("location"), null);
  assert.deepEqual(methodRejection.headers.getSetCookie(), []);

  const delay = decodeAdmissionRetrySeconds(45);
  assert.ok(delay);
  const limited = createAccountsHttpResponse({ kind: "limited", retryAfterSeconds: delay });
  await assertBaseline(limited, 429);
  assert.equal(limited.headers.get("retry-after"), "45");
  assert.equal(limited.headers.get("allow"), null);
  assert.equal(limited.headers.get("location"), null);
  assert.deepEqual(limited.headers.getSetCookie(), []);

  const redirect = createAccountsHttpResponse({ kind: "redirect", location: "/access?mode=confirm&status=sent" });
  await assertBaseline(redirect, 303);
  assert.equal(redirect.headers.get("location"), "/access?mode=confirm&status=sent");
  assert.equal(redirect.headers.get("allow"), null);
  assert.equal(redirect.headers.get("retry-after"), null);
  assert.deepEqual(redirect.headers.getSetCookie(), []);
});

void test("handles: boundary case", async () => {
  const issuedLocal = "brief.session_token=opaque_A-9; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax";
  const issuedSecure = "__Secure-brief.session_token=opaque_B-8; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax; Secure";
  const clearedLocal = "brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
  const clearedSecure = "__Secure-brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure";
  const issueWithExpiry = "brief.session_token=opaque_C-7; Path=/; Max-Age=43200; Expires=Wed, 21 Oct 2030 07:28:00 GMT; HttpOnly; SameSite=Lax";
  const cases: readonly Readonly<{
    action: "issue" | "clear";
    cookieLine: string;
    location: "/account" | "/access?mode=sign-in";
  }>[] = [
    { action: "issue", cookieLine: issuedLocal, location: "/account" },
    { action: "issue", cookieLine: issuedSecure, location: "/account" },
    { action: "issue", cookieLine: issueWithExpiry, location: "/account" },
    { action: "clear", cookieLine: clearedLocal, location: "/access?mode=sign-in" },
    { action: "clear", cookieLine: clearedSecure, location: "/access?mode=sign-in" },
  ];
  for (const { action, cookieLine, location } of cases) {
    const artifact = decodeAccountsSessionCookie(action, cookieLine.startsWith("__Secure-"), [cookieLine]);
    assert.ok(artifact);
    const response = createAccountsHttpResponse({ kind: "session-redirect", artifact });
    await assertBaseline(response, 303);
    assert.equal(response.headers.get("location"), location);
    assert.deepEqual(response.headers.getSetCookie(), [cookieLine]);
    assert.equal(response.headers.get("allow"), null);
    assert.equal(response.headers.get("retry-after"), null);
  }

  const first = createAccountsHttpResponse({ kind: "redirect", location: "/access?mode=sign-in" });
  first.headers.set("x-mutated", "first-only");
  const second = createAccountsHttpResponse({ kind: "redirect", location: "/access?mode=sign-in" });
  assert.equal(first.headers.get("x-mutated"), "first-only");
  assert.equal(second.headers.get("x-mutated"), null);
});

void test("rejects: invalid case", async () => {
  const invalidRetryAmounts = [0, -1, Number.MAX_SAFE_INTEGER + 1, 1.5, Number.POSITIVE_INFINITY];
  for (const retryAfterSeconds of invalidRetryAmounts) {
    const response = z.instanceof(Response).parse(Reflect.apply(createAccountsHttpResponse, undefined, [{ kind: "limited", retryAfterSeconds }]));
    await assertBaseline(response, 503);
    assert.equal(response.headers.get("retry-after"), null);
    assert.equal(response.headers.get("allow"), null);
    assert.equal(response.headers.get("location"), null);
    assert.deepEqual(response.headers.getSetCookie(), []);
  }

});

void test("handles: native errors preserve the HTTP contract and never echo form data", async () => {
  const request = new Request("https://example.test/api/accounts/register", {
    method: "POST", headers: { accept: "text/html", "sec-fetch-mode": "navigate" }, body: "email=private",
  });
  const copy = {
    locale: "en", limitedTitle: "Wait", limitedBody: "Try again later",
    unavailableTitle: "Unavailable", unavailableBody: "Check your account", accountLink: "Account", accessLink: "Sign in",
  } as const;
  const delay = decodeAdmissionRetrySeconds(30);
  assert.ok(delay);
  const limited = createAccountsHttpResponse({ kind: "limited", retryAfterSeconds: delay }, { request, copy });
  const unavailable = createAccountsHttpResponse({ kind: "empty", status: 503 }, { request, copy });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "30");
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("retry-after"), null);
  for (const response of [limited, unavailable]) {
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("content-language"), "en");
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.deepEqual(response.headers.getSetCookie(), []);
    assert.doesNotMatch(await response.text(), /private|<form/);
  }
});
