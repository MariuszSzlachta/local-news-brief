import { z } from "zod";
import type { AccountsTierResult } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";

/** SMTP connection policy uses TCP ports 1 through 65,535 and the deployed TLS profiles on 465 and 587. */
const MIN_SMTP_PORT = 1;
const MAX_SMTP_PORT = 65_535;
const IMPLICIT_TLS_PORT = 465;
const STARTTLS_PORT = 587;

const hostSchema = z.union([z.hostname(), z.ipv6()]).brand<"SmtpHost">();
const portSchema = z.number().int().min(MIN_SMTP_PORT).max(MAX_SMTP_PORT).brand<"SmtpPort">();
const senderSchema = z.email().brand<"SmtpSender">();
const usernameSchema = z.string().min(1).brand<"SmtpUsername">();
const secretSchema = z.string().min(1).brand<"SmtpSecret">();

type SmtpHost = z.output<typeof hostSchema>;
type SmtpPort = z.output<typeof portSchema>;
type SmtpSender = z.output<typeof senderSchema>;
type SmtpAuth = Readonly<{ username: z.output<typeof usernameSchema>; secret: z.output<typeof secretSchema> }>;
type SmtpTlsMode = "implicit-tls" | "starttls-required" | "opportunistic";
export type DeliverySettings = Readonly<{
  host: SmtpHost;
  port: SmtpPort;
  sender: SmtpSender;
  tlsMode: SmtpTlsMode;
  auth?: SmtpAuth;
}>;

type DeliveryEnvironment = Readonly<{
  ACCOUNTS_SMTP_HOST?: string | undefined;
  ACCOUNTS_SMTP_PORT?: string | undefined;
  ACCOUNTS_SMTP_SENDER?: string | undefined;
  ACCOUNTS_SMTP_USER?: string | undefined;
  ACCOUNTS_SMTP_SECRET?: string | undefined;
}>;

type MissingSource = "missing" | "blank";
export type DeliverySettingsIssue =
  | Readonly<{ field: "ACCOUNTS_SMTP_HOST"; code: MissingSource | "malformed" | "loopback-required" }>
  | Readonly<{ field: "ACCOUNTS_SMTP_PORT"; code: MissingSource | "malformed" | "out-of-range" | "secure-port-required" }>
  | Readonly<{ field: "ACCOUNTS_SMTP_SENDER"; code: MissingSource | "malformed" }>
  | Readonly<{ field: "ACCOUNTS_SMTP_USER" | "ACCOUNTS_SMTP_SECRET"; code: "credentials-paired" }>;
export type DeliverySettingsResult =
  | Readonly<{ status: "valid"; settings: DeliverySettings }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "invalid"; issues: readonly DeliverySettingsIssue[] }>;
type Checked<Value> =
  | Readonly<{ status: "valid"; value: Value }>
  | Readonly<{ status: "invalid"; issue: DeliverySettingsIssue }>;
type SmtpTextInput =
  | Readonly<{ status: "valid"; value: string }>
  | Readonly<{ status: "invalid"; code: MissingSource }>;

const trimmed = (raw: string | undefined): SmtpTextInput => {
  const value = raw?.trim();
  if (value === undefined) {
    return { status: "invalid", code: "missing" };
  }
  return value.length === 0 ? { status: "invalid", code: "blank" } : { status: "valid", value };
};

const invalid = (issue: DeliverySettingsIssue): Checked<never> => ({ status: "invalid", issue });
const valid = <Value,>(value: Value): Checked<Value> => ({ status: "valid", value });

const readHost = (raw: string | undefined, tier: AccountsTierResult): Checked<SmtpHost> => {
  const field = "ACCOUNTS_SMTP_HOST";
  const input = trimmed(raw);
  if (input.status === "invalid") {
    return invalid({ field, code: input.code });
  }
  const host = hostSchema.safeParse(input.value);
  if (!host.success) {
    return invalid({ field, code: "malformed" });
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(host.data.toLowerCase());
  if (tier.status === "ready" && tier.value === "local" && !loopback) {
    return invalid({ field, code: "loopback-required" });
  }
  return valid(host.data);
};

const readPort = (raw: string | undefined, tier: AccountsTierResult): Checked<SmtpPort> => {
  const field = "ACCOUNTS_SMTP_PORT";
  const input = trimmed(raw);
  if (input.status === "invalid") {
    return invalid({ field, code: input.code });
  }
  if (!z.regexes.integer.test(input.value)) {
    return invalid({ field, code: "malformed" });
  }
  const port = portSchema.safeParse(Number(input.value));
  if (!port.success) {
    return invalid({ field, code: "out-of-range" });
  }
  if (tier.status === "ready" && tier.value !== "local" && port.data !== IMPLICIT_TLS_PORT && port.data !== STARTTLS_PORT) {
    return invalid({ field, code: "secure-port-required" });
  }
  return valid(port.data);
};

const readSender = (raw: string | undefined): Checked<SmtpSender> => {
  const field = "ACCOUNTS_SMTP_SENDER";
  const input = trimmed(raw);
  if (input.status === "invalid") {
    return invalid({ field, code: input.code });
  }
  const sender = senderSchema.safeParse(input.value);
  return sender.success ? valid(sender.data) : invalid({ field, code: "malformed" });
};

const readAuthentication = (username: string | undefined, secret: string | undefined): Checked<SmtpAuth | undefined> => {
  if (!username) {
    return secret ? invalid({ field: "ACCOUNTS_SMTP_USER", code: "credentials-paired" }) : valid(undefined);
  }
  return secret
    ? valid({ username: usernameSchema.parse(username), secret: secretSchema.parse(secret) })
    : invalid({ field: "ACCOUNTS_SMTP_SECRET", code: "credentials-paired" });
};

const tlsMode = (port: SmtpPort, local: boolean): SmtpTlsMode => {
  if (port === IMPLICIT_TLS_PORT) {
    return "implicit-tls";
  }
  return !local && port === STARTTLS_PORT ? "starttls-required" : "opportunistic";
};

export const readDeliverySettings = (environment: DeliveryEnvironment, tier: AccountsTierResult): DeliverySettingsResult => {
  const host = readHost(environment.ACCOUNTS_SMTP_HOST, tier);
  const port = readPort(environment.ACCOUNTS_SMTP_PORT, tier);
  const sender = readSender(environment.ACCOUNTS_SMTP_SENDER);
  const auth = readAuthentication(environment.ACCOUNTS_SMTP_USER, environment.ACCOUNTS_SMTP_SECRET);
  if (host.status === "invalid" || port.status === "invalid" || sender.status === "invalid" || auth.status === "invalid") {
    return {
      status: "invalid",
      issues: [host, port, sender, auth].flatMap((setting) => setting.status === "invalid" ? [setting.issue] : []),
    };
  }
  if (tier.status !== "ready") {
    return { status: "unavailable" };
  }
  return {
    status: "valid",
    settings: {
      host: host.value,
      port: port.value,
      sender: sender.value,
      tlsMode: tlsMode(port.value, tier.value === "local"),
      ...(auth.value === undefined ? {} : { auth: auth.value }),
    },
  };
};
