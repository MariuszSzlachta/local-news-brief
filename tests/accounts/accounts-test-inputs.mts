import assert from "node:assert/strict";
import type { ConfirmationProof, RecoveryProof } from "@/backend/accounts/application/mailbox-proof/mailbox-proof.port";
import type { ReaderCommand, ReaderFormOperands } from "@/backend/accounts/application/reader-command/reader-command.command";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";
import { normalizeMailbox } from "@/backend/accounts/presentation/mailbox-address/mailbox-address.rule";
import { decodeReaderProofCode } from "@/backend/accounts/presentation/reader-proof-code/reader-proof-code.schema";
import { readTrustedSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { decodeReaderPassword } from "@/backend/accounts/presentation/reader-password/reader-password.schema";

const mailbox = (input: string): ReaderFormOperands["email"] => {
  const decoded = normalizeMailbox(input);
  assert.equal(decoded.status, "valid", "fixture mailbox must meet the real ingress grammar");
  return decoded.mailbox;
};

const password = (input: string): ReaderFormOperands["password"] => {
  const decoded = decodeReaderPassword(input);
  assert.ok(decoded.ok, "fixture password must meet the real ingress policy");
  return decoded.value;
};

type Operation = ReaderCommand["operation"];
type Command<Selected extends Operation> = Extract<ReaderCommand, { operation: Selected }>;
type RawCommand<Selected extends Operation> = {
  [Action in Selected]: {
    [Field in keyof Command<Action>]: Field extends "operation" ? Action : string;
  };
}[Selected];

const hasOperation = <Selected extends Operation>(
  command: ReaderCommand,
  operation: Selected,
): command is Command<Selected> => command.operation === operation;

const command = <Selected extends Operation>(input: Readonly<{ operation: Selected }> & RawCommand<Selected>): Command<Selected> => {
  const { operation, ...fields } = input;
  const decoded = decodeAccountForm({ operation, body: new URLSearchParams(fields).toString() });
  assert.ok(decoded.ok && hasOperation(decoded.value, operation), "fixture command must pass the real form decoder");
  return decoded.value;
};

const credentials = (
  address: string,
  secret: string,
): Readonly<{ mailbox: ReaderFormOperands["email"]; password: ReaderFormOperands["password"] }> =>
  ({ mailbox: mailbox(address), password: password(secret) });

type ConfirmationInput = Parameters<ConfirmationProof["completeConfirmation"]>[0];
type RecoveryInput = Parameters<RecoveryProof["completeRecovery"]>[0];

const proof = <Stage extends ConfirmationInput["operation"] | RecoveryInput["operation"]>(
  operation: Stage,
  input: Readonly<{ mailbox: string; code: string; newPassword: string }>,
): Readonly<Omit<ConfirmationInput, "operation"> & { operation: Stage }> => {
  const code = decodeReaderProofCode(input.code);
  assert.ok(code.ok, "fixture proof must meet the real ingress grammar");
  return { operation, mailbox: mailbox(input.mailbox), code: code.value, newPassword: password(input.newPassword) };
};
const source = (address: string): Extract<ReturnType<typeof readTrustedSource>, { status: "accepted" }>["trustedSource"] => {
  const parsed = readTrustedSource(address, "any-ip");
  assert.equal(parsed.status, "accepted");
  return parsed.trustedSource;
};

export const readerFixtures = { command, credentials, mailbox, proof, source } as const;
