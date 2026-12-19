/** The provider allows five verification attempts per issued mailbox proof. */
const MAX_PROOF_VERIFICATION_ATTEMPTS = 5;

/** Accounts mailbox proof policy used by the provider, form ingress and delivery. */
export const accountsProofProfile = {
  /** An issued code contains exactly eight ASCII decimal digits. */
  lengthDigits: 8,
  /** A proof expires 600 seconds after issuance. */
  lifetimeSeconds: 600,
  allowedAttempts: MAX_PROOF_VERIFICATION_ATTEMPTS,
} as const;
