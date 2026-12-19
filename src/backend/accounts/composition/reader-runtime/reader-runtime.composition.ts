import "server-only";
import { once } from "remeda";
import type { CurrentReaderResult } from "@/backend/accounts/application/reader-session/reader-session.port";
import { createEnrollment } from "@/backend/accounts/application/enrollment/enrollment.use-case";
import { createPasswordRecovery } from "@/backend/accounts/application/password-recovery/password-recovery.use-case";
import { createPasswordSession } from "@/backend/accounts/application/password-session/password-session.use-case";
import { createReaderRuntimeOwner, type ReaderResourceState } from "@/backend/accounts/composition/reader-runtime-owner/reader-runtime-owner.composition";
import { createCodeDelivery, type CodeDelivery, type ProofDelivery } from "@/backend/accounts/infrastructure/code-delivery/code-delivery.adapter";
import { createIdentityDatabase, type IdentityDatabase } from "@/backend/accounts/infrastructure/identity-database/identity-database.config";
import { createMailboxProvider, type MailboxProvider } from "@/backend/accounts/infrastructure/mailbox-provider/mailbox-provider.adapter";
import { createPostgresAdmission } from "@/backend/accounts/infrastructure/postgres-admission/postgres-admission.repository";
import { createPostgresMailboxReservation } from "@/backend/accounts/infrastructure/postgres-mailbox-reservation/postgres-mailbox-reservation.repository";
import { readReaderSettings, type ReaderAdmissionSettings, type ReaderSettingsResult } from "@/backend/accounts/infrastructure/reader-settings/reader-settings.config";
import type { BrowserSessionContext } from "@/backend/accounts/infrastructure/verified-session/verified-session.adapter";
import type { ReaderFormDependencies, SignOutDependencies } from "@/backend/accounts/presentation/reader-command/reader-form-dependencies.contract";

type ReadDelivery = () => Promise<ReaderResourceState<CodeDelivery>>;
type CommandOperations = Omit<ReaderFormDependencies, "ensureIssuanceReady">;
type CommandSettings = Readonly<{ admission: ReaderAdmissionSettings; enrollmentOpen: boolean }>;
type ReaderCore = Readonly<{
  identity: MailboxProvider;
  commandOperations: (() => CommandOperations) | undefined;
  admission: ReaderFormDependencies["admission"] | undefined;
}>;

const deliverUsing = (readDelivery: ReadDelivery): ProofDelivery => async (message) => {
  const delivery = await readDelivery();
  return delivery.status === "ready" ? delivery.value.deliver(message) : "failed";
};

const browserSession = (cookie: string | null): BrowserSessionContext =>
  cookie === null ? [] : [["cookie", cookie]];

const createCommandOperations = (
  settings: CommandSettings,
  database: IdentityDatabase["kysely"],
  identity: MailboxProvider,
  admission: ReaderFormDependencies["admission"],
): CommandOperations => {
  const { rateKey } = settings.admission;
  const reservation = createPostgresMailboxReservation(database, rateKey);
  return {
    admission,
    enrollment: createEnrollment({ enrollmentOpen: settings.enrollmentOpen, reservation, identity }),
    recovery: createPasswordRecovery({ reservation, identity }),
    passwordSession: createPasswordSession({ reservation, identity }),
  };
};

const acquireCore = (
  settings: ReaderSettingsResult,
  commandSettings: CommandSettings | undefined,
  resources: AsyncDisposableStack,
  readDelivery: ReadDelivery,
): ReaderCore => {
  if (settings.identity === undefined || settings.database.status !== "valid") {
    throw new Error("Accounts core settings are unavailable.");
  }

  const { kysely } = createIdentityDatabase(settings.database.settings, resources);
  const identity = createMailboxProvider(settings.identity, kysely, deliverUsing(readDelivery));
  const admission = commandSettings === undefined
    ? undefined
    : createPostgresAdmission(kysely, commandSettings.admission.rateKey, commandSettings.admission.dailyMailCap);
  const commandOperations = commandSettings !== undefined && admission !== undefined
    ? once(() => createCommandOperations(commandSettings, kysely, identity, admission))
    : undefined;
  return { identity, commandOperations, admission };
};

const acquireDelivery = (settings: ReaderSettingsResult, resources: AsyncDisposableStack): CodeDelivery => {
  if (settings.delivery.status !== "valid") {
    throw new Error("Accounts delivery settings are unavailable.");
  }

  const delivery = createCodeDelivery(settings.delivery.settings);
  resources.defer(() => delivery.close());
  return delivery;
};

type ReadCommandCore = () => Promise<ReaderCore | undefined>;
const readSignOutDependencies = async (readCore: ReadCommandCore): Promise<SignOutDependencies | undefined> => {
  const core = await readCore();
  if (core?.admission === undefined) {
    return undefined;
  }
  return {
    admission: core.admission,
    bindSessionRevocation: (cookie) => core.identity.bindSessionRevocation(browserSession(cookie)),
  };
};

export const getReaderRuntime = once(() => {
  const settings = readReaderSettings();
  const commandSettings = settings.admission !== undefined && settings.registration !== "unavailable"
    ? { admission: settings.admission, enrollmentOpen: settings.registration === "requested" }
    : undefined;
  const owner = createReaderRuntimeOwner<ReaderCore, CodeDelivery>({
    acquireCore: (resources, readDelivery) => acquireCore(settings, commandSettings, resources, readDelivery),
    acquireDelivery: (resources) => acquireDelivery(settings, resources),
  });

  const ensureIssuanceReady: ReaderFormDependencies["ensureIssuanceReady"] = async () =>
    settings.delivery.status === "valid" ? (await owner.delivery()).status : "unavailable";
  const readCommandCore = async (): Promise<ReaderCore | undefined> => {
    if (commandSettings === undefined) {
      return undefined;
    }
    const core = await owner.core();
    return core.status === "ready" ? core.value : undefined;
  };
  const readCommandDependencies = async (readCore: ReadCommandCore): Promise<ReaderFormDependencies | undefined> => {
    const core = await readCore();
    return core?.commandOperations !== undefined ? { ...core.commandOperations(), ensureIssuanceReady } : undefined;
  };
  return {
    readLiveReader: async (cookie: string | null): Promise<CurrentReaderResult> => {
      const core = await owner.core();
      return core.status === "ready" ? core.value.identity.bindCurrentReader(browserSession(cookie))() : { status: "unavailable" };
    },
    readCommandDependencies: () => readCommandDependencies(readCommandCore),
    readSignOutDependencies: () => readSignOutDependencies(readCommandCore),
    close: owner.close,
  };
});
