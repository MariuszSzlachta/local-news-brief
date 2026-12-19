import { z } from "zod";
import type { ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import { accountInput } from "@/shared/core/forms/account-input/account-input.schema";

// Both fields preserve their input verbatim. Only a successful validation establishes the domain type.
export const readerFields = {
  code: z.string().refine((value): value is ReaderFormOperands["code"] => accountInput.code.safeParse(value).success),
  password: z.string().refine((value): value is ReaderFormOperands["password"] =>
    accountInput.password.safeParse(value).success),
} as const;
