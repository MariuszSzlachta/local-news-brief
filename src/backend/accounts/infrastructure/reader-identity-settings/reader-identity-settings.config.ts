import type { AuthKeyIssue, AuthKeyResult, AuthSecret } from "@/backend/accounts/infrastructure/accounts-key/accounts-key.config";
import type { AccountsOrigin, AccountsOriginIssue, AccountsOriginResult } from "@/backend/accounts/infrastructure/accounts-origin/accounts-origin.config";
import type { AccountsTierResult } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";

type ReaderIdentityIssue = AccountsOriginIssue | AuthKeyIssue;

export type ReaderIdentitySettings = Readonly<{
  appOrigin: AccountsOrigin;
  authSecret: AuthSecret;
  useSecureCookies: boolean;
}>;

export type ReaderIdentitySettingsResult =
  | Readonly<{ status: "ready"; settings: ReaderIdentitySettings }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "invalid"; issues: readonly ReaderIdentityIssue[] }>;

export const readReaderIdentitySettings = (
  auth: AuthKeyResult,
  origin: AccountsOriginResult,
  tier: AccountsTierResult,
): ReaderIdentitySettingsResult => {
  if (origin.status === "invalid" || auth.status === "invalid") {
    return {
      status: "invalid",
      issues: [
        ...(origin.status === "invalid" ? [origin.issue] : []),
        ...(auth.status === "invalid" ? [auth.issue] : []),
      ],
    };
  }
  if (origin.status !== "ready" || tier.status !== "ready") {
    return { status: "unavailable" };
  }
  return {
    status: "ready",
    settings: { appOrigin: origin.value, authSecret: auth.value, useSecureCookies: tier.value !== "local" },
  };
};
