import { getRequestConfig } from "next-intl/server";
import { appLocale } from "@/i18n/locale.config";
import { messages } from "@/i18n/messages";

export default getRequestConfig(() => ({
  locale: appLocale,
  messages: messages[appLocale],
  timeZone: "Europe/Warsaw",
}));
