"use client";

import { useState } from "react";
import type english from "@/features/reading-preferences/i18n/en.json";
import { prepareSizePreview } from "@/features/reading-preferences/model/size-preview/size-preview.view-model";
import type { BriefSizeCatalog } from "@/shared/core/reading-preferences/brief-size/brief-size.contract";

type Props = {
  readonly catalog: BriefSizeCatalog;
  readonly copy: Omit<typeof english, "sentences">;
  readonly sentences: readonly string[];
};

export const SizePreview = ({ catalog, copy, sentences }: Props): React.JSX.Element => {
  const preview = prepareSizePreview(catalog, sentences);
  const [selected, setSelected] = useState(preview?.initial ?? null);

  if (!preview || !selected) {
    return (
      <main className="mx-auto max-w-[65ch] px-5 py-12">
        <h1 className="text-3xl font-semibold">{copy.title}</h1>
        <p role="alert" className="mt-6">{copy.unavailable}</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-[65ch] px-5 py-12 text-slate-950 sm:py-16">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{copy.title}</h1>
      <p className="mt-4 text-lg leading-7">{copy.instructions}</p>
      <p className="mt-2 text-sm text-slate-600">{copy.previewNote}</p>
      <fieldset className="mt-8">
        <legend className="font-semibold">{copy.size}</legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {preview.options.map((option) => (
            <label key={option.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-4 font-medium has-checked:border-slate-900 has-checked:bg-slate-100 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue-700">
              <input type="radio" name="brief-size" value={option.id} checked={selected.id === option.id} onChange={() => setSelected(option)} className="accent-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" />
              {option.id}
            </label>
          ))}
        </div>
      </fieldset>
      <article aria-labelledby="preview-title" className="mt-10 rounded-2xl border border-slate-200 bg-slate-50 p-6 sm:p-8">
        <p className="text-sm font-semibold text-slate-600">{copy.fictional}</p>
        <h2 id="preview-title" className="mt-2 text-2xl font-semibold">{copy.storyTitle}</h2>
        <div aria-live="polite" aria-atomic="true" className="mt-5">
          <p className="text-sm font-medium text-slate-600">{copy.variant} {selected.id}</p>
          <p className="mt-3 leading-7">{selected.text}</p>
        </div>
      </article>
    </main>
  );
};
