import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderPassword } from "@/backend/accounts/domain/reader-password/reader-password.contract";
import type { ReaderProofCode } from "@/backend/accounts/domain/reader-proof-code/reader-proof-code.contract";

export type ReaderFormOperands = Readonly<{
  email: MailboxAddress;
  code: ReaderProofCode;
  password: ReaderPassword;
}>;

export type ReaderCommand =
  | (Readonly<{ operation: "register" }> & Pick<ReaderFormOperands, "email">)
  | (Readonly<{ operation: "recover" }> & Pick<ReaderFormOperands, "email">)
  | (Readonly<{ operation: "confirm" }> & ReaderFormOperands)
  | (Readonly<{ operation: "reset" }> & ReaderFormOperands)
  | (Readonly<{ operation: "sign-in" }> & Pick<ReaderFormOperands, "email" | "password">)
  | Readonly<{ operation: "sign-out" }>;
