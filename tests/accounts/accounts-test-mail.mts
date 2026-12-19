import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createServer, type Server, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "remeda";

export type AccountsTestMailRecipient = `${string}@example.test`;

const captureReadDeadlineMs = 5_000;
const captureCloseDeadlineMs = 3_000;
export const isAccountsTestMailRecipient = (value: string): value is AccountsTestMailRecipient =>
  /^[a-z0-9+-]+@example\.test$/i.test(value);

const mailFileName = (recipient: AccountsTestMailRecipient): string => {
  assert.ok(isAccountsTestMailRecipient(recipient),
    "test mail recipients use the isolated example.test mailbox shape");
  return recipient.toLowerCase();
};

export const waitForAccountsTestMail = async (
  directory: string,
  recipient: AccountsTestMailRecipient,
  occurrence: number,
): Promise<string> => {
  assert.ok(Number.isSafeInteger(occurrence) && occurrence >= 0,
    "mail occurrence is a nonnegative zero-based index");
  const file = join(directory, mailFileName(recipient));
  const deadline = Date.now() + captureReadDeadlineMs;
  while (Date.now() < deadline) {
    const captured = await readFile(file, "utf8").catch((error: unknown) => {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") { return ""; }
      throw error;
    });
    const message = captured.split("\n---MESSAGE---\n").filter(Boolean).at(occurrence);
    if (message !== undefined) { return message; }
    await delay(50);
  }
  throw new Error(`Timed out waiting for local SMTP message ${occurrence} for ${mailFileName(recipient)}.`);
};

type MailConversation =
  | Readonly<{ kind: "command" }>
  | Readonly<{ kind: "recipient"; address: AccountsTestMailRecipient }>
  | Readonly<{ kind: "message"; address: AccountsTestMailRecipient; body: string; size: number }>;

const receiveMail = (directory: string, shutdown: AbortSignal, socket: Socket): void => {
  const destroySocket = (): void => { socket.destroy(); };
  if (shutdown.aborted) { destroySocket(); return; }
  shutdown.addEventListener("abort", destroySocket, { once: true });
  socket.on("error", destroySocket);
  socket.once("close", () => shutdown.removeEventListener("abort", destroySocket));
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]();
  const receiveLine = async (conversation: MailConversation): Promise<void> => {
    const next = await lines.next();
    if (next.done) { return; }
    const line = next.value;
    if (conversation.kind === "message") {
      if (line === ".") {
        await appendFile(join(directory, conversation.address), `${conversation.body}\n---MESSAGE---\n`);
        socket.write("250 Captured\r\n");
        return receiveLine({ kind: "command" });
      }
      if (conversation.size + line.length + 1 > 8192) {
        socket.end("552 Fixture message too large\r\n");
        return;
      }
      return receiveLine({
        kind: "message",
        address: conversation.address,
        body: conversation.body + line + "\n",
        size: conversation.size + line.length + 1,
      });
    }
    if (line.startsWith("RCPT TO:")) {
      const address = /^RCPT TO:<([^<>]+)>$/i.exec(line)?.[1]?.toLowerCase();
      if (!address || !isAccountsTestMailRecipient(address)) {
        socket.write("550 Test recipient required\r\n");
        return receiveLine({ kind: "command" });
      }
      socket.write("250 Recipient accepted\r\n");
      return receiveLine({ kind: "recipient", address });
    }
    if (line === "DATA" && conversation.kind === "recipient") {
      socket.write("354 End with a dot\r\n");
      return receiveLine({ kind: "message", address: conversation.address, body: "", size: 0 });
    }
    if (line === "STARTTLS") {
      socket.end("454 TLS unavailable\r\n");
      return;
    }
    if (line === "QUIT") {
      socket.end("221 Closing\r\n");
      return;
    }
    socket.write("250 capture.local\r\n");
    return receiveLine(conversation.kind === "recipient" ? conversation : { kind: "command" });
  };
  socket.write("220 capture.local ESMTP\r\n");
  void receiveLine({ kind: "command" }).catch(() => socket.destroy());
};

const listenOnLoopback = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("Timed out binding the Accounts SMTP capture.")),
      captureCloseDeadlineMs);
    const onError = (error: Error): void => {
      clearTimeout(deadline);
      reject(error);
    };
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      clearTimeout(deadline);
      server.off("error", onError);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Accounts SMTP capture did not receive a TCP address.");
  }
  return address.port;
};

const closeServer = async (server: Server, shutdown: AbortController): Promise<void> => {
  shutdown.abort();
  if (!server.listening) { return; }
  const deadline = new AbortController();
  try {
    await Promise.race([
      new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
      delay(captureCloseDeadlineMs, undefined, { signal: deadline.signal })
        .then(() => { throw new Error("Timed out closing the Accounts SMTP capture."); }),
    ]);
  } finally {
    deadline.abort();
  }
};

export const startAccountsTestMail = async (): Promise<Readonly<{
  port: number;
  directory: string;
  close: () => Promise<void>;
}>> => {
  const directory = await mkdtemp(join(tmpdir(), "brief-accounts-test-mail-"));
  const shutdown = new AbortController();
  const server = createServer((socket) => receiveMail(directory, shutdown.signal, socket));
  try {
    const port = await listenOnLoopback(server);
    const close = once(async () => {
      try {
        await closeServer(server, shutdown);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
    return { port, directory, close };
  } catch (error: unknown) {
    await closeServer(server, shutdown).catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
};

const serveAccountsTestMail = async (): Promise<void> => {
  if (!process.send) {
    process.stderr.write("Accounts SMTP capture requires a parent IPC channel.\n");
    process.exit(1);
  }
  const capture = await startAccountsTestMail();
  process.once("disconnect", () => {
    void capture.close().then(() => process.exit(0), () => process.exit(1));
  });
  process.send({ port: capture.port, directory: capture.directory }, (error) => {
    if (error) { void capture.close().finally(() => process.exit(1)); }
  });
};

if (process.argv[2] === "--serve") {
  void serveAccountsTestMail().catch(() => {
    process.stderr.write("Accounts SMTP capture failed to start.\n");
    process.exit(1);
  });
}
