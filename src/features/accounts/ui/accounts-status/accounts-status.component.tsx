import type { AccessStatusViewModel } from "@/features/accounts/model/access-status/access-status.contract";

const tones = {
  neutral: "border-slate-300 bg-slate-50",
  positive: "border-emerald-300 bg-emerald-50",
  warning: "border-amber-300 bg-amber-50",
} as const;

type AccountsStatusProps = Readonly<{ status: AccessStatusViewModel | null; tone?: keyof typeof tones }>;

const AccountsStatus = ({ status, tone = "neutral" }: AccountsStatusProps): React.JSX.Element | null => {
  if (status === null) {
    return null;
  }
  if (status.role === "alert") {
    return <p className="rounded-md border border-rose-300 bg-rose-50 p-4 text-slate-900" role="alert">{status.text}</p>;
  }
  return (
    <output className={`block rounded-md border p-4 text-slate-900 ${tones[tone]}`} aria-live="polite">
      {status.text}
    </output>
  );
};

export default AccountsStatus;
