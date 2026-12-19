import "server-only";
import { readReaderSettings } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";
import type { AccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.contract";
import { toAccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.policy";

export const readAccessAvailability = (): AccessAvailability =>
  toAccessAvailability(readReaderSettings());
