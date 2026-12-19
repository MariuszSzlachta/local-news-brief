import { decodeAdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/admission-retry-seconds.decoder";
import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { presentReaderResponse } from "@/backend/accounts/presentation/reader-response/reader-response.presenter";

void test("accepts: normal case", () => {
  assert.deepEqual(presentReaderResponse({ status: "closed" }), {
    kind: "redirect",
    location: "/access?mode=sign-in",
  });
  assert.deepEqual(presentReaderResponse({
    status: "enrollment", outcome: { operation: "register", status: "sent" },
  }), {
    kind: "redirect",
    location: "/access?mode=confirm&status=sent",
  });
  assert.deepEqual(presentReaderResponse({
    status: "recovery", outcome: { operation: "recover", status: "sent" },
  }), {
    kind: "redirect",
    location: "/access?mode=reset&status=sent",
  });
  assert.deepEqual(presentReaderResponse({
    status: "enrollment", outcome: { operation: "confirm", status: "confirmed" },
  }), {
    kind: "redirect",
    location: "/access?mode=sign-in&status=confirmed",
  });
  assert.deepEqual(presentReaderResponse({
    status: "recovery", outcome: { operation: "reset", status: "password-reset" },
  }), {
    kind: "redirect",
    location: "/access?mode=sign-in&status=reset",
  });
  assert.deepEqual(presentReaderResponse({ status: "invalid", operation: "register" }), {
    kind: "redirect",
    location: "/access?mode=register&status=invalid",
  });
  assert.deepEqual(presentReaderResponse({ status: "invalid", operation: "confirm" }), {
    kind: "redirect",
    location: "/access?mode=confirm&status=invalid",
  });
  assert.deepEqual(presentReaderResponse({ status: "invalid", operation: "recover" }), {
    kind: "redirect",
    location: "/access?mode=recover&status=invalid",
  });
  assert.deepEqual(presentReaderResponse({ status: "invalid", operation: "reset" }), {
    kind: "redirect",
    location: "/access?mode=reset&status=invalid",
  });
  assert.deepEqual(presentReaderResponse({ status: "invalid", operation: "sign-in" }), {
    kind: "redirect",
    location: "/access?mode=sign-in&status=invalid",
  });
  assert.deepEqual(presentReaderResponse({ status: "forbidden" }), { kind: "empty", status: 403 });
  assert.deepEqual(presentReaderResponse({ status: "too-large" }), { kind: "empty", status: 413 });
  assert.deepEqual(presentReaderResponse({ status: "unsupported-media-type" }), { kind: "empty", status: 415 });
  assert.deepEqual(presentReaderResponse({ status: "unavailable" }), { kind: "empty", status: 503 });
  const delay = decodeAdmissionRetrySeconds(30);
  assert.ok(delay);
  assert.deepEqual(presentReaderResponse({ status: "limited", retryAfterSeconds: delay }), {
    kind: "limited",
    retryAfterSeconds: 30,
  });
  assert.deepEqual(presentReaderResponse({ status: "method-not-allowed" }), { kind: "method-not-allowed" });
  assert.deepEqual(presentReaderResponse({ status: "not-found" }), { kind: "empty", status: 404 });
});

void test("handles: boundary case", () => {
  const issued = decodeAccountsSessionCookie("issue", false, [
    "brief.session_token=opaque; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax",
  ]);
  const cleared = decodeAccountsSessionCookie("clear", false, [
    "brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
  ]);
  assert.ok(issued);
  assert.ok(cleared);
  assert.deepEqual(presentReaderResponse({ status: "signed-in", artifact: issued }), {
    kind: "session-redirect", artifact: issued,
  });
  assert.deepEqual(presentReaderResponse({ status: "signed-out", artifact: cleared }), {
    kind: "session-redirect", artifact: cleared,
  });
});

void test("rejects: unavailable result stays private without a next location or cookie", () => {
  assert.deepEqual(presentReaderResponse({ status: "unavailable" }), { kind: "empty", status: 503 });
});
