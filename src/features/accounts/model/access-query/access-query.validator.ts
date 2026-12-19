import type { SafeAccessQuery } from "@/features/accounts/model/access-query/safe-access-query.contract";
import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";
import type { AccessStatus } from "@/features/accounts/model/access-query/access-status.contract";
import type { AccessSearchParams } from "@/features/accounts/model/access-query/access-search-params.contract";
import { z } from "zod";

const modeSchema = z.enum({
  register: "register", confirm: "confirm", "sign-in": "sign-in", recover: "recover", reset: "reset",
} satisfies { [Mode in AccessMode]: Mode });

const statusSchema = z.enum({
  sent: "sent", confirmed: "confirmed", reset: "reset", invalid: "invalid",
} satisfies { [Status in AccessStatus]: Status }).optional();

const fallback = { mode: "sign-in", status: undefined } as const;

export const readAccessQuery = (query: AccessSearchParams): SafeAccessQuery => {
  const mode = modeSchema.safeParse(query["mode"]);
  const status = statusSchema.safeParse(query["status"]);
  if (!mode.success || !status.success) {
    return fallback;
  }
  switch (status.data) {
    case undefined:
    case "invalid": return { mode: mode.data, status: status.data };
    case "sent": return mode.data === "confirm" || mode.data === "reset"
      ? { mode: mode.data, status: status.data } : fallback;
    case "confirmed":
    case "reset": return mode.data === "sign-in" ? { mode: mode.data, status: status.data } : fallback;
  }
};
