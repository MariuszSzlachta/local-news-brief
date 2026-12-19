import type { TrustedSourceResult } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";

type ReaderFormOrigin = `${"http" | "https"}://${string}`;
type ReaderFormSettings = Readonly<{
  appOrigin: ReaderFormOrigin;
  publicRegistration: boolean;
  resolveTrustedSource: (headers: Headers) => TrustedSourceResult;
}>;
export type ReaderRequestOptions = Readonly<{
  readSettings: () => ReaderFormSettings | undefined;
}>;
