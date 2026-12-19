import assert from "node:assert/strict";
import test from "node:test";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";

void test("accepts: normal case", () => {
  assert.deepEqual(decodeAccountForm({ operation: "register", body: "email=Reader%40example.test" }), {
    ok: true,
    value: { operation: "register", email: "reader@example.test" },
  });
  assert.deepEqual(decodeAccountForm({
    operation: "confirm",
    body: "email=Reader%40example.test&code=01234567&password=1234567890123%2BX",
  }), {
    ok: true,
    value: { operation: "confirm", email: "reader@example.test", code: "01234567", password: "1234567890123+X" },
  });
  assert.deepEqual(decodeAccountForm({
    operation: "sign-in",
    body: "email=Reader%40example.test&password=1234567890123+X",
  }), {
    ok: true,
    value: { operation: "sign-in", email: "reader@example.test", password: "1234567890123 X" },
  });
  assert.deepEqual(decodeAccountForm({ operation: "recover", body: "email=reader%40example.test" }), {
    ok: true,
    value: { operation: "recover", email: "reader@example.test" },
  });
  assert.deepEqual(decodeAccountForm({
    operation: "reset",
    body: "email=reader%40example.test&code=00000001&password=123456789012345",
  }), {
    ok: true,
    value: { operation: "reset", email: "reader@example.test", code: "00000001", password: "123456789012345" },
  });
  assert.deepEqual(decodeAccountForm({ operation: "sign-out", body: "" }), {
    ok: true,
    value: { operation: "sign-out" },
  });
});

void test("handles: boundary case", () => {
  const minimumPassword = "1234567890123😀";
  const maximumPassword = "a".repeat(125) + "😀�";

  assert.equal(minimumPassword.length, 15);
  assert.equal(maximumPassword.length, 128);
  assert.deepEqual(decodeAccountForm({
    operation: "sign-in",
    body: "email=reader%40example.test&password=" + encodeURIComponent(minimumPassword),
  }), {
    ok: true,
    value: { operation: "sign-in", email: "reader@example.test", password: minimumPassword },
  });
  assert.deepEqual(decodeAccountForm({
    operation: "sign-in",
    body: "email=reader%40example.test&password=" + encodeURIComponent(maximumPassword),
  }), {
    ok: true,
    value: { operation: "sign-in", email: "reader@example.test", password: maximumPassword },
  });
  assert.deepEqual(decodeAccountForm({ operation: "sign-out", body: "" }), {
    ok: true,
    value: { operation: "sign-out" },
  });
});

void test("rejects: invalid case", () => {
  const malformedInputs: readonly (object | null)[] = [
    { operation: "register", body: null },
    { operation: "register", body: "email=reader%40example.test%" },
    { operation: "register", body: "email=%C3%28" },
    { operation: "register", body: "email=reader%40example.test&%65mail=other%40example.test" },
    { operation: "register", body: "email=reader%40example.test&&" },
    { operation: "sign-in", body: "email=reader%40example.test&password=123456789012345\ud800" },
    { operation: "sign-in", body: "email=reader%40example.test&password=123456789012345%ED%A0%80" },
    { operation: "sign-in", body: "&email=reader%40example.test" },
    { operation: "sign-in", body: "email=reader%40example.test&=value" },
    null,
    { operation: 1, body: "email=reader%40example.test" },
  ];
  for (const input of malformedInputs) {
    assert.deepEqual(decodeAccountForm(input), { ok: false, error: { code: "malformed" } });
  }

  const invalidShapes = [
    { operation: "unknown", body: "" },
    { operation: "constructor", body: "" },
    { operation: "register", body: "?email=reader%40example.test" },
    { operation: "confirm", body: "email=invalid&code=123&password=short&extra=value" },
    { operation: "confirm", body: "email=invalid&password=short" },
    { operation: "register", body: "" },
    { operation: "register", body: "email=reader%40example.test&extra=value" },
    { operation: "sign-out", body: "userId=unexpected" },
    { operation: "sign-in", body: "email=reader%40example.test" },
    { operation: "sign-in", body: "email=reader%40example.test&password=valid-password-123&extra=value" },
  ];
  for (const input of invalidShapes) {
    assert.deepEqual(decodeAccountForm(input), { ok: false, error: { code: "invalid_shape" } });
  }

  const invalidFields = [
    { operation: "register", body: "email=not-an-address" },
    { operation: "sign-in", body: "email=reader%40example.test&password=12345678901234" },
    { operation: "sign-in", body: "email=reader%40example.test&password=" + "a".repeat(129) },
    { operation: "sign-in", body: "email=reader%40example.test&password=" + encodeURIComponent("1234567890123\u0000X") },
    { operation: "sign-in", body: "email=reader%40example.test&password=" + encodeURIComponent("1234567890123\u0085X") },
    { operation: "confirm", body: "email=reader%40example.test&code=١٢٣٤٥٦٧٨&password=123456789012345" },
    { operation: "reset", body: "email=reader%40example.test&code=1234567%0A&password=123456789012345" },
    { operation: "reset", body: "email=reader%40example.test&code=123456789&password=123456789012345" },
  ];
  for (const input of invalidFields) {
    assert.deepEqual(decodeAccountForm(input), { ok: false, error: { code: "invalid_field" } });
  }
});
