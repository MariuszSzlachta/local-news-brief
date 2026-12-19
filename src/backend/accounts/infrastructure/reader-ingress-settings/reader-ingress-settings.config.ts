import { z } from "zod";
import type { AccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { trustedClientIpHeaderPattern } from "@/backend/accounts/infrastructure/reader-ingress-settings/trusted-client-header.pattern";

const registrationFlag = z.enum(["true", "false"]).optional().transform((value) => value === "true");
const trustedHeader = z.string().regex(trustedClientIpHeaderPattern).brand<"TrustedClientIpHeader">();
const dailyMailCap = z.number().int().min(1).max(100_000).brand<"DailyMailCap">();

export type TrustedClientIpHeader = z.output<typeof trustedHeader>;
export type DailyMailCap = z.output<typeof dailyMailCap>;
export type IngressIssue =
  | Readonly<{ field: "ACCOUNTS_PUBLIC_REGISTRATION"; code: "blank" | "malformed" }>
  | Readonly<{ field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER"; code: "missing" | "blank" | "malformed" }>
  | Readonly<{ field: "ACCOUNTS_DAILY_MAIL_CAP"; code: "missing" | "blank" | "malformed" | "out-of-range" }>;

type Registration = "requested" | "closed" | "unavailable";
type HttpIngress =
  | Readonly<{ status: "ready"; trustedClientIpHeader: TrustedClientIpHeader; publicRegistration: boolean }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "invalid"; issues: readonly IngressIssue[] }>;
type Admission =
  | Readonly<{ status: "ready"; dailyMailCap: DailyMailCap }>
  | Readonly<{ status: "invalid"; issue: IngressIssue }>;
export type ReaderIngressSettings = Readonly<{
  registration: Registration;
  http: HttpIngress;
  admission: Admission;
}>;

type ReaderIngressInput = Readonly<{
  ACCOUNTS_PUBLIC_REGISTRATION?: string | undefined;
  ACCOUNTS_TRUSTED_CLIENT_IP_HEADER?: string | undefined;
  ACCOUNTS_DAILY_MAIL_CAP?: string | undefined;
}>;

const readRegistration = (requested: boolean | undefined, tier: AccountsTier | undefined): Registration => {
  if (requested === undefined || tier === undefined) {
    return "unavailable";
  }
  return requested && tier === "local" ? "requested" : "closed";
};

type HeaderRead =
  | Readonly<{ status: "ready"; value: TrustedClientIpHeader }>
  | Readonly<{ status: "invalid"; issue: IngressIssue }>;

const invalidHeader = (code: Extract<IngressIssue, { field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER" }>["code"]): HeaderRead =>
  ({ status: "invalid", issue: { field: "ACCOUNTS_TRUSTED_CLIENT_IP_HEADER", code } });

const readHeader = (rawHeader: string | undefined): HeaderRead => {
  if (rawHeader === undefined || rawHeader === "") {
    return invalidHeader(rawHeader === undefined ? "missing" : "blank");
  }
  const header = trustedHeader.safeParse(rawHeader);
  return header.success ? { status: "ready", value: header.data } : invalidHeader("malformed");
};

const readHttpIngress = (
  registration: Registration,
  registrationIssue: IngressIssue | undefined,
  header: HeaderRead,
): HttpIngress => {
  if (header.status === "invalid" || registrationIssue !== undefined) {
    const issues = [registrationIssue, header.status === "invalid" ? header.issue : undefined]
      .filter((issue) => issue !== undefined);
    return { status: "invalid", issues };
  }
  if (registration === "unavailable") {
    return { status: "unavailable" };
  }
  return { status: "ready", trustedClientIpHeader: header.value, publicRegistration: registration === "requested" };
};

const capIssue = (code: Extract<IngressIssue, { field: "ACCOUNTS_DAILY_MAIL_CAP" }>["code"]): Admission =>
  ({ status: "invalid", issue: { field: "ACCOUNTS_DAILY_MAIL_CAP", code } });

const readAdmission = (rawCap: string | undefined): Admission => {
  if (rawCap === undefined || rawCap === "") {
    return capIssue(rawCap === undefined ? "missing" : "blank");
  }
  if (!z.regexes.integer.test(rawCap)) {
    return capIssue("malformed");
  }
  const cap = dailyMailCap.safeParse(Number(rawCap));
  return cap.success ? { status: "ready", dailyMailCap: cap.data } : capIssue("out-of-range");
};

export const readReaderIngressSettings = (input: ReaderIngressInput, tier: AccountsTier | undefined): ReaderIngressSettings => {
  const rawFlag = input.ACCOUNTS_PUBLIC_REGISTRATION;
  const requested = registrationFlag.safeParse(rawFlag);
  const registration = readRegistration(requested.data, tier);
  const registrationIssue: IngressIssue | undefined = requested.success ? undefined
    : { field: "ACCOUNTS_PUBLIC_REGISTRATION", code: rawFlag === "" ? "blank" : "malformed" };
  return {
    registration,
    http: readHttpIngress(registration, registrationIssue, readHeader(input.ACCOUNTS_TRUSTED_CLIENT_IP_HEADER)),
    admission: readAdmission(input.ACCOUNTS_DAILY_MAIL_CAP),
  };
};
