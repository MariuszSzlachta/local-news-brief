import assert from "node:assert/strict";
import test from "node:test";
import { rootCertificates } from "node:tls";
import { Client } from "pg";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { readDatabaseSettings, type DatabaseSettingsResult } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";

const localTier = readAccountsTier({ ACCOUNTS_TIER: "local" });
const productionTier = readAccountsTier({ ACCOUNTS_TIER: "production" });
const configuredCa = rootCertificates[0];
const secondCa = rootCertificates[1];
assert.ok(configuredCa);
assert.ok(secondCa);

const localDatabase = (connectionString: string): DatabaseSettingsResult =>
  readDatabaseSettings({ connectionString, connectionStringField: "ACCOUNTS_DATABASE_URL" }, localTier);

void test("accepts: known local target and native role are emitted", () => {
  const connectionString = "postgresql://reader%2fops:pass%20word@127.0.0.1:5432/brief";
  const result = localDatabase(connectionString);
  const driver = new Client({ connectionString });
  assert.equal(result.status, "valid");
  assert.deepEqual(result.settings, {
    target: { connectionString, hostname: driver.host, roleName: driver.user, port: 5432 },
    ssl: false,
  });
});

void test("handles: port bounds and portless native behavior", () => {
  const portlessUrl = "postgresql://reader%40ops:password@[::1]/brief";
  const portless = localDatabase(portlessUrl);
  assert.equal(portless.status, "valid");
  assert.deepEqual(portless.settings.target, { connectionString: portlessUrl, hostname: "::1", roleName: "reader@ops" });

  for (const port of [1, 65535]) {
    const result = localDatabase(`postgres://reader:password@localhost:${port}/brief`);
    assert.equal(result.status, "valid");
    assert.equal(result.settings.target.port, port);
  }

  const bundle = [configuredCa, secondCa].join("\n");
  const deployed = readDatabaseSettings({
    connectionString: "postgres://reader:password@db.example.test/brief",
    connectionStringField: "ACCOUNTS_DATABASE_URL",
    ca: bundle,
  }, productionTier);
  assert.equal(deployed.status, "valid");
  assert.deepEqual(deployed.settings.ssl, { rejectUnauthorized: true, ca: bundle.trim() });
  const crlfBundle = bundle.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n");
  const crlf = readDatabaseSettings({
    connectionString: "postgres://reader:password@db.example.test/brief",
    connectionStringField: "ACCOUNTS_DATABASE_URL",
    ca: crlfBundle,
  }, productionTier);
  assert.equal(crlf.status, "valid");
  assert.deepEqual(crlf.settings.ssl, { rejectUnauthorized: true, ca: crlfBundle.trim() });

  const normalized = "postgres://reader%2fops:pass word@localhost/brief%20name";
  const driver = new Client({ connectionString: normalized });
  const result = localDatabase(normalized);
  assert.equal(result.status, "valid");
  assert.equal(result.settings.target.roleName, driver.user);
  assert.equal(result.settings.target.hostname, driver.host);
});

void test("rejects: bad endpoints and unknown tiers are independently diagnosed", () => {
  const unknownTier = readAccountsTier({ ACCOUNTS_TIER: "oops" });
  assert.deepEqual(unknownTier, { status: "invalid", issue: { field: "ACCOUNTS_TIER", code: "malformed" } });
  for (const connectionString of [
    "postgres://reader:password@localhost:0/brief",
    "postgres://reader:password@localhost:65536/brief",
    "postgres://reader:password@localhost:0x24b/brief",
    "postgres://reader:password@localhost/brief?sslmode=disable",
    "postgres://reader:password%ED%A0%80@localhost/brief",
    "postgres://reader:password@localhost/brief%ED%A0%80",
  ]) {
    assert.deepEqual(readDatabaseSettings({
      connectionString,
      connectionStringField: "ACCOUNTS_MAINTENANCE_DATABASE_URL",
      ca: configuredCa,
    }, unknownTier), {
      status: "invalid",
      issues: [{ field: "ACCOUNTS_MAINTENANCE_DATABASE_URL", code: "malformed" }],
    });
  }

  const remote = { connectionString: "postgres://reader:password@db.example.test/brief", connectionStringField: "ACCOUNTS_DATABASE_URL" } as const;
  assert.deepEqual(readDatabaseSettings(remote, unknownTier), { status: "unavailable" });
  assert.deepEqual(readDatabaseSettings({ ...remote, ca: "   " }, unknownTier), { status: "unavailable" });
  assert.deepEqual(readDatabaseSettings({
    connectionString: "malformed-postgres-endpoint",
    connectionStringField: "ACCOUNTS_MAINTENANCE_DATABASE_URL",
    ca: "opaque-ca",
  }, unknownTier), {
    status: "invalid",
    issues: [
      { field: "ACCOUNTS_MAINTENANCE_DATABASE_URL", code: "malformed" },
      { field: "ACCOUNTS_DATABASE_CA", code: "ca-invalid" },
    ],
  });
  assert.deepEqual(readDatabaseSettings(remote, localTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_DATABASE_URL", code: "loopback-required" }],
  });
  assert.deepEqual(readDatabaseSettings(remote, productionTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_DATABASE_CA", code: "missing" }],
  });
  assert.deepEqual(readDatabaseSettings({ ...remote, ca: "   " }, productionTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_DATABASE_CA", code: "blank" }],
  });
  assert.deepEqual(readDatabaseSettings({ ...remote, ca: "opaque-ca" }, productionTier), {
    status: "invalid",
    issues: [{ field: "ACCOUNTS_DATABASE_CA", code: "ca-invalid" }],
  });
  const badBlock = "-----BEGIN CERTIFICATE-----\nincomplete\n-----END CERTIFICATE-----";
  const malformedBundles = [
    `${configuredCa}\n${badBlock}`,
    `${badBlock}\n${configuredCa}`,
    `${configuredCa}\ntrailing garbage`,
    `${configuredCa.trim()}\n ${secondCa.trim()}`,
    configuredCa.trim() + secondCa.trim(),
  ];
  for (const ca of malformedBundles) {
    assert.deepEqual(readDatabaseSettings({ ...remote, ca }, productionTier), {
      status: "invalid",
      issues: [{ field: "ACCOUNTS_DATABASE_CA", code: "ca-invalid" }],
    });
  }
  assert.deepEqual(readDatabaseSettings({ connectionStringField: remote.connectionStringField, ca: "" }, productionTier), {
    status: "invalid",
    issues: [
      { field: "ACCOUNTS_DATABASE_URL", code: "missing" },
      { field: "ACCOUNTS_DATABASE_CA", code: "blank" },
    ],
  });
});
