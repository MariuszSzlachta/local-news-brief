import type { AdmissionTarget } from "@/backend/accounts/domain/admission-windows/admission-operation.contract";
import type { AdmissionBucketKey } from "@/backend/accounts/domain/admission-windows/admission-source.contract";
import type { AdmissionWindow } from "@/backend/accounts/domain/admission-windows/admission-window.contract";

// These database windows retain the original duration in seconds and existing limits.
const minuteSeconds = 60;
const credentialWindowSeconds = 15 * minuteSeconds;
const hourSeconds = 60 * minuteSeconds;
const daySeconds = 24 * hourSeconds;

export const accountAdmissionWindows = (
  target: AdmissionTarget,
  sourceBucket: AdmissionBucketKey,
  dailyMailCap: number,
): readonly AdmissionWindow[] => [
  { scope: "deployment", key: "", limit: 300, windowSeconds: minuteSeconds },
  { scope: "source", key: sourceBucket, limit: 20, windowSeconds: minuteSeconds },
  ...mailboxWindows(target, dailyMailCap),
];

const mailboxWindows = (
  { operation, mailbox }: AdmissionTarget,
  dailyMailCap: number,
): readonly AdmissionWindow[] => {
  switch (operation) {
    case "pending-cleanup":
    case "sign-out": return [];
    case "sign-in":
      return [{ scope: "sign-in", key: mailbox, limit: 10, windowSeconds: credentialWindowSeconds }];
    case "confirm":
    case "recovery-reset":
      return [{ scope: "proof", key: mailbox, limit: 5, windowSeconds: credentialWindowSeconds }];
    case "register":
    case "recovery-request":
      return [
        { scope: "mail-minute", key: mailbox, limit: 1, windowSeconds: minuteSeconds },
        { scope: "mail-hour", key: mailbox, limit: 3, windowSeconds: hourSeconds },
        { scope: "mail-day", key: "", limit: dailyMailCap, windowSeconds: daySeconds },
      ];
  }
};
