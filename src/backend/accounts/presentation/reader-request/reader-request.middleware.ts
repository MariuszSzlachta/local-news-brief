import type { TrustedClientSource } from "@/backend/accounts/presentation/trusted-source/trusted-source.guard";
import { readBoundedForm } from "@/backend/accounts/presentation/bounded-form/bounded-form.middleware";
import { decodeAccountForm } from "@/backend/accounts/presentation/form-fields/form-fields.parser";
import { readerHttpMethods } from "@/backend/accounts/presentation/reader-http-method/reader-http-method.policy";
import { presentReaderResponse } from "@/backend/accounts/presentation/reader-response/reader-response.presenter";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";
import type { ReaderRequestOptions } from "@/backend/accounts/presentation/reader-request/reader-request-options.contract";
import type { ReaderRequest } from "@/backend/accounts/presentation/reader-request/reader-request.contract";

export const readReaderRequest = async (
  options: ReaderRequestOptions,
  request: Request,
  operation: string,
): Promise<ReaderRequest> => {
  if (!isSupportedOperation(operation) || new URL(request.url).pathname !== accountsRoutes.forms[operation]) {
    return { status: "rejected", intent: presentReaderResponse({ status: "not-found" }) };
  }
  const method = readerHttpMethods.parse(request);
  if (method.status !== "accepted" || method.method !== readerHttpMethods.post) {
    return { status: "rejected", intent: presentReaderResponse({ status: "method-not-allowed" }) };
  }
  const settings = options.readSettings();
  if (settings === undefined) {
    return { status: "rejected", intent: presentReaderResponse({ status: "unavailable" }) };
  }
  if (request.headers.get("origin") !== settings.appOrigin) {
    return { status: "rejected", intent: presentReaderResponse({ status: "forbidden" }) };
  }
  const trusted = settings.resolveTrustedSource(request.headers);
  if (trusted.status === "rejected") {
    return { status: "rejected", intent: presentReaderResponse({ status: "forbidden" }) };
  }

  return decodeRequest(request, operation, trusted.trustedSource, settings.publicRegistration);
};

const decodeRequest = async (
  request: Request,
  operation: keyof typeof accountsRoutes.forms,
  trustedSource: TrustedClientSource,
  publicRegistration: boolean,
): Promise<ReaderRequest> => {
  const bounded = await readBoundedForm(request);
  if (bounded.status === "too-large" || bounded.status === "unsupported-media-type") {
    return { status: "rejected", intent: presentReaderResponse(bounded) };
  }
  if (bounded.status === "malformed") {
    return { status: "rejected", intent: presentReaderResponse({ status: "invalid", operation }) };
  }
  const decoded = decodeAccountForm({ operation, body: bounded.body });
  if (!decoded.ok) {
    return { status: "rejected", intent: presentReaderResponse({ status: "invalid", operation }) };
  }
  return {
    status: "accepted",
    command: decoded.value,
    trustedSource,
    publicRegistration,
  };
};

const isSupportedOperation = (operation: string): operation is keyof typeof accountsRoutes.forms =>
  Object.hasOwn(accountsRoutes.forms, operation);
