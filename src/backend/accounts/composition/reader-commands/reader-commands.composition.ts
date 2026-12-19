import "server-only";
import { getReaderRuntime } from "@/backend/accounts/composition/reader-runtime/reader-runtime.composition";
import { readReaderSettings } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { createReaderFormController } from "@/backend/accounts/presentation/reader-form/reader-form.controller";

export const handleReaderCommand = createReaderFormController({
  readSettings: () => {
    const ingress = readReaderSettings().commandIngress;
    if (ingress === undefined) {
      return undefined;
    }
    const policy = ingress.tier === "local" ? "loopback-only" : "any-ip";
    return {
      appOrigin: ingress.appOrigin,
      publicRegistration: ingress.publicRegistration,
      resolveTrustedSource: (headers) => readTrustedSource(headers.get(ingress.trustedClientIpHeader), policy),
    };
  },
  resolveSignOutDependencies: () => getReaderRuntime().readSignOutDependencies(),
  resolveDependencies: () => getReaderRuntime().readCommandDependencies(),
});
