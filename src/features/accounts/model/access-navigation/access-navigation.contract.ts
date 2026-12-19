import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

type AccessRoute = typeof accountsRoutes.pages.home | (typeof accountsRoutes.access.modes)[keyof typeof accountsRoutes.access.modes];
type AccessLink = Readonly<{ href: AccessRoute; label: string }>;
export type AccessNavigationViewModel = Readonly<{ label: string; links: readonly AccessLink[] }>;
