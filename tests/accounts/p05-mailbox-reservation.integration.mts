import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mock } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Pool } from "pg";
import type { CanonicalMailboxKey } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import { createAccountsDatabase } from "@/backend/accounts/infrastructure/accounts-database-access/accounts-database-access.adapter";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";

type ReservationFixture = Readonly<{
  admin: Pool;
  appDatabase: ReturnType<typeof createAccountsDatabase>;
  newMailbox(): CanonicalMailboxKey;
}>;

type ReconciliationWarnings = Readonly<Disposable & {
  messages(): Promise<readonly string[]>;
}>;

export const observeReservationWarnings = (): ReconciliationWarnings => {
  const listener = mock.fn<(warning: Error) => void>();
  process.on("warning", listener);
  return {
    async messages(): Promise<readonly string[]> {
      await setImmediate();
      return listener.mock.calls.flatMap(({ arguments: [warning] }) =>
        "code" in warning && warning.code === "ACCOUNTS_MAILBOX_RECONCILIATION_REQUIRED" ? [warning.message] : []);
    },
    [Symbol.dispose](): void {
      process.off("warning", listener);
    },
  };
};

export const assertPostgresMailboxReservationDiagnostics = async ({
  admin, appDatabase, newMailbox,
}: ReservationFixture): Promise<void> => {
  const rateKey = randomBytes(32);
  const mailbox = newMailbox();
  const mailboxKey = createHmac("sha256", rateKey)
    .update("accounts/mailbox-reservation/v1\0").update(mailbox).digest();
  const reservation = createPostgresMailboxReservation(appDatabase.client, rateKey);
  using warnings = observeReservationWarnings();
  assert.deepEqual(
    await reservation.runExclusive(mailbox, async () => ({ status: "uncertain" })),
    { status: "unavailable" },
  );
  const marker = await admin.query<{ readonly operation_id: string }>(
    "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1",
    [mailboxKey],
  );
  const operationId = marker.rows.at(0)?.operation_id;
  assert.ok(operationId, "an independent database read observes the retained marker");
  const workMessage = `Accounts reservation ${operationId} requires reconciliation (work: uncertain)`;
  assert.deepEqual(await warnings.messages(), [workMessage],
    "the warning contains only the observed opaque operation ID and bounded phase and outcome");
  assert.equal((await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2",
    [mailboxKey, operationId])).rowCount, 1, "fixture clears only the marker whose ID it verified");

  const legacyKey = createHash("sha256").update(mailbox).digest();
  const legacyOperationId = randomUUID();
  await admin.query("INSERT INTO accounts.mailbox_operation (mailbox_key, operation_id) VALUES ($1, $2)",
    [legacyKey, legacyOperationId]);
  try {
    const competingWork = mock.fn(async () => ({ status: "definite" as const, value: true }));
    assert.deepEqual(await reservation.runExclusive(mailbox, competingWork), { status: "busy" });
    assert.equal(competingWork.mock.callCount(), 0);
    assert.deepEqual(await warnings.messages(), [
      workMessage,
      `Accounts legacy reservation ${legacyOperationId} requires reconciliation`,
    ]);
    const legacyMarker = await admin.query<{ readonly operation_id: string }>(
      "SELECT operation_id FROM accounts.mailbox_operation WHERE mailbox_key=$1", [legacyKey],
    );
    assert.deepEqual(legacyMarker.rows, [{ operation_id: legacyOperationId }]);
  } finally {
    await admin.query("DELETE FROM accounts.mailbox_operation WHERE mailbox_key=$1 AND operation_id=$2",
      [legacyKey, legacyOperationId]);
  }
};
