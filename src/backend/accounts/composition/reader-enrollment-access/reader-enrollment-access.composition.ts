import "server-only";
import { readReaderSettings, type EnrollmentAvailability } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";

export const readEnrollmentAvailability = (): EnrollmentAvailability =>
  readReaderSettings().enrollment;
