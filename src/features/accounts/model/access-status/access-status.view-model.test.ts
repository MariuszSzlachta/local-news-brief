import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import assert from "node:assert/strict";
import test from "node:test";
import { buildAccessStatus } from "@/features/accounts/model/access-status/access-status.view-model";

void test("accepts: normal case", () => {
  assert.deepEqual(buildAccessStatus({ mode: "confirm", status: "sent" }, polishAccounts), {
    role: "status",
    text: "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.",
  });
});
void test("handles: missing feedback", () => {
  assert.equal(buildAccessStatus({ mode: "sign-in", status: undefined }, polishAccounts), null);
});
void test("rejects: invalid credentials produce an alert", () => {
  assert.deepEqual(buildAccessStatus({ mode: "sign-in", status: "invalid" }, polishAccounts), {
    role: "alert", text: "Nie udało się zalogować. Sprawdź adres e-mail i hasło.",
  });
});
