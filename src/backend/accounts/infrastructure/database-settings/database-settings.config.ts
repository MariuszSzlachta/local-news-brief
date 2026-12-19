import { X509Certificate } from "node:crypto";
import { z } from "zod";
import type { AccountsTierResult } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { readPostgresTarget, type PostgresTarget } from "@/backend/accounts/infrastructure/postgres-target/postgres-target.config";

type DatabaseUrlField = "ACCOUNTS_DATABASE_URL" | "ACCOUNTS_MAINTENANCE_DATABASE_URL";

type DatabaseSettingsInput = Readonly<{
  connectionString?: string | undefined;
  connectionStringField: DatabaseUrlField;
  ca?: string | undefined;
}>;

export type DatabaseSettingsIssue =
  | Readonly<{ field: DatabaseUrlField; code: "missing" | "blank" | "malformed" | "loopback-required" }>
  | Readonly<{ field: "ACCOUNTS_DATABASE_CA"; code: "missing" | "blank" | "ca-invalid" }>;

const CERTIFICATE_START = "-----BEGIN CERTIFICATE-----";
const CERTIFICATE_END = "-----END CERTIFICATE-----";

const isCertificate = (fragment: string, index: number): boolean => {
  if (index > 0 && !fragment.startsWith("\n")) {
    return false;
  }
  const lines = fragment.split("\n");
  const firstLine = lines.findIndex((line) => line.trim().length > 0);
  if (lines[firstLine] !== CERTIFICATE_START || lines.at(-1) !== "") {
    return false;
  }
  try {
    const pem = lines.slice(firstLine).join("\n") + CERTIFICATE_END;
    const certificate = new X509Certificate(pem);
    const body = [" ", "\t"].reduce(
      (encoded, whitespace) => encoded.replaceAll(whitespace, ""),
      lines.slice(firstLine + 1, -1).join(""),
    );
    return certificate.raw.toString("base64") === body;
  } catch {
    return false;
  }
};

const isCertificateBundle = (pem: string): boolean => {
  const fragments = pem.replaceAll("\r\n", "\n").split(CERTIFICATE_END);
  return fragments.length > 1 && fragments.at(-1) === "" && fragments.slice(0, -1).every(isCertificate);
};

const verifiedCaSchema = z.string().refine(isCertificateBundle).brand<"PostgresCaPem">();
type VerifiedCa = z.output<typeof verifiedCaSchema>;
type DatabaseTls = false | Readonly<{ rejectUnauthorized: true; ca: VerifiedCa }>;
const databaseSettingsSchema = z.strictObject({
  target: z.custom<PostgresTarget>(),
  ssl: z.custom<DatabaseTls>(),
}).brand<"ValidatedDatabaseSettings">();
export type DatabaseSettings = z.output<typeof databaseSettingsSchema>;

type InvalidDatabaseSettings = Readonly<{ status: "invalid"; issues: readonly DatabaseSettingsIssue[] }>;
export type DatabaseSettingsResult =
  | Readonly<{ status: "valid"; settings: DatabaseSettings }>
  | Readonly<{ status: "unavailable" }>
  | InvalidDatabaseSettings;
type TargetResult = Readonly<{ status: "valid"; target: PostgresTarget }> | InvalidDatabaseSettings;
type CaResult =
  | Readonly<{ status: "valid"; ca: VerifiedCa }>
  | Readonly<{ status: "missing" | "blank" | "malformed" }>;

const invalid = (issue: DatabaseSettingsIssue): InvalidDatabaseSettings => ({ status: "invalid", issues: [issue] });

const readTarget = ({ connectionString, connectionStringField: field }: DatabaseSettingsInput): TargetResult => {
  const value = connectionString?.trim();
  if (value === undefined) {
    return invalid({ field, code: "missing" });
  }
  if (value.length === 0) {
    return invalid({ field, code: "blank" });
  }
  const target = readPostgresTarget(value);
  return target === undefined ? invalid({ field, code: "malformed" }) : { status: "valid", target };
};

const readCa = (raw: string | undefined): CaResult => {
  const value = raw?.trim();
  if (value === undefined) {
    return { status: "missing" };
  }
  if (value.length === 0) {
    return { status: "blank" };
  }
  const ca = verifiedCaSchema.safeParse(value);
  return ca.success ? { status: "valid", ca: ca.data } : { status: "malformed" };
};

const available = (target: PostgresTarget, ssl: DatabaseTls): DatabaseSettingsResult => ({
  status: "valid",
  settings: databaseSettingsSchema.parse({ target, ssl }),
});

const withCaIssue = (target: TargetResult, code: "missing" | "blank" | "ca-invalid"): DatabaseSettingsResult => ({
  status: "invalid",
  issues: [
    ...(target.status === "invalid" ? target.issues : []),
    { field: "ACCOUNTS_DATABASE_CA", code },
  ],
});

const remoteDatabase = (target: TargetResult, ca: CaResult): DatabaseSettingsResult => {
  if (ca.status !== "valid") {
    return withCaIssue(target, ca.status === "malformed" ? "ca-invalid" : ca.status);
  }
  return target.status === "valid" ? available(target.target, { rejectUnauthorized: true, ca: ca.ca }) : target;
};

const databaseWithoutTier = (target: TargetResult, ca: CaResult): DatabaseSettingsResult => {
  if (ca.status === "malformed") {
    return withCaIssue(target, "ca-invalid");
  }
  return target.status === "invalid" ? target : { status: "unavailable" };
};

export const readDatabaseSettings = (
  input: DatabaseSettingsInput,
  tier: AccountsTierResult,
): DatabaseSettingsResult => {
  const target = readTarget(input);
  if (tier.status !== "ready") {
    return databaseWithoutTier(target, readCa(input.ca));
  }
  if (tier.value !== "local") {
    return remoteDatabase(target, readCa(input.ca));
  }
  if (target.status === "invalid") {
    return target;
  }
  const hostname = target.target.hostname.toLowerCase();
  const loopback = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  return loopback ? available(target.target, false) : invalid({ field: input.connectionStringField, code: "loopback-required" });
};
