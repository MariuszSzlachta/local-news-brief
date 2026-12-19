import "server-only";
import type { Pool } from "pg";
import type { Kysely } from "kysely";
import { createAccountsDatabase } from "@/backend/accounts/infrastructure/accounts-database-access/accounts-database-access.adapter";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import { createAccountsPool } from "@/backend/accounts/infrastructure/accounts-pool/accounts-pool.config";
import type { DatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";

export type IdentityDatabase = Readonly<{
  pool: Pool;
  kysely: Kysely<AccountsDatabaseSchema>;
}>;

export const createIdentityDatabase = (settings: DatabaseSettings, resources: AsyncDisposableStack): IdentityDatabase => {
  const pool = createAccountsPool(settings, "web-runtime");
  resources.defer(() => pool.end());
  const accountsDatabase = createAccountsDatabase(pool);
  return { pool, kysely: accountsDatabase.client };
};
