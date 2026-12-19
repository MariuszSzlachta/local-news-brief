import previewEn from "@/features/reading-preferences/i18n/en.json" with { type: "json" };
import previewPl from "@/features/reading-preferences/i18n/pl.json" with { type: "json" };
import pl from "@/i18n/pl.json" with { type: "json" };
import en from "@/i18n/en.json" with { type: "json" };
import accountsPl from "@/features/accounts/i18n/pl.json" with { type: "json" };
import accountsEn from "@/features/accounts/i18n/en.json" with { type: "json" };

const polish = { home: pl, accounts: accountsPl, briefSizePreview: previewPl };
const english = { home: en, accounts: accountsEn, briefSizePreview: previewEn } satisfies typeof polish;
export const messages = {
  pl: polish satisfies typeof english,
  en: english,
} satisfies Record<"pl" | "en", typeof polish>;
