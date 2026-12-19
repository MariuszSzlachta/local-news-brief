import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import assert from "node:assert/strict";
import test from "node:test";
import { buildAccessForm } from "@/features/accounts/model/access-form/access-form.view-model";

void test("accepts: normal case", () => {
  const form = buildAccessForm("confirm", polishAccounts);
  assert.equal(form.action, "/api/accounts/confirm");
  assert.equal(form.method, "post");
  assert.equal(form.submitLabel, "Potwierdź adres e-mail");
  assert.deepEqual(form.fields.map(({ name }) => name), ["email", "code", "password"]);
  assert.deepEqual(form.fields[0], {
    id: "email",
    name: "email",
    type: "email",
    label: "Adres e-mail",
    autoComplete: "email",
    maxLength: 254,
    required: true,
  });
  const firstField = form.fields.at(0);
  assert.ok(firstField);
  assert.equal("value" in firstField, false);
});

void test("handles: boundary case", () => {
  const signIn = buildAccessForm("sign-in", polishAccounts);
  assert.equal(signIn.action, "/api/accounts/sign-in");
  assert.deepEqual(signIn.fields.map(({ name }) => name), ["email", "password"]);
  assert.equal(signIn.fields[1]?.autoComplete, "current-password");

  const reset = buildAccessForm("reset", polishAccounts);
  assert.equal(reset.action, "/api/accounts/reset");
  assert.equal(reset.fields[1]?.autoComplete, "one-time-code");
  assert.equal(reset.fields[2]?.label, "Nowe hasło");
  assert.equal(reset.fields[2]?.autoComplete, "new-password");
  assert.equal(reset.fields.every((field) => field.required), true);

  const recover = buildAccessForm("recover", polishAccounts);
  assert.deepEqual(recover.fields.map(({ name }) => name), ["email"]);
  assert.equal(recover.submitLabel, "Wyślij kod");
});

void test("rejects: invalid case", () => {
  const modes: readonly ("register" | "confirm" | "sign-in" | "recover" | "reset")[] = [
    "register",
    "confirm",
    "sign-in",
    "recover",
    "reset",
  ];
  for (const mode of modes) {
    const form = buildAccessForm(mode, polishAccounts);
    assert.equal(form.method, "post");
    assert.equal(form.fields.some((field) => "value" in field), false);
    assert.equal(form.fields.every((field) => field.required), true);
  }
  assert.equal(buildAccessForm("register", polishAccounts).action, "/api/accounts/register");
  assert.equal(buildAccessForm("recover", polishAccounts).action, "/api/accounts/recover");
});
