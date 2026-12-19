import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const root = process.cwd();
const expected = [
  "admission-mailbox", "proof-password", "signIn-result", "signOut-result",
  "email-widening", "password-widening", "code-widening", "unknown-operation",
  "register-feedback", "recover-feedback", "password-limit", "storage-mailbox-required",
  "storage-raw-mailbox", "storage-raw-source", "storage-network-source", "storage-sign-out-mailbox",
  "storage-cleanup-mailbox", "policy-mailbox-required", "proof-reset-as-confirmation", "proof-confirmation-as-reset",
  "register-confirmed-result", "confirm-registration-result", "recover-reset-result", "reset-recover-result",
  "presenter-raw-retry", "response-raw-retry", "availability-missing-mode", "availability-sign-in-closed",
  "availability-recover-closed", "availability-reset-closed",
  "registration-handler-result", "confirmation-handler-result", "recovery-handler-result", "reset-handler-result",
];
const cases = z.array(z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]+$/), setup: z.string().min(1),
  allowed: z.string().regex(/^[^\n]+$/), forbidden: z.string().regex(/^[^\n]+$/),
  diagnostic: z.strictObject({ code: z.number().int().positive(), contains: z.string().min(1) }),
})).parse(JSON.parse(readFileSync(join(import.meta.dirname, "accounts-type-probes.json"), "utf8")));
if (cases.length !== expected.length || new Set(cases.map(({ id }) => id)).size !== cases.length ||
    expected.some((id) => !cases.some((item) => item.id === id))) {
  throw new Error("Missing or repeated type obligations.");
}

const temporary = mkdtempSync(join(tmpdir(), "accounts-types-"));
const compile = (negative: boolean): readonly string[] => {
  for (const item of cases) {
    writeFileSync(join(temporary, item.id + ".ts"), [item.setup, item.allowed, negative ? item.forbidden : ""].join("\n"));
  }
  const config = join(temporary, "tsconfig.json");
  writeFileSync(config, JSON.stringify({
    extends: join(root, "tsconfig.json"), include: ["*.ts"], compilerOptions: { incremental: false, noEmit: true, types: ["node"], typeRoots: [join(root, "node_modules/@types")] },
  }));
  const result = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", config, "--pretty", "false"], {
    cwd: temporary, encoding: "utf8", timeout: 60_000,
  });
  if (result.error || result.signal || result.stderr || ![0, 1, 2].includes(result.status ?? -1)) {
    throw new Error("Compiler did not complete normally.", { cause: result.error });
  }
  if (!negative && result.status !== 0) {
    throw new Error("Positive controls must compile.\n" + result.stdout);
  }
  return result.stdout.split(/\r?\n(?=[^\s].*(?:error TS\d+:))/u).filter((entry) => /error TS\d+:/u.test(entry));
};

try {
  compile(false);
  const diagnostics = compile(true);
  const matched = cases.map(({ id, setup, diagnostic }) => {
    const location = id + ".ts(" + (setup.split("\n").length + 2) + ",";
    const hits = diagnostics.filter((entry) => {
      const fileAndMessage = entry.slice(entry.lastIndexOf("/", entry.indexOf("(")) + 1);
      return fileAndMessage.startsWith(location) && entry.includes("error TS" + diagnostic.code + ":") &&
        entry.includes(diagnostic.contains);
    });
    process.stdout.write(id + (hits.length === 1 ? " rejected\n" : " missing expected rejection\n"));
    return hits.length === 1;
  });
  if (!matched.every(Boolean) || diagnostics.length !== cases.length) {
    throw new Error("Each forbidden substitution must fail once at its own line. Inspect unexpected diagnostics.\n" + diagnostics.join("\n"));
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
