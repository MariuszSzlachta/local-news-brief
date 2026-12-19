import { accountsFeedback } from "@/i18n/accounts-feedback";
import { handleReaderCommand } from "@/backend/accounts/composition/reader-commands/reader-commands.composition";

type AccountRouteContext = Readonly<{ params: Promise<Readonly<{ operation: string }>> }>;

const handleAccountRequest = async (request: Request, context: AccountRouteContext): Promise<Response> => {
  const { operation } = await context.params;
  return handleReaderCommand(request, operation, accountsFeedback);
};

export {
  handleAccountRequest as POST,
  handleAccountRequest as GET,
  handleAccountRequest as HEAD,
  handleAccountRequest as PUT,
  handleAccountRequest as PATCH,
  handleAccountRequest as DELETE,
  handleAccountRequest as OPTIONS,
};
