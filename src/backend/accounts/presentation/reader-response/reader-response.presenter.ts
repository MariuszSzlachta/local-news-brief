import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";
import type { AccountsResponseIntent } from "@/backend/accounts/presentation/accounts-response-intent/accounts-response-intent.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import type { ReaderResponseInput } from "@/backend/accounts/presentation/reader-response/reader-response-input.contract";

type WorkflowOutcome = Extract<ReaderResponseInput, { status: "enrollment" | "recovery" }>;
type AccountsResponseLocation = Extract<AccountsResponseIntent, { readonly kind: "redirect" }>["location"];
const invalidLocations = {
  register: accountsRoutes.access.statuses.register.invalid,
  confirm: accountsRoutes.access.statuses.confirm.invalid,
  recover: accountsRoutes.access.statuses.recover.invalid,
  reset: accountsRoutes.access.statuses.reset.invalid,
  "sign-in": accountsRoutes.access.statuses.signIn.invalid,
  "sign-out": accountsRoutes.access.statuses.signIn.invalid,
} satisfies Record<ReaderCommand["operation"], AccountsResponseLocation>;

const unavailable: AccountsResponseIntent = { kind: "empty", status: 503 };

export const presentReaderResponse = (input: ReaderResponseInput): AccountsResponseIntent => {
  switch (input.status) {
    case "enrollment":
    case "recovery": return presentWorkflow(input);
    case "busy":
    case "unavailable": return unavailable;
    case "not-found": return { kind: "empty", status: 404 };
    case "method-not-allowed": return { kind: "method-not-allowed" };
    case "forbidden": return { kind: "empty", status: 403 };
    case "too-large": return { kind: "empty", status: 413 };
    case "unsupported-media-type": return { kind: "empty", status: 415 };
    case "limited": return { kind: "limited", retryAfterSeconds: input.retryAfterSeconds };
    case "signed-in":
    case "signed-out": return { kind: "session-redirect", artifact: input.artifact };
    case "closed": return { kind: "redirect", location: accountsRoutes.access.modes.signIn };
    case "invalid": return { kind: "redirect", location: invalidLocations[input.operation] };
  }
};

const presentWorkflow = (input: WorkflowOutcome): AccountsResponseIntent => {
  const { modes, statuses } = accountsRoutes.access;
  switch (input.outcome.status) {
    case "busy":
    case "unavailable": return unavailable;
    case "invalid": return { kind: "redirect", location: invalidLocations[input.outcome.operation] };
    case "sent": return {
      kind: "redirect",
      location: input.status === "recovery" ? statuses.reset.sent : statuses.confirm.sent,
    };
    case "closed": return { kind: "redirect", location: modes.signIn };
    case "confirmed": return { kind: "redirect", location: statuses.signIn.confirmed };
    case "password-reset": return { kind: "redirect", location: statuses.signIn.reset };
  }
};
