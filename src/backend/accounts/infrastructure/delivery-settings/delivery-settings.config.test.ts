import assert from "node:assert/strict";
import test from "node:test";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { readDeliverySettings } from "@/backend/accounts/infrastructure/delivery-settings/delivery-settings.config";

const localTier = readAccountsTier({ ACCOUNTS_TIER: "local" });
const stagingTier = readAccountsTier({ ACCOUNTS_TIER: "staging" });
const productionTier = readAccountsTier({ ACCOUNTS_TIER: "production" });
const local = {
  ACCOUNTS_SMTP_HOST: "127.0.0.1",
  ACCOUNTS_SMTP_PORT: "1025",
  ACCOUNTS_SMTP_SENDER: "brief@example.test",
} as const;
const remote = { ...local, ACCOUNTS_SMTP_HOST: "smtp.example.test" } as const;

void test("accepts: local unauthenticated configuration omits credentials", () => {
  assert.deepEqual(readDeliverySettings(local, localTier), {
    status: "valid",
    settings: { host: "127.0.0.1", port: 1025, sender: "brief@example.test", tlsMode: "opportunistic" },
  });
});

void test("handles: TLS modes and opaque authentication are preserved", () => {
  const withCredentials = readDeliverySettings({
    ACCOUNTS_SMTP_HOST: " localhost ",
    ACCOUNTS_SMTP_PORT: " 25 ",
    ACCOUNTS_SMTP_USER: " smtp-user ",
    ACCOUNTS_SMTP_SECRET: " smtp-secret ",
    ACCOUNTS_SMTP_SENDER: " Brief+Alerts@Example.test ",
  }, localTier);
  assert.deepEqual(withCredentials, {
    status: "valid",
    settings: {
      host: "localhost",
      port: 25,
      sender: "Brief+Alerts@Example.test",
      tlsMode: "opportunistic",
      auth: { username: " smtp-user ", secret: " smtp-secret " },
    },
  });
  assert.deepEqual(readDeliverySettings({ ...remote, ACCOUNTS_SMTP_PORT: "465" }, stagingTier), {
    status: "valid",
    settings: { host: "smtp.example.test", port: 465, sender: "brief@example.test", tlsMode: "implicit-tls" },
  });
  assert.deepEqual(readDeliverySettings({ ...remote, ACCOUNTS_SMTP_PORT: "587" }, productionTier), {
    status: "valid",
    settings: { host: "smtp.example.test", port: 587, sender: "brief@example.test", tlsMode: "starttls-required" },
  });
  for (const port of [1, 65535]) {
    const result = readDeliverySettings({ ...local, ACCOUNTS_SMTP_PORT: String(port) }, localTier);
    assert.equal(result.status, "valid");
    assert.equal(result.settings.port, port);
  }
});

void test("rejects: independent malformed SMTP fields and incomplete credentials", () => {
  for (const port of ["0", "65536", "0x24b", "1e3"]) {
    assert.deepEqual(readDeliverySettings({ ...local, ACCOUNTS_SMTP_PORT: port }, localTier), {
      status: "invalid",
      issues: [{ field: "ACCOUNTS_SMTP_PORT", code: port === "0" || port === "65536" ? "out-of-range" : "malformed" }],
    });
  }
  for (const sender of ["a@b..test", "brief..alerts@example.test", "brief@-mail.example", "not-a-mailbox"]) {
    assert.deepEqual(readDeliverySettings({ ...local, ACCOUNTS_SMTP_SENDER: sender }, localTier), {
      status: "invalid",
      issues: [{ field: "ACCOUNTS_SMTP_SENDER", code: "malformed" }],
    });
  }
  assert.deepEqual(readDeliverySettings({ ...local, ACCOUNTS_SMTP_USER: "private-user" }, localTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_SMTP_SECRET", code: "credentials-paired" }],
  });
  assert.deepEqual(readDeliverySettings({
    ...remote,
    ACCOUNTS_SMTP_PORT: "not-a-port",
    ACCOUNTS_SMTP_SECRET: "smtp-private-passphrase",
    ACCOUNTS_SMTP_SENDER: "not-a-mailbox",
  }, localTier), {
    status: "invalid",
    issues: [
      { field: "ACCOUNTS_SMTP_HOST", code: "loopback-required" },
      { field: "ACCOUNTS_SMTP_PORT", code: "malformed" },
      { field: "ACCOUNTS_SMTP_SENDER", code: "malformed" },
      { field: "ACCOUNTS_SMTP_USER", code: "credentials-paired" },
    ],
  });
  assert.deepEqual(readDeliverySettings(remote, stagingTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_SMTP_PORT", code: "secure-port-required" }],
  });
  assert.deepEqual(readDeliverySettings(local, readAccountsTier({ ACCOUNTS_TIER: "production " })), {
    status: "unavailable",
  });
});
