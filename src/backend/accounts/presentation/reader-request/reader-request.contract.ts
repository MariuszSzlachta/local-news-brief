import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";
import type { AccountsResponseIntent } from "@/backend/accounts/presentation/accounts-response-intent/accounts-response-intent.contract";
import type { TrustedClientSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";

export type ReaderRequest =
  | Readonly<{ status: "accepted"; command: ReaderCommand; trustedSource: TrustedClientSource; publicRegistration: boolean }>
  | Readonly<{ status: "rejected"; intent: AccountsResponseIntent }>;
