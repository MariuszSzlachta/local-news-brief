import { Client } from "pg";
import { z } from "zod";

/** PostgreSQL connection target policy. An explicit TCP port must be in the range 1 through 65,535. */
const MAX_POSTGRES_PORT = 65_535;

const postgresUrlFactsSchema = z.strictObject({
  protocol: z.enum(["postgres:", "postgresql:"]),
  hostname: z.string().min(1),
  username: z.string().min(1),
  databasePath: z.string().refine((path) => path.length > 1 && !path.slice(1).includes("/")),
  queryParameterCount: z.literal(0),
  fragment: z.literal(""),
  port: z.number().int().positive().max(MAX_POSTGRES_PORT).optional(),
});

const postgresTargetSchema = z.strictObject({
  connectionString: z.string().min(1),
  hostname: z.string().min(1),
  roleName: z.string().min(1),
  port: z.number().int().positive().max(MAX_POSTGRES_PORT).optional(),
}).brand<"PostgresTarget">();
export type PostgresTarget = z.output<typeof postgresTargetSchema>;

const parseUrl = (value: string): URL | undefined => {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
};

const driverIdentity = (connectionString: string): Readonly<{ hostname: string; roleName: string }> | undefined => {
  try {
    const client = new Client({ connectionString });
    return client.host && client.user ? { hostname: client.host, roleName: client.user } : undefined;
  } catch {
    return undefined;
  }
};

export const readPostgresTarget = (connectionString: string): PostgresTarget | undefined => {
  const url = parseUrl(connectionString);
  if (!url) {
    return undefined;
  }
  const facts = postgresUrlFactsSchema.safeParse({
    protocol: url.protocol,
    hostname: url.hostname,
    username: url.username,
    databasePath: url.pathname,
    queryParameterCount: url.searchParams.size,
    fragment: url.hash,
    port: url.port.length === 0 ? undefined : Number(url.port),
  });
  if (!facts.success) {
    return undefined;
  }
  const identity = driverIdentity(connectionString);
  if (!identity) {
    return undefined;
  }
  return postgresTargetSchema.safeParse({
    connectionString,
    ...identity,
    ...(facts.data.port === undefined ? {} : { port: facts.data.port }),
  }).data;
};
