import { NextIntlClientProvider } from "next-intl";
import { appLocale } from "@/i18n/locale.config";
import { messages } from "@/i18n/messages";
import type { Metadata } from "next";
import "@/app/globals.css";

export const metadata: Metadata = {
  title: messages[appLocale].home.title,
  description: messages[appLocale].home.description,
};

const RootLayout = ({ children }: LayoutProps<"/">): React.JSX.Element => (
  <html lang={appLocale}>
    <body>
      <NextIntlClientProvider messages={null}>{children}</NextIntlClientProvider>
    </body>
  </html>
);

export default RootLayout;
