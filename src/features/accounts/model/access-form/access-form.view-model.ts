import type { AccountsTranslator } from "@/features/accounts/i18n/accounts-translator.contract";
import type { AccessMode } from "@/features/accounts/model/access-query/access-mode.contract";
import type { AccessFormViewModel } from "@/features/accounts/model/access-form/access-form.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import { accountInputLimits as limits } from "@/shared/core/forms/account-input/account-input.config";

type Field = AccessFormViewModel["fields"][number];

export const buildAccessForm = (mode: AccessMode, t: AccountsTranslator): AccessFormViewModel => ({
  action: accountsRoutes.forms[mode],
  method: "post",
  submitLabel: t(`form.modes.${mode}.submitLabel`),
  fields: fieldsFor(mode, t),
});

const fieldsFor = (mode: AccessMode, t: AccountsTranslator): readonly Field[] => {
  const email: Field = {
    id: "email", name: "email", type: "email", autoComplete: "email",
    label: t("form.fields.email"), maxLength: limits.mailbox, required: true,
  };
  switch (mode) {
    case "register":
    case "recover": return [email];
    case "sign-in": return [email, passwordField(mode, t)];
    case "confirm":
    case "reset": return [email, codeField(t), passwordField(mode, t)];
  }
};

const codeField = (t: AccountsTranslator): Field => ({
  id: "code", name: "code", type: "text", autoComplete: "one-time-code", inputMode: "numeric",
  label: t("form.fields.code"),
  instruction: t("form.fields.codeInstruction", { digits: limits.code }),
  minLength: limits.code, maxLength: limits.code, required: true,
});

const passwordField = (mode: "confirm" | "reset" | "sign-in", t: AccountsTranslator): Field => ({
  id: "password", name: "password", type: "password",
  label: t(mode === "reset" ? "form.fields.newPassword" : "form.fields.password"),
  autoComplete: mode === "sign-in" ? "current-password" : "new-password",
  instruction: t("form.fields.passwordInstruction", limits.password),
  minLength: limits.password.min, maxLength: limits.password.max, required: true,
});
