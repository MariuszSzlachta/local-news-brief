import type { EnrollmentOutcome } from "@/backend/accounts/application/enrollment/enrollment.use-case";
import type { RecoveryOutcome } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";
import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";
import type { AccountsSessionCookieArtifact } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import type { AdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/account-admission.port";

type WorkflowOutcome =
  | Readonly<{ status: "enrollment"; outcome: EnrollmentOutcome }>
  | Readonly<{ status: "recovery"; outcome: RecoveryOutcome }>;

export type ReaderResponseInput =
  | WorkflowOutcome
  | Readonly<{ status: "busy" }>
  | Readonly<{ status: "not-found" }>
  | Readonly<{ status: "method-not-allowed" }>
  | Readonly<{ status: "forbidden" }>
  | Readonly<{ status: "too-large" }>
  | Readonly<{ status: "unsupported-media-type" }>
  | Readonly<{ status: "limited"; retryAfterSeconds: AdmissionRetrySeconds }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "invalid"; operation: ReaderCommand["operation"] }>
  | Readonly<{ status: "signed-in"; artifact: AccountsSessionCookieArtifact<"issue"> }>
  | Readonly<{ status: "signed-out"; artifact: AccountsSessionCookieArtifact<"clear"> }>
  | Readonly<{ status: "closed" }>;
