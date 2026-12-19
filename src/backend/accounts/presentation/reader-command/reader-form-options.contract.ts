import type { ReaderFormDependencies, SignOutDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";
import type { ReaderRequestOptions } from "@/backend/accounts/presentation/reader-request/reader-request-options.contract";

export type ReaderFormOptions = ReaderRequestOptions & Readonly<{
  resolveSignOutDependencies: () => Promise<SignOutDependencies | undefined>;
  resolveDependencies: () => Promise<ReaderFormDependencies | undefined>;
}>;
