import { appLocale } from "@/i18n/locale.config";
import { messages } from "@/i18n/messages";

export const accountsFeedback = { locale: appLocale, ...messages[appLocale].accounts.feedback } as const;
