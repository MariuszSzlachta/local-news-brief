import type { MailboxAddress } from "@/backend/accounts/domain/mailbox-identity/mailbox-address.contract";
import type { AdmissionBucketKey } from "@/backend/accounts/domain/admission-windows/admission-source.contract";

export type AdmissionWindow = Readonly<{
  scope: "deployment" | "source" | "sign-in" | "proof" | "mail-minute" | "mail-hour" | "mail-day";
  key: "" | AdmissionBucketKey | MailboxAddress;
  limit: number;
  windowSeconds: number;
}>;
