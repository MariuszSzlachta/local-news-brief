import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { join } from "node:path";

// Intentionally independent from discovery. Move obligations with their owners.
const inventory = [
  "src/backend/accounts/domain/admission-windows/admission-retry-seconds.guard.test.ts",
  "src/backend/accounts/domain/admission-windows/admission-time.policy.test.ts",
  "src/backend/accounts/presentation/accounts-response-headers/accounts-response-headers.service.test.ts",
  "src/backend/accounts/presentation/reader-command/reader-command.service.test.ts",
  "src/backend/accounts/presentation/reader-password/reader-password.schema.test.ts",
  "src/backend/accounts/presentation/reader-proof-code/reader-proof-code.schema.test.ts",
  "src/backend/accounts/presentation/reader-request/reader-request.middleware.test.ts",
  "src/features/accounts/i18n/accounts-translator.test.ts",
  "src/features/accounts/model/access-navigation/access-navigation.view-model.test.ts",
  "src/features/accounts/model/access-status/access-status.view-model.test.ts",
  "src/shared/core/forms/account-input/account-input.schema.test.ts",
  "src/backend/accounts/application/enrollment/enrollment.use-case.test.ts",
  "src/backend/accounts/application/password-recovery/password-recovery.use-case.test.ts",
  "src/backend/accounts/application/password-session/password-session.use-case.test.ts",
  "src/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition.test.ts",
  "src/backend/accounts/domain/admission-windows/admission-windows.policy.test.ts",
  "src/backend/accounts/infrastructure/accounts-key/accounts-key.config.test.ts",
  "src/backend/accounts/infrastructure/accounts-origin/accounts-origin.config.test.ts",
  "src/backend/accounts/infrastructure/accounts-pool/accounts-pool.config.test.ts",
  "src/backend/accounts/infrastructure/accounts-tier/accounts-tier.config.test.ts",
  "src/backend/accounts/infrastructure/database-settings/database-settings.config.test.ts",
  "src/backend/accounts/infrastructure/delivery-settings/delivery-settings.config.test.ts",
  "src/backend/accounts/infrastructure/reader-identity-settings/reader-identity-settings.config.test.ts",
  "src/backend/accounts/infrastructure/reader-ingress-settings/reader-ingress-settings.config.test.ts",
  "src/backend/accounts/infrastructure/reader-settings/reader-settings.config.test.ts",
  "src/backend/accounts/presentation/accounts-http-response/accounts-http-response.factory.test.ts",
  "src/backend/accounts/presentation/bounded-form/bounded-form.middleware.test.ts",
  "src/backend/accounts/presentation/form-fields/form-fields.parser.test.ts",
  "src/backend/accounts/presentation/mailbox-address/mailbox-address.rule.test.ts",
  "src/backend/accounts/presentation/reader-form/reader-form.controller.test.ts",
  "src/backend/accounts/presentation/reader-http-method/reader-http-method.policy.test.ts",
  "src/backend/accounts/presentation/reader-response/reader-response.presenter.test.ts",
  "src/backend/accounts/presentation/trusted-source/trusted-source.guard.test.ts",
  "src/features/accounts/model/access-form/access-form.view-model.test.ts",
  "src/features/accounts/model/access-query/access-query.validator.test.ts",
  "src/features/accounts/model/access-screen/access-screen.view-model.test.ts",
  "src/features/accounts/model/reader-session/reader-session.view-model.test.ts",
  "src/shared/backend/http/accounts-session-cookie/accounts-session-cookie.decoder.test.ts",
  "src/shared/core/routing/accounts-routes/accounts-routes.config.test.ts"
];

const discovered = globSync([
  "src/shared/core/forms/account-input/*.test.ts",
  "src/backend/accounts/**/*.test.{ts,tsx}",
  "src/features/accounts/**/*.test.{ts,tsx}",
  "src/app/{access,account,api/accounts}/**/*.test.{ts,tsx}",
  "src/shared/backend/http/accounts-session-cookie/**/*.test.{ts,tsx}",
  "src/shared/core/routing/accounts-routes/**/*.test.{ts,tsx}",
]).toSorted();
const missing = inventory.filter((path) => !discovered.includes(path));
if (missing.length) {
  throw new Error(`Missing Accounts units: ${missing.join(", ")}`);
}

const run = spawnSync(process.execPath, ["--conditions=react-server", join(import.meta.dirname, "unit-categories.ts"), ...discovered], {
  env: { ...process.env, NODE_TEST_CONTEXT: undefined }, stdio: "inherit",
});
process.exit(run.status ?? 1);
