import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";

const issue = "brief.session_token=opaque%2Btoken%3D; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax";
const clear = "brief.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
const secureIssue = "__Secure-" + issue + "; Secure";
const clearCache = clear.replace("session_token", "session_data");
const clearRemember = clear.replace("session_token", "dont_remember");

void test("accepts: issued token keeps percent escapes and the exact environment profile", () => {
  const local = decodeAccountsSessionCookie("issue", false, [issue]);
  assert.equal(local?.action, "issue");
  assert.equal(local?.line, issue);
  assert.equal(decodeAccountsSessionCookie("issue", true, [secureIssue])?.line, secureIssue);
});

void test("handles: sign-out validates every SDK clear cookie and selects only the session effect", () => {
  const clearLegacyChunk = clearCache.replace("session_data", "session_data.0");
  // Better Auth clears an incoming historical session_data cookie via both cleanup paths.
  const artifact = decodeAccountsSessionCookie("clear", false, [clearCache, clear, clearRemember, clearLegacyChunk, clearCache]);
  assert.equal(artifact?.action, "clear");
  assert.equal(artifact?.line, clear);
  assert.equal(decodeAccountsSessionCookie("clear", true, ["__Secure-" + clear + "; Secure"])?.action, "clear");
});

void test("rejects: ambiguous, malformed, incompatible or misplaced session artifacts", () => {
  const badIssues = [
    [],
    [issue, issue],
    [issue, clearRemember],
    [secureIssue],
    [issue + "; Secure"],
    [issue + "; Domain=example.test"],
    [issue + "; Path=/"],
    [issue.replace("HttpOnly", "HttpOnly=true")],
    [issue.replace("Max-Age=43200", "Max-Age=4.32e4")],
    [issue.replace("SameSite=Lax", "SameSite=Strict")],
    [issue.replace("opaque%2Btoken%3D", "")],
    [issue.replace("opaque", "op,aque")],
    [issue.replace("opaque", "opé")],
    [issue + "\r\n"],
    [issue + "; Expires=not-a-date"],
  ];
  for (const lines of badIssues) {
    assert.equal(decodeAccountsSessionCookie("issue", false, lines), undefined);
  }

  const badClears = [
    [clearCache, clearRemember],
    [clear, clear],
    [clear, clearCache.replace("session_data=", "session_data=retained")],
    [clear, clearCache.replace("session_data", "session_data.01")],
    [clear, clearCache + "; Domain=example.test"],
    [clear, clearCache.replace("Max-Age=0", "Max-Age=43200")],
    [clear, clearCache, clearCache + "; Expires=Thu, 01 Jan 1970 00:00:00 GMT"],
    [clear.replace("session_token=", "session_token=retained")],
    [issue],
  ];
  for (const lines of badClears) {
    assert.equal(decodeAccountsSessionCookie("clear", false, lines), undefined);
  }
  assert.equal(decodeAccountsSessionCookie("issue", true, [issue]), undefined);
  assert.equal(decodeAccountsSessionCookie("issue", true, ["__Secure-" + issue]), undefined);
});
