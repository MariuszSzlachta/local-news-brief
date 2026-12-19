import type { accountsRoutes } from "@/shared/core/routing/accounts-routes/accounts-routes.config";

type ReaderSessionStatus = Readonly<{ role: "status"; text: string }>;
type ReaderSessionTone = "positive" | "warning";
type ReaderSessionAction =
  | Readonly<{ kind: "retry"; href: typeof accountsRoutes.pages.account; label: string }>
  | Readonly<{ kind: "sign-out"; action: typeof accountsRoutes.forms["sign-out"]; method: "post"; label: string }>;
export type ReaderSessionViewModel = Readonly<{
  title: string;
  status: ReaderSessionStatus;
  statusTone: ReaderSessionTone;
  action: ReaderSessionAction;
}>;
