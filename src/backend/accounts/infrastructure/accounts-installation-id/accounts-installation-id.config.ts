import { z } from "zod";

const installationIdSchema = z.uuid().transform((value) => value.toLowerCase()).brand<"AccountsInstallationId">();
export type AccountsInstallationId = z.output<typeof installationIdSchema>;

export const readAccountsInstallationId = (value: string | undefined): AccountsInstallationId | undefined =>
  installationIdSchema.safeParse(value?.trim()).data;
