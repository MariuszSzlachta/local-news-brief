import { Buffer } from "node:buffer";
import { z } from "zod";

const canonicalKeyEncodingSchema = z.string().brand<"CanonicalAccountsKey">();
const canonicalKeySchema = z.base64url().length(43)
  .transform((value) => ({
    encoded: canonicalKeyEncodingSchema.parse(value),
    bytes: Buffer.from(value, "base64url"),
  }))
  .refine(({ encoded, bytes }) => bytes.byteLength === 32 && bytes.toString("base64url") === encoded);
const authSecretSchema = z.string().brand<"AuthSecret">();
const rateKeyBytesSchema = z.instanceof(Uint8Array).refine((bytes) => bytes.byteLength === 32)
  .brand<"RateKeyBytes">();

export type AuthSecret = z.output<typeof authSecretSchema>;
export type RateKeyBytes = z.output<typeof rateKeyBytesSchema>;
type CanonicalAccountsKey = z.output<typeof canonicalKeySchema>["encoded"];
export type AuthKeyIssue = Readonly<{ field: "BETTER_AUTH_SECRET"; code: "missing" | "blank" | "malformed" }>;
export type RateKeyIssue = Readonly<{ field: "ACCOUNTS_RATE_KEY"; code: "missing" | "blank" | "malformed" }>;
export type AuthKeyResult =
  | Readonly<{ status: "ready"; value: AuthSecret; comparisonKey: CanonicalAccountsKey }>
  | Readonly<{ status: "invalid"; issue: AuthKeyIssue }>;
export type RateKeyResult =
  | Readonly<{ status: "ready"; value: RateKeyBytes; comparisonKey: CanonicalAccountsKey }>
  | Readonly<{ status: "invalid"; issue: RateKeyIssue }>;
export type AccountsKeyInput = Readonly<{
  BETTER_AUTH_SECRET?: string | undefined;
  ACCOUNTS_RATE_KEY?: string | undefined;
}>;
export type AccountsKeySettings = Readonly<{
  authSecret: AuthKeyResult;
  rateKey: RateKeyResult;
}>;
type CanonicalDecodeResult =
  | Readonly<{ status: "ready"; encoded: CanonicalAccountsKey; bytes: Buffer }>
  | Readonly<{ status: "invalid"; code: "missing" | "blank" | "malformed" }>;

const decodeCanonicalKey = (value: string | undefined): CanonicalDecodeResult => {
  if (value === undefined) {
    return { status: "invalid", code: "missing" };
  }
  if (value.length === 0) {
    return { status: "invalid", code: "blank" };
  }

  const parsed = canonicalKeySchema.safeParse(value);
  if (!parsed.success) {
    return { status: "invalid", code: "malformed" };
  }
  return { status: "ready", encoded: parsed.data.encoded, bytes: parsed.data.bytes };
};

const decodeAuthSecret = (value: string | undefined): AuthKeyResult => {
  const decoded = decodeCanonicalKey(value);
  if (decoded.status === "invalid") {
    return { status: "invalid", issue: { field: "BETTER_AUTH_SECRET", code: decoded.code } };
  }
  return { status: "ready", value: authSecretSchema.parse(decoded.encoded), comparisonKey: decoded.encoded };
};

const decodeRateKey = (value: string | undefined): RateKeyResult => {
  const decoded = decodeCanonicalKey(value);
  if (decoded.status === "invalid") {
    return { status: "invalid", issue: { field: "ACCOUNTS_RATE_KEY", code: decoded.code } };
  }
  return { status: "ready", value: rateKeyBytesSchema.parse(decoded.bytes), comparisonKey: decoded.encoded };
};

export const decodeAccountsKey = (input: AccountsKeyInput): AccountsKeySettings => ({
  authSecret: decodeAuthSecret(input.BETTER_AUTH_SECRET),
  rateKey: decodeRateKey(input.ACCOUNTS_RATE_KEY),
});
