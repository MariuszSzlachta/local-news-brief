import { readerCommandFixture } from "@/backend/accounts/application/reader-command/reader-command.fixture";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { MailboxLookup } from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { RecoveryProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type { MailboxOperationId, MailboxReservation } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import { createPasswordRecovery } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";

type WorkResult<T> =
  | Readonly<{ status: "definite"; value: T }>
  | Readonly<{ status: "uncertain" }>;
type ReservationResult<T> =
  | Readonly<{ status: "completed"; value: T }>
  | Readonly<{ status: "busy" }>
  | Readonly<{ status: "unavailable" }>;

const completedReservation = (): MailboxReservation => ({
  runExclusive: async <T>(_mailbox: string, work: (operationId: MailboxOperationId) => Promise<WorkResult<T>>): Promise<ReservationResult<T>> => {
    const outcome = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
    return outcome.status === "definite"
      ? { status: "completed", value: outcome.value }
      : { status: "unavailable" };
  },
});

await test("accepts: normal case", async () => {
  const requestRecovery = mock.fn(async (
    _input: Parameters<RecoveryProof["requestRecovery"]>[0],
  ): Promise<"accepted"> => "accepted");
  const completeRecovery = mock.fn(async (
    _input: Parameters<RecoveryProof["completeRecovery"]>[0],
  ): Promise<Awaited<ReturnType<RecoveryProof["completeRecovery"]>>> => ({ status: "accepted" }));
  const identity: MailboxLookup & RecoveryProof = {
    mailboxState: async () => "verified",
    requestRecovery,
    completeRecovery,
  };
  const recovery = createPasswordRecovery({ reservation: completedReservation(), identity });
  const email = "reader@example.test";
  const password = "new reader password!8";

  assert.deepEqual(await recovery.recover(readerCommandFixture({ operation: "recover", email })), { operation: "recover", status: "sent" });
  assert.deepEqual(await recovery.reset(readerCommandFixture({ operation: "reset", email, code: "12345678", password })), {
    operation: "reset", status: "password-reset",
  });
  assert.equal(requestRecovery.mock.calls[0]?.arguments[0], email);
  assert.deepEqual(completeRecovery.mock.calls[0]?.arguments[0], {
    operation: "reset",
    mailbox: email,
    code: "12345678",
    newPassword: password,
  });
});

await test("handles: boundary case", async () => {
  const requestRecovery = mock.fn(async (): Promise<"accepted"> => "accepted");
  const identity: MailboxLookup & RecoveryProof = {
    mailboxState: async (mailbox) => mailbox.startsWith("pending-") ? "pending" : "missing",
    requestRecovery,
    completeRecovery: async () => ({ status: "invalid-proof" }),
  };
  const recovery = createPasswordRecovery({ reservation: completedReservation(), identity });
  const outcomes = await Promise.all([
    recovery.recover(readerCommandFixture({ operation: "recover", email: "missing-reader@example.test" })),
    recovery.recover(readerCommandFixture({ operation: "recover", email: "pending-reader@example.test" })),
  ]);

  assert.deepEqual(outcomes, [{ operation: "recover", status: "sent" }, { operation: "recover", status: "sent" }]);
  assert.equal(requestRecovery.mock.callCount(), 0);
});

await test("rejects: invalid case", async () => {
  const completeRecovery = mock.fn(async (): Promise<Awaited<ReturnType<RecoveryProof["completeRecovery"]>>> => ({
    status: "invalid-proof",
  }));
  const identity: MailboxLookup & RecoveryProof = {
    mailboxState: async (mailbox) => mailbox.startsWith("pending-") ? "pending" : "verified",
    requestRecovery: async () => "unavailable",
    completeRecovery,
  };
  const recovery = createPasswordRecovery({ reservation: completedReservation(), identity });

  assert.deepEqual(await recovery.reset(readerCommandFixture({
    operation: "reset",
    email: "pending-reader@example.test",
    code: "12345678",
    password: "new reader password!8",
  })), { operation: "reset", status: "invalid" });
  assert.deepEqual(await recovery.reset(readerCommandFixture({
    operation: "reset",
    email: "verified-reader@example.test",
    code: "00000000",
    password: "new reader password!8",
  })), { operation: "reset", status: "invalid" });
  assert.deepEqual(await recovery.recover(readerCommandFixture({ operation: "recover", email: "verified-reader@example.test" })), {
    operation: "recover", status: "unavailable",
  });
  assert.equal(completeRecovery.mock.callCount(), 1);
});
