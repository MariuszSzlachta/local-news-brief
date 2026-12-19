import type { ReaderId } from "@/backend/accounts/domain/reader-id/reader-id.contract";
import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";

type Operation = ReaderCommand["operation"];
type Command<Selected extends Operation> = Extract<ReaderCommand, { operation: Selected }>;
type CommandExample<Selected extends Operation> = {
  [Action in Selected]: {
    [Field in keyof Command<Action>]: Field extends "operation" ? Action : string;
  };
}[Selected];

// Fixed, certified examples keep application unit tests independent of the wire decoder.
const exampleMailboxes = new Set([
  "reader@example.test",
  "missing-reader@example.test",
  "pending-reader@example.test",
  "verified-reader@example.test",
]);
const exampleProofs = new Set(["00000000", "00128460", "12345678"]);
const examplePasswords = new Set([
  "  a long test password ",
  "a long test password",
  "new reader password!8",
]);

const isKnownExample = <Selected extends Operation>(
  example: CommandExample<Selected>,
): example is CommandExample<Selected> & Command<Selected> =>
  (!("email" in example) || (typeof example.email === "string" && exampleMailboxes.has(example.email))) &&
  (!("code" in example) || (typeof example.code === "string" && exampleProofs.has(example.code))) &&
  (!("password" in example) || (typeof example.password === "string" && examplePasswords.has(example.password)));

export const readerCommandFixture = <Selected extends Operation>(
  example: Readonly<{ operation: Selected }> & CommandExample<Selected>,
): Command<Selected> => {
  if (!isKnownExample<Selected>(example)) {
    throw new Error("Unregistered reader command unit test example");
  }
  return example;
};

const knownReaderId = (value: string): value is ReaderId => value === "e531f1ba-cf71-4325-aaf2-475a4522b187";

export const pendingReaderIdFixture = (): ReaderId => {
  const fixture = "e531f1ba-cf71-4325-aaf2-475a4522b187";
  if (!knownReaderId(fixture)) {
    throw new Error("Unregistered reader ID unit test example");
  }
  return fixture;
};
