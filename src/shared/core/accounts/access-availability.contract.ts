import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

type FormMode = Exclude<keyof typeof accountsRoutes.forms, "sign-out">;
type OpenFormAvailability = "open" | "unavailable";

/** Enrollment can be explicitly closed; other forms depend only on availability. */
export type AccessAvailability = Readonly<{
  [Mode in FormMode]: Mode extends "register" | "confirm"
    ? OpenFormAvailability | "closed"
    : OpenFormAvailability;
}>;
