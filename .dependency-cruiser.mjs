/** @type {import("dependency-cruiser").IConfiguration} */
export default {
  forbidden: [
    {
      name: "no-source-cycles",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^src/", circular: true },
    },
    {
      name: "no-unresolved-source-aliases",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^@/", couldNotResolve: true },
    },
    {
      name: "domain-cannot-reach-outer-layers",
      severity: "error",
      from: { path: "^src/backend/[^/]+/domain/" },
      to: {
        path: "^src/(?:backend/[^/]+/(?:application|infrastructure|presentation|composition)/|app/|features/|shared/(?:backend|frontend)/)",
        reachable: true,
      },
    },
    {
      name: "model-adapter-cannot-reach-persistence",
      severity: "error",
      from: { path: "^src/(?:backend/[^/]+/infrastructure/ai|shared/backend/ai)/.+\\.adapter\\.ts$" },
      to: {
        path: "(?:^src/.*\\.repository\\.ts$|(?:^|/)node_modules/(?:@prisma/client|@neondatabase/serverless|@libsql/client|@vercel/postgres|drizzle-orm|pg|postgres|mysql2|better-sqlite3)(?:/|$)|^node:sqlite$)",
        reachable: true,
      },
    },
  ],
  options: {
    doNotFollow: { path: "(^|/)node_modules/" },
    tsConfig: { fileName: "tsconfig.json" },
    // TypeScript 7.0 does not expose the compiler API used by dependency-cruiser.
    parser: "swc",
  },
};
