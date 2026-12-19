import type { AccountsResponseFields } from "@/backend/accounts/presentation/accounts-response-headers/accounts-response-fields.contract";
import { accountsResponseSecurity } from "@/backend/accounts/presentation/accounts-response-security/accounts-response-security.config";

type ResponseHeaders = AccountsResponseFields & Readonly<{
  "cache-control": typeof accountsResponseSecurity.headers.cacheControl;
  "referrer-policy": typeof accountsResponseSecurity.headers.referrerPolicy;
}>;

export const buildAccountsResponseHeaders = (specific?: AccountsResponseFields): ResponseHeaders => ({
  ...specific,
  "cache-control": accountsResponseSecurity.headers.cacheControl,
  "referrer-policy": accountsResponseSecurity.headers.referrerPolicy,
});
