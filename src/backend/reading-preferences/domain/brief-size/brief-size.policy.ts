import type { BriefSizeCatalog } from "@/shared/core/reading-preferences/brief-size/brief-size.contract";

export const briefSizeCatalog: BriefSizeCatalog = {
  defaultId: "M",
  options: [
    { id: "XS", sentences: 3 },
    { id: "S", sentences: 6 },
    { id: "M", sentences: 9 },
    { id: "L", sentences: 12 },
    { id: "XL", sentences: 15 },
  ],
};
