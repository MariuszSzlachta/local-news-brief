import { once, pick } from "remeda";
import { z } from "zod";
import { decodeAccountsKey, type AccountsKeySettings, type AuthKeyIssue, type RateKeyBytes, type RateKeyIssue } from "@/backend/accounts/infrastructure/accounts-key/accounts-key.config";
import { readAccountsOrigin, type AccountsOrigin, type AccountsOriginIssue, type AccountsOriginResult } from "@/backend/accounts/infrastructure/accounts-origin/accounts-origin.config";
import { readAccountsTier, type AccountsTier, type AccountsTierIssue, type AccountsTierResult } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { readDatabaseSettings, type DatabaseSettingsIssue, type DatabaseSettingsResult } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";
import { readDeliverySettings, type DeliverySettingsIssue, type DeliverySettingsResult } from "@/backend/accounts/infrastructure/delivery-settings/delivery-settings.config";
import { readReaderIdentitySettings, type ReaderIdentitySettings, type ReaderIdentitySettingsResult } from "@/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config";
import { readReaderIngressSettings, type DailyMailCap, type IngressIssue, type ReaderIngressSettings, type TrustedClientIpHeader } from "@/backend/accounts/infrastructure/reader-ingress-settings/reader-ingress-settings.config";

type SettingsIssue =
  | AccountsTierIssue
  | AccountsOriginIssue
  | AuthKeyIssue
  | RateKeyIssue
  | IngressIssue
  | DatabaseSettingsIssue
  | DeliverySettingsIssue
  | Readonly<{ field: "ACCOUNTS_RATE_KEY"; code: "matches-auth-secret" }>;

type CommandIngress = Readonly<{
  tier: AccountsTier;
  appOrigin: AccountsOrigin;
  trustedClientIpHeader: TrustedClientIpHeader;
  publicRegistration: boolean;
}>;
export type ReaderAdmissionSettings = Readonly<{
  rateKey: RateKeyBytes;
  dailyMailCap: DailyMailCap;
}>;
export type EnrollmentAvailability = "open" | "closed" | "unavailable";
export type ReaderSettingsResult = Readonly<{
  identity: ReaderIdentitySettings | undefined;
  database: DatabaseSettingsResult;
  delivery: DeliverySettingsResult;
  admission: ReaderAdmissionSettings | undefined;
  commandIngress: CommandIngress | undefined;
  registration: ReaderIngressSettings["registration"];
  enrollment: EnrollmentAvailability;
  issues: readonly SettingsIssue[];
}>;

type ReaderProjections = Readonly<{
  tier: AccountsTierResult;
  origin: AccountsOriginResult;
  keys: AccountsKeySettings;
  database: DatabaseSettingsResult;
  delivery: DeliverySettingsResult;
  ingress: ReaderIngressSettings;
}>;

const keysMatch = ({ authSecret, rateKey }: AccountsKeySettings): boolean =>
  authSecret.status === "ready" && rateKey.status === "ready" && authSecret.comparisonKey === rateKey.comparisonKey;

const rateKeyIssues = (keys: AccountsKeySettings): readonly SettingsIssue[] => {
  if (keys.rateKey.status === "invalid") {
    return [keys.rateKey.issue];
  }
  return keysMatch(keys) ? [{ field: "ACCOUNTS_RATE_KEY", code: "matches-auth-secret" }] : [];
};

const collectSettingsIssues = (
  { tier, keys, database, delivery, ingress }: ReaderProjections,
  identity: ReaderIdentitySettingsResult,
): readonly SettingsIssue[] => [
  ...(tier.status === "invalid" ? [tier.issue] : []),
  ...(identity.status === "invalid" ? identity.issues : []),
  ...rateKeyIssues(keys),
  ...(ingress.http.status === "invalid" ? ingress.http.issues : []),
  ...(ingress.admission.status === "invalid" ? [ingress.admission.issue] : []),
  ...(database.status === "invalid" ? database.issues : []),
  ...(delivery.status === "invalid" ? delivery.issues : []),
];

const configuredAdmission = (
  keys: AccountsKeySettings,
  admission: ReaderIngressSettings["admission"],
): ReaderAdmissionSettings | undefined => {
  if (admission.status !== "ready" || keys.rateKey.status !== "ready" || keysMatch(keys)) {
    return undefined;
  }
  return { rateKey: keys.rateKey.value, dailyMailCap: admission.dailyMailCap };
};

const configuredCommandIngress = (
  tier: AccountsTierResult,
  origin: AccountsOriginResult,
  http: ReaderIngressSettings["http"],
): CommandIngress | undefined =>
  tier.status === "ready" && origin.status === "ready" && http.status === "ready"
    ? { tier: tier.value, appOrigin: origin.value, trustedClientIpHeader: http.trustedClientIpHeader, publicRegistration: http.publicRegistration }
    : undefined;

const enrollmentAvailability = (registration: ReaderIngressSettings["registration"], canIssue: boolean): EnrollmentAvailability => {
  if (registration !== "requested") {
    return registration;
  }
  return canIssue ? "open" : "unavailable";
};

const assembleSettings = (projections: ReaderProjections): ReaderSettingsResult => {
  const { tier, origin, keys, database, delivery, ingress } = projections;
  const identityOptions = readReaderIdentitySettings(keys.authSecret, origin, tier);
  const identity = identityOptions.status === "ready" ? identityOptions.settings : undefined;
  const commandIngress = configuredCommandIngress(tier, origin, ingress.http);
  const admission = configuredAdmission(keys, ingress.admission);
  const canIssue = identity !== undefined && commandIngress !== undefined && admission !== undefined &&
    database.status === "valid" && delivery.status === "valid";
  return {
    identity,
    database,
    delivery,
    commandIngress,
    admission,
    registration: ingress.registration,
    enrollment: enrollmentAvailability(ingress.registration, canIssue),
    issues: collectSettingsIssues(projections, identityOptions),
  };
};

const readerEnvironment = z.strictObject({
  ACCOUNTS_TIER: z.string().optional(),
  ACCOUNTS_APP_ORIGIN: z.string().optional(),
  BETTER_AUTH_SECRET: z.string().optional(),
  ACCOUNTS_RATE_KEY: z.string().optional(),
  ACCOUNTS_DATABASE_URL: z.string().optional(),
  ACCOUNTS_DATABASE_CA: z.string().optional(),
  ACCOUNTS_SMTP_HOST: z.string().optional(),
  ACCOUNTS_SMTP_PORT: z.string().optional(),
  ACCOUNTS_SMTP_USER: z.string().optional(),
  ACCOUNTS_SMTP_SECRET: z.string().optional(),
  ACCOUNTS_SMTP_SENDER: z.string().optional(),
  ACCOUNTS_PUBLIC_REGISTRATION: z.string().optional(),
  ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: z.string().optional(),
  ACCOUNTS_DAILY_MAIL_CAP: z.string().optional(),
});
type ReaderEnvironment = Readonly<z.input<typeof readerEnvironment>>;

const decodeEnvironment = (raw: ReaderEnvironment): ReaderSettingsResult => {
  const tier = readAccountsTier({ ACCOUNTS_TIER: raw.ACCOUNTS_TIER });
  const deploymentTier = tier.status === "ready" ? tier.value : undefined;
  return assembleSettings({
    tier,
    origin: readAccountsOrigin(raw.ACCOUNTS_APP_ORIGIN, tier),
    keys: decodeAccountsKey({
      BETTER_AUTH_SECRET: raw.BETTER_AUTH_SECRET,
      ACCOUNTS_RATE_KEY: raw.ACCOUNTS_RATE_KEY,
    }),
    database: readDatabaseSettings({
      connectionString: raw.ACCOUNTS_DATABASE_URL,
      connectionStringField: "ACCOUNTS_DATABASE_URL",
      ca: raw.ACCOUNTS_DATABASE_CA,
    }, tier),
    delivery: readDeliverySettings({
      ACCOUNTS_SMTP_HOST: raw.ACCOUNTS_SMTP_HOST,
      ACCOUNTS_SMTP_PORT: raw.ACCOUNTS_SMTP_PORT,
      ACCOUNTS_SMTP_USER: raw.ACCOUNTS_SMTP_USER,
      ACCOUNTS_SMTP_SECRET: raw.ACCOUNTS_SMTP_SECRET,
      ACCOUNTS_SMTP_SENDER: raw.ACCOUNTS_SMTP_SENDER,
    }, tier),
    ingress: readReaderIngressSettings({
      ACCOUNTS_PUBLIC_REGISTRATION: raw.ACCOUNTS_PUBLIC_REGISTRATION,
      ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: raw.ACCOUNTS_TRUSTED_CLIENT_IP_HEADER,
      ACCOUNTS_DAILY_MAIL_CAP: raw.ACCOUNTS_DAILY_MAIL_CAP,
    }, deploymentTier),
  });
};

const readProductionSettings = once(() => decodeEnvironment(pick(process.env, readerEnvironment.keyof().options)));

export const readReaderSettings = (raw?: ReaderEnvironment): ReaderSettingsResult =>
  raw === undefined ? readProductionSettings() : decodeEnvironment(raw);
