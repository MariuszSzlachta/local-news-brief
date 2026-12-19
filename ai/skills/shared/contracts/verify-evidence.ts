import { spawnSync } from "node:child_process";

const step = (script: string, ...args: string[]): boolean => {
  const result = spawnSync("npm", ["run", script, "--", ...args], { stdio: "inherit", timeout: 900_000 });
  process.stdout.write(script + (result.status === 0 ? " passed\n" : " blocked\n"));
  return result.status === 0;
};

// Run independent checks even after failure. Never test an old build after a failed build.
const review = process.env["npm_lifecycle_event"] === "verify:accounts-review";
const checks = [
  step("check"), step("test:rules"), step("verify:boundaries", "src", "scripts/prune-accounts.mts"),
  step("verify:type-contracts"), step("test:accounts-regression"), step("test:accounts-progress"),
  step("test:accounts-system"), step("verify:design", review ? "review" : "accept"),
];
if (!checks.every(Boolean)) {
  throw new Error(review ? "Accounts review checks failed." : "Accounts acceptance blocked. Inspect each failed check above.");
}
