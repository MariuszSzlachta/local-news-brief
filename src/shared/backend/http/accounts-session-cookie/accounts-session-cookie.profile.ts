import { accountsSessionLifetimeSeconds } from "@/shared/core/http/accounts-session-cookie/accounts-session-cookie.config";

const cookiePrefix = "brief";
const localName = `${cookiePrefix}.session_token` as const;
const secureName = `__Secure-${localName}` as const;

/** Wire policy shared by the SDK and the action-specific SDK cookie decoder. */
export const accountsSessionCookie = {
  cookiePrefix,
  localName,
  secureName,
  path: "/",
  sameSite: "lax",
  httpOnly: true,
  issueMaxAgeSeconds: accountsSessionLifetimeSeconds,
  clearMaxAgeSeconds: 0,
} as const;
