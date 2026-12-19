import type { ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import { readerFields } from "@/backend/accounts/presentation/form-fields/reader-fields.schema";

type ReaderProofCode = ReaderFormOperands["code"];
type ReaderProofCodeDecode =
  | Readonly<{ ok: true; value: ReaderProofCode }>
  | Readonly<{ ok: false; error: Readonly<{ code: "invalid_shape" | "malformed" }> }>;

export const decodeReaderProofCode = (input: unknown): ReaderProofCodeDecode => {
  const parsed = readerFields.code.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: { code: typeof input === "string" ? "malformed" : "invalid_shape" } };
};
