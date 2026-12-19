import { readerCommandFixture } from "@/backend/accounts/application/reader-command/reader-command.fixture";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { MailboxOperationId, MailboxReservation } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import { createPasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";

type WorkResult<T> = Readonly<{ status: "definite"; value: T }> | Readonly<{ status: "uncertain" }>;
type ReservationResult<T> = Readonly<{ status: "completed"; value: T }> | Readonly<{ status: "busy" }> | Readonly<{ status: "unavailable" }>;

const completedReservation = (): MailboxReservation => ({
  runExclusive: async <T>(_mailbox: string, work: (operationId: MailboxOperationId) => Promise<WorkResult<T>>): Promise<ReservationResult<T>> => {
    const result = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
    return result.status === "definite"
      ? { status: "completed", value: result.value }
      : { status: "unavailable" };
  },
});

const command = readerCommandFixture({ operation: "sign-in", email: "reader@example.test", password: "  a long test password " });

await test("accepts: normal case", async () => {
  const receipt = { operation: "open", artifact: { reference: 17 } } as const;
  const openSession = mock.fn(async () => ({ status: "confirmed", receipt }) as const);
  const identity = { mailboxState: async () => "verified" as const, openSession };
  const passwordSession = createPasswordSession({ reservation: completedReservation(), identity });

  assert.deepEqual(await passwordSession.signIn(command), { status: "signed-in", receipt });
  assert.equal(openSession.mock.callCount(), 1);
});

await test("handles: boundary case", async () => {
  const identity = {
    mailboxState: async () => "verified" as const,
    openSession: async () => ({
      status: "confirmed",
      receipt: { operation: "open", artifact: { reference: 17 } },
    }) as const,
  };
  const reservation: MailboxReservation = {
    runExclusive: async (_mailbox, work) => {
      assert.equal((await work("e531f1ba-cf71-4325-aaf2-475a4522b187")).status, "definite");
      return { status: "unavailable" };
    },
  };
  const passwordSession = createPasswordSession({ reservation, identity });
  assert.deepEqual(await passwordSession.signIn(command), { status: "unavailable" });

  const receipt = { operation: "revoke", artifact: { reference: 20 } } as const;
  const revoke = mock.fn(async () => ({ status: "confirmed", receipt }) as const);
  assert.deepEqual(await passwordSession.signOut(revoke), { status: "signed-out", receipt });
  assert.equal(revoke.mock.callCount(), 1);
});

await test("rejects: invalid case", async () => {
  const openSession = mock.fn(async () => ({ status: "confirmed-without-receipt" }) as const);
  const pending = createPasswordSession({
    reservation: completedReservation(),
    identity: { mailboxState: async () => "pending", openSession },
  });
  assert.deepEqual(await pending.signIn(command), { status: "invalid" });
  assert.equal(openSession.mock.callCount(), 0);

  const verified = createPasswordSession({
    reservation: {
      runExclusive: async (_mailbox, work) => {
        const outcome = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
        assert.equal(outcome.status, "uncertain", "a missing session receipt must retain the reservation");
        return { status: "unavailable" };
      },
    },
    identity: { mailboxState: async () => "verified", openSession },
  });
  assert.deepEqual(await verified.signIn(command), { status: "unavailable" });
  assert.equal(openSession.mock.callCount(), 1);
  assert.deepEqual(await verified.signOut(async () => ({ status: "uncertain" })), { status: "unavailable" });
});
