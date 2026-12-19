import { createHash, createHmac, randomUUID } from "node:crypto";
import type { Kysely } from "kysely";
import type { CanonicalMailboxKey } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type {
  MailboxOperationId,
  MailboxReservation,
  ReservationResult,
  ReservationWork,
  ReservationWorkResult,
} from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import { runAccountsTransaction } from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

type ReservationDatabase = Kysely<AccountsDatabaseSchema>;
type ClaimResult = "claimed" | "busy" | "unavailable";

export const createPostgresMailboxReservation = (
  database: ReservationDatabase,
  rateKey: Uint8Array,
): MailboxReservation => ({
  runExclusive: async <T>(
    canonicalMailbox: CanonicalMailboxKey,
    work: ReservationWork<T>,
  ): Promise<ReservationResult<T>> => runExclusive(database, rateKey, canonicalMailbox, work),
});

const legacyMailboxDigest = (mailbox: CanonicalMailboxKey): Buffer => {
  return createHash("sha256").update(mailbox).digest();
};

const mailboxDigest = (key: Uint8Array, mailbox: CanonicalMailboxKey): Buffer => {
  return createHmac("sha256", key).update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();
};

const reconciliationWarningCode = "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED";

type ReservationIssue = "claim: uncertain" | "work: uncertain" | "release: unconfirmed";

const reportReconciliationNeeded = (
  operationId: MailboxOperationId,
  issue: ReservationIssue,
): void => {
  process.emitWarning(`Accounts reservation ${operationId} requires reconciliation (${issue})`, {
    code: reconciliationWarningCode,
  });
};

const claimReservation = async (
  database: ReservationDatabase,
  legacyKey: Buffer,
  mailboxKey: Buffer,
  operationId: MailboxOperationId,
): Promise<ClaimResult> => {
  const outcome = await runAccountsTransaction<"claimed" | "busy">(database, async (transaction) => {
    const legacy = await transaction.withSchema("accounts")
      .selectFrom("mailbox_operation")
      .select("operation_id")
      .where("mailbox_key", "=", legacyKey)
      .executeTakeFirst();
    if (legacy !== undefined) {
      process.emitWarning(`Accounts legacy reservation ${legacy.operation_id} requires reconciliation`, { code: reconciliationWarningCode });
      return { finish: "rollback", value: "busy" };
    }
    const claim = await transaction.withSchema("accounts")
      .insertInto("mailbox_operation")
      .values({ mailbox_key: mailboxKey, operation_id: operationId })
      .onConflict((conflict) => conflict.column("mailbox_key").doNothing())
      .returning("operation_id")
      .executeTakeFirst();
    return claim === undefined
      ? { finish: "rollback", value: "busy" }
      : { finish: "commit", value: "claimed" };
  });
  if (outcome.status === "completed") {
    return outcome.value;
  }
  if (outcome.stage === "commit" || outcome.disposition === "uncertain") {
    reportReconciliationNeeded(operationId, "claim: uncertain");
  }
  return "unavailable";
};

const releaseReservation = async (
  database: ReservationDatabase,
  mailboxKey: Buffer,
  operationId: MailboxOperationId,
): Promise<boolean> => {
  const outcome = await runAccountsTransaction(database, async (transaction) => {
    const deletion = await transaction.withSchema("accounts")
      .deleteFrom("mailbox_operation")
      .where("mailbox_key", "=", mailboxKey)
      .where("operation_id", "=", operationId)
      .executeTakeFirst();
    return deletion.numDeletedRows === 1n
      ? { finish: "commit", value: true }
      : { finish: "rollback", value: false };
  });
  return outcome.status === "completed" && outcome.value;
};

const runWork = async <T>(
  work: ReservationWork<T>,
  operationId: MailboxOperationId,
): Promise<ReservationWorkResult<T> | undefined> => {
  try {
    return await work(operationId);
  } catch {
    return undefined;
  }
};

const runExclusive = async <T>(
  database: ReservationDatabase,
  rateKey: Uint8Array,
  canonicalMailbox: CanonicalMailboxKey,
  work: ReservationWork<T>,
): Promise<ReservationResult<T>> => {
  if (!canonicalMailbox || canonicalMailbox !== canonicalMailbox.trim().toLowerCase()) {
    return { status: "unavailable" };
  }
  const legacyKey = legacyMailboxDigest(canonicalMailbox);
  const mailboxKey = mailboxDigest(rateKey, canonicalMailbox);
  const operationId = randomUUID();
  const claim = await claimReservation(database, legacyKey, mailboxKey, operationId);
  if (claim === "busy") {
    return { status: "busy" };
  }
  if (claim !== "claimed") {
    return { status: "unavailable" };
  }
  const outcome = await runWork(work, operationId);
  if (outcome === undefined || outcome.status === "uncertain") {
    reportReconciliationNeeded(operationId, "work: uncertain");
    return { status: "unavailable" };
  }
  const released = await releaseReservation(database, mailboxKey, operationId);
  if (!released) {
    reportReconciliationNeeded(operationId, "release: unconfirmed");
  }
  return released ? { status: "completed", value: outcome.value } : { status: "unavailable" };
};
