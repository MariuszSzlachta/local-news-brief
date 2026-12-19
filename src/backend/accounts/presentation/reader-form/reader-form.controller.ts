import type { FormFeedback } from "@/backend/accounts/presentation/accounts-http-response/form-feedback.contract";
import type { ReaderFormOptions } from "@/backend/accounts/presentation/reader-command/reader-form-options.contract";
import { createAccountsHttpResponse } from "@/backend/accounts/presentation/accounts-http-response/accounts-http-response.factory";
import { dispatchReaderCommand } from "@/backend/accounts/presentation/reader-command/reader-command.service";

export const createReaderFormController = (options: ReaderFormOptions) =>
  async (request: Request, operation: string, copy?: FormFeedback): Promise<Response> =>
    createAccountsHttpResponse(await dispatchReaderCommand(options, request, operation), copy && { request, copy });
