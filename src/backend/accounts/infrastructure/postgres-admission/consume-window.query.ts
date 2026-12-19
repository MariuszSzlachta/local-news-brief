import "server-only";
import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
import { createHmac } from "node:crypto";
import type { AccountsTransaction } from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import type { AdmissionWindow } from "@/backend/accounts/domain/admission-windows/admission-window.contract";
import { admissionTime } from "@/backend/accounts/domain/admission-windows/admission-time.policy";

const retentionSeconds = 48 * 60 * 60;

export const consumeWindow = async (
  transaction: AccountsTransaction,
  window: AdmissionWindow,
  rateKey: Uint8Array,
  nowEpoch: number,
): Promise<AdmissionRetrySeconds | undefined> => {
  const key = digestWindow(rateKey, window.scope, window.key);
  const { startSeconds, retryAfterSeconds } = admissionTime(nowEpoch, window.windowSeconds);
  const charged = await transaction.withSchema("accounts").insertInto("admission_bucket")
    .values((eb) => ({
      scope: window.scope,
      pseudonymous_key: key,
      bucket_start: eb.fn<Date>("to_timestamp", [eb.val(startSeconds)]),
      expires_at: eb.fn<Date>("to_timestamp", [eb.val(startSeconds + retentionSeconds)]),
      count: 1,
    }))
    .onConflict((conflict) => conflict
      .columns(["scope", "pseudonymous_key", "bucket_start"])
      .doUpdateSet((eb) => ({ count: eb("admission_bucket.count", "+", 1) }))
      .where("admission_bucket.count", "<", window.limit))
    .returning("count")
    .executeTakeFirst();
  return charged === undefined ? retryAfterSeconds : undefined;
};

const digestWindow = (key: Uint8Array, scope: AdmissionWindow["scope"], identity: AdmissionWindow["key"]): Buffer =>
  createHmac("sha256", key).update(scope).update("\0").update(identity).digest();
