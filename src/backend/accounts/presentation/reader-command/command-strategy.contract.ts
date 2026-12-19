import type { ReaderFormDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";
import type { AccountAdmission } from "@/backend/accounts/application/account-admission/account-admission.port";
import type { AccountsResponseIntent } from "@/backend/accounts/presentation/accounts-response-intent/accounts-response-intent.contract";

export type CommandStrategy = Readonly<{
  requiresRegistration: boolean;
  requiresDelivery: boolean;
  /** Follow the port so each operation retains its required or forbidden mailbox. */
  admission: Parameters<AccountAdmission["admit"]>[0];
  execute: (handlers: ReaderFormDependencies) => Promise<AccountsResponseIntent>;
}>;
