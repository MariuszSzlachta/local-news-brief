import assert from "node:assert/strict";
import test from "node:test";
import { presentFormFeedback } from "@/backend/accounts/presentation/accounts-http-response/form-feedback.presenter";

const copy = {
  locale: "en", limitedTitle: "Please wait", limitedBody: "Wait <one> minute",
  unavailableTitle: "Unavailable", unavailableBody: "Try later", accessLink: "Sign in", accountLink: "Account",
} as const;

const navigation = (path: string, accept = "text/html"): Request => new Request("https://example.test" + path, {
  method: "POST", headers: { accept, "sec-fetch-mode": "navigate" },
});

void test("accepts: native navigation returns a fixed GET link with escaped copy", () => {
  const html = presentFormFeedback(429, navigation("/api/accounts/register?private=hidden"), copy);
  assert.ok(html);
  assert.match(html, /Wait &lt;one&gt; minute/);
  assert.ok(html.includes('href="/access"'));
  assert.doesNotMatch(html, /hidden|<form/);
});
void test("handles: sign-out returns to the live account view", () => {
  assert.ok(presentFormFeedback(503, navigation("/api/accounts/sign-out"), copy)?.includes('href="/account"'));
});
void test("rejects: API calls and explicitly unacceptable HTML", () => {
  assert.equal(presentFormFeedback(429, new Request("https://example.test"), copy), null);
  assert.equal(presentFormFeedback(503, navigation("/", "text/html;q=0"), copy), null);
});
