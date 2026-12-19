import type { ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import { readerFields } from "@/backend/accounts/presentation/form-fields/reader-fields.schema";

type ReaderPassword = ReaderFormOperands["password"];
type PasswordDecode =
  | Readonly<{ ok: true; value: ReaderPassword }>
  | Readonly<{ ok: false; error: Readonly<{ code: "invalid_shape" | "malformed" }> }>;

export const decodeReaderPassword = (input: unknown): PasswordDecode => {
  const parsed = readerFields.password.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: { code: typeof input === "string" ? "malformed" : "invalid_shape" } };
};
