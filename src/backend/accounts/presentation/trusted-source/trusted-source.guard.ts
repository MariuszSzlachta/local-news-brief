import { isIP } from "node:net";
import { z } from "zod";

import type { TrustedAdmissionSource } from "@/backend/accounts/application/account-admission/account-admission.port";

const trustedSourceSchema = z.string().trim()
  .pipe(z.custom<TrustedAdmissionSource>((value) => typeof value === "string" && isIP(value) !== 0));
const loopbackSources = new Set(["127.0.0.1", "::1"]);

export type TrustedClientSource = z.output<typeof trustedSourceSchema>;

export type TrustedSourceResult =
  | Readonly<{ status: "accepted"; trustedSource: TrustedClientSource }>
  | Readonly<{ status: "rejected" }>;

export const readTrustedSource = (header: string | null, policy: "loopback-only" | "any-ip"): TrustedSourceResult => {
  const source = trustedSourceSchema.safeParse(header);
  if (!source.success) {
    return { status: "rejected" };
  }
  if (policy === "loopback-only" && !loopbackSources.has(source.data)) {
    return { status: "rejected" };
  }
  return { status: "accepted", trustedSource: source.data };
};
