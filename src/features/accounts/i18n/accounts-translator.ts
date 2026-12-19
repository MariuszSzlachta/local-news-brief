import { createTranslator } from "use-intl/core";
import pl from "@/features/accounts/i18n/pl.json" with { type: "json" };

// Pure view models can also run outside React. Screens supply the current request translator.
export const polishAccounts = createTranslator({
  locale: "pl",
  messages: { accounts: pl },
  namespace: "accounts",
});
