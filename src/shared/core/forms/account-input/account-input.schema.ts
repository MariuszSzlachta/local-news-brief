import { z } from "zod";
import { accountInputLimits as limits } from "@/shared/core/forms/account-input/account-input.config";
import { nonAsciiMailboxPattern } from "@/shared/core/forms/account-input/mailbox-ascii.pattern";
import { nonDecimalProofDigitPattern } from "@/shared/core/forms/account-input/decimal-proof.pattern";

const supportedMailbox = z.email().refine((mailbox) => {
  const separator = mailbox.indexOf("@");
  return separator <= 64 && mailbox.slice(separator + 1).split(".")
    .every((label) => label.length <= 63 && !label.endsWith("-"));
});

// Zod string bounds count Unicode code points. Native forms and existing accounts use UTF-16 units.
const hasPasswordLength = (password: string): boolean =>
  password.length >= limits.password.min && password.length <= limits.password.max;

const hasNoControls = (password: string): boolean => {
  for (const character of password) {
    const code = character.charCodeAt(0);
    if (code < 32 || (code >= 127 && code <= 159)) {
      return false;
    }
  }
  return true;
};

export const accountInput = {
  // Reject non-ASCII text before case folding can change its identity.
  email: z.string().trim().max(limits.mailbox).refine((value) => !nonAsciiMailboxPattern.test(value))
    .transform((value) => value.toLowerCase()).pipe(supportedMailbox),
  code: z.string().length(limits.code).refine((value) => !nonDecimalProofDigitPattern.test(value)),
  password: z.string().refine(hasPasswordLength, { abort: true }).refine(hasNoControls),
} as const;
