import type { ReaderSessionState } from "@/features/accounts/model/reader-session/reader-session-state.contract";
import type { AccountsTranslator } from "@/features/accounts/i18n/accounts-translator.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import type { ReaderSessionViewModel } from "@/features/accounts/model/reader-session/reader-session.contract";

export const buildReaderSession = (state: ReaderSessionState, t: AccountsTranslator): ReaderSessionViewModel => {
  switch (state) {
    case "authenticated":
      return {
        title: t("session.title"),
        status: { role: "status", text: t("session.activeStatus") },
        statusTone: "positive",
        action: {
          kind: "sign-out",
          action: accountsRoutes.forms["sign-out"],
          method: "post",
          label: t("session.signOutLabel"),
        },
      };
    case "unavailable":
      return {
        title: t("session.title"),
        status: { role: "status", text: t("session.unavailableStatus") },
        statusTone: "warning",
        action: {
          kind: "retry",
          href: accountsRoutes.pages.account,
          label: t("session.retryLabel"),
        },
      };
  }
};
