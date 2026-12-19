import "server-only";
import { Kysely, PostgresDialect } from "kysely";
import { once } from "remeda";
import type { Pool } from "pg";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

type AccountsDatabase = Readonly<{
  client: Kysely<AccountsDatabaseSchema>;
  /** Ends the shared Pool once, after all Kysely and raw-pool consumers finish. */
  close(): Promise<void>;
}>;

export const createAccountsDatabase = (pool: Pool): AccountsDatabase => {
  const client = new Kysely<AccountsDatabaseSchema>({ dialect: new PostgresDialect({ pool }) });
  return { client, close: once(() => pool.end()) };
};
