import { isAbortedTransactionError, type ControlledTransaction, type Kysely } from "kysely";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

export type AccountsTransaction = ControlledTransaction<AccountsDatabaseSchema>;
type AccountsDatabase = Kysely<AccountsDatabaseSchema>;
type TransactionDecision<Value> = Readonly<{ finish: "commit" | "rollback"; value: Value }>;
type Rollback =
  | Readonly<{ status: "confirmed" }>
  | Readonly<{ status: "unconfirmed"; cause: Error }>;

export type AccountsTransactionFailure =
  | Readonly<{ status: "failed"; stage: "begin"; cause: Error; disposition: "no-work" }>
  | Readonly<{ status: "failed"; stage: "work"; cause: Error; rollback: Rollback; disposition: "rolled-back" | "uncertain" }>
  | Readonly<{ status: "failed"; stage: "rollback"; cause: Error; disposition: "uncertain" }>
  | Readonly<{ status: "failed"; stage: "commit"; cause: Error; disposition: "rolled-back" }>
  | Readonly<{ status: "failed"; stage: "commit"; cause: Error; rollback: Rollback; disposition: "uncertain" }>;

type TransactionOutcome<Value> =
  | Readonly<{ status: "completed"; completion: "committed" | "rolled-back"; value: Value }>
  | AccountsTransactionFailure;

const rollback = async (transaction: AccountsTransaction): Promise<Rollback> => {
  try {
    await transaction.rollback().execute();
    return { status: "confirmed" };
  } catch (cause) {
    return { status: "unconfirmed", cause: new Error("Accounts transaction rollback was not confirmed.", { cause }) };
  }
};

const commit = async <Value>(transaction: AccountsTransaction, value: Value): Promise<TransactionOutcome<Value>> => {
  try {
    await transaction.commit().execute();
    return { status: "completed", completion: "committed", value };
  } catch (cause) {
    const failure = new Error("Accounts transaction commit was not confirmed.", { cause });
    if (isAbortedTransactionError(cause)) {
      return { status: "failed", stage: "commit", disposition: "rolled-back", cause: failure };
    }
    // A follow-up ROLLBACK cannot determine whether a lost COMMIT response followed a durable write.
    return { status: "failed", stage: "commit", disposition: "uncertain", cause: failure, rollback: await rollback(transaction) };
  }
};

const runWork = async <Value>(
  transaction: AccountsTransaction,
  work: (transaction: AccountsTransaction) => Promise<TransactionDecision<Value>>,
): Promise<TransactionOutcome<Value>> => {
  try {
    const { finish, value } = await work(transaction);
    if (finish === "commit") {
      return commit(transaction, value);
    }
    const result = await rollback(transaction);
    return result.status === "confirmed"
      ? { status: "completed", completion: "rolled-back", value }
      : { status: "failed", stage: "rollback", disposition: "uncertain", cause: result.cause };
  } catch (cause) {
    const result = await rollback(transaction);
    return {
      status: "failed",
      stage: "work",
      disposition: result.status === "confirmed" ? "rolled-back" : "uncertain",
      cause: new Error("Accounts transaction work failed.", { cause }),
      rollback: result,
    };
  }
};

export const runAccountsTransaction = async <Value>(
  database: AccountsDatabase,
  work: (transaction: AccountsTransaction) => Promise<TransactionDecision<Value>>,
): Promise<TransactionOutcome<Value>> => {
  try {
    const transaction = await database.startTransaction().execute();
    return runWork(transaction, work);
  } catch (cause) {
    return { status: "failed", stage: "begin", disposition: "no-work", cause: new Error("Accounts transaction could not begin.", { cause }) };
  }
};

export const transactionFailureCause = (failure: AccountsTransactionFailure): Error =>
  "rollback" in failure && failure.rollback.status === "unconfirmed"
    ? new AggregateError([failure.cause, failure.rollback.cause], "Accounts transaction and rollback failed.")
    : failure.cause;
