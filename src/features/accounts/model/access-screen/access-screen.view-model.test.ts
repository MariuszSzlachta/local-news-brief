import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import assert from "node:assert/strict";
import test from "node:test";
import { buildAccessScreen } from "@/features/accounts/model/access-screen/access-screen.view-model";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";

const allAvailable: AccessAvailability = {
  register: "open",
  confirm: "open",
  "sign-in": "open",
  recover: "open",
  reset: "open",
};

const registrationClosed: AccessAvailability = { ...allAvailable, register: "closed" };
const confirmationClosed: AccessAvailability = { ...allAvailable, confirm: "closed" };
const registrationUnavailable: AccessAvailability = { ...allAvailable, register: "unavailable" };
const recoveryUnavailable: AccessAvailability = { ...allAvailable, recover: "unavailable" };
const allUnavailable: readonly (readonly [keyof AccessAvailability, AccessAvailability])[] = [
  ["register", registrationUnavailable],
  ["confirm", { ...allAvailable, confirm: "unavailable" }],
  ["recover", recoveryUnavailable],
  ["reset", { ...allAvailable, reset: "unavailable" }],
  ["sign-in", { ...allAvailable, "sign-in": "unavailable" }],
];

type ClosedSignInAvailabilityIsRejected = "closed" extends AccessAvailability["sign-in"] ? true : false;
const closedSignInAvailabilityIsRejected: ClosedSignInAvailabilityIsRejected = false;

void test("accepts: normal case", () => {
  const registration = buildAccessScreen({ mode: "register" }, allAvailable, polishAccounts);
  assert.deepEqual(registration.header, {
    brandLabel: "Local News Brief",
    brandHref: "/",
    title: "Utwórz konto",
    description: "Podaj adres e-mail, aby poprosić o kod potwierdzający.",
  });
  assert.equal(registration.form?.action, "/api/accounts/register");
  assert.equal(registration.form?.method, "post");
  assert.deepEqual(registration.form?.fields.map(({ name }) => name), ["email"]);

  const confirmation = buildAccessScreen({
    mode: "confirm",
    status: "sent",
    email: "reader@example.test",
    code: "12345678",
    password: "secret",
  }, allAvailable, polishAccounts);
  assert.equal(confirmation.form?.action, "/api/accounts/confirm");
  assert.deepEqual(confirmation.form?.fields.map(({ name }) => name), ["email", "code", "password"]);
  assert.equal(confirmation.form?.fields[1]?.autoComplete, "one-time-code");
  assert.deepEqual(confirmation.status, {
    role: "status",
    text: "Jeśli adres wymaga potwierdzenia, możesz otrzymać wiadomość z kodem. Sprawdź skrzynkę.",
  });
  assert.equal(confirmation.form?.fields.some((field) => "value" in field), false);
  assert.equal(JSON.stringify(confirmation).includes("reader@example.test"), false);
  assert.equal(JSON.stringify(confirmation).includes("secret"), false);

  const reset = buildAccessScreen({ mode: "reset", status: "sent" }, allAvailable, polishAccounts);
  assert.equal(reset.form?.action, "/api/accounts/reset");
  assert.deepEqual(reset.form?.fields.map(({ name }) => name), ["email", "code", "password"]);
  assert.equal(reset.form?.fields[2]?.label, "Nowe hasło");
  assert.equal(reset.form?.fields[2]?.autoComplete, "new-password");
  assert.deepEqual(reset.status, {
    role: "status",
    text: "Jeśli konto z tym adresem istnieje i jest aktywne, wyślemy na niego wiadomość z kodem zmiany hasła.",
  });

  const signIn = buildAccessScreen({ mode: "sign-in", status: "reset" }, allAvailable, polishAccounts);
  assert.equal(signIn.form?.action, "/api/accounts/sign-in");
  assert.deepEqual(signIn.form?.fields.map(({ name }) => name), ["email", "password"]);
  assert.equal(signIn.form?.fields[1]?.autoComplete, "current-password");
  assert.deepEqual(signIn.status, {
    role: "status",
    text: "Hasło zostało zmienione. Zaloguj się nowym hasłem.",
  });
  assert.deepEqual(signIn.navigation, {
    label: "Nawigacja po koncie",
    links: [
      { href: "/access?mode=sign-in", label: "Zaloguj się" },
      { href: "/access?mode=register", label: "Załóż konto" },
      { href: "/access?mode=recover", label: "Odzyskaj hasło" },
      { href: "/", label: "Strona główna" },
    ],
  });
});

void test("handles: boundary case", () => {
  const closed = buildAccessScreen({ mode: "register" }, registrationClosed, polishAccounts);
  assert.equal(closed.header.title, "Utwórz konto");
  assert.equal(closed.header.description, undefined);
  assert.equal(closed.form, null);
  assert.deepEqual(closed.status, {
    role: "status",
    text: "Rejestracja jest obecnie zamknięta.",
  });
  assert.equal(closed.navigation.links.some(({ href }) => href === "/access?mode=register"), false);

  for (const status of [undefined, "sent"] as const) {
    const confirmation = buildAccessScreen({ mode: "confirm", status }, confirmationClosed, polishAccounts);
    assert.equal(confirmation.form, null);
    assert.equal(confirmation.header.description, undefined);
    assert.deepEqual(confirmation.status, closed.status);
    assert.ok(confirmation.navigation.links.some(({ href }) => href === "/access?mode=sign-in"));
  }
  const existingProof = buildAccessScreen({ mode: "confirm" }, registrationUnavailable, polishAccounts);
  assert.equal(existingProof.form?.action, "/api/accounts/confirm",
    "unavailable new issuance does not suppress use of an existing proof");

  const recovery = buildAccessScreen({ mode: "recover" }, recoveryUnavailable, polishAccounts);
  assert.equal(recovery.form, null);
  assert.deepEqual(recovery.status, { role: "status", text: "Nie możemy teraz wykonać tej operacji. Spróbuj ponownie." });

  const unavailable = buildAccessScreen({ mode: "register" }, registrationUnavailable, polishAccounts);
  assert.equal(unavailable.form, null);
  assert.deepEqual(unavailable.status, {
    role: "status",
    text: "Nie możemy teraz wykonać tej operacji. Spróbuj ponownie.",
  });
  assert.equal(unavailable.navigation.links.some(({ href }) => href === "/access?mode=register"), false);

  const invalid = buildAccessScreen({ mode: "register", status: "invalid" }, allAvailable, polishAccounts);
  assert.deepEqual(invalid.status, {
    role: "alert",
    text: "Nie udało się utworzyć konta. Sprawdź adres e-mail i spróbuj ponownie.",
  });
});

void test("rejects: invalid case", () => {
  assert.equal(closedSignInAvailabilityIsRejected, false);
  for (const query of [
    { mode: "other" },
    { mode: ["register", "sign-in"] },
    { mode: "register", status: ["invalid", "sent"] },
    { mode: "register", status: "sent" },
    { mode: "reset", status: "unknown", returnTo: "https://evil.example/", email: "reader@example.test", code: "12345678", password: "secret" },
  ]) {
    const screen = buildAccessScreen(query, allAvailable, polishAccounts);
    assert.equal(screen.header.title, "Zaloguj się");
    assert.equal(screen.form?.action, "/api/accounts/sign-in");
    assert.equal(screen.status, null);
    assert.equal(screen.form?.fields.some((field) => "value" in field), false);
    assert.equal(JSON.stringify(screen).includes("evil.example"), false);
    assert.equal(JSON.stringify(screen).includes("reader@example.test"), false);
    assert.equal(JSON.stringify(screen).includes("secret"), false);
  }
});

void test("handles: each mode has its own availability and failure state", () => {
  for (const [mode, availability] of allUnavailable) {
    const screen = buildAccessScreen({ mode }, availability, polishAccounts);
    assert.equal(screen.form, null, `${mode} must not expose a form while its required service is unavailable`);
    assert.deepEqual(screen.status, {
      role: "status",
      text: "Nie możemy teraz wykonać tej operacji. Spróbuj ponownie.",
    });
    assert.ok(screen.navigation.links.some(({ href }) => href === "/"));
    if (mode !== "sign-in") {
      assert.ok(screen.navigation.links.some(({ href }) => href === "/access?mode=sign-in"));
    }
  }

  const missingMail = {
    ...allAvailable,
    register: "unavailable",
    recover: "unavailable",
  } satisfies AccessAvailability;
  assert.equal(buildAccessScreen({ mode: "sign-in" }, missingMail, polishAccounts).form?.action, "/api/accounts/sign-in");
  assert.equal(buildAccessScreen({ mode: "confirm" }, missingMail, polishAccounts).form?.action, "/api/accounts/confirm");
});
