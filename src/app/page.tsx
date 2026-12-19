import { useTranslations } from "next-intl";
import Link from "next/link";
import { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

const Home = (): React.JSX.Element => {
  const t = useTranslations();
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center gap-8 px-6 py-12">
      <header className="space-y-4">
        <p className="text-sm font-semibold uppercase tracking-wide text-blue-900">{t("home.title")}</p>
        <h1 className="text-4xl font-bold tracking-tight text-slate-950">{t("home.headline")}</h1>
        <p className="max-w-prose text-lg leading-8 text-slate-700">{t("home.intro")}</p>
      </header>
      <nav aria-label={t("accounts.loading.access")}>
        <ul className="flex flex-wrap gap-4">
          <li>
            <Link className="inline-flex rounded-md bg-blue-900 px-4 py-2 font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-900" href={accountsRoutes.access.modes.signIn}>
              {t("accounts.navigation.signIn")}
            </Link>
          </li>
          <li>
            <Link className="inline-flex rounded-md border border-blue-900 px-4 py-2 font-semibold text-blue-900 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-900" href={accountsRoutes.access.modes.register}>
              {t("accounts.navigation.register")}
            </Link>
          </li>
        </ul>
      </nav>
    </main>
  );
};

export default Home;
