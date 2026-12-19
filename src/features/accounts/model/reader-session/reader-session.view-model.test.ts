import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import assert from "node:assert/strict";
import test from "node:test";
import { buildReaderSession } from "@/features/accounts/model/reader-session/reader-session.view-model";

void test("accepts: normal case", () => {
  const screen = buildReaderSession("authenticated", polishAccounts);
  assert.equal(screen.title, "Konto");
  assert.deepEqual(screen.status, { role: "status", text: "Konto aktywne" });
  assert.equal(screen.statusTone, "positive");
  assert.deepEqual(screen.action, {
    kind: "sign-out",
    action: "/api/accounts/sign-out",
    method: "post",
    label: "Wyloguj się",
  });
});

void test("handles: boundary case", () => {
  const screen = buildReaderSession("unavailable", polishAccounts);
  assert.equal(screen.title, "Konto");
  assert.deepEqual(screen.status, {
    role: "status",
    text: "Nie możemy teraz sprawdzić sesji. Spróbuj ponownie.",
  });
  assert.equal(screen.statusTone, "warning");
  assert.deepEqual(screen.action, {
    kind: "retry",
    href: "/account",
    label: "Spróbuj ponownie",
  });
});

void test("rejects: invalid case", () => {
  const authenticated = buildReaderSession("authenticated", polishAccounts);
  const unavailable = buildReaderSession("unavailable", polishAccounts);
  assert.equal(authenticated.action.kind, "sign-out");
  assert.equal("href" in authenticated.action, false);
  assert.equal(unavailable.action.kind, "retry");
  assert.equal("action" in unavailable.action, false);
  assert.equal(unavailable.statusTone === "positive", false);
  assert.equal(authenticated.statusTone === "warning", false);
});
