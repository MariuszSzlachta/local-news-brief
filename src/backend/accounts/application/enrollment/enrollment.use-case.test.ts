import { pendingReaderIdFixture, readerCommandFixture } from "@/backend/accounts/application/reader-command/reader-command.fixture";
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { MailboxOperationId, MailboxReservation } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import type { MailboxLookup, PendingMailbox } from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { ConfirmationProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import { createEnrollment } from "@/backend/accounts/application/enrollment/enrollment.use-case";

type WorkResult<T> = Readonly<{ status: "definite"; value: T }> | Readonly<{ status: "uncertain" }>;
type ReservationResult<T> = Readonly<{ status: "completed"; value: T }> | Readonly<{ status: "busy" }> | Readonly<{ status: "unavailable" }>;
type EnrollmentIdentity = MailboxLookup & PendingMailbox & ConfirmationProof;

const defaultIdentity = (overrides: Partial<EnrollmentIdentity> = {}): EnrollmentIdentity => ({
  mailboxState: async () => "missing",
  refreshPendingEnrollment: async () => "refreshed",
  createPending: async () => ({ status: "completed", value: { readerId: pendingReaderIdFixture() } }),
  requestConfirmation: async () => "accepted",
  completeConfirmation: async () => ({ status: "invalid-proof" }),
  ...overrides,
});

const completedReservation = (): MailboxReservation => ({
  runExclusive: async <T>(_mailbox: string, work: (operationId: MailboxOperationId) => Promise<WorkResult<T>>): Promise<ReservationResult<T>> => {
    const result = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
    return result.status === "definite"
      ? { status: "completed", value: result.value }
      : { status: "unavailable" };
  },
});

const observedReservation = (observeOutcome: (status: "definite" | "uncertain") => "definite" | "uncertain"): MailboxReservation => ({
  runExclusive: async <T>(_mailbox: string, work: (operationId: MailboxOperationId) => Promise<WorkResult<T>>): Promise<ReservationResult<T>> => {
    const result = await work("e531f1ba-cf71-4325-aaf2-475a4522b187");
    if (result.status === "uncertain") {
      observeOutcome(result.status);
      return { status: "unavailable" };
    }
    return observeOutcome(result.status) === "definite"
      ? { status: "completed", value: result.value }
      : { status: "unavailable" };
  },
});

await test("accepts: normal case", async () => {
  const createPending = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["createPending"]>>> => ({ status: "completed", value: { readerId: pendingReaderIdFixture() } }));
  const requestConfirmation = mock.fn(async (): Promise<Awaited<ReturnType<ConfirmationProof["requestConfirmation"]>>> => "accepted");
  const refreshPendingEnrollment = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["refreshPendingEnrollment"]>>> => "refreshed");
  const identity = defaultIdentity({ createPending, requestConfirmation, refreshPendingEnrollment });
  const enrollment = createEnrollment({ enrollmentOpen: true, reservation: completedReservation(), identity });

  assert.deepEqual(await enrollment.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "sent" });
  assert.equal(createPending.mock.callCount(), 1);
  assert.equal(requestConfirmation.mock.callCount(), 1);
  assert.equal(refreshPendingEnrollment.mock.callCount(), 0);
});

await test("handles: boundary case", async () => {
  const refreshGate = Promise.withResolvers<"refreshed">();
  const refreshStarted = Promise.withResolvers<void>();
  const refreshResolved = mock.fn();
  const requestConfirmation = mock.fn(async (_input: Parameters<ConfirmationProof["requestConfirmation"]>[0]): Promise<Awaited<ReturnType<ConfirmationProof["requestConfirmation"]>>> => {
    assert.equal(refreshResolved.mock.callCount(), 1, "proof issuance waits for completed activity persistence");
    return "accepted";
  });
  const refreshPendingEnrollment = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["refreshPendingEnrollment"]>>> => {
    refreshStarted.resolve();
    const status = await refreshGate.promise;
    refreshResolved();
    return status;
  });
  const reservationRun = mock.fn(async <T>(_mailbox: string, work: (operationId: MailboxOperationId) => Promise<WorkResult<T>>): Promise<ReservationResult<T>> => {
    const resultPromise = work("e531f1ba-cf71-4325-aaf2-475a4522b187");
    if (refreshResolved.mock.callCount() === 0) {
      await refreshStarted.promise;
      assert.equal(refreshPendingEnrollment.mock.callCount(), 1);
      assert.equal(refreshResolved.mock.callCount(), 0);
      assert.equal(requestConfirmation.mock.callCount(), 0, "proof is not issued while refresh is unresolved");
      refreshGate.resolve("refreshed");
    }
    const result = await resultPromise;
    if (refreshResolved.mock.callCount() === 1) {
      assert.equal(refreshResolved.mock.callCount(), 1);
      assert.equal(requestConfirmation.mock.callCount(), 1);
    }
    return result.status === "definite" ? { status: "completed", value: result.value } : { status: "unavailable" };
  });
  const reservation: MailboxReservation = { runExclusive: reservationRun };
  const mailboxState = mock.fn(async (): Promise<Awaited<ReturnType<MailboxLookup["mailboxState"]>>> => "pending");
  const createPending = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["createPending"]>>> => ({ status: "completed", value: { readerId: pendingReaderIdFixture() } }));
  const completeConfirmation = mock.fn(async (_input: Parameters<ConfirmationProof["completeConfirmation"]>[0]): Promise<Awaited<ReturnType<ConfirmationProof["completeConfirmation"]>>> => ({ status: "accepted" }));
  const identity: EnrollmentIdentity = {
    mailboxState,
    refreshPendingEnrollment,
    createPending,
    requestConfirmation: (input) => {
      assert.equal(reservationRun.mock.callCount(), 1);
      assert.equal(refreshPendingEnrollment.mock.callCount(), 1, "activity refresh completes before proof issuance");
      return requestConfirmation(input);
    },
    completeConfirmation,
  };
  const enrollment = createEnrollment({ enrollmentOpen: true, reservation, identity });

  assert.deepEqual(await enrollment.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "sent" });
  assert.deepEqual(await enrollment.confirm(readerCommandFixture({
    operation: "confirm", email: "reader@example.test", code: "00128460", password: "  a long test password "
  })), { operation: "confirm", status: "confirmed" });
  assert.equal(mailboxState.mock.callCount(), 2);
  assert.equal(createPending.mock.callCount(), 0);
  assert.equal(refreshPendingEnrollment.mock.callCount(), 1);
  assert.equal(requestConfirmation.mock.callCount(), 1);
  assert.equal(reservationRun.mock.callCount(), 2);
  assert.equal(requestConfirmation.mock.calls[0]?.arguments[0], "reader@example.test");
  assert.equal(completeConfirmation.mock.callCount(), 1);
  assert.deepEqual(completeConfirmation.mock.calls[0]?.arguments[0], {
    operation: "confirm",
    mailbox: "reader@example.test", code: "00128460", newPassword: "  a long test password "
  });
});

await test("rejects: invalid case", async () => {
  const mailboxState = mock.fn(async (): Promise<Awaited<ReturnType<MailboxLookup["mailboxState"]>>> => "verified");
  const createPending = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["createPending"]>>> => ({ status: "completed", value: { readerId: pendingReaderIdFixture() } }));
  const requestConfirmation = mock.fn(async (): Promise<Awaited<ReturnType<ConfirmationProof["requestConfirmation"]>>> => "accepted");
  const completeConfirmation = mock.fn(async (): Promise<Awaited<ReturnType<ConfirmationProof["completeConfirmation"]>>> => ({ status: "accepted" }));
  const identity: EnrollmentIdentity = {
    mailboxState,
    refreshPendingEnrollment: async () => "refreshed",
    createPending,
    requestConfirmation,
    completeConfirmation,
  };
  const closed = createEnrollment({ enrollmentOpen: false, reservation: completedReservation(), identity });
  const open = createEnrollment({ enrollmentOpen: true, reservation: completedReservation(), identity });

  assert.deepEqual(await closed.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "closed" });
  assert.deepEqual(await open.confirm(readerCommandFixture({
    operation: "confirm", email: "reader@example.test", code: "00128460", password: "a long test password"
  })), { operation: "confirm", status: "invalid" });
  assert.equal(mailboxState.mock.callCount(), 1);
  assert.equal(createPending.mock.callCount(), 0);
  assert.equal(requestConfirmation.mock.callCount(), 0);
  assert.equal(completeConfirmation.mock.callCount(), 0);

  const notPendingRefresh = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["refreshPendingEnrollment"]>>> => "not-pending");
  const notPendingIssuance = mock.fn(async (): Promise<Awaited<ReturnType<ConfirmationProof["requestConfirmation"]>>> => "accepted");
  const noLongerPending = createEnrollment({
    enrollmentOpen: true,
    reservation: completedReservation(),
    identity: defaultIdentity({ mailboxState: async () => "pending", refreshPendingEnrollment: notPendingRefresh, requestConfirmation: notPendingIssuance }),
  });
  assert.deepEqual(await noLongerPending.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "sent" });
  assert.equal(notPendingRefresh.mock.callCount(), 1);
  assert.equal(notPendingIssuance.mock.callCount(), 0);

  const unavailableRefresh = mock.fn(async (): Promise<Awaited<ReturnType<PendingMailbox["refreshPendingEnrollment"]>>> => "unavailable");
  const issuanceAfterUnavailableRefresh = mock.fn(async (): Promise<Awaited<ReturnType<ConfirmationProof["requestConfirmation"]>>> => "accepted");
  const uncertainDisposition = mock.fn((status: "definite" | "uncertain") => status);
  const uncertainRefresh = createEnrollment({
    enrollmentOpen: true,
    reservation: observedReservation(uncertainDisposition),
    identity: defaultIdentity({ mailboxState: async () => "pending", refreshPendingEnrollment: unavailableRefresh, requestConfirmation: issuanceAfterUnavailableRefresh }),
  });
  assert.deepEqual(await uncertainRefresh.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "unavailable" });
  assert.equal(unavailableRefresh.mock.callCount(), 1);
  assert.equal(issuanceAfterUnavailableRefresh.mock.callCount(), 0);
  assert.equal(uncertainDisposition.mock.calls.at(0)?.arguments[0], "uncertain", "uncertain refresh retains reservation work for reconciliation");

  const issuanceOutcome = mock.fn((status: "definite" | "uncertain") => status);
  const issuanceIdentity = defaultIdentity({ mailboxState: async () => "pending", requestConfirmation: async () => "unavailable" });
  const issuance = createEnrollment({ enrollmentOpen: true, reservation: observedReservation(issuanceOutcome), identity: issuanceIdentity });
  assert.deepEqual(await issuance.register(readerCommandFixture({ operation: "register", email: "reader@example.test" })), { operation: "register", status: "unavailable" });
  assert.equal(issuanceOutcome.mock.calls.at(0)?.arguments[0], "uncertain");

  const completionOutcome = mock.fn((status: "definite" | "uncertain") => status);
  const completionIdentity = defaultIdentity({ mailboxState: async () => "pending", completeConfirmation: async () => ({ status: "unavailable" }) });
  const completion = createEnrollment({ enrollmentOpen: true, reservation: observedReservation(completionOutcome), identity: completionIdentity });
  assert.deepEqual(await completion.confirm(readerCommandFixture({
    operation: "confirm", email: "reader@example.test", code: "00128460", password: "a long test password"
  })), { operation: "confirm", status: "unavailable" });
  assert.equal(completionOutcome.mock.calls.at(0)?.arguments[0], "uncertain");
});

await test("uncertain: committed password without confirmed activation retains reservation work", async () => {
  const completed = mock.fn(async () => ({ status: "credential-updated-unverified" as const }));
  const disposition = mock.fn((status: "definite" | "uncertain") => status);
  const reservation = observedReservation(disposition);
  const enrollment = createEnrollment({
    enrollmentOpen: true,
    reservation,
    identity: defaultIdentity({ mailboxState: async () => "pending", completeConfirmation: completed }),
  });

  assert.deepEqual(await enrollment.confirm(readerCommandFixture({
    operation: "confirm", email: "reader@example.test", code: "00128460", password: "a long test password"
  })), { operation: "confirm", status: "unavailable" });
  assert.equal(completed.mock.callCount(), 1);
  assert.deepEqual(disposition.mock.calls.map((call) => call.arguments[0]), ["uncertain"]);

  const retryWork = mock.fn(async () => ({ status: "accepted" as const }));
  const busyEnrollment = createEnrollment({
    enrollmentOpen: true,
    reservation: { runExclusive: async () => ({ status: "busy" }) },
    identity: defaultIdentity({ mailboxState: async () => "pending", completeConfirmation: retryWork }),
  });
  assert.deepEqual(await busyEnrollment.confirm(readerCommandFixture({
    operation: "confirm", email: "reader@example.test", code: "00128460", password: "a long test password"
  })), { operation: "confirm", status: "busy" });
  assert.equal(retryWork.mock.callCount(), 0, "retry cannot repeat the provider mutation while the retained reservation is unresolved");
});
