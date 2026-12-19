import { decodeAdmissionRetrySeconds } from "@/backend/accounts/application/account-admission/admission-retry-seconds.decoder";
import type { FormFeedback } from "@/backend/accounts/presentation/accounts-http-response/form-feedback.contract";
import { presentFormFeedback } from "@/backend/accounts/presentation/accounts-http-response/form-feedback.presenter";
import type { AccountsResponseFields } from "@/backend/accounts/presentation/accounts-response-headers/accounts-response-fields.contract";
import { buildAccountsResponseHeaders } from "@/backend/accounts/presentation/accounts-response-headers/accounts-response-headers.service";
import type { AccountsResponseIntent } from "@/backend/accounts/presentation/accounts-response-intent/accounts-response-intent.contract";
import { readerHttpMethods } from "@/backend/accounts/presentation/reader-http-method/reader-http-method.policy";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

const response = (status: number, headers?: AccountsResponseFields): Response =>
  new Response(null, { status, headers: buildAccountsResponseHeaders(headers) });

type Navigation = Readonly<{ request: Request; copy: FormFeedback }>;

const failure = (status: 429 | 503, navigation?: Navigation, headers?: AccountsResponseFields): Response => {
  const html = navigation && presentFormFeedback(status, navigation.request, navigation.copy);
  if (!html) {
    return response(status, headers);
  }
  return new Response(html, {
    status,
    headers: {
      ...buildAccountsResponseHeaders(headers),
      "content-type": "text/html; charset=utf-8",
      "content-language": navigation.copy.locale,
    },
  });
};

const limited = (seconds: number, navigation?: Navigation): Response =>
  decodeAdmissionRetrySeconds(seconds) !== undefined
    ? failure(429, navigation, { "retry-after": String(seconds) })
    : failure(503, navigation);

export const createAccountsHttpResponse = (intent: AccountsResponseIntent, navigation?: Navigation): Response => {
  switch (intent.kind) {
    case "empty": return intent.status === 503 ? failure(503, navigation) : response(intent.status);
    case "method-not-allowed": return response(405, { allow: readerHttpMethods.post });
    case "limited": return limited(intent.retryAfterSeconds, navigation);
    case "redirect": return response(303, { location: intent.location });
    case "session-redirect": return response(303, {
      location: intent.artifact.action === "issue" ? accountsRoutes.pages.account : accountsRoutes.access.modes.signIn,
      "set-cookie": intent.artifact.line,
    });
  }
};
