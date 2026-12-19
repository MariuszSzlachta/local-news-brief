import type { FormFeedback } from "@/backend/accounts/presentation/accounts-http-response/form-feedback.contract";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

export const presentFormFeedback = (status: 429 | 503, request: Request, copy: FormFeedback): string | null => {
  if (request.headers.get("sec-fetch-mode") !== "navigate" || !acceptsHtml(request.headers)) {
    return null;
  }
  const account = new URL(request.url).pathname === accountsRoutes.forms["sign-out"];
  const href = account ? accountsRoutes.pages.account : accountsRoutes.pages.access;
  const label = escapeText(account ? copy.accountLink : copy.accessLink);
  const title = escapeText(status === 429 ? copy.limitedTitle : copy.unavailableTitle);
  const body = escapeText(status === 429 ? copy.limitedBody : copy.unavailableBody);
  return `<!doctype html><html lang="${copy.locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>` +
    `<body><main><h1>${title}</h1><p>${body}</p><a href="${href}">${label}</a></main></body></html>`;
};

const acceptsHtml = (headers: Headers): boolean =>
  headers.get("accept")?.toLowerCase().split(",").some((media) => {
    const [type, ...parameters] = media.split(";").map((part) => part.trim());
    return type === "text/html" && parameters.every((part) => !part.startsWith("q=") || Number(part.slice(2)) > 0);
  }) ?? false;

const escapeText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
