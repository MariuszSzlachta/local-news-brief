export type RetentionFamily = "pendingAccounts" | "verificationRecords" | "sessions" | "admissionBuckets";
export type RetentionFailure = Readonly<{ family: RetentionFamily }>;
export type RetentionCounts = Readonly<{
  pendingAccounts: number;
  verificationRecords: number;
  sessions: number;
  admissionBuckets: number;
}>;

export class ReaderRetentionFailure extends Error {
  declare readonly cause: Readonly<{
    confirmed: RetentionCounts;
    failures: readonly RetentionFailure[];
  }>;

  constructor(confirmed: RetentionCounts, failures: readonly RetentionFailure[]) {
    super("Accounts retention completed with partial failure.", { cause: { confirmed, failures } });
  }

  get confirmed(): RetentionCounts {
    return this.cause.confirmed;
  }

  get failures(): readonly RetentionFailure[] {
    return this.cause.failures;
  }
}
