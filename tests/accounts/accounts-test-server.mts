import { AsyncLocalStorage } from "node:async_hooks";
import { once } from "node:events";
import { appendFileSync, mkdtempDisposableSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { mock } from "node:test";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import next from "next";
import { z } from "zod";

type DriverModules = Readonly<{
  pg: typeof import("pg");
  nodemailer: typeof import("nodemailer");
}>;

const sessionSelect = /^\s*select\b[\s\S]*\bfrom\s+(?:"accounts"\.)?"session"(?:\s|$)/iu;
const statementText = z.union([z.string(), z.object({ text: z.string() }).transform(({ text }) => text)]);

type ObservedPath = "" | "/" | "/access" | "/account";

type RequestQueryCounter = Readonly<{
  sequence: number;
  response: ServerResponse;
  countSessionQuery: () => void;
}>;

type DriverQuery = DriverModules["pg"]["Client"]["prototype"]["query"];

type ObserveRequest = Readonly<{
  initialize: () => void;
  run: (requestPath: Exclude<ObservedPath, "">, response: ServerResponse, render: () => void) => void;
}>;

const installObservation = (path: string): ObserveRequest => {
  const require = createRequire(import.meta.url);
  const pg = z.custom<DriverModules["pg"]>((value) =>
    typeof value === "object" && value !== null && "Pool" in value && "Client" in value).parse(require("pg"));
  const nodemailer = z.custom<DriverModules["nodemailer"]>((value) =>
    typeof value === "object" && value !== null && "createTransport" in value).parse(require("nodemailer"));
  const pools = mock.method(pg, "Pool");
  const checkouts = mock.method(pg.Pool.prototype, "connect");
  const transports = mock.method(nodemailer, "createTransport");
  const requests = new AsyncLocalStorage<RequestQueryCounter>();
  const observedRequests = mock.fn();
  const lateQueries = path + ".late-session-queries";
  writeFileSync(lateQueries, "", { mode: 0o600 });

  const countQuery = (args: Parameters<DriverQuery>): void => {
    const current = requests.getStore();
    if (!current) { return; }
    const sql = statementText.safeParse(args[0]);
    if (!sql.success || !sessionSelect.test(sql.data)) { return; }
    if (current.response.writableFinished) {
      appendFileSync(lateQueries, current.sequence + "\n");
      return;
    }
    current.countSessionQuery();
  };

  const query = z.custom<DriverQuery>((method) => typeof method === "function")
    .parse(Object.getOwnPropertyDescriptor(pg.Client.prototype, "query")?.value);
  mock.method(pg.Client.prototype, "query", new Proxy(query, {
    apply(run, client: InstanceType<DriverModules["pg"]["Client"]>, args: Parameters<DriverQuery>) {
      countQuery(args);
      return run.apply(client, args);
    },
  }));

  // Snapshots and late query records contain only counts, paths, and local sequence numbers.
  const publish = (requestPath: ObservedPath, sequence: number, sessionQueries: number): void => {
    const temporary = path + ".tmp";
    writeFileSync(temporary, JSON.stringify({
      requestPath,
      sequence,
      sessionQueries,
      pools: pools.mock.callCount(),
      checkouts: checkouts.mock.callCount(),
      transports: transports.mock.callCount(),
    }), { mode: 0o600 });
    renameSync(temporary, path);
  };

  return {
    initialize: () => publish("", 0, 0),
    run: (requestPath, response, render) => {
      observedRequests();
      const sequence = observedRequests.mock.callCount();
      const sessionQueries = mock.fn();
      response.once("finish", () => publish(requestPath, sequence, sessionQueries.mock.callCount()));
      requests.run({ sequence, response, countSessionQuery: sessionQueries }, render);
    },
  };
};

const observerPath = process.env["ACCOUNTS_TEST_OBSERVATION_FILE"];
const observe = observerPath === undefined ? undefined : installObservation(observerPath);

const hostname = "127.0.0.1";
const listener = createServer();
listener.listen(0, hostname);
await once(listener, "listening");
const address = listener.address();

if (!address || typeof address === "string" || !process.send) {
  listener.close();
  throw new Error("Accounts fixture requires a loopback listener and runner IPC.");
}

const configureOrigin = (port: number): void => {
  using directory = mkdtempDisposableSync(join(tmpdir(), "brief-accounts-origin-"));
  const file = join(directory.path, "origin.env");
  writeFileSync(file, `ACCOUNTS_APP_ORIGIN=http://${hostname}:${port}\n`, { mode: 0o600 });
  process.loadEnvFile(file);
};
configureOrigin(address.port);
const app = next({ dev: false, hostname, port: address.port, httpServer: listener });

const close = async (): Promise<void> => {
  const listenerClosed = new Promise<void>((complete) => listener.close(() => complete()));
  listener.closeAllConnections();
  await listenerClosed;
  await app.close();
};

process.once("disconnect", () => {
  // Accounts owns process-lifetime pools outside Next. This disposable child ends after the HTTP listener closes.
  void close().then(() => process.exit(0), () => process.exit(1));
});

try {
  await app.prepare();
  if (process.connected) {
    const handle = app.getRequestHandler();
    observe?.initialize();
    listener.on("request", (request, response) => {
      const path = request.url?.split("?")[0];
      const render = (): void => { void handle(request, response).catch(() => { response.destroy(); }); };
      if (observe !== undefined && (path === "/" || path === "/access" || path === "/account")) {
        observe.run(path, response, render);
        return;
      }
      render();
    });
    process.send(address.port);
  }
} catch (error) {
  await close();
  throw error;
}
