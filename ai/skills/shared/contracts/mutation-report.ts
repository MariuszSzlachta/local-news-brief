import { join } from "node:path";
import { run } from "node:test";
import type { TestEvent } from "node:test/reporters";
import { z } from "zod";

interface Result {
  readonly name: string;
  readonly outcome: "pass" | "assertion" | "invalid";
}

const failure = z.object({ cause: z.object({ code: z.literal("ERR_ASSERTION"), message: z.string() }) });
const observe = (event: TestEvent): readonly Result[] => {
  if (event.type !== "test:pass" && event.type !== "test:fail") {
    return [];
  }
  const { name, details, skip, todo, nesting } = event.data;
  if (skip !== undefined || todo !== undefined || nesting !== 0 || details.type !== "test") {
    return [{ name, outcome: "invalid" }];
  }
  if (event.type === "test:pass") {
    return [{ name, outcome: "pass" }];
  }
  const parsed = failure.safeParse(event.data.details.error);
  const expected = parsed.success && parsed.data.cause.message.startsWith("[" + name + "]");
  return [{ name, outcome: expected ? "assertion" : "invalid" }];
};

const results: readonly Result[] = await run({
  files: [join(process.cwd(), "witness.test.mts")],
  execArgv: ["--conditions=react-server", "--import", join(import.meta.dirname, "node-source-aliases.ts")],
  timeout: 15_000,
}).flatMap(observe).toArray();
process.stdout.write(JSON.stringify(results));
