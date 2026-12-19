import "server-only";
import { randomBytes } from "node:crypto";
import { APIError, betterAuth, type Auth } from "better-auth";
import type { Kysely } from "kysely";
import type { MailboxProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type {
  MailboxLookup,
  MailboxState,
  PendingCreation,
  PendingMailbox,
  PendingRefresh,
} from "@/backend/accounts/application/pending-mailbox/pending-mailbox.port";
import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";
import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { ReaderIdentitySettings } from "@/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config";
import type { ProofDelivery } from "@/backend/accounts/infrastructure/code-delivery/code-delivery.adapter";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { buildIdentityOptions, type AccountsIdentityOptions } from "@/backend/accounts/infrastructure/identity-options/identity-options.config";
import { createPasswordProof } from "@/backend/accounts/infrastructure/password-proof/password-proof.adapter";
import { decodeReaderId } from "@/backend/accounts/infrastructure/reader-id/reader-id.schema";
import { createVerifiedSession, type VerifiedSession } from "@/backend/accounts/infrastructure/verified-session/verified-session.adapter";

type IdentityDatabase = Kysely<AccountsDatabaseSchema>;
type SignUp = Auth<AccountsIdentityOptions>["api"]["signUpEmail"];

const readMailboxState = async (database: IdentityDatabase, mailbox: MailboxAddress): Promise<MailboxState> => {
  try {
    const user = await database.withSchema("accounts")
      .selectFrom("user")
      .select("emailVerified")
      .where("email", "=", mailbox)
      .executeTakeFirst();
    if (user === undefined) {
      return "missing";
    }
    return user.emailVerified ? "verified" : "pending";
  } catch {
    return "unavailable";
  }
};

const refreshPendingEnrollment = async (database: IdentityDatabase, mailbox: MailboxAddress): Promise<PendingRefresh> => {
  try {
    const { numUpdatedRows } = await database.withSchema("accounts")
      .updateTable("user")
      .set((expression) => ({
        updatedAt: expression.fn<Date>("greatest", [
          expression.ref("updatedAt"),
          expression.fn<Date>("statement_timestamp", []),
        ]),
      }))
      .where("email", "=", mailbox)
      .where("emailVerified", "=", false)
      .executeTakeFirst();
    if (numUpdatedRows === 1n) {
      return "refreshed";
    }
    return numUpdatedRows === 0n ? "not-pending" : "unavailable";
  } catch {
    return "unavailable";
  }
};

const readCreatedPending = async (
  database: IdentityDatabase,
  mailbox: MailboxAddress,
  readerId: ReaderId,
): Promise<PendingCreation> => {
  const persisted = await database.withSchema("accounts")
    .selectFrom("user")
    .innerJoin("account", "account.userId", "user.id")
    .select("user.id")
    .where("user.email", "=", mailbox)
    .where("user.id", "=", readerId)
    .where("user.emailVerified", "=", false)
    .where("account.providerId", "=", "credential")
    .where("account.accountId", "=", readerId)
    .where("account.password", "is not", null)
    .executeTakeFirst();
  // Better Auth also returns a synthetic user for duplicate signup under the current policy.
  return persisted === undefined ? { status: "unavailable" } : { status: "completed", value: { readerId } };
};

const createPendingAccount = async (
  signUp: SignUp,
  database: IdentityDatabase,
  mailbox: MailboxAddress,
): Promise<PendingCreation> => {
  try {
    const response = await signUp({ body: {
      name: "Reader",
      email: mailbox,
      password: randomBytes(48).toString("base64url"),
      rememberMe: false,
    } });
    const readerId = decodeReaderId(response.user.id);
    return readerId.ok
      ? await readCreatedPending(database, mailbox, readerId.value)
      : { status: "unavailable" };
  } catch (error) {
    // This documented duplicate rejection occurs before the SDK creates a user or links a credential.
    return error instanceof APIError && error.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"
      ? { status: "rejected" }
      : { status: "unavailable" };
  }
};

export type MailboxProvider = MailboxProof & MailboxLookup & PendingMailbox & VerifiedSession;

export const createMailboxProvider = (
  settings: ReaderIdentitySettings,
  database: IdentityDatabase,
  deliver: ProofDelivery,
): MailboxProvider => {
  const auth = betterAuth(buildIdentityOptions(settings, database, deliver));
  return {
    mailboxState: (mailbox) => readMailboxState(database, mailbox),
    refreshPendingEnrollment: (mailbox) => refreshPendingEnrollment(database, mailbox),
    createPending: (mailbox) => createPendingAccount(auth.api.signUpEmail, database, mailbox),
    ...createPasswordProof(auth, database),
    ...createVerifiedSession(auth, settings.useSecureCookies),
  };
};
