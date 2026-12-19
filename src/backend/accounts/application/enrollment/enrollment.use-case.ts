import type { ConfirmationProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type { MailboxReservation, ReservationWorkResult } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import type { MailboxLookup, PendingMailbox } from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderCommandFor } from "@/backend/accounts/application/reader-command/reader-command-for.contract";

type EnrollmentFailure = "invalid" | "busy" | "unavailable" | "closed";
type RegistrationStatus = "sent" | EnrollmentFailure;
type ConfirmationStatus = "confirmed" | EnrollmentFailure;
export type EnrollmentOutcome =
  | Readonly<{ operation: "register"; status: RegistrationStatus }>
  | Readonly<{ operation: "confirm"; status: ConfirmationStatus }>;
type EnrollmentIdentity = MailboxLookup & PendingMailbox & ConfirmationProof;
type EnrollmentDependencies = Readonly<{
  enrollmentOpen: boolean;
  reservation: MailboxReservation;
  identity: EnrollmentIdentity;
}>;

const sent: ReservationWorkResult<RegistrationStatus> = { status: "definite", value: "sent" };
const unavailable = { status: "definite", value: "unavailable" } as const;
const invalid = { status: "definite", value: "invalid" } as const;
const uncertain = { status: "uncertain" } as const;

const issueConfirmation = async (identity: EnrollmentIdentity, mailbox: MailboxAddress): Promise<ReservationWorkResult<RegistrationStatus>> =>
  await identity.requestConfirmation(mailbox) === "accepted" ? sent : uncertain;

const registerMissing = async (identity: EnrollmentIdentity, mailbox: MailboxAddress): Promise<ReservationWorkResult<RegistrationStatus>> => {
  const creation = await identity.createPending(mailbox);
  switch (creation.status) {
    case "completed": return issueConfirmation(identity, mailbox);
    case "rejected": return sent;
    case "unavailable": return uncertain;
  }
};

const registerPending = async (identity: EnrollmentIdentity, mailbox: MailboxAddress): Promise<ReservationWorkResult<RegistrationStatus>> => {
  const refreshed = await identity.refreshPendingEnrollment(mailbox);
  switch (refreshed) {
    case "refreshed": return issueConfirmation(identity, mailbox);
    case "not-pending": return sent;
    case "unavailable": return uncertain;
  }
};

const register = async (identity: EnrollmentIdentity, mailbox: MailboxAddress): Promise<ReservationWorkResult<RegistrationStatus>> => {
  const state = await identity.mailboxState(mailbox);
  switch (state) {
    case "unavailable": return unavailable;
    case "verified": return sent;
    case "missing": return registerMissing(identity, mailbox);
    case "pending": return registerPending(identity, mailbox);
  }
};

const confirm = async (
  identity: EnrollmentIdentity,
  command: ReaderCommandFor<"confirm">,
): Promise<ReservationWorkResult<ConfirmationStatus>> => {
  const state = await identity.mailboxState(command.email);
  if (state === "unavailable") {
    return unavailable;
  }
  if (state !== "pending") {
    return invalid;
  }

  const proof = await identity.completeConfirmation({
    operation: "confirm",
    mailbox: command.email,
    code: command.code,
    newPassword: command.password,
  });
  switch (proof.status) {
    case "accepted": return { status: "definite", value: "confirmed" };
    case "invalid-proof": return invalid;
    case "credential-updated-unverified": return uncertain;
    case "unavailable": return uncertain;
  }
};

const executeRegistration = async (
  dependencies: EnrollmentDependencies,
  command: ReaderCommandFor<"register">,
): Promise<Extract<EnrollmentOutcome, { operation: "register" }>> => {
  if (!dependencies.enrollmentOpen) {
    return { operation: command.operation, status: "closed" };
  }
  const reservation = await dependencies.reservation.runExclusive(command.email, () => register(dependencies.identity, command.email));
  return { operation: command.operation, status: reservation.status === "completed" ? reservation.value : reservation.status };
};

const executeConfirmation = async (
  dependencies: EnrollmentDependencies,
  command: ReaderCommandFor<"confirm">,
): Promise<Extract<EnrollmentOutcome, { operation: "confirm" }>> => {
  if (!dependencies.enrollmentOpen) {
    return { operation: command.operation, status: "closed" };
  }
  const reservation = await dependencies.reservation.runExclusive(command.email, () => confirm(dependencies.identity, command));
  return { operation: command.operation, status: reservation.status === "completed" ? reservation.value : reservation.status };
};

export type EnrollmentUseCase = Readonly<{
  register(command: ReaderCommandFor<"register">): Promise<Extract<EnrollmentOutcome, { operation: "register" }>>;
  confirm(command: ReaderCommandFor<"confirm">): Promise<Extract<EnrollmentOutcome, { operation: "confirm" }>>;
}>;

export const createEnrollment = (dependencies: EnrollmentDependencies): EnrollmentUseCase => ({
  register: (command) => executeRegistration(dependencies, command),
  confirm: (command) => executeConfirmation(dependencies, command),
});
