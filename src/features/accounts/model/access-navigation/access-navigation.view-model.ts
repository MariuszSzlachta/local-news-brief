import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";
import type { AccessNavigationViewModel } from "@/features/accounts/model/access-navigation/access-navigation.contract";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";
import type { AccountsTranslator } from "@/features/accounts/i18n/accounts-translator.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

export const buildAccessNavigation = (
  mode: AccessMode,
  availability: AccessAvailability,
  t: AccountsTranslator,
): AccessNavigationViewModel => ({
  label: t("navigation.ariaLabel"),
  links: [
    ...(availability["sign-in"] === "open"
      ? [{ href: accountsRoutes.access.modes.signIn, label: t("navigation.signIn") }]
      : []),
    ...(availability.register === "open" ? [{ href: accountsRoutes.access.modes.register, label: t("navigation.register") }] : []),
    ...(mode === "sign-in" && availability.recover === "open"
      ? [{ href: accountsRoutes.access.modes.recover, label: t("navigation.recover") }]
      : []),
    { href: accountsRoutes.pages.home, label: t("navigation.home") },
  ],
});
