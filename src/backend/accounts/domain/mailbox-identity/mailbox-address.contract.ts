declare const canonicalMailboxKey: unique symbol;
declare const commandMailboxAddress: unique symbol;

/** A canonical address key historically persisted by Accounts. */
export type CanonicalMailboxKey = string & { readonly [canonicalMailboxKey]: true };

/** A canonical key that also meets the supported ingress grammar. */
export type MailboxAddress = CanonicalMailboxKey & { readonly [commandMailboxAddress]: true };
