import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";

export type AdmissionOperation =
  | "register"
  | "confirm"
  | "sign-in"
  | "sign-out"
  | "recovery-request"
  | "recovery-reset"
  | "pending-cleanup";

type MailboxFreeAdmissionOperation = "sign-out" | "pending-cleanup";

/** Every operation outside the shared windows also owns a mailbox-specific limit. */
export type AdmissionTarget =
  | Readonly<{ operation: MailboxFreeAdmissionOperation; mailbox?: never }>
  | Readonly<{ operation: Exclude<AdmissionOperation, MailboxFreeAdmissionOperation>; mailbox: MailboxAddress }>;
