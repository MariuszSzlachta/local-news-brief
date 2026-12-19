import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";

export type MailboxState = "missing" | "pending" | "verified" | "unavailable";
export type MailboxLookup = Readonly<{
  mailboxState(mailbox: MailboxAddress): Promise<MailboxState>;
}>;

export type PendingCreation =
  | Readonly<{ status: "completed"; value: Readonly<{ readerId: ReaderId }> }>
  | Readonly<{ status: "rejected" }>
  | Readonly<{ status: "unavailable" }>;

export type PendingRefresh = "refreshed" | "not-pending" | "unavailable";

export type PendingMailbox = Readonly<{
  createPending(mailbox: MailboxAddress): Promise<PendingCreation>;
  refreshPendingEnrollment(mailbox: MailboxAddress): Promise<PendingRefresh>;
}>;
