import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";

/** Only confirmation and reset accept a sent code. Completed workflows return to sign-in. */
export type SafeAccessQuery =
  | Readonly<{ mode: AccessMode; status: undefined | "invalid" }>
  | Readonly<{ mode: "confirm" | "reset"; status: "sent" }>
  | Readonly<{ mode: "sign-in"; status: "confirmed" | "reset" }>;
