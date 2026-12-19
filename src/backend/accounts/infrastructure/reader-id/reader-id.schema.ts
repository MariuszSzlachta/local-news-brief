import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";
import { z } from "zod";

type ReaderIdDecode =
  | Readonly<{ ok: true; value: ReaderId }>
  | Readonly<{ ok: false; error: Readonly<{ code: "invalid_shape" | "malformed" }> }>;

const storedGuid = z.guid();
const isStoredReaderId = (value: string): value is ReaderId => storedGuid.safeParse(value).success;

export const decodeReaderId = (input: unknown): ReaderIdDecode => {
  if (typeof input !== "string") {
    return { ok: false, error: { code: "invalid_shape" } };
  }
  return isStoredReaderId(input)
    ? { ok: true, value: input }
    : { ok: false, error: { code: "malformed" } };
};
