import { useTranslations } from "next-intl";

const AccountLoading = (): React.JSX.Element => {
  const t = useTranslations();
  return (
    <main aria-busy="true" className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <h1 className="text-3xl font-bold tracking-tight text-slate-950">{t("accounts.session.title")}</h1>
      <output aria-live="polite">{t("accounts.loading.checking")}</output>
    </main>
  );
};

export default AccountLoading;
