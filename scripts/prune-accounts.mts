import { exit } from "node:process";
import { decodeAccountsKey, type RateKeyBytes } from "@/backend/accounts/infrastructure/accounts-key/accounts-key.config";
import { readAccountsTier } from "@/backend/accounts/infrastructure/accounts-tier/accounts-tier.config";
import { createAccountsDatabase } from "@/backend/accounts/infrastructure/accounts-database-access/accounts-database-access.adapter";
import { readAccountsInstallationId, type AccountsInstallationId } from "@/backend/accounts/infrastructure/accounts-installation-id/accounts-installation-id.config";
import { isAccountsMaintenanceTarget } from "@/backend/accounts/infrastructure/accounts-maintenance-target/accounts-maintenance-target.repository";
import { createAccountsPool } from "@/backend/accounts/infrastructure/accounts-pool/accounts-pool.config";
import { readDatabaseSettings, type DatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";
import { createReaderRetention } from "@/backend/accounts/infrastructure/reader-retention/reader-retention.repository";
import { ReaderRetentionFailure } from "@/backend/accounts/infrastructure/reader-retention/reader-retention-failure.contract";

type Environment = Readonly<Record<string, string | undefined>>;
type MaintenanceSettings = Readonly<{
  database: DatabaseSettings;
  rateKey: RateKeyBytes;
  installationId: AccountsInstallationId;
}>;

const readMaintenanceSettings = (environment: Environment): MaintenanceSettings | undefined => {
  const tier = readAccountsTier({ ACCOUNTS_TIER: environment["ACCOUNTS_TIER"] });
  const ca = environment["ACCOUNTS_DATABASE_CA"];
  const runtimeDatabase = readDatabaseSettings({
    connectionString: environment["ACCOUNTS_DATABASE_URL"],
    connectionStringField: "ACCOUNTS_DATABASE_URL",
    ca,
  }, tier);
  const maintenanceDatabase = readDatabaseSettings({
    connectionString: environment["ACCOUNTS_MAINTENANCE_DATABASE_URL"],
    connectionStringField: "ACCOUNTS_MAINTENANCE_DATABASE_URL",
    ca,
  }, tier);
  const { rateKey } = decodeAccountsKey({ ACCOUNTS_RATE_KEY: environment["ACCOUNTS_RATE_KEY"] });
  const installationId = readAccountsInstallationId(environment["ACCOUNTS_MAINTENANCE_INSTALLATION_ID"]);
  if (installationId === undefined || runtimeDatabase.status !== "valid" || maintenanceDatabase.status !== "valid" || rateKey.status !== "ready" ||
    runtimeDatabase.settings.target.roleName === maintenanceDatabase.settings.target.roleName) {
    return undefined;
  }
  return { database: maintenanceDatabase.settings, rateKey: rateKey.value, installationId };
};

const writeLine = async (stream: NodeJS.WriteStream, value: string): Promise<void> =>
  new Promise((resolve) => stream.write(value, () => resolve()));

const runAccountsPrune = async (environment: Environment): Promise<boolean> => {
  const settings = readMaintenanceSettings(environment);
  if (!settings || process.argv.length !== 2) {
    await writeLine(process.stderr, "Accounts retention settings or invocation are invalid.\n");
    return false;
  }

  const result = await Promise.try(async () => {
    await using resources = new AsyncDisposableStack();
    const database = createAccountsDatabase(createAccountsPool(settings.database, "retention"));
    resources.defer(database.close);
    return await database.client.connection().execute(async (client) => {
      const verified = await isAccountsMaintenanceTarget(client, {
        installationId: settings.installationId,
        roleName: settings.database.target.roleName,
      });
      if (!verified) {
        return undefined;
      }

      const reservation = createPostgresMailboxReservation(client, settings.rateKey);
      return await createReaderRetention(client, reservation).prune();
    });
  }).catch((error: unknown) => error instanceof ReaderRetentionFailure
    ? { status: "partial" as const, confirmed: error.confirmed, failedFamilies: error.failures.map(({ family }) => family) }
    : undefined);
  if (result !== undefined) {
    await writeLine(process.stdout, `${JSON.stringify(result)}\n`);
    if ("status" in result) {
      await writeLine(process.stderr, "Accounts retention completed with category failures.\n");
      return false;
    }
    return true;
  }
  await writeLine(process.stderr, "Accounts retention failed or its database target could not be verified.\n");
  return false;
};

if (!await runAccountsPrune(process.env)) {
  exit(1);
}
