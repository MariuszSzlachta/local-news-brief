import type { polishAccounts } from "@/features/accounts/i18n/accounts-translator";

/** The request translator must support the complete Accounts catalog and its ICU arguments. */
export type AccountsTranslator = typeof polishAccounts;
