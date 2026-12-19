import type { ReaderSessionState } from "@/features/accounts/model/reader-session/reader-session-state.contract";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { buildReaderSession } from "@/features/accounts/model/reader-session/reader-session.view-model";
import AccountsStatus from "@/features/accounts/ui/accounts-status/accounts-status.component";

type ReaderSessionProps = Readonly<{ state: ReaderSessionState }>;

const ReaderSession = ({ state }: ReaderSessionProps): React.JSX.Element => {
  const t = useTranslations("accounts");
  const model = buildReaderSession(state, t);
  const headingId = "account-heading";

  return (
    <main aria-labelledby={headingId} className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center gap-6 px-6 py-12">
      <header>
        <h1 className="text-3xl font-bold tracking-tight text-slate-950" id={headingId}>{model.title}</h1>
      </header>
      <AccountsStatus status={model.status} tone={model.statusTone} />
      {model.action.kind === "retry" ? (
        <Link className="w-fit font-medium text-blue-800 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4" href={model.action.href}>
          {model.action.label}
        </Link>
      ) : (
        <form action={model.action.action} method={model.action.method}>
          <button className="rounded-md bg-slate-800 px-4 py-2 font-semibold text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900" type="submit">
            {model.action.label}
          </button>
        </form>
      )}
    </main>
  );
};

export default ReaderSession;
