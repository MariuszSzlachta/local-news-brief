import "server-only";
import type { CurrentReaderResult } from "@/backend/accounts/application/reader-session/reader-session.port";
import { getReaderRuntime } from "@/backend/accounts/composition/reader-runtime/reader-runtime.composition";

type ReaderState = CurrentReaderResult["status"];

export const readCurrentReader = async (headers: Headers): Promise<ReaderState> => {
  try {
    return (await getReaderRuntime().readLiveReader(headers.get("cookie"))).status;
  } catch {
    return "unavailable";
  }
};
