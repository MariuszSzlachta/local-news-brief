import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import ReaderSession from "@/features/accounts/ui/reader-session/reader-session.view";
import { readCurrentReader } from "@/backend/accounts/composition/reader-access/reader-access.composition";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

const readAccountSession = cache(async () => {
  // The navigation reads the live session after the speculative render stops here.
  await connection();
  return readCurrentReader(await headers());
});

const AccountPage = async (): Promise<React.JSX.Element> => {
  const reader = await readAccountSession();
  if (reader === "anonymous") {
    redirect(accountsRoutes.access.modes.signIn);
  }
  return <ReaderSession state={reader} />;
};

export default AccountPage;
