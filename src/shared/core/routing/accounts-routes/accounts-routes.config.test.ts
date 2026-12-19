import assert from "node:assert/strict";
import test from "node:test";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

void test("accepts: normal case", () => {
  assert.deepEqual(accountsRoutes.pages, {
    home: "/",
    access: "/access",
    account: "/account",
  });
  assert.deepEqual(accountsRoutes.access.modes, {
    register: "/access?mode=register",
    confirm: "/access?mode=confirm",
    signIn: "/access?mode=sign-in",
    recover: "/access?mode=recover",
    reset: "/access?mode=reset",
  });
  assert.deepEqual(accountsRoutes.forms, {
    register: "/api/accounts/register",
    confirm: "/api/accounts/confirm",
    "sign-in": "/api/accounts/sign-in",
    recover: "/api/accounts/recover",
    reset: "/api/accounts/reset",
    "sign-out": "/api/accounts/sign-out",
  });
});

void test("handles: boundary case", () => {
  assert.deepEqual(accountsRoutes.access.statuses, {
    register: { invalid: "/access?mode=register&status=invalid" },
    confirm: {
      sent: "/access?mode=confirm&status=sent",
      invalid: "/access?mode=confirm&status=invalid",
    },
    signIn: {
      confirmed: "/access?mode=sign-in&status=confirmed",
      reset: "/access?mode=sign-in&status=reset",
      invalid: "/access?mode=sign-in&status=invalid",
    },
    recover: { invalid: "/access?mode=recover&status=invalid" },
    reset: {
      sent: "/access?mode=reset&status=sent",
      invalid: "/access?mode=reset&status=invalid",
    },
  });
});

void test("rejects: invalid case", () => {
  assert.equal(Reflect.get(accountsRoutes.forms, "delete"), undefined);
  assert.equal(Reflect.get(accountsRoutes.access.modes, "external"), undefined);
  assert.equal(Reflect.get(accountsRoutes.access.statuses, "external"), undefined);
  assert.equal(Reflect.get(accountsRoutes.access.statuses.register, "sent"), undefined);
  assert.equal(Reflect.get(accountsRoutes.access.statuses.recover, "external"), undefined);
});
