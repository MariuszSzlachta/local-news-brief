import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderPassword } from "@/backend/accounts/domain/reader-password/reader-password.contract";
import type { ReaderProofCode } from "@/backend/accounts/domain/reader-proof-code/reader-proof-code.contract";

export type ProofIssuance = "accepted" | "unavailable";
export type ProofCompletion = Readonly<{ status: "accepted" | "invalid-proof" | "unavailable" }>;
/** Confirmation can commit credentials before mailbox activation is confirmed. */
export type ConfirmationCompletion = ProofCompletion | Readonly<{ status: "credential-updated-unverified" }>;
type ProofCompletionFields = Readonly<{
  mailbox: MailboxAddress;
  code: ReaderProofCode;
  newPassword: ReaderPassword;
}>;
export type ConfirmationProofInput = ProofCompletionFields & Readonly<{ operation: "confirm" }>;
export type RecoveryProofInput = ProofCompletionFields & Readonly<{ operation: "reset" }>;

export type ConfirmationProof = Readonly<{
  requestConfirmation(mailbox: MailboxAddress): Promise<ProofIssuance>;
  completeConfirmation(input: ConfirmationProofInput): Promise<ConfirmationCompletion>;
}>;

export type RecoveryProof = Readonly<{
  requestRecovery(mailbox: MailboxAddress): Promise<ProofIssuance>;
  completeRecovery(input: RecoveryProofInput): Promise<ProofCompletion>;
}>;

export type MailboxProof = ConfirmationProof & RecoveryProof;
