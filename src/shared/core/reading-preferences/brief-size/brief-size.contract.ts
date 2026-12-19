type BriefSizeId = "XS" | "S" | "M" | "L" | "XL";

export type BriefSizeCatalog = {
  readonly defaultId: BriefSizeId;
  readonly options: readonly {
    readonly id: BriefSizeId;
    readonly sentences: 3 | 6 | 9 | 12 | 15;
  }[];
};
