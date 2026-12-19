import "server-only";
import type { Kysely, Selectable } from "kysely";
import type { CanonicalMailboxKey } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { MailboxReservation, ReservationWorkResult } from "@/backend/accounts/application/mailbox-reservation/mailbox-reservation.port";
import {
  runAccountsTransaction,
  transactionFailureCause,
  type AccountsTransaction,
} from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import {
  ReaderRetentionFailure,
  type RetentionCounts,
  type RetentionFailure,
  type RetentionFamily,
} from "@/backend/accounts/infrastructure/reader-retention/reader-retention-failure.contract";

import {
  checkpointPendingRetentionPage,
  pendingCutoff,
  readPendingRetentionPage,
} from "@/backend/accounts/infrastructure/reader-retention/pending-retention-page.repository";

type RetentionDatabase = Kysely<AccountsDatabaseSchema>;
type RetentionTransaction = AccountsTransaction;
class PendingRetentionFailure extends Error {
  declare readonly cause: Readonly<{ confirmed: number; failure: ErrorOptions["cause"] }>;

  constructor(confirmed: number, options: ErrorOptions) {
    super("Accounts pending retention category failed.", {
      cause: { confirmed, failure: options.cause },
    });
  }

  get confirmed(): number {
    return this.cause.confirmed;
  }
}
type PendingCandidate = Readonly<Pick<Selectable<AccountsDatabaseSchema["user"]>, "id" | "email">>;
type PendingDeleteConfirmation = Extract<PendingDeleteResult, { readonly status: "deleted" | "unchanged" }>;
type PendingDeleteResult =
  | Readonly<{ status: "deleted" }>
  | Readonly<{ status: "unchanged" }>
  | Readonly<{ status: "failed"; cause: Error }>
  | Readonly<{ status: "uncertain" }>;

export const createReaderRetention = (
  database: RetentionDatabase,
  reservation: MailboxReservation,
): Readonly<{ prune(): Promise<RetentionCounts> }> => ({
  prune: () => prune(database, reservation),
});

// Stored legacy addresses need only be the original canonical lookup key.
const isStoredMailboxKey = (email: string): email is CanonicalMailboxKey =>
  email.length > 0 && email === email.trim().toLowerCase();

/** Each retention statement selects at most 250 rows. */
const batchLimit = 250;

const deletePending = async (
  database: RetentionDatabase,
  candidate: PendingCandidate,
): Promise<PendingDeleteResult> => {
  const outcome = await runAccountsTransaction<PendingDeleteConfirmation>(database, async (transaction) => {
    const deleted = await transaction.withSchema("accounts").deleteFrom("user")
      .where("id", "=", candidate.id)
      .where("email", "=", candidate.email)
      .where("emailVerified", "=", false)
      .where((eb) => eb("updatedAt", "<", pendingCutoff(eb)))
      .returning("id")
      .executeTakeFirst();
    return { finish: "commit", value: deleted ? { status: "deleted" } : { status: "unchanged" } };
  });
  if (outcome.status === "completed") {
    return outcome.value;
  }
  return outcome.disposition === "uncertain"
    ? { status: "uncertain" }
    : { status: "failed", cause: transactionFailureCause(outcome) };
};

const reservationResult = (deletion: PendingDeleteResult): ReservationWorkResult<PendingDeleteResult> =>
  deletion.status === "uncertain" ? { status: "uncertain" } : { status: "definite", value: deletion };

const pruneCandidate = async (
  database: RetentionDatabase,
  reservation: MailboxReservation,
  candidate: PendingCandidate,
): Promise<"deleted" | "unchanged"> => {
  if (!isStoredMailboxKey(candidate.email)) {
    throw new Error("Accounts retention could not confirm pending cleanup.");
  }
  const result = await reservation.runExclusive(candidate.email, async () =>
    reservationResult(await deletePending(database, candidate)));
  if (result.status === "busy") {
    return "unchanged";
  }
  if (result.status === "unavailable" || result.value.status === "uncertain") {
    throw new Error("Accounts retention could not confirm pending cleanup.");
  }
  if (result.value.status === "failed") {
    throw new Error("Accounts retention could not confirm pending cleanup.", { cause: result.value.cause });
  }
  return result.value.status;
};

const prunePending = async (database: RetentionDatabase, reservation: MailboxReservation): Promise<number> => {
  const page = await readPendingRetentionPage(database, batchLimit);
  if (page === undefined) {
    return 0;
  }
  const { candidates } = page;
  type Progress = Readonly<{ deleted: number; failure?: Error }>;
  const progress = await candidates.reduce<Promise<Progress>>(async (previousProgress, candidate) => {
    const previous = await previousProgress;
    if (previous.failure !== undefined) { return previous; }
    try {
      const result = await pruneCandidate(database, reservation, candidate);
      return { deleted: previous.deleted + Number(result === "deleted") };
    } catch (failure) {
      return { ...previous, failure: failure instanceof Error ? failure : new Error("Pending cleanup failed.") };
    }
  }, Promise.resolve({ deleted: 0 }));
  if (progress.failure !== undefined) {
    throw new PendingRetentionFailure(progress.deleted, { cause: progress.failure });
  }
  try {
    await checkpointPendingRetentionPage(database, page.version,
      candidates.length === batchLimit ? candidates.at(-1) : undefined);
    return progress.deleted;
  } catch (cause) {
    throw new PendingRetentionFailure(progress.deleted, { cause });
  }
};

const deleteExpiredVerifications = async (transaction: RetentionTransaction): Promise<number> => {
  const result = await transaction.withSchema("accounts")
    .with("expired", (query) => query.selectFrom("verification")
      .select("id")
      .where((eb) => eb("expiresAt", "<=", eb.fn<Date>("statement_timestamp", [])))
      .orderBy("expiresAt")
      .orderBy("id")
      .limit(batchLimit))
    .deleteFrom("verification")
    .using("expired")
    .whereRef("verification.id", "=", "expired.id")
    .where((eb) => eb("verification.expiresAt", "<=", eb.fn<Date>("statement_timestamp", [])))
    .executeTakeFirst();
  return Number(result.numDeletedRows);
};

const deleteExpiredSessions = async (transaction: RetentionTransaction): Promise<number> => {
  const result = await transaction.withSchema("accounts")
    .with("expired", (query) => query.selectFrom("session")
      .select("id")
      .where((eb) => eb("expiresAt", "<=", eb.fn<Date>("statement_timestamp", [])))
      .orderBy("expiresAt")
      .orderBy("id")
      .limit(batchLimit))
    .deleteFrom("session")
    .using("expired")
    .whereRef("session.id", "=", "expired.id")
    .where((eb) => eb("session.expiresAt", "<=", eb.fn<Date>("statement_timestamp", [])))
    .executeTakeFirst();
  return Number(result.numDeletedRows);
};

const deleteExpiredAdmissionBuckets = async (transaction: RetentionTransaction): Promise<number> => {
  const result = await transaction.withSchema("accounts")
    .with("expired", (query) => query.selectFrom("admission_bucket")
      .select(["scope", "pseudonymous_key", "bucket_start"])
      .where((eb) => eb("expires_at", "<=", eb.fn<Date>("statement_timestamp", [])))
      .orderBy("expires_at")
      .orderBy("scope")
      .orderBy("pseudonymous_key")
      .orderBy("bucket_start")
      .limit(batchLimit))
    .deleteFrom("admission_bucket as bucket")
    .using("expired")
    .whereRef("bucket.scope", "=", "expired.scope")
    .whereRef("bucket.pseudonymous_key", "=", "expired.pseudonymous_key")
    .whereRef("bucket.bucket_start", "=", "expired.bucket_start")
    .where((eb) => eb("bucket.expires_at", "<=", eb.fn<Date>("statement_timestamp", [])))
    .executeTakeFirst();
  return Number(result.numDeletedRows);
};

const runRetentionFamily = async (
  database: RetentionDatabase,
  family: Exclude<RetentionFamily, "pendingAccounts">,
): Promise<number> => {
  const outcome = await runAccountsTransaction(database, async (transaction) => {
    const count = await expiredRetentionByFamily[family](transaction);
    return { finish: "commit", value: count };
  });
  if (outcome.status === "failed") {
    throw new Error("Accounts retention category failed.", { cause: transactionFailureCause(outcome) });
  }
  return outcome.value;
};

const expiredRetentionByFamily = {
  verificationRecords: deleteExpiredVerifications,
  sessions: deleteExpiredSessions,
  admissionBuckets: deleteExpiredAdmissionBuckets,
} satisfies Record<Exclude<RetentionFamily, "pendingAccounts">, (transaction: RetentionTransaction) => Promise<number>>;

const emptyCounts = (): RetentionCounts => ({
  pendingAccounts: 0,
  verificationRecords: 0,
  sessions: 0,
  admissionBuckets: 0,
});
type PruneProgress = Readonly<{ confirmed: RetentionCounts; failures: readonly RetentionFailure[] }>;

const pruneFamily = async (
  database: RetentionDatabase,
  reservation: MailboxReservation,
  family: RetentionFamily,
): Promise<number> => family === "pendingAccounts"
  ? prunePending(database, reservation)
  : runRetentionFamily(database, family);

const recordFamilyOutcome = async (
  previous: PruneProgress,
  database: RetentionDatabase,
  reservation: MailboxReservation,
  family: RetentionFamily,
): Promise<PruneProgress> => {
  try {
    const count = await pruneFamily(database, reservation, family);
    return { ...previous, confirmed: { ...previous.confirmed, [family]: count } };
  } catch (error) {
    const pendingCount = family === "pendingAccounts" && error instanceof PendingRetentionFailure
      ? error.confirmed
      : previous.confirmed.pendingAccounts;
    return {
      confirmed: { ...previous.confirmed, pendingAccounts: pendingCount },
      failures: [...previous.failures, { family }],
    };
  }
};

const prune = async (database: RetentionDatabase, reservation: MailboxReservation): Promise<RetentionCounts> => {
  const families = ["pendingAccounts", "verificationRecords", "sessions", "admissionBuckets"] as const satisfies readonly RetentionFamily[];
  const result = await families.reduce<Promise<PruneProgress>>(
    async (progress, family) => recordFamilyOutcome(await progress, database, reservation, family),
    Promise.resolve({ confirmed: emptyCounts(), failures: [] }),
  );
  if (result.failures.length > 0) {
    throw new ReaderRetentionFailure(result.confirmed, result.failures);
  }
  return result.confirmed;
};
