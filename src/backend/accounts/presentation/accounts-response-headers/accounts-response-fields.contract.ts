type AccountsResponseHeader = "allow" | "retry-after" | "location" | "set-cookie";
export type AccountsResponseFields = Readonly<Partial<Record<AccountsResponseHeader, string>>>;
