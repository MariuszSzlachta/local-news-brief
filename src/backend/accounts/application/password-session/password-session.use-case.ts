import { revokePasswordSession } from "@/backend/accounts/application/password-session/revoke-password-session.use-case";
import type { MailboxReservation, ReservationWorkResult } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import type { MailboxLookup } from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { ReaderCommandFor } from "@/backend/accounts/application/reader-command/reader-command-for.contract";
import type { OpenReaderSession, SessionReceipt } from "@/backend/accounts/application/reader-session/reader-session.port";

type SignInCommand = ReaderCommandFor<"sign-in">;
type Unavailable = Readonly<{ status: "unavailable" }>;
type SignInOutcome<Artifact> =
  | Readonly<{ status: "signed-in"; receipt: SessionReceipt<"open", Artifact> }>
  | Readonly<{ status: "invalid" | "busy" }>
  | Unavailable;
type PasswordSessionDependencies<Artifact> = Readonly<{
  reservation: MailboxReservation;
  identity: MailboxLookup & Readonly<{ openSession: OpenReaderSession<Artifact> }>;
}>;

const openForVerifiedReader = async <Artifact>(
  identity: PasswordSessionDependencies<Artifact>["identity"],
  command: SignInCommand,
): Promise<ReservationWorkResult<SignInOutcome<Artifact>>> => {
  const state = await identity.mailboxState(command.email);
  if (state === "unavailable") {
    return { status: "definite", value: { status: "unavailable" } };
  }
  if (state !== "verified") {
    return { status: "definite", value: { status: "invalid" } };
  }
  const effect = await identity.openSession({ mailbox: command.email, password: command.password });
  switch (effect.status) {
    case "rejected-without-effect":
      return { status: "definite", value: { status: "invalid" } };
    case "confirmed":
      return { status: "definite", value: { status: "signed-in", receipt: effect.receipt } };
    case "confirmed-without-receipt":
    case "uncertain":
      return { status: "uncertain" };
  }
};

const signIn = async <Artifact>(
  dependencies: PasswordSessionDependencies<Artifact>,
  command: SignInCommand,
): Promise<SignInOutcome<Artifact>> => {
  const reservation = await dependencies.reservation.runExclusive(
    command.email,
    () => openForVerifiedReader(dependencies.identity, command),
  );
  return reservation.status === "completed" ? reservation.value : { status: reservation.status };
};

export type PasswordSession<Artifact> = Readonly<{
  signIn(command: SignInCommand): Promise<SignInOutcome<Artifact>>;
  signOut: typeof revokePasswordSession;
}>;

export const createPasswordSession = <Artifact>(dependencies: PasswordSessionDependencies<Artifact>): PasswordSession<Artifact> => ({
  signIn: (command) => signIn(dependencies, command),
  signOut: revokePasswordSession,
});
