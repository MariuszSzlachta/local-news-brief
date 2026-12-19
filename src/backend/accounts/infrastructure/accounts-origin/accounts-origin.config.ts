import { z } from "zod";
import type { AccountsTierResult } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";

const accountsOriginSchema = z.templateLiteral([
  z.enum(["http://", "https://"]),
  z.string(),
]).brand<"AccountsOrigin">();
export type AccountsOrigin = z.output<typeof accountsOriginSchema>;
export type AccountsOriginIssue = Readonly<{
  field: "ACCOUNTS_APP_ORIGIN";
  code: "missing" | "blank" | "malformed" | "not-canonical" | "http-requires-local";
}>;
export type AccountsOriginResult =
  | Readonly<{ status: "ready"; value: AccountsOrigin }>
  | Readonly<{ status: "invalid"; issue: AccountsOriginIssue }>
  | Readonly<{ status: "unavailable" }>;

const isLoopbackHostname = (hostname: string): boolean =>
  hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";

const parseUrl = (value: string): URL | undefined => {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
};

const isAllowedProtocol = (url: URL): boolean => url.protocol === "https:" || url.protocol === "http:";

const readHttpOriginPolicy = (url: URL, tier: AccountsTierResult): "ready" | "unavailable" | "invalid" => {
  if (tier.status !== "ready") {
    return "unavailable";
  }
  return tier.value === "local" && isLoopbackHostname(url.hostname) ? "ready" : "invalid";
};

const invalidOrigin = (code: AccountsOriginIssue["code"]): AccountsOriginResult => ({
  status: "invalid",
  issue: { field: "ACCOUNTS_APP_ORIGIN", code },
});

const readOriginValue = (value: string, tier: AccountsTierResult): AccountsOriginResult => {
  const url = parseUrl(value);
  if (url === undefined) {
    return invalidOrigin("malformed");
  }
  if (url.origin !== value || !isAllowedProtocol(url)) {
    return invalidOrigin("not-canonical");
  }
  const policy = url.protocol === "http:" ? readHttpOriginPolicy(url, tier) : "ready";
  if (policy === "unavailable") {
    return { status: "unavailable" };
  }
  if (policy === "invalid") {
    return invalidOrigin("http-requires-local");
  }
  return { status: "ready", value: accountsOriginSchema.parse(value) };
};

export const readAccountsOrigin = (value: string | undefined, tier: AccountsTierResult): AccountsOriginResult => {
  if (value === undefined) {
    return invalidOrigin("missing");
  }
  if (value.length === 0) {
    return invalidOrigin("blank");
  }
  return readOriginValue(value, tier);
};
