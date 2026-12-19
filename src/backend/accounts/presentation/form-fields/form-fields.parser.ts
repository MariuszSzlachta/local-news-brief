import type { ReaderCommand } from "@/backend/accounts/application/reader-command/reader-command.command";
import { normalizeMailbox } from "@/backend/accounts/presentation/mailbox-address/mailbox-address.rule";
import { readerFields } from "@/backend/accounts/presentation/form-fields/reader-fields.schema";
import type { ReaderCommandFor } from "@/backend/accounts/application/reader-command/reader-command-for.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import { z } from "zod";

type FormErrorCode = "malformed" | "invalid_shape" | "invalid_field";
type AccountFormOutcome =
  | Readonly<{ ok: true; value: ReaderCommand }>
  | Readonly<{ ok: false; error: Readonly<{ code: FormErrorCode }> }>;
type FormOperation = keyof typeof accountsRoutes.forms;

const envelopeSchema = z.strictObject({
  operation: z.string(),
  body: z.string().nullable(),
});

const mailboxField = z.string().transform((value, context) => {
  const normalized = normalizeMailbox(value);
  if (normalized.status === "invalid") {
    context.addIssue({ code: "custom" });
    return z.NEVER;
  }
  return normalized.mailbox;
});

const emailFields = z.strictObject({ email: mailboxField });
const proofFields = z.strictObject({ email: mailboxField, ...readerFields });

/** Every route requires a schema producing exactly the command for its own operation. */
type CommandSchemas = { [Operation in FormOperation]: z.ZodType<ReaderCommandFor<Operation>> };

const commandSchemas = {
  register: emailFields.transform((fields) => ({ operation: "register", ...fields }) as const),
  recover: emailFields.transform((fields) => ({ operation: "recover", ...fields }) as const),
  confirm: proofFields.transform((fields) => ({ operation: "confirm", ...fields }) as const),
  reset: proofFields.transform((fields) => ({ operation: "reset", ...fields }) as const),
  "sign-in": z.strictObject({ email: mailboxField, password: readerFields.password })
    .transform((fields) => ({ operation: "sign-in", ...fields }) as const),
  "sign-out": z.strictObject({}).transform(() => ({ operation: "sign-out" }) as const),
} satisfies CommandSchemas;

const isFormOperation = (operation: string): operation is FormOperation =>
  Object.hasOwn(accountsRoutes.forms, operation);

const rejected = (code: FormErrorCode): AccountFormOutcome => ({ ok: false, error: { code } });

const decodeFields = (body: string): Readonly<Record<string, string>> | undefined => {
  if (!body.isWellFormed() || (body.length > 0 && body.split("&").includes(""))) {
    return undefined;
  }
  try {
    // The form decoder is forgiving. First reject broken percent escapes and invalid UTF-8.
    decodeURIComponent(body);
  } catch {
    return undefined;
  }

  // Supply the optional query prefix ourselves so a literal leading "?" stays in the first field.
  const parameters = new URLSearchParams("?" + body);
  if (parameters.has("") || new Set(parameters.keys()).size !== parameters.size) {
    return undefined;
  }
  return Object.fromEntries(parameters);
};

export const decodeAccountForm = (input: unknown): AccountFormOutcome => {
  const envelope = envelopeSchema.safeParse(input);
  if (!envelope.success || envelope.data.body === null) {
    return rejected("malformed");
  }

  const { operation, body } = envelope.data;
  const fields = decodeFields(body);
  if (fields === undefined) {
    return rejected("malformed");
  }
  if (!isFormOperation(operation)) {
    return rejected("invalid_shape");
  }

  const command = commandSchemas[operation].safeParse(fields);
  if (!command.success) {
    const invalidShape = command.error.issues.some(({ code }) => code === "invalid_type" || code === "unrecognized_keys");
    return rejected(invalidShape ? "invalid_shape" : "invalid_field");
  }
  return { ok: true, value: command.data };
};
