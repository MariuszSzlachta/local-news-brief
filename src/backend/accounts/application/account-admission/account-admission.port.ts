import type { AdmissionTarget } from "@/backend/accounts/domain/admission-windows/admission-operation.contract";
import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
import type { TrustedAdmissionSource } from "@/backend/accounts/domain/admission-windows/admission-source.contract";

export type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
export type { TrustedAdmissionSource } from "@/backend/accounts/domain/admission-windows/admission-source.contract";

type AccountAdmissionRequest = AdmissionTarget & Readonly<{ trustedSource: TrustedAdmissionSource }>;
type AccountAdmissionResult =
  | { readonly status: "admitted" }
  | { readonly status: "limited"; readonly retryAfterSeconds: AdmissionRetrySeconds }
  | { readonly status: "unavailable" };
export type AccountAdmission = Readonly<{
  admit(request: AccountAdmissionRequest): Promise<AccountAdmissionResult>;
}>;
