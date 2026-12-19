import "server-only";
import { Pool } from "pg";
import type { DatabaseSettings } from "@/backend/accounts/infrastructure/database-settings/database-settings.config";

type AccountsPoolRole = "web-runtime" | "retention";

const WEB_MAX_CLIENTS = 8;
const RETENTION_MAX_CLIENTS = 4;
const CONNECT_TIMEOUT_MILLISECONDS = 3_000;
const IDLE_TIMEOUT_MILLISECONDS = 10_000;
const STATEMENT_TIMEOUT_MILLISECONDS = 5_000;
const QUERY_TIMEOUT_MILLISECONDS = 6_000;

export const createAccountsPool = (settings: DatabaseSettings, role: AccountsPoolRole): Pool => {
  const pool = new Pool({
    connectionString: settings.target.connectionString,
    ssl: settings.ssl,
    max: role === "web-runtime" ? WEB_MAX_CLIENTS : RETENTION_MAX_CLIENTS,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MILLISECONDS,
    idleTimeoutMillis: IDLE_TIMEOUT_MILLISECONDS,
    statement_timeout: STATEMENT_TIMEOUT_MILLISECONDS,
    query_timeout: QUERY_TIMEOUT_MILLISECONDS,
    ...(role === "web-runtime" ? { options: "-c search_path=accounts" } : {}),
  });
  pool.on("error", () => process.emitWarning(`Accounts ${role} pool idle client failed`, {
    code: "ACCOUNTS_POOL_IDLE_CLIENT_FAILED",
  }));
  return pool;
};
