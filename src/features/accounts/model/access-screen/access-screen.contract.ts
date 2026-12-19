import type { AccessHeaderViewModel } from "@/features/accounts/model/access-screen/access-header.contract";
import type { AccessFormViewModel } from "@/features/accounts/model/access-form/access-form.contract";
import type { AccessNavigationViewModel } from "@/features/accounts/model/access-navigation/access-navigation.contract";
import type { AccessStatusViewModel } from "@/features/accounts/model/access-status/access-status.contract";

export type AccessScreenViewModel = Readonly<{
  header: AccessHeaderViewModel;
  status: AccessStatusViewModel | null;
  form: AccessFormViewModel | null;
  navigation: AccessNavigationViewModel;
}>;
