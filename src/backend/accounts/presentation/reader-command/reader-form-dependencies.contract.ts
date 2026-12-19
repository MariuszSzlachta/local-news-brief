import type { AccountAdmission } from "@/backend/accounts/application/account-admission/account-admission.port";
import type { RevokeReaderSession } from "@/backend/accounts/application/reader-session/reader-session.port";
import type { EnrollmentUseCase } from "@/backend/accounts/application/enrollment/enrollment.use-case";
import type { PasswordRecovery } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";
import type { PasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";
import type { AccountsSessionCookieArtifact } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";

type IssueArtifact = AccountsSessionCookieArtifact<"issue">;
type ClearArtifact = AccountsSessionCookieArtifact<"clear">;
export type ReaderFormDependencies = Readonly<{
  admission: AccountAdmission;
  enrollment: EnrollmentUseCase;
  recovery: PasswordRecovery;
  passwordSession: PasswordSession<IssueArtifact>;
  ensureIssuanceReady: () => Promise<"ready" | "unavailable">;
}>;

export type SignOutDependencies = Readonly<{
  admission: AccountAdmission;
  bindSessionRevocation: (cookie: string | null) => RevokeReaderSession<ClearArtifact>;
}>;
