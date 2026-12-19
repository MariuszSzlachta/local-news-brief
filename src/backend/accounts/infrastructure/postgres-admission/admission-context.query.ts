import "server-only";
import { ExpressionWrapper } from "kysely";
import type { AdmissionBucketKey } from "@/backend/accounts/domain/admission-windows/admission-source.contract";
import type { AccountsTransaction } from "@/backend/accounts/infrastructure/accounts-transaction/accounts-transaction.service";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

export const readAdmissionContext = async (
  database: AccountsTransaction,
  source: import("@/backend/accounts/domain/admission-windows/admission-source.contract").TrustedAdmissionSource,
): Promise<Readonly<{ epoch: number; prefix: AdmissionBucketKey }> | undefined> => {
  const inetType = new ExpressionWrapper<AccountsDatabaseSchema, never, string>(database.dynamic.ref("inet").toOperationNode());
  const row = await database.selectNoFrom((eb) => {
    const sourceAddress = eb.cast<string>(eb.val(source), inetType);
    const mappedIpv4Network = eb.cast<string>(eb.val("::ffff:0:0/96"), inetType);
    const ipv4MappedHost = eb.fn<AdmissionBucketKey>("host", [
      eb(
        eb.cast<string>(eb.val("0.0.0.0"), inetType),
        "+",
        eb.parens(eb(sourceAddress, "-", eb.cast<string>(eb.val("::ffff:0:0"), inetType))),
      ),
    ]);
    const ipv6Prefix = eb.cast<AdmissionBucketKey>(eb.fn<string>("network", [
      eb.fn<string>("set_masklen", [sourceAddress, eb.val(64)]),
    ]), "text");
    const prefix = eb.case()
      .when(eb.fn<number>("family", [sourceAddress]), "=", 4)
      .then(eb.fn<AdmissionBucketKey>("host", [sourceAddress]))
      .when(eb(sourceAddress, "&&", mappedIpv4Network))
      .then(ipv4MappedHost)
      .else(ipv6Prefix)
      .end();

    return [eb.fn<number>("date_part", [eb.val("epoch"), eb.fn<Date>("clock_timestamp", [])]).as("epoch"), prefix.as("prefix")];
  }).executeTakeFirst();
  const epoch = Number(row?.epoch);
  if (!Number.isFinite(epoch) || !row?.prefix) {
    return undefined;
  }
  return { epoch, prefix: row.prefix };
};
