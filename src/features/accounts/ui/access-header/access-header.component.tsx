import Link from "next/link";
import type { AccessHeaderViewModel } from "@/features/accounts/model/access-screen/access-header.contract";

type AccessHeaderProps = Readonly<{
  header: AccessHeaderViewModel;
  headingId: string;
}>;

const AccessHeader = ({ header, headingId }: AccessHeaderProps): React.JSX.Element => (
  <header className="space-y-3">
    <Link className="text-sm font-semibold text-slate-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4" href={header.brandHref}>
      {header.brandLabel}
    </Link>
    <h1 className="text-3xl font-bold tracking-tight text-slate-950" id={headingId}>{header.title}</h1>
    {header.description && <p className="text-base leading-7 text-slate-700">{header.description}</p>}
  </header>
);

export default AccessHeader;
