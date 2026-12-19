import type { accountInputLimits } from "@/shared/core/forms/account-input/account-input.config";
import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";
import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

type Limits = typeof accountInputLimits;

type Field = Readonly<{ label: string; required: true }> & (
  | Readonly<{ id: "email"; name: "email"; type: "email"; autoComplete: "email"; maxLength: Limits["mailbox"] }>
  | Readonly<{ id: "code"; name: "code"; type: "text"; autoComplete: "one-time-code";
      inputMode: "numeric"; minLength: Limits["code"]; maxLength: Limits["code"]; instruction: string }>
  | Readonly<{ id: "password"; name: "password"; type: "password";
      autoComplete: "current-password" | "new-password"; minLength: Limits["password"]["min"]; maxLength: Limits["password"]["max"]; instruction: string }>
);

export type AccessFormViewModel = Readonly<{
  action: typeof accountsRoutes.forms[AccessMode];
  method: "post";
  submitLabel: string;
  fields: readonly Field[];
}>;
