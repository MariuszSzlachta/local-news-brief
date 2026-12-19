import Link from "next/link";
import type { AccessNavigationViewModel } from "@/features/accounts/model/access-navigation/access-navigation.contract";

type AccessNavigationProps = Readonly<{ navigation: AccessNavigationViewModel }>;

const AccessNavigation = ({ navigation }: AccessNavigationProps): React.JSX.Element => (
  <nav aria-label={navigation.label}>
    <ul className="flex flex-wrap gap-x-6 gap-y-3">
      {navigation.links.map((link) => (
        <li key={link.href}>
          <Link className="font-medium text-blue-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4" href={link.href}>
            {link.label}
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);

export default AccessNavigation;
