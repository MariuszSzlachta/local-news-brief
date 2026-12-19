---
name: map-boundary-model
description: Load this skill when implementing or reviewing a pure projection from validated data to a DTO or view model with an explicit output contract.
---

# Boundary Model Mapping

## Hard Rules

- Do not choose business defaults, authorization, write preconditions, or use-case outcomes in a mapper. Take those decisions as input from the layer that owns them.
- Do not fetch, persist, parse raw payloads, or mutate the source. Accept decoded values and return the target representation.
- Do not spread an entity, storage row, or source DTO into the result. Project every exposed field explicitly, including fields in collection items. Keep private data on the owning side of the boundary.
- Do not expose a backend entity to the UI. Map it to a public DTO on the server. Map the public DTO to the view model at the presentation boundary.
- Do not infer business meaning from a missing value. Preserve absence according to the target contract. If absence changes the operation, take the already resolved outcome from the application.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Boundary data transfer | `*.dto.ts` | `reading-preferences-form-input.dto.ts` exports `ReadingPreferencesFormInputDto`. |
| Target presentation model | `*.view-model.ts` | `reading-preferences-form-config.view-model.ts` exports `ReadingPreferencesFormConfig`. |
| Pure projection | `*.mapper.ts` | `reading-preferences-form-config.mapper.ts` exports `toReadingPreferencesFormConfig`. |

## Canonical Pattern

### 1. Project a prepared input into reading preferences form configuration

```typescript
// ❌ ANTI-PATTERN — the mapper chooses how the form writes.

// [Boundary] The form mapper receives a private server record or its absence.
const toFormConfig = (saved: SavedPreferences | null, definition: FormDefinition) => ({
  // [Exposure] The spread can carry ownerId and future private fields.
  ...saved,
  // [Policy] The mapper chooses when the product's initial values apply.
  defaultValues: saved?.values ?? definition.initialValues,
  // [Exposure] Nested option objects cross the boundary without projection.
  options: definition.options,
  // [Use case] The mapper converts the presence of a record into a write mode.
  saveExpectation: saved === null
    // [Use case] The mapper selects the creation contract.
    ? { kind: "create" }
    // [Use case] The mapper selects the replacement version.
    : { kind: "replace", version: saved.version },
});
```

In this example, the server prepares the initial values and the write
precondition. It exposes a public DTO containing the selected values and
allowed options. The orchestrator receives the write precondition separately
and sends it to the action. The view-model mapper receives only the data that
the form needs for rendering and initialization.

```typescript
// ✅ CANONICAL — the public DTO carries already resolved values and choices.
// reading-preferences-form-input.dto.ts
type Field = "fontFamily" | "fontSize" | "lineHeight";
type Choice = Readonly<{ id: string; label: string }>;

export type ReadingPreferencesFormInputDto = Readonly<{
  values: Readonly<Record<Field, string>>;
  options: Readonly<Record<Field, readonly Choice[]>>;
}>;
```

```typescript
// ✅ CANONICAL — the target declares the names used by the controls.
// reading-preferences-form-config.view-model.ts
type Field = "fontFamily" | "fontSize" | "lineHeight";
type Option = Readonly<{ value: string; label: string }>;

export type ReadingPreferencesFormConfig = Readonly<{
  defaultValues: Readonly<Record<Field, string>>;
  options: Readonly<Record<Field, readonly Option[]>>;
}>;
```

```typescript
// ✅ CANONICAL — the mapper translates representation only.
// reading-preferences-form-config.mapper.ts
import type { ReadingPreferencesFormInputDto } from "@/features/reading-preferences/model/reading-preferences-form-input.dto";
import type { ReadingPreferencesFormConfig } from "@/features/reading-preferences/model/reading-preferences-form-config.view-model";

export const toReadingPreferencesFormConfig = (
  input: ReadingPreferencesFormInputDto,
): ReadingPreferencesFormConfig => {
  // Each option exposes exactly the value and label used by the control.
  const toOption = ({ id, label }: Readonly<{ id: string; label: string }>) =>
    ({ value: id, label });

  return {
    defaultValues: {
      fontFamily: input.values.fontFamily,
      fontSize: input.values.fontSize,
      lineHeight: input.values.lineHeight,
    },
    options: {
      fontFamily: input.options.fontFamily.map(toOption),
      fontSize: input.options.fontSize.map(toOption),
      lineHeight: input.options.lineHeight.map(toOption),
    },
  };
};
```

The same mapper handles first-time setup and editing because each input already
contains the values selected by the application. Here the mapper renames an
option's `id` to the control's `value` and preserves the option order and the
selected values. It creates fresh output containers and leaves the input intact.
