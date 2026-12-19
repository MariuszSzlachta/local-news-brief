import "server-only";
import { isIP } from "node:net";
import type { Kysely } from "kysely";
import type { AdmissionOperation } from "@/backend/accounts/domain/admission-windows/admission-operation.contract";
import type { AdmissionWindow } from "@/backend/accounts/domain/admission-windows/admission-window.contract";
import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
import { accountInput } from "@/shared/core/forms/account-input/account-input.schema";
import { runAccountsTransaction } from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import type { AccountAdmission } from "@/backend/accounts/application/account-admission/account-admission.port";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { accountAdmissionWindows } from "@/backend/accounts/domain/admission-windows/admission-windows.policy";
import { readAdmissionContext } from "@/backend/accounts/infrastructure/postgres-admission/admission-context.query";
import { consumeWindow } from "@/backend/accounts/infrastructure/postgres-admission/consume-window.query";

type AccountAdmissionRequest = Parameters<AccountAdmission["admit"]>[0];
type AccountAdmissionResult = Awaited<ReturnType<AccountAdmission["admit"]>>;

export const createPostgresAdmission = (
  database: Kysely<AccountsDatabaseSchema>,
  rateKey: Uint8Array,
  dailyMailCap: number,
): AccountAdmission => ({
  admit: (request) => admit(database, request, rateKey, dailyMailCap),
});

const admit = async (
  database: Kysely<AccountsDatabaseSchema>,
  request: AccountAdmissionRequest,
  rateKey: Uint8Array,
  dailyMailCap: number,
): Promise<AccountAdmissionResult> => {
  if (!isValidAdmissionRequest(request)) {
    return { status: "unavailable" };
  }

  const outcome = await runAccountsTransaction<AccountAdmissionResult>(database, async (transaction) => {
    const timeAndPrefix = await readAdmissionContext(transaction, request.trustedSource);
    if (!timeAndPrefix) {
      return { finish: "rollback", value: { status: "unavailable" } };
    }

    const windows = accountAdmissionWindows(request, timeAndPrefix.prefix, dailyMailCap);
    // Array.fromAsync awaits each charge before taking the next lock in canonical order.
    const delays = await Array.fromAsync(orderWindows(windows), (window) =>
      consumeWindow(transaction, window, rateKey, timeAndPrefix.epoch));
    const longest = delays.reduce<AdmissionRetrySeconds | undefined>((maximum, delay) =>
      delay !== undefined && (maximum === undefined || delay > maximum) ? delay : maximum, undefined);
    return longest === undefined
      ? { finish: "commit", value: { status: "admitted" } }
      : { finish: "rollback", value: { status: "limited", retryAfterSeconds: longest } };
  });
  return outcome.status === "completed" ? outcome.value : { status: "unavailable" };
};

const mailboxRequirement = {
  "pending-cleanup": "none",
  "sign-out": "none",
  register: "required",
  confirm: "required",
  "sign-in": "required",
  "recovery-request": "required",
  "recovery-reset": "required",
} as const satisfies Record<AdmissionOperation, "none" | "required">;

const isValidAdmissionRequest = (request: AccountAdmissionRequest): boolean => {
  if (!request || isIP(request.trustedSource) === 0) {
    return false;
  }
  const requirement = mailboxRequirement[request.operation];
  if (requirement === "none") {
    return request.mailbox === undefined;
  }
  const mailbox = accountInput.email.safeParse(request.mailbox);
  return requirement === "required" && mailbox.success && mailbox.data === request.mailbox;
};

const orderWindows = (windows: readonly AdmissionWindow[]): readonly AdmissionWindow[] =>
  [...windows].sort((left, right) => left.scope.localeCompare(right.scope) || left.key.localeCompare(right.key));
