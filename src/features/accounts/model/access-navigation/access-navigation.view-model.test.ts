import { polishAccounts } from "@/features/accounts/i18n/accounts-translator";
import assert from "node:assert/strict";
import test from "node:test";
import { buildAccessNavigation } from "@/features/accounts/model/access-navigation/access-navigation.view-model";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";

const allAvailable: AccessAvailability = {
  register: "open", confirm: "open", "sign-in": "open", recover: "open", reset: "open",
};

void test("accepts: normal case", () => {
  assert.deepEqual(buildAccessNavigation("sign-in", allAvailable, polishAccounts).links.map(link => link.href),
    ["/access?mode=sign-in", "/access?mode=register", "/access?mode=recover", "/"]);
});
void test("handles: unavailable enrollment", () => {
  assert.deepEqual(buildAccessNavigation("recover", { ...allAvailable, register: "unavailable", recover: "unavailable" }, polishAccounts).links.map(link => link.href), ["/access?mode=sign-in", "/"]);
});
void test("rejects: registration link when closed", () => {
  assert.equal(buildAccessNavigation("sign-in", { ...allAvailable, register: "closed" }, polishAccounts).links.some(link => link.href === "/access?mode=register"), false);
});

void test("rejects: recovery link when delivery is unavailable", () => {
  const links = buildAccessNavigation("sign-in", { ...allAvailable, recover: "unavailable" }, polishAccounts).links;
  assert.equal(links.some(link => link.href === "/access?mode=recover"), false);
  assert.ok(links.some(link => link.href === "/access?mode=sign-in"));
});
void test("handles: sign-in unavailable with only usable recovery choices", () => {
  const links = buildAccessNavigation("sign-in", { ...allAvailable, "sign-in": "unavailable" }, polishAccounts).links;
  assert.equal(links.some(link => link.href === "/access?mode=sign-in"), false);
  assert.ok(links.some(link => link.href === "/access?mode=recover"));
  assert.ok(links.some(link => link.href === "/"));
});
