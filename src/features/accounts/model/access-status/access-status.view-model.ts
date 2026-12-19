import type { AccountsTranslator } from "@/features/accounts/i18n/accounts-translator.contract";
import type { SafeAccessQuery } from "@/features/accounts/model/access-query/safe-access-query.contract";
import type { AccessStatusViewModel } from "@/features/accounts/model/access-status/access-status.contract";

export const buildAccessStatus = (
  { mode, status }: SafeAccessQuery,
  t: AccountsTranslator,
): AccessStatusViewModel | null => {
  switch (status) {
    case undefined: return null;
    case "sent": return { role: "status", text: t(mode === "reset" ? "status.recoverySent" : "status.sent") };
    case "confirmed": return { role: "status", text: t("status.confirmed") };
    case "reset": return { role: "status", text: t("status.passwordReset") };
    case "invalid": return { role: "alert", text: t(`status.invalid.${mode}`) };
  }
};
