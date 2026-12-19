import type { RecoveryProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type { MailboxLookup } from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { MailboxReservation, ReservationWorkResult } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import type { ReaderCommandFor } from "@/backend/accounts/application/reader-command/reader-command-for.contract";

type RecoveryFailure = "invalid" | "busy" | "unavailable";
type RecoveryRequestStatus = "sent" | RecoveryFailure;
type PasswordResetStatus = "password-reset" | RecoveryFailure;
export type RecoveryOutcome =
  | Readonly<{ operation: "recover"; status: RecoveryRequestStatus }>
  | Readonly<{ operation: "reset"; status: PasswordResetStatus }>;
type RecoveryIdentity = MailboxLookup & RecoveryProof;
type RecoveryDependencies = Readonly<{ reservation: MailboxReservation; identity: RecoveryIdentity }>;

const sent: ReservationWorkResult<RecoveryRequestStatus> = { status: "definite", value: "sent" };
const unavailable = { status: "definite", value: "unavailable" } as const;
const invalid = { status: "definite", value: "invalid" } as const;
const uncertain = { status: "uncertain" } as const;

const recover = async (
  identity: RecoveryIdentity,
  command: ReaderCommandFor<"recover">,
): Promise<ReservationWorkResult<RecoveryRequestStatus>> => {
  const state = await identity.mailboxState(command.email);
  if (state === "unavailable") {
    return unavailable;
  }
  if (state !== "verified") {
    return sent;
  }
  return await identity.requestRecovery(command.email) === "accepted" ? sent : uncertain;
};

const reset = async (
  identity: RecoveryIdentity,
  command: ReaderCommandFor<"reset">,
): Promise<ReservationWorkResult<PasswordResetStatus>> => {
  const state = await identity.mailboxState(command.email);
  if (state === "unavailable") {
    return unavailable;
  }
  if (state !== "verified") {
    return invalid;
  }

  const proof = await identity.completeRecovery({
    operation: "reset",
    mailbox: command.email,
    code: command.code,
    newPassword: command.password,
  });
  switch (proof.status) {
    case "accepted": return { status: "definite", value: "password-reset" };
    case "invalid-proof": return invalid;
    case "unavailable": return uncertain;
  }
};

const executeRecoveryRequest = async (
  dependencies: RecoveryDependencies,
  command: ReaderCommandFor<"recover">,
): Promise<Extract<RecoveryOutcome, { operation: "recover" }>> => {
  const reservation = await dependencies.reservation.runExclusive(command.email, () => recover(dependencies.identity, command));
  return { operation: command.operation, status: reservation.status === "completed" ? reservation.value : reservation.status };
};

const executePasswordReset = async (
  dependencies: RecoveryDependencies,
  command: ReaderCommandFor<"reset">,
): Promise<Extract<RecoveryOutcome, { operation: "reset" }>> => {
  const reservation = await dependencies.reservation.runExclusive(command.email, () => reset(dependencies.identity, command));
  return { operation: command.operation, status: reservation.status === "completed" ? reservation.value : reservation.status };
};

export type PasswordRecovery = Readonly<{
  recover(command: ReaderCommandFor<"recover">): Promise<Extract<RecoveryOutcome, { operation: "recover" }>>;
  reset(command: ReaderCommandFor<"reset">): Promise<Extract<RecoveryOutcome, { operation: "reset" }>>;
}>;

export const createPasswordRecovery = (dependencies: RecoveryDependencies): PasswordRecovery => ({
  recover: (command) => executeRecoveryRequest(dependencies, command),
  reset: (command) => executePasswordReset(dependencies, command),
});
