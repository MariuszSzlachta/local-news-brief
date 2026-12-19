import type { AdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.contract";
import { isAdmissionRetrySeconds } from "@/backend/accounts/domain/admission-windows/admission-retry-seconds.guard";

/** Fixed UTC windows use the fractional epoch reported by PostgreSQL. */
export const admissionTime = (epochSeconds: number, windowSeconds: number): Readonly<{
  startSeconds: number;
  retryAfterSeconds: AdmissionRetrySeconds;
}> => {
  const startSeconds = Math.floor(epochSeconds / windowSeconds) * windowSeconds;
  const retryAfterSeconds = Math.ceil(startSeconds + windowSeconds - epochSeconds);
  if (!isAdmissionRetrySeconds(retryAfterSeconds)) {
    throw new RangeError("Invalid admission window or epoch");
  }
  return { startSeconds, retryAfterSeconds };
};
