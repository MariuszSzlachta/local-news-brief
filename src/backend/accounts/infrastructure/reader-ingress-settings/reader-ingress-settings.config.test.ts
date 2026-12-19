import assert from "node:assert/strict";
import test from "node:test";
import { readReaderIngressSettings } from "@/backend/accounts/infrastructure/reader-ingress-settings/reader-ingress-settings.config";

const input = {
  ACCOUNTS_PUBLIC_REGISTRATION: "true",
  ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X-Verified-Client-IP",
  ACCOUNTS_DAILY_MAIL_CAP: "250",
};

void test("accepts: local registration and a decimal cap produce separate settings", () => {
  assert.deepEqual(readReaderIngressSettings(input, "local"), {
    registration: "requested",
    http: { status: "ready", trustedClientIpHeader: "X-Verified-Client-IP", publicRegistration: true },
    admission: { status: "ready", dailyMailCap: 250 },
  });
});

void test("handles: closed registration, absent tier and bounded values", () => {
  assert.equal(readReaderIngressSettings(input, "staging").registration, "closed");
  assert.deepEqual(readReaderIngressSettings(input, undefined).http, { status: "unavailable" });
  const result = readReaderIngressSettings({
    ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X".repeat(63),
    ACCOUNTS_DAILY_MAIL_CAP: "100000",
  }, "local");
  assert.deepEqual(result, {
    registration: "closed",
    http: { status: "ready", trustedClientIpHeader: "X".repeat(63), publicRegistration: false },
    admission: { status: "ready", dailyMailCap: 100_000 },
  });
  assert.deepEqual(readReaderIngressSettings({ ...input, ACCOUNTS_DAILY_MAIL_CAP: "1" }, "local").admission,
    { status: "ready", dailyMailCap: 1 });
});

void test("rejects: invalid header, flag and quota retain independent diagnostics", () => {
  for (const rawCap of ["1e3", "0x20"]) {
    const result = readReaderIngressSettings({ ...input, ACCOUNTS_DAILY_MAIL_CAP: rawCap }, "local");
    assert.equal(result.http.status, "ready");
    assert.deepEqual(result.admission, {
      status: "invalid", issue: { field: "ACCOUNTS_DAILY_MAIL_CAP", code: "malformed" },
    });
  }
  assert.deepEqual(readReaderIngressSettings({
    ACCOUNTS_PUBLIC_REGISTRATION: "",
    ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X".repeat(64),
    ACCOUNTS_DAILY_MAIL_CAP: "100001",
  }, "local"), {
    registration: "unavailable",
    http: {
      status: "invalid",
      issues: [
        { field: "ACCOUNTS_PUBLIC_REGISTRATION", code: "blank" },
        { field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER", code: "malformed" },
      ],
    },
    admission: { status: "invalid", issue: { field: "ACCOUNTS_DAILY_MAIL_CAP", code: "out-of-range" } },
  });
  assert.deepEqual(readReaderIngressSettings({
    ACCOUNTS_PUBLIC_REGISTRATION: "false",
    ACCOUNTS_DAILY_MAIL_CAP: "",
  }, "local"), {
    registration: "closed",
    http: { status: "invalid", issues: [{ field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER", code: "missing" }] },
    admission: { status: "invalid", issue: { field: "ACCOUNTS_DAILY_MAIL_CAP", code: "blank" } },
  });
  const invalidHeader = readReaderIngressSettings({ ...input, ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X-Test\n" }, "local");
  assert.deepEqual(invalidHeader.http, {
    status: "invalid", issues: [{ field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER", code: "malformed" }],
  });
  assert.deepEqual(invalidHeader.admission, { status: "ready", dailyMailCap: 250 });
});
