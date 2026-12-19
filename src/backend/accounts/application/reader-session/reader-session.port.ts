import type { ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";

type SessionOperation = "open" | "revoke";

export type SessionReceipt<Operation extends SessionOperation, Artifact> = Readonly<{
  operation: Operation;
  artifact: Artifact;
}>;

export type SessionEffect<Operation extends SessionOperation, Artifact> =
  | Readonly<{ status: "confirmed"; receipt: SessionReceipt<Operation, Artifact> }>
  | Readonly<{ status: "confirmed-without-receipt" }>
  | Readonly<{ status: "uncertain" }>;

export type OpenReaderSession<Artifact> = (credentials: Readonly<{ mailbox: ReaderFormOperands["email"]; password: ReaderFormOperands["password"] }>) =>
  Promise<SessionEffect<"open", Artifact> | Readonly<{ status: "rejected-without-effect" }>>;

export type RevokeReaderSession<Artifact> = () => Promise<SessionEffect<"revoke", Artifact>>;

export type CurrentReaderResult =
  | Readonly<{ status: "authenticated"; readerId: ReaderId }>
  | Readonly<{ status: "anonymous" }>
  | Readonly<{ status: "unavailable" }>;

export type ReadCurrentReader = () => Promise<CurrentReaderResult>;
