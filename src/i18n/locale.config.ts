// Fixed at build time so prerendered pages, metadata and client messages agree.
const configured = process.env["NEXT_PUBLIC_APP_LOCALE"] ?? "pl";
if (configured !== "pl" && configured !== "en") {
  throw new Error("NEXT_PUBLIC_APP_LOCALE must be pl or en");
}
export const appLocale = configured;
