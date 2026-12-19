import type { AccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.contract";
import type { ReaderSettingsResult } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";

const unavailableAccess = (): AccessAvailability => ({
  register: "unavailable",
  confirm: "unavailable",
  "sign-in": "unavailable",
  recover: "unavailable",
  reset: "unavailable",
});

const hasCommonRequirements = (settings: ReaderSettingsResult): boolean =>
  settings.identity !== undefined && settings.database.status === "valid" && settings.admission !== undefined;

const registrationAvailability = (
  settings: ReaderSettingsResult,
  commonRequirementsAvailable: boolean,
): "open" | "closed" | "unavailable" => {
  if (settings.registration === "closed") {
    return "closed";
  }
  return commonRequirementsAvailable ? "open" : "unavailable";
};

const requiresDeliveryAvailability = (
  baseAvailability: "open" | "unavailable",
  deliveryAvailable: boolean,
): "open" | "unavailable" => {
  if (baseAvailability === "unavailable" || !deliveryAvailable) {
    return "unavailable";
  }
  return "open";
};

/** Projects validated settings into the availability of each access operation. */
export const toAccessAvailability = (settings: ReaderSettingsResult): AccessAvailability => {
  if (settings.commandIngress === undefined) {
    return unavailableAccess();
  }

  const commonRequirementsAvailable = hasCommonRequirements(settings);
  const registration = registrationAvailability(settings, commonRequirementsAvailable);
  const deliveryAvailable = settings.delivery.status === "valid";
  const operationAvailability: "open" | "unavailable" = commonRequirementsAvailable ? "open" : "unavailable";
  const registerAvailability = registration === "closed"
    ? "closed"
    : requiresDeliveryAvailability(registration, deliveryAvailable);
  return {
    register: registerAvailability,
    confirm: registration,
    "sign-in": operationAvailability,
    recover: requiresDeliveryAvailability(operationAvailability, deliveryAvailable),
    reset: operationAvailability,
  };
};
