import type { BriefSizeCatalog } from "@/shared/core/reading-preferences/brief-size/brief-size.contract";

type SizePreviewOption = { readonly id: BriefSizeCatalog["defaultId"]; readonly text: string };
type SizePreview = { readonly options: readonly SizePreviewOption[]; readonly initial: SizePreviewOption };

export const prepareSizePreview = (catalog: BriefSizeCatalog, sentences: readonly string[]): SizePreview | null => {
  if (new Set(catalog.options.map((option) => option.id)).size !== catalog.options.length) {
    return null;
  }
  const options = catalog.options.map((option) => ({
    id: option.id,
    text: sentences.slice(0, option.sentences).join(" "),
  }));
  const initial = options.find((option) => option.id === catalog.defaultId);
  if (!initial) {
    return null;
  }
  return { options, initial };
};
