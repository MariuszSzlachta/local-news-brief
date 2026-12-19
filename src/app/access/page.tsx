import AccessScreen from "@/features/accounts/ui/access-screen/access-screen.view";
import { readAccessAvailability } from "@/backend/accounts/composition/reader-enrollment-access/reader-access-availability.composition";

// The native form must be visible before any client script runs.
export const instant = false;

type AccessPageProps = PageProps<"/access">;

const AccessPage = async ({ searchParams }: AccessPageProps): Promise<React.JSX.Element> => {
  const query = await searchParams;
  return <AccessScreen query={query} availability={readAccessAvailability()} />;
};

export default AccessPage;
