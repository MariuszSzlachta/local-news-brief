import type { ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import { accountInput } from "@/shared/core/forms/account-input/account-input.schema";

type MailboxAddress = ReaderFormOperands["email"];
type MailboxNormalization =
  | Readonly<{ status: "valid"; mailbox: MailboxAddress }>
  | Readonly<{ status: "invalid" }>;

const isNormalizedMailbox = (
  parsed: ReturnType<typeof accountInput.email.safeParse>,
): parsed is { success: true; data: MailboxAddress } => parsed.success;

export const normalizeMailbox = (value: string): MailboxNormalization => {
  const parsed = accountInput.email.safeParse(value);
  return isNormalizedMailbox(parsed) ? { status: "valid", mailbox: parsed.data } : { status: "invalid" };
};
