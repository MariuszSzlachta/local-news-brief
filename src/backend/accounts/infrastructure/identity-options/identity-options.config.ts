import "server-only";
import { emailOTP } from "better-auth/plugins/email-otp";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { BetterAuthOptions } from "better-auth";
import type { Kysely } from "kysely";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import type { ReaderIdentitySettings } from "@/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config";
import type { ProofDelivery } from "@/backend/accounts/infrastructure/code-delivery/code-delivery.adapter";
import { accountsProofProfile } from "@/shared/core/forms/accounts-proof-profile/accounts-proof-profile.config";
import { accountsSessionCookie } from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.profile";
import { accountsSessionLifetimeSeconds } from "@/shared/core/http/accounts-session-cookie/accounts-session-cookie.config";

/** Accounts provider password policy. The SDK accepts 12 through 128 characters. */
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;

export type AccountsIdentityOptions = Omit<BetterAuthOptions, "plugins" | "advanced"> & {
  plugins: [ReturnType<typeof emailOTP>];
  advanced: NonNullable<BetterAuthOptions["advanced"]> & { database: { generateId: "uuid" } };
};

const sessionOptions: NonNullable<BetterAuthOptions["session"]> = {
  modelName: "session",
  expiresIn: accountsSessionLifetimeSeconds,
  updateAge: 0,
  disableSessionRefresh: true,
  cookieCache: { enabled: false },
};

const emailProofPlugin = (deliver: ProofDelivery): ReturnType<typeof emailOTP> => emailOTP({
  otpLength: accountsProofProfile.lengthDigits,
  expiresIn: accountsProofProfile.lifetimeSeconds,
  allowedAttempts: accountsProofProfile.allowedAttempts,
  storeOTP: "encrypted",
  resendStrategy: "rotate",
  sendVerificationOnSignUp: false,
  disableSignUp: true,
  sendVerificationOTP: async ({ email, otp }) => {
    const outcome = await Promise.try(deliver, { email, code: otp, expiresInSeconds: accountsProofProfile.lifetimeSeconds })
      .catch(() => "failed" as const);
    if (outcome === "failed") {
      process.emitWarning("Accounts proof delivery failed", { code: "ACCOUNTS_PROOF_DELIVERY_FAILED" });
    }
  },
});

export const buildIdentityOptions = (
  settings: ReaderIdentitySettings,
  database: Kysely<AccountsDatabaseSchema>,
  deliver: ProofDelivery,
): AccountsIdentityOptions => ({
  appName: "Brief",
  logger: {
    level: "warn",
    log: () => process.emitWarning("Accounts identity provider warning", {
      code: "ACCOUNTS_IDENTITY_PROVIDER_WARNING",
    }),
  },
  baseURL: settings.appOrigin,
  secret: settings.authSecret,
  database: kyselyAdapter(database, { type: "postgres", transaction: true }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false,
    revokeSessionsOnPasswordReset: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
  },
  emailVerification: { sendOnSignUp: false, autoSignInAfterVerification: false },
  user: { modelName: "user" },
  session: sessionOptions,
  account: { modelName: "account" },
  verification: { modelName: "verification" },
  advanced: {
    database: { generateId: "uuid" },
    cookiePrefix: accountsSessionCookie.cookiePrefix,
    useSecureCookies: settings.useSecureCookies,
  },
  plugins: [emailProofPlugin(deliver)],
});
