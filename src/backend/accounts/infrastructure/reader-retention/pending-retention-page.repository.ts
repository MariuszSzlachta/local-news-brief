import "server-only";
import type { ExpressionBuilder, ExpressionWrapper, Kysely, Selectable } from "kysely";
import type { AccountsDatabaseSchema } from "@/backend/accounts/infrastructure/accounts-database/accounts-database.contract";

type RetentionDatabase = Kysely<AccountsDatabaseSchema>;
type UserRow = Selectable<AccountsDatabaseSchema["user"]>;
type Version = Selectable<AccountsDatabaseSchema["pending_retention_cursor"]>["version"];
// PostgreSQL produces and consumes these values, preserving sub-millisecond precision.
type TimestampText = `${number}-${number}-${number} ${number}:${number}:${number}.${number}+00`;
type PendingPosition = Readonly<{ id: UserRow["id"]; activity: TimestampText }>;
type PendingCandidate = PendingPosition & Readonly<{ email: UserRow["email"] }>;
type PendingPage = Readonly<{ version: Version; candidates: readonly PendingCandidate[] }>;
type CursorRow = Readonly<{
  version: Version;
  cutoff: TimestampText | null;
  upperAt: TimestampText | null;
  upperId: UserRow["id"] | null;
  afterAt: TimestampText | null;
  afterId: UserRow["id"] | null;
}>;
type PendingCursor = Readonly<{
  version: Version;
  cutoff: TimestampText;
  upper: PendingPosition;
  after: PendingPosition | undefined;
}>;

export const readPendingRetentionPage = async (
  database: RetentionDatabase,
  limit: number,
): Promise<PendingPage | undefined> => {
  const cursor = await readPendingCursor(database);
  if (cursor === undefined) {
    return undefined;
  }
  const query = database.withSchema("accounts").selectFrom("user")
    .select((eb) => ["id", "email", timestampText(eb, eb.ref("updatedAt")).$notNull().as("activity")])
    .where("emailVerified", "=", false)
    .where((eb) => eb("updatedAt", "<", eb.cast<Date>(eb.val(cursor.cutoff), "timestamptz")))
    .where((eb) => eb(eb.refTuple("updatedAt", "id"), "<=", eb.tuple(
      eb.cast<Date>(eb.val(cursor.upper.activity), "timestamptz"), cursor.upper.id,
    )))
    .orderBy("updatedAt").orderBy("id").limit(limit);
  const after = cursor.after;
  const candidates: readonly PendingCandidate[] = await (after === undefined ? query : query.where((eb) =>
    eb(eb.refTuple("updatedAt", "id"), ">", eb.tuple(
      eb.cast<Date>(eb.val(after.activity), "timestamptz"), after.id,
    )))).execute();
  return { version: cursor.version, candidates };
};

export const checkpointPendingRetentionPage = async (
  database: RetentionDatabase,
  version: Version,
  after: PendingPosition | undefined,
): Promise<void> => {
  // An overlapping worker may already have checkpointed this page. Its progress wins.
  await database.withSchema("accounts").updateTable("pending_retention_cursor")
    .where("version", "=", version)
    .set((eb) => ({
      version: eb.fn<Version>("gen_random_uuid", []),
      ...(after === undefined
        ? { cutoff: null, upper_at: null, upper_id: null, after_at: null, after_id: null }
        : { after_at: eb.cast<Date>(eb.val(after.activity), "timestamptz"), after_id: after.id }),
    }))
    .executeTakeFirst();
};

export const pendingCutoff = <DB, TB extends keyof DB>(
  builder: ExpressionBuilder<DB, TB>,
): ExpressionWrapper<DB, TB, Date> => {
  const age = builder.fn<"24 hours">("make_interval", [
    builder.val(0), builder.val(0), builder.val(0), builder.val(0), builder.val(24), builder.val(0), builder.val(0),
  ]);
  return builder.fn<Date>("date_subtract", [builder.fn<Date>("statement_timestamp", []), age]);
};

const timestampText = <DB, TB extends keyof DB>(
  eb: ExpressionBuilder<DB, TB>,
  value: ExpressionWrapper<DB, TB, Date | null>,
): ExpressionWrapper<DB, TB, TimestampText | null> => eb.fn<TimestampText | null>("to_char", [
  eb.fn<Date>("timezone", [eb.val("UTC"), value]),
  eb.val("YYYY-MM-DD HH24:MI:SS.US+00"),
]);

const startPendingCycle = (database: RetentionDatabase, version: Version): Promise<CursorRow | undefined> =>
  database.withSchema("accounts")
    .with("ceiling", (db) => db.selectFrom("user")
      .select(["id", "updatedAt"])
      .where("emailVerified", "=", false)
      .where((eb) => eb("updatedAt", "<", pendingCutoff(eb)))
      .orderBy("updatedAt", "desc").orderBy("id", "desc").limit(1))
    .updateTable("pending_retention_cursor")
    .from("ceiling")
    .where("version", "=", version)
    .set((eb) => ({
      version: eb.fn<Version>("gen_random_uuid", []),
      cutoff: pendingCutoff(eb),
      upper_at: eb.ref("ceiling.updatedAt"),
      upper_id: eb.ref("ceiling.id"),
    }))
    .returning((eb) => [
      "version",
      timestampText(eb, eb.ref("cutoff")).as("cutoff"),
      timestampText(eb, eb.ref("upper_at")).as("upperAt"),
      "upper_id as upperId",
      timestampText(eb, eb.ref("after_at")).as("afterAt"),
      "after_id as afterId",
    ])
    .executeTakeFirst();

const activeCursor = (row: CursorRow): PendingCursor => {
  if (row.cutoff === null || row.upperId === null || row.upperAt === null) {
    throw new Error("Accounts retention cursor is incomplete.");
  }
  const after = row.afterId !== null && row.afterAt !== null
    ? { id: row.afterId, activity: row.afterAt }
    : undefined;
  return { version: row.version, cutoff: row.cutoff, upper: { id: row.upperId, activity: row.upperAt }, after };
};

const readPendingCursor = async (database: RetentionDatabase): Promise<PendingCursor | undefined> => {
  const stored = await database.withSchema("accounts").selectFrom("pending_retention_cursor")
    .select((eb) => [
      "version",
      timestampText(eb, eb.ref("cutoff")).as("cutoff"),
      timestampText(eb, eb.ref("upper_at")).as("upperAt"),
      "upper_id as upperId",
      timestampText(eb, eb.ref("after_at")).as("afterAt"),
      "after_id as afterId",
    ]).executeTakeFirstOrThrow();
  const active = stored.cutoff === null ? await startPendingCycle(database, stored.version) : stored;
  return active === undefined ? undefined : activeCursor(active);
};
