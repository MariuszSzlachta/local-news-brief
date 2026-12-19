import "server-only";
import { APIError, type Auth } from "better-auth";
import type { Kysely } from "kysely";
import type {
  ConfirmationCompletion,
  MailboxProof,
  ProofCompletion,
  ConfirmationProofInput,
  RecoveryProofInput,
  ProofIssuance,
} from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { AccountsIdentityOptions } from "@/backend/accounts/infrastructure/identity-options/identity-options.config";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

type IdentityAuth = Auth<AccountsIdentityOptions>;
type IdentityDatabase = Kysely<AccountsDatabaseSchema>;

const invalidProofBeforeCredentialWrite = (error: APIError): boolean => {
  const operationCode = error.body?.code;
  return (error.status === "BAD_REQUEST" && (operationCode === "INVALID_OTP" || operationCode === "OTP_EXPIRED")) ||
    (error.status === "FORBIDDEN" && operationCode === "TOO_MANY_ATTEMPTS");
};

const requestProof = async (auth: IdentityAuth, mailbox: MailboxAddress): Promise<ProofIssuance> => {
  try {
    await auth.api.requestPasswordResetEmailOTP({ body: { email: mailbox } });
    return "accepted";
  } catch {
    return "unavailable";
  }
};

type CredentialUpdateInput = Omit<ConfirmationProofInput | RecoveryProofInput, "operation">;

const changePassword = async (auth: IdentityAuth, input: CredentialUpdateInput): Promise<ProofCompletion> => {
  try {
    const response = await auth.api.resetPasswordEmailOTP({
      body: { email: input.mailbox, otp: input.code, password: input.newPassword },
    });
    return response.success ? { status: "accepted" } : { status: "unavailable" };
  } catch (error) {
    return error instanceof APIError && invalidProofBeforeCredentialWrite(error)
      ? { status: "invalid-proof" }
      : { status: "unavailable" };
  }
};

const readActivationMarker = async (database: IdentityDatabase, mailbox: MailboxAddress): Promise<ConfirmationCompletion> => {
  try {
    const user = await database.withSchema("accounts")
      .selectFrom("user")
      .select("emailVerified")
      .where("email", "=", mailbox)
      .executeTakeFirst();
    if (user?.emailVerified === true) {
      return { status: "accepted" };
    }
    return user === undefined
      ? { status: "unavailable" }
      : { status: "credential-updated-unverified" };
  } catch {
    return { status: "unavailable" };
  }
};

export const createPasswordProof = (auth: IdentityAuth, database: IdentityDatabase): MailboxProof => ({
  requestConfirmation: (mailbox) => requestProof(auth, mailbox),
  requestRecovery: (mailbox) => requestProof(auth, mailbox),
  completeConfirmation: async (input) => {
    const { operation: _operation, ...credentialInput } = input;
    const credential = await changePassword(auth, credentialInput);
    return credential.status === "accepted" ? await readActivationMarker(database, input.mailbox) : credential;
  },
  completeRecovery: ({ operation: _operation, ...input }) => changePassword(auth, input),
});
