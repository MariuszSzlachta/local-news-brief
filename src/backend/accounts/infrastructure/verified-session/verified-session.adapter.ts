import "server-only";
import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";
import type { OpenReaderSession, ReadCurrentReader, RevokeReaderSession } from "@/backend/accounts/application/reader-session/reader-session.port";
import { decodeReaderId } from "@/backend/accounts/infrastructure/reader-id/reader-id.schema";
import type { AccountsIdentityOptions } from "@/backend/accounts/infrastructure/identity-options/identity-options.config";
import {
  decodeAccountsSessionCookie,
  type AccountsSessionCookieArtifact,
} from "@/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder";
import { APIError, type Auth } from "better-auth";
import { z } from "zod";

type IdentityAuth = Auth<AccountsIdentityOptions>;
export type BrowserSessionContext = readonly (readonly ["cookie", string])[];
type IssueArtifact = AccountsSessionCookieArtifact<"issue">;
type ClearArtifact = AccountsSessionCookieArtifact<"clear">;

const uuid = z.guid();
const sessionLookup = { disableCookieCache: true, disableRefresh: true } as const;

const toHeaders = (context: BrowserSessionContext): Headers =>
  new Headers({ cookie: context.map(([, value]) => value).join("; ") });

const isDefiniteSignInRejection = (error: APIError): boolean => (
  (error.status === "UNAUTHORIZED" && error.body?.code === "INVALID_EMAIL_OR_PASSWORD") ||
  (error.status === "FORBIDDEN" && error.body?.code === "EMAIL_NOT_VERIFIED") ||
  (error.status === "BAD_REQUEST" && error.body?.code === "INVALID_EMAIL")
);

const belongsToOpenEffect = async (
  auth: IdentityAuth,
  cookie: IssueArtifact,
  expected: Readonly<{ token: string; readerId: ReaderId; email: MailboxAddress }>,
): Promise<boolean> => {
  // Use the same signed-cookie reader and database check as a successor request.
  try {
    const pair = cookie.line.slice(0, cookie.line.indexOf(";"));
    const live = await auth.api.getSession({ headers: new Headers({ cookie: pair }), query: sessionLookup });
    return live?.user.emailVerified === true && live.user.id === expected.readerId &&
      live.user.email === expected.email && live.session.token === expected.token;
  } catch {
    return false;
  }
};

const openSession = (auth: IdentityAuth, useSecureCookies: boolean): OpenReaderSession<IssueArtifact> =>
  async ({ mailbox, password }) => {
    try {
      const { headers, response } = await auth.api.signInEmail({
        body: { email: mailbox, password, rememberMe: true },
        returnHeaders: true,
      });
      const artifact = decodeAccountsSessionCookie("issue", useSecureCookies, headers.getSetCookie());
      const reader = decodeReaderId(response.user.id);
      if (!response.user.emailVerified || !reader.ok || artifact === undefined ||
          !await belongsToOpenEffect(auth, artifact, { token: response.token, readerId: reader.value, email: mailbox })) {
        return { status: "confirmed-without-receipt" };
      }
      return { status: "confirmed", receipt: { operation: "open", artifact } };
    } catch (error) {
      return {
        status: error instanceof APIError && isDefiniteSignInRejection(error) ? "rejected-without-effect" : "uncertain",
      };
    }
  };

const bindRevocation = (
  auth: IdentityAuth,
  useSecureCookies: boolean,
  context: BrowserSessionContext,
): RevokeReaderSession<ClearArtifact> => async () => {
  try {
    const incoming = toHeaders(context);
    const { headers, response } = await auth.api.signOut({ headers: incoming, returnHeaders: true });
    if (!response.success || await auth.api.getSession({ headers: incoming, query: sessionLookup })) {
      return { status: "uncertain" };
    }
    const artifact = decodeAccountsSessionCookie("clear", useSecureCookies, headers.getSetCookie());
    return artifact === undefined
      ? { status: "confirmed-without-receipt" }
      : { status: "confirmed", receipt: { operation: "revoke", artifact } };
  } catch {
    return { status: "uncertain" };
  }
};

const bindReader = (auth: IdentityAuth, context: BrowserSessionContext): ReadCurrentReader => async () => {
  try {
    const live = await auth.api.getSession({ headers: toHeaders(context), query: sessionLookup });
    if (!live) {
      return { status: "anonymous" };
    }
    const reader = decodeReaderId(live.user.id);
    const verified = live.user.emailVerified && reader.ok && uuid.safeParse(live.session.id).success &&
      live.session.userId === reader.value;
    return verified ? { status: "authenticated", readerId: reader.value } : { status: "anonymous" };
  } catch {
    return { status: "unavailable" };
  }
};

export type VerifiedSession = Readonly<{
  bindCurrentReader: (context: BrowserSessionContext) => ReadCurrentReader;
  openSession: OpenReaderSession<IssueArtifact>;
  bindSessionRevocation: (context: BrowserSessionContext) => RevokeReaderSession<ClearArtifact>;
}>;

export const createVerifiedSession = (auth: IdentityAuth, useSecureCookies: boolean): VerifiedSession => ({
  openSession: openSession(auth, useSecureCookies),
  bindSessionRevocation: (context) => bindRevocation(auth, useSecureCookies, context),
  bindCurrentReader: (context) => bindReader(auth, context),
});
