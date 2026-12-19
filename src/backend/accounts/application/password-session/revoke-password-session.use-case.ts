import type { RevokeReaderSession, SessionReceipt } from "@/backend/accounts/application/reader-session/reader-session.port";

type SignOutOutcome<Artifact> =
  | Readonly<{ status: "signed-out"; receipt: SessionReceipt<"revoke", Artifact> }>
  | Readonly<{ status: "unavailable" }>;

export const revokePasswordSession = async <Artifact>(revoke: RevokeReaderSession<Artifact>): Promise<SignOutOutcome<Artifact>> => {
  const effect = await revoke();
  return effect.status === "confirmed"
    ? { status: "signed-out", receipt: effect.receipt }
    : { status: "unavailable" };
};
