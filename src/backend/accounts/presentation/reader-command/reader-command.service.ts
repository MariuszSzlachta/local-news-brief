import { revokePasswordSession } from "@/backend/accounts/application/password-session/revoke-password-session.use-case";
import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";
import type { AccountsResponseIntent } from "@/backend/accounts/presentation/accounts-response-intent/accounts-response-intent.contract";
import type { ReaderCommandFor } from "@/backend/accounts/application/reader-command/reader-command-for.contract";
import { readReaderRequest } from "@/backend/accounts/presentation/reader-request/reader-request.middleware";
import { presentReaderResponse } from "@/backend/accounts/presentation/reader-response/reader-response.presenter";
import type { TrustedClientSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import type { ReaderFormDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";
import type { ReaderFormOptions } from "@/backend/accounts/presentation/reader-command/reader-form-options.contract";
import type { CommandStrategy } from "@/backend/accounts/presentation/reader-command/command-strategy.contract";

export const dispatchReaderCommand = async (
  options: ReaderFormOptions,
  request: Request,
  operation: string,
): Promise<AccountsResponseIntent> => {
  try {
    const input = await readReaderRequest(options, request, operation);
    if (input.status === "rejected") {
      return input.intent;
    }
    if (input.command.operation === "sign-out") {
      return await signOut(options, input.trustedSource, request);
    }
    const strategy = selectStrategy(input.command, input.trustedSource);
    if (strategy.requiresRegistration && !input.publicRegistration) {
      return presentReaderResponse({ status: "closed" });
    }
    const handlers = await options.resolveDependencies();
    if (!handlers) {
      return presentReaderResponse({ status: "unavailable" });
    }
    return await executeCommand(strategy, handlers);
  } catch {
    return presentReaderResponse({ status: "unavailable" });
  }
};

const executeCommand = async (
  strategy: CommandStrategy,
  handlers: ReaderFormDependencies,
): Promise<AccountsResponseIntent> => {
  if (strategy.requiresDelivery && await handlers.ensureIssuanceReady() !== "ready") {
    return presentReaderResponse({ status: "unavailable" });
  }
  const admission = await handlers.admission.admit(strategy.admission);
  if (admission.status !== "admitted") {
    return presentReaderResponse(admission);
  }
  return strategy.execute(handlers);
};

const selectStrategy = (
  command: Exclude<ReaderCommand, ReaderCommandFor<"sign-out">>,
  trustedSource: TrustedClientSource,
): CommandStrategy => {
  switch (command.operation) {
    case "register":
    case "confirm":
      return {
        requiresRegistration: true,
        requiresDelivery: command.operation === "register",
        admission: { operation: command.operation, trustedSource, mailbox: command.email },
        execute: async ({ enrollment }) => presentReaderResponse({
          status: "enrollment",
          outcome: command.operation === "register" ? await enrollment.register(command) : await enrollment.confirm(command),
        }),
      };
    case "recover":
    case "reset":
      return recoveryStrategy(command, trustedSource);
    case "sign-in":
      return {
        requiresRegistration: false,
        requiresDelivery: false,
        admission: { operation: command.operation, trustedSource, mailbox: command.email },
        execute: ({ passwordSession }) => signIn(passwordSession, command),
      };
  }
};

const recoveryStrategy = (
  command: ReaderCommandFor<"recover" | "reset">,
  trustedSource: TrustedClientSource,
): CommandStrategy => ({
  requiresRegistration: false,
  requiresDelivery: command.operation === "recover",
  admission: {
    operation: command.operation === "recover" ? "recovery-request" : "recovery-reset",
    trustedSource,
    mailbox: command.email,
  },
  execute: async ({ recovery }) => presentReaderResponse({
    status: "recovery",
    outcome: command.operation === "recover" ? await recovery.recover(command) : await recovery.reset(command),
  }),
});

const signIn = async (
  sessions: ReaderFormDependencies["passwordSession"],
  command: ReaderCommandFor<"sign-in">,
): Promise<AccountsResponseIntent> => {
  const outcome = await sessions.signIn(command);
  switch (outcome.status) {
    case "signed-in": return presentReaderResponse({ status: "signed-in", artifact: outcome.receipt.artifact });
    case "invalid": return presentReaderResponse({ status: "invalid", operation: command.operation });
    case "busy":
    case "unavailable": return presentReaderResponse({ status: outcome.status });
  }
};

const signOut = async (
  options: ReaderFormOptions,
  trustedSource: TrustedClientSource,
  request: Request,
): Promise<AccountsResponseIntent> => {
  const handlers = await options.resolveSignOutDependencies();
  if (!handlers) {
    return presentReaderResponse({ status: "unavailable" });
  }
  const signOutAdmission = await handlers.admission.admit({ operation: "sign-out", trustedSource });
  if (signOutAdmission.status !== "admitted") {
    return presentReaderResponse(signOutAdmission);
  }
  const outcome = await revokePasswordSession(handlers.bindSessionRevocation(request.headers.get("cookie")));
  return outcome.status === "signed-out"
    ? presentReaderResponse({ status: "signed-out", artifact: outcome.receipt.artifact })
    : presentReaderResponse(outcome);
};
