import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

export type AccessMode = Exclude<keyof typeof accountsRoutes.forms, "sign-out">;
