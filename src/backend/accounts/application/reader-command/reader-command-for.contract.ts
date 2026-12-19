import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";

/** Keep the required fields of each selected operation, including when several operations share a handler. */
export type ReaderCommandFor<Operation extends ReaderCommand["operation"]> =
  Extract<ReaderCommand, { operation: Operation }>;
