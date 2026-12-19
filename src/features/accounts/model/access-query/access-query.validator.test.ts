import assert from "node:assert/strict";
import test from "node:test";
import { readAccessQuery } from "@/features/accounts/model/access-query/access-query.validator";

void test("accepts: normal case", () => {
  assert.deepEqual(readAccessQuery({ mode: "confirm", status: "sent" }), {
    mode: "confirm",
    status: "sent",
  });
  assert.deepEqual(readAccessQuery({ mode: "recover" }), { mode: "recover", status: undefined });
  assert.deepEqual(readAccessQuery({ mode: "reset", status: "invalid" }), {
    mode: "reset",
    status: "invalid",
  });
});

void test("handles: boundary case", () => {
  const modes: readonly ("register" | "confirm" | "sign-in" | "recover" | "reset")[] = [
    "register",
    "confirm",
    "sign-in",
    "recover",
    "reset",
  ];
  for (const mode of modes) {
    assert.deepEqual(readAccessQuery({ mode, status: "invalid" }), { mode, status: "invalid" });
  }
  assert.deepEqual(readAccessQuery({ mode: "reset", status: "sent" }), { mode: "reset", status: "sent" });
  assert.deepEqual(readAccessQuery({ mode: "sign-in", status: "confirmed" }), {
    mode: "sign-in",
    status: "confirmed",
  });
  assert.deepEqual(readAccessQuery({ mode: "sign-in", status: "reset" }), { mode: "sign-in", status: "reset" });
  assert.deepEqual(readAccessQuery({ mode: "recover", tracking: "campaign" }), {
    mode: "recover",
    status: undefined,
  });
});

void test("rejects: invalid case", () => {
  for (const query of [
    { mode: "unknown" },
    { mode: ["register", "sign-in"] },
    { mode: "register", status: ["invalid", "sent"] },
    { mode: "register", status: "sent" },
    { mode: "reset", status: "unknown", email: "reader@example.test", password: "private-value" },
    { status: "invalid" },
  ]) {
    assert.deepEqual(readAccessQuery(query), { mode: "sign-in", status: undefined });
  }
});
