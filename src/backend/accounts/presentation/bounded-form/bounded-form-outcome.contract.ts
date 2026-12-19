export type BoundedFormOutcome =
  | Readonly<{ status: "accepted"; body: string; bytes: number }>
  | Readonly<{ status: "unsupported-media-type" }>
  | Readonly<{ status: "malformed" }>
  | Readonly<{ status: "too-large" }>;
