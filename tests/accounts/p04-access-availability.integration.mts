import assert from "node:assert/strict";
import type { AccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.contract";
import { toAccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.policy";
import { readReaderSettings } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";

type ReaderEnvironment = NonNullable<Parameters<typeof readReaderSettings>[0]>;

const validEnvironment = {
  ACCOUNTS_TIER: "local",
  ACCOUNTS_APP_ORIGIN: "http://localhost:3000",
  ACCOUNTS_PUBLIC_REGISTRATION: "true",
  ACCOUNTS_DATABASE_URL: "postgresql://reader:reader@127.0.0.1:5432/brief",
  ACCOUNTS_DATABASE_CA: "",
  BETTER_AUTH_SECRET: Buffer.alloc(32, 1).toString("base64url"),
  ACCOUNTS_RATE_KEY: Buffer.alloc(32, 2).toString("base64url"),
  ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "X-Verified-Client-IP",
  ACCOUNTS_SMTP_HOST: "127.0.0.1",
  ACCOUNTS_SMTP_PORT: "1025",
  ACCOUNTS_SMTP_USER: "",
  ACCOUNTS_SMTP_SECRET: "",
  ACCOUNTS_SMTP_SENDER: "brief@example.test",
  ACCOUNTS_DAILY_MAIL_CAP: "50",
} satisfies ReaderEnvironment;

const availabilityFor = (overrides: Partial<ReaderEnvironment>): AccessAvailability =>
  toAccessAvailability(readReaderSettings({ ...validEnvironment, ...overrides }));

export const assertAccessAvailabilityScenarios = async (): Promise<void> => {
  const smtpUnavailable = {
    register: "unavailable",
    confirm: "open",
    "sign-in": "open",
    recover: "unavailable",
    reset: "open",
  } satisfies AccessAvailability;
  assert.deepEqual(availabilityFor({ ACCOUNTS_SMTP_SENDER: undefined }), smtpUnavailable);

  const ingressInvalid = {
    register: "unavailable",
    confirm: "unavailable",
    "sign-in": "unavailable",
    recover: "unavailable",
    reset: "unavailable",
  } satisfies AccessAvailability;
  assert.deepEqual(availabilityFor({
    ACCOUNTS_PUBLIC_REGISTRATION: "false",
    ACCOUNTS_TRUSTED_CLIENT_IP_HEADER: "Bad Header",
  }), ingressInvalid);

  const closedBeforeCommonDependency = {
    register: "closed",
    confirm: "closed",
    "sign-in": "unavailable",
    recover: "unavailable",
    reset: "unavailable",
  } satisfies AccessAvailability;
  assert.deepEqual(availabilityFor({
    ACCOUNTS_PUBLIC_REGISTRATION: "false",
    ACCOUNTS_DAILY_MAIL_CAP: "invalid",
    ACCOUNTS_SMTP_SENDER: undefined,
  }), closedBeforeCommonDependency);
};
