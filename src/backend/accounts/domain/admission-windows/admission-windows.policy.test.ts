import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { AdmissionBucketKey } from "@/backend/accounts/domain/admission-windows/admission-source.contract";
import assert from "node:assert/strict";
import { test } from "node:test";
import { accountAdmissionWindows } from "@/backend/accounts/domain/admission-windows/admission-windows.policy";

const isFixtureSource = (value: string): value is AdmissionBucketKey => value === "198.51.100.207";
const isFixtureMailbox = (value: string): value is MailboxAddress => value === "reader@example.test";
const fixtureValues = (): Readonly<{ sourceKey: AdmissionBucketKey; mailbox: MailboxAddress }> => {
  const sourceKey = "198.51.100.207";
  const mailbox = "reader@example.test";
  assert.ok(isFixtureSource(sourceKey));
  assert.ok(isFixtureMailbox(mailbox));
  return { sourceKey, mailbox };
};
const { sourceKey, mailbox } = fixtureValues();
const commonWindows = [
  { scope: "deployment", key: "", limit: 300, windowSeconds: 60 },
  { scope: "source", key: "198.51.100.207", limit: 20, windowSeconds: 60 },
];

void test("accepts: normal case", () => {
  const issuanceWindows = [
    ...commonWindows,
    { scope: "mail-minute", key: mailbox, limit: 1, windowSeconds: 60 },
    { scope: "mail-hour", key: mailbox, limit: 3, windowSeconds: 3600 },
    { scope: "mail-day", key: "", limit: 50, windowSeconds: 86400 },
  ];

  assert.deepEqual(accountAdmissionWindows({ operation: "register", mailbox }, sourceKey, 50), issuanceWindows);
  assert.deepEqual(accountAdmissionWindows({ operation: "recovery-request", mailbox }, sourceKey, 50), issuanceWindows);
});

void test("handles: boundary case", () => {
  assert.deepEqual(accountAdmissionWindows({ operation: "sign-in", mailbox }, sourceKey, 50), [
    ...commonWindows,
    { scope: "sign-in", key: mailbox, limit: 10, windowSeconds: 900 },
  ]);
  const proofWindows = [
    ...commonWindows,
    { scope: "proof", key: mailbox, limit: 5, windowSeconds: 900 },
  ];
  assert.deepEqual(accountAdmissionWindows({ operation: "confirm", mailbox }, sourceKey, 50), proofWindows);
  assert.deepEqual(accountAdmissionWindows({ operation: "recovery-reset", mailbox }, sourceKey, 50), proofWindows);
});

void test("rejects: invalid case", () => {
  assert.deepEqual(accountAdmissionWindows({ operation: "pending-cleanup" }, sourceKey, 50), commonWindows);
  assert.deepEqual(accountAdmissionWindows({ operation: "sign-out" }, sourceKey, 50), commonWindows);
});
