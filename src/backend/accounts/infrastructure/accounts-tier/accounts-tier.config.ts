import { z } from "zod";

const accountsTierSchema = z.enum(["local", "staging", "production"]);
export type AccountsTier = z.output<typeof accountsTierSchema>;
export type AccountsTierResult =
  | Readonly<{ status: "ready"; value: AccountsTier }>
  | Readonly<{ status: "invalid"; issue: AccountsTierIssue }>;
export type AccountsTierIssue = Readonly<{
  field: "ACCOUNTS_TIER";
  code: "missing" | "blank" | "malformed";
}>;
type AccountsTierInput = Readonly<{ ACCOUNTS_TIER?: string | undefined }>;

export const readAccountsTier = (input: AccountsTierInput): AccountsTierResult => {
  const rawTier = input.ACCOUNTS_TIER;
  if (rawTier === undefined) {
    return { status: "invalid", issue: { field: "ACCOUNTS_TIER", code: "missing" } };
  }
  if (rawTier.length === 0) {
    return { status: "invalid", issue: { field: "ACCOUNTS_TIER", code: "blank" } };
  }

  const parsedTier = accountsTierSchema.safeParse(rawTier);
  if (!parsedTier.success) {
    return { status: "invalid", issue: { field: "ACCOUNTS_TIER", code: "malformed" } };
  }

  return { status: "ready", value: parsedTier.data };
};
