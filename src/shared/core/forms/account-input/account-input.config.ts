import { accountsProofProfile } from "@/shared/core/forms/accounts-proof-profile/accounts-proof-profile.config";

export const accountInputLimits = {
  mailbox: 254,
  password: { min: 15, max: 128 },
  code: accountsProofProfile.lengthDigits,
} as const;
