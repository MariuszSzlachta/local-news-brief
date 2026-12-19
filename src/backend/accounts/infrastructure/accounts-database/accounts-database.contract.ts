import type { UUID } from "node:crypto";
import type { Generated } from "kysely";
import type { DB } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.generated";
import type { AccountsInstallationId } from "@/backend/accounts/infrastructure/accounts-installation-id/accounts-installation-id.config";

// PostgreSQL introspection cannot express singleton CHECKs or the purpose of each UUID.
type Singleton<Table extends { singleton: Generated<boolean> }> =
  Omit<Table, "singleton"> & { singleton: Generated<true> };

export type AccountsDatabaseSchema = Omit<DB, "installation" | "pending_retention_cursor"> & {
  installation: Omit<Singleton<DB["installation"]>, "installation_id"> & {
    installation_id: Generated<AccountsInstallationId>;
  };
  pending_retention_cursor: Omit<Singleton<DB["pending_retention_cursor"]>, "version"> & {
    version: Generated<UUID>;
  };
};
