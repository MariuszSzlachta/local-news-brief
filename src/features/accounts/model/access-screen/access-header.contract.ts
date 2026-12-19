import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

export type AccessHeaderViewModel = Readonly<{
  brandLabel: string;
  brandHref: typeof accountsRoutes.pages.home;
  title: string;
  description?: string;
}>;
