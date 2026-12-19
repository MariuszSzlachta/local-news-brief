import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
import { isAdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.guard";

export const decodeAdmissionRetrySeconds = (value: number): AdmissionRetrySeconds | undefined =>
  isAdmissionRetrySeconds(value) ? value : undefined;
