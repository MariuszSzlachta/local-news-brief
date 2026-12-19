import "server-only";
import type { Expression, Kysely } from "kysely";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";
import type { AccountsInstallationId } from "@/backend/accounts/infrastructure/accounts-installation-id/accounts-installation-id.config";
import type { PostgresTarget } from "@/backend/accounts/infrastructure/postgres-target/postgres-target.config";

type MaintenanceTarget = Readonly<{
  installationId: AccountsInstallationId;
  roleName: PostgresTarget["roleName"];
}>;

export const isAccountsMaintenanceTarget = async (
  database: Kysely<AccountsDatabaseSchema>,
  expected: MaintenanceTarget,
): Promise<boolean> => {
  const match = await database.withSchema("accounts").selectFrom("installation").select("singleton")
    .where("installation_id", "=", expected.installationId)
    .where("schema_version", "=", maintenanceSchemaVersion)
    .where((eb) => {
      const currentSetting = (name: "session_authorization" | "role" | "is_superuser"): Expression<string> =>
        eb.fn<string>("pg_catalog.current_setting", [eb.val(name)]);
      const schemaPrivilege = (name: "USAGE" | "CREATE"): Expression<boolean> =>
        eb.fn<boolean>("pg_catalog.has_schema_privilege", [eb.val("accounts"), eb.val(name)]);
      const effectiveTablePrivileges = retentionGrants.flatMap(([table, required]) => {
        const excluded = tablePrivileges.filter((privilege) => !required.some((allowed) => allowed === privilege));
        const hasPrivilege = (privilege: (typeof tablePrivileges)[number] | readonly (typeof tablePrivileges)[number][]): Expression<boolean> =>
          eb.fn<boolean>("pg_catalog.has_table_privilege", [eb.val(table), eb.val(
            typeof privilege === "string" ? privilege : privilege.join(","),
          )]);

        return [...required.map(hasPrivilege), eb.not(hasPrivilege(excluded))];
      });

      // The driver never switches roles. An override would make the active principal differ.
      return eb.and([
        eb(currentSetting("session_authorization"), "=", expected.roleName),
        eb(currentSetting("role"), "=", "none"),
        eb(currentSetting("is_superuser"), "=", "off"),
        schemaPrivilege("USAGE"),
        eb.not(schemaPrivilege("CREATE")),
        ...effectiveTablePrivileges,
      ]);
    }).executeTakeFirst();
  return match?.singleton === true;
};

// The retention CLI supports the installation metadata introduced by migration 003.
const maintenanceSchemaVersion = 3;
const tablePrivileges = ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER"] as const;
const retentionGrants = [
  ["accounts.installation", ["SELECT"]],
  ["accounts.pending_retention_cursor", ["SELECT", "UPDATE"]],
  ["accounts.mailbox_operation", ["SELECT", "INSERT", "DELETE"]],
  ["accounts.user", ["SELECT", "DELETE"]],
  ["accounts.session", ["SELECT", "DELETE"]],
  ["accounts.verification", ["SELECT", "DELETE"]],
  ["accounts.admission_bucket", ["SELECT", "DELETE"]],
  ["accounts.account", []],
] as const;
