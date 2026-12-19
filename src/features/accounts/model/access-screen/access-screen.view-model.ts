import type { AccountsTranslator } from "@/features/accounts/i18n/accounts-translator.contract";
import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";
import type { AccessSearchParams } from "@/features/accounts/model/access-query/access-search-params.contract";
import type { AccessScreenViewModel } from "@/features/accounts/model/access-screen/access-screen.contract";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import { buildAccessForm } from "@/features/accounts/model/access-form/access-form.view-model";
import { readAccessQuery } from "@/features/accounts/model/access-query/access-query.validator";
import { buildAccessNavigation } from "@/features/accounts/model/access-navigation/access-navigation.view-model";
import { buildAccessStatus } from "@/features/accounts/model/access-status/access-status.view-model";

export const buildAccessScreen = (
  query: AccessSearchParams,
  availability: AccessAvailability,
  t: AccountsTranslator,
): AccessScreenViewModel => {
  const access = readAccessQuery(query);
  const { mode } = access;
  const formBlock = availabilityBlock(availability[mode]);

  return {
    header: {
      brandLabel: t("header.brandLinkLabel"),
      brandHref: accountsRoutes.pages.home,
      title: t(`header.modes.${mode}.title`),
      ...(formBlock !== undefined ? {} : { description: t(`header.modes.${mode}.description`) }),
    },
    status: formBlock === undefined
      ? buildAccessStatus(access, t)
      : { role: "status", text: t(`status.${formBlock}`) },
    form: formBlock !== undefined ? null : buildAccessForm(mode, t),
    navigation: buildAccessNavigation(mode, availability, t),
  };
};

const availabilityBlock = (
  availability: AccessAvailability[AccessMode],
): "closed" | "unavailable" | undefined => {
  switch (availability) {
    case "open": return undefined;
    case "closed": return "closed";
    case "unavailable": return "unavailable";
  }
};
