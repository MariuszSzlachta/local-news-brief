import assert from "node:assert/strict";
import test from "node:test";
import { normalizeMailbox } from "@/backend/accounts/presentation/mailbox-address/mailbox-address.rule";

void test("accepts: normal case", () => {
  assert.deepEqual(normalizeMailbox(" Reader+daily@Example.test "), {
    status: "valid",
    mailbox: "reader+daily@example.test",
  });
});

void test("handles: boundary case", () => {
  const maximumLocal = "a".repeat(64);
  const maximumDomain = "a".repeat(63) + "." + "b".repeat(63) + "." + "c".repeat(61);
  const maximumMailbox = maximumLocal + "@" + maximumDomain;

  assert.deepEqual(normalizeMailbox("K@example.com"), { status: "valid", mailbox: "k@example.com" });
  assert.deepEqual(normalizeMailbox("k@example.com"), normalizeMailbox("K@example.com"));
  assert.equal(maximumMailbox.length, 254);
  assert.deepEqual(normalizeMailbox(maximumMailbox), { status: "valid", mailbox: maximumMailbox });
});

void test("rejects: invalid case", () => {
  const invalidMailboxes = [
    "a".repeat(65) + "@example.test",
    "a".repeat(64) + "@" + "a".repeat(63) + "." + "b".repeat(63) + "." + "c".repeat(62),
    "reader..daily@example.test",
    ".reader@example.test",
    "reader@example-.test",
    "reader@-example.test",
    "réader@example.test",
    "K@example.com",
    "a!b@example.com",
    "a@b.c",
    "a@b.123",
    "readerexample.test",
  ];

  for (const mailbox of invalidMailboxes) {
    assert.deepEqual(normalizeMailbox(mailbox), { status: "invalid" });
  }
});
