import { useTranslations } from "next-intl";
import type { AccessAvailability } from "@/features/accounts/model/access-screen/access-availability.contract";
import type { AccessSearchParams } from "@/features/accounts/model/access-query/access-search-params.contract";
import { buildAccessScreen } from "@/features/accounts/model/access-screen/access-screen.view-model";
import AccessHeader from "@/features/accounts/ui/access-header/access-header.component";
import AccessNavigation from "@/features/accounts/ui/access-navigation/access-navigation.component";
import AccountsStatus from "@/features/accounts/ui/accounts-status/accounts-status.component";
import ReaderForm from "@/features/accounts/ui/reader-form/reader-form.form";

type AccessScreenProps = Readonly<{
  query: AccessSearchParams;
  availability: AccessAvailability;
}>;

const AccessScreen = ({ query, availability }: AccessScreenProps): React.JSX.Element => {
  const t = useTranslations("accounts");
  const model = buildAccessScreen(query, availability, t);
  const headingId = "access-heading";
  return (
    <main aria-labelledby={headingId} className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-8 px-6 py-12">
      <AccessHeader header={model.header} headingId={headingId} />
      <AccountsStatus status={model.status} />
      {model.form && <ReaderForm form={model.form} />}
      <AccessNavigation navigation={model.navigation} />
    </main>
  );
};

export default AccessScreen;
