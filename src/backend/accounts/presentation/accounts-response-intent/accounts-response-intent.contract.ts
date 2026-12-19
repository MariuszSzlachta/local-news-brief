import type { AccountsSessionCookieArtifact } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import type { AdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/account-admission.port";

/** Collect only registered redirect targets, including statuses unique to one route. */
type AccountsStatusLocation = {
  [StatusGroup in keyof typeof accountsRoutes.access.statuses]:
    (typeof accountsRoutes.access.statuses)[StatusGroup][keyof (typeof accountsRoutes.access.statuses)[StatusGroup]];
}[keyof typeof accountsRoutes.access.statuses];
type AccountsResponseLocation = typeof accountsRoutes.access.modes.signIn | AccountsStatusLocation;

export type AccountsResponseIntent =
  | Readonly<{ kind: "empty"; status: 403 | 404 | 413 | 415 | 503 }>
  | Readonly<{ kind: "method-not-allowed" }>
  | Readonly<{ kind: "limited"; retryAfterSeconds: AdmissionRetrySeconds }>
  | Readonly<{ kind: "redirect"; location: AccountsResponseLocation }>
  | Readonly<{ kind: "session-redirect"; artifact: AccountsSessionCookieArtifact<"issue" | "clear"> }>;
