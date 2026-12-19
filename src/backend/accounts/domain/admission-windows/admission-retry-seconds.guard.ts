import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";

export const isAdmissionRetrySeconds = (value: number): value is AdmissionRetrySeconds =>
  Number.isSafeInteger(value) && value > 0;
