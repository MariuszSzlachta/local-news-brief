/** Localized plain text for native form errors. Only the presenter supplies markup and links. */
export type FormFeedback = Readonly<{
  locale: "pl" | "en";
  limitedTitle: string;
  limitedBody: string;
  unavailableTitle: string;
  unavailableBody: string;
  accessLink: string;
  accountLink: string;
}>;
