import "server-only";
import nodemailer from "nodemailer";
import type { DeliverySettings } from "@/backend/accounts/infrastructure/delivery-settings/delivery-settings.config";

/** Accounts SMTP budgets in milliseconds. Connect and greeting each allow 5 seconds, socket inactivity allows 10 seconds. */
const CONNECTION_TIMEOUT_MS = 5_000;
const GREETING_TIMEOUT_MS = 5_000;
const SOCKET_TIMEOUT_MS = 10_000;

type CodeMessage = Readonly<{ email: string; code: string; expiresInSeconds: number }>;
export type ProofDelivery = (message: CodeMessage) => Promise<"sent" | "failed">;
export type CodeDelivery = Readonly<{ deliver: ProofDelivery; close(): Promise<void> }>;

export const createCodeDelivery = (settings: DeliverySettings): CodeDelivery => {
  const transporter = nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.tlsMode === "implicit-tls",
    requireTLS: settings.tlsMode === "starttls-required",
    ...(settings.auth ? { auth: { user: settings.auth.username, pass: settings.auth.secret } } : {}),
    tls: { rejectUnauthorized: true },
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    greetingTimeout: GREETING_TIMEOUT_MS,
    socketTimeout: SOCKET_TIMEOUT_MS,
  });
  return {
    deliver: async ({ email, code, expiresInSeconds }) => {
      try {
        await transporter.sendMail({
          from: settings.sender,
          to: email,
          subject: "Kod dostępu do Brief",
          text: `Twój kod: ${code}\nKod wygaśnie za ${Math.ceil(expiresInSeconds / 60)} minut.`,
        });
        return "sent";
      } catch {
        return "failed";
      }
    },
    close: async () => { transporter.close(); },
  };
};
