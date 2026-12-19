---
name: render-form
description: Load this skill when implementing or reviewing a presentational React form that receives a prepared view model and submission bindings.
---

# Presentational Form

## Hard Rules

- Use shared Zod input rules at decoding boundaries. Derive HTML attributes and localized instructions from the same limits. Always validate on the server and preserve a working native form. Keep translation keys in the feature catalog and pass prepared strings into leaf components.

- Do not initialize React Hook Form, define a submit callback, call a Server Action, or manage request state inside a presentational form. Receive field bindings and the submit handler from the client orchestrator.
- Do not hard-code allowed options, ranges, defaults, or validation rules in JSX. Render field configuration prepared by the view-model mapper. Run the named form schema in the orchestration layer.
- Do not recreate a shared field, button, or feedback control with feature-local markup or styling when the design system provides one. The shared control owns its tokens, variants, label association, error announcement, and disabled or loading presentation.
- Do not pass an entire React Hook Form instance or raw domain entity into the component. Pass a dedicated view model and the narrow bindings needed by its controls.
- Do not choose a screen loader, error page, or form inside the form component. Receive the ready-to-render state and submit status from the parent. Render field errors alongside the fields they belong to.
- Do not construct messages or translate action outcome codes in JSX. Receive translated labels, field errors, feedback, and submit copy in the view model.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Presentational form | `*.form.tsx` | `reading-preferences.form.tsx` exports `ReadingPreferencesForm`. |
| Render data | `*.view-model.ts` | `reading-preferences-form.view-model.ts` exports `ReadingPreferencesFormViewModel`. |
| Shared controls | `*.component.tsx` | Use named controls such as `SelectField`, `FormFeedback`, and `Button`. |
| Screen composition | `*.view.tsx` | `reading-preferences.view.tsx` owns the screen-level state and supplies the form's props. |

## Canonical Pattern

### 1. Render the reading preferences form from prepared props

```tsx
// ❌ ANTI-PATTERN — excerpt from the generated form's render body.
// [Rendering] The returned form includes its own field and validation setup.
return (
  // [Submission] The handler is created inside the same component as JSX.
  <form onSubmit={onSubmit}>
    {/* [Design] A feature-local label recreates shared field markup. */}
    <label htmlFor="dailyMinutes">How many minutes would you like to read each day?</label>
    {/* [Design] The feature builds a raw control instead of using a field. */}
    <input
      // [Field contract] The feature duplicates the association with its label.
      id="dailyMinutes"
      // [Field contract] Control configuration is assembled in the view.
      type="number"
      // [Domain] A minimum is hard-coded into JSX.
      min={5}
      // [Domain] A maximum is hard-coded into JSX.
      max={600}
      // [Ownership] The renderer registers and configures the RHF field.
      {...register("dailyMinutes", {
        // [Parsing] The JSX chooses how the raw value is converted.
        valueAsNumber: true,
        // [Copy] A validation message is embedded in the field binding.
        required: "Enter a number of minutes.",
        // [Domain] Validation repeats the minimum defined on the control.
        min: { value: 5, message: "Enter at least 5 minutes." },
        // [Domain] Validation repeats the maximum defined on the control.
        max: { value: 600, message: "Enter at most 600 minutes." },
      })}
    />
    {/* [Binding] The view reads the library error object directly. */}
    {errors.dailyMinutes && (
      // [Design] Feedback is assembled instead of supplied to the field.
      <p role="alert">{errors.dailyMinutes.message}</p>
    )}

    {/* [Copy] The feature hard-codes an untranslated label. */}
    <label htmlFor="format">Preferred format</label>
    {/* [Ownership] JSX both configures the control and sets a validation rule. */}
    <select id="format" {...register("format", { required: true })}>
      {/* [Options] The view consumes raw identifiers as its presentation data. */}
      {formats.map((format) => (
        // [Translation] The protocol value doubles as the visible label.
        <option key={format} value={format}>
          {/* [Copy] The untranslated identifier is rendered to the user. */}
          {format}
        </option>
      ))}
    </select>

    {/* [Outcome] The form branches on the RHF library's error object. */}
    {errors.root?.server && (
      // [Design] The user-facing error bypasses shared feedback.
      <p role="alert">{errors.root.server.message}</p>
    )}
    {/* [Outcome] A local message string stands in for the save outcome. */}
    {resultMessage && <p role="status">{resultMessage}</p>}

    {/* [Design] A raw button defines submission feedback in the feature. */}
    <button type="submit" disabled={isPending}>
      {/* [Copy] Busy and idle labels are selected inline and untranslated. */}
      {isPending ? "Saving…" : "Save preferences"}
    </button>
  </form>
);
```

```typescript
// ✅ CANONICAL — render data and events have small, separate contracts.
// reading-preferences-form.view-model.ts
type PreferenceField = "fontFamily" | "fontSize" | "lineHeight";

type FieldModel = Readonly<{
  id: string;
  label: string;
  options: readonly Readonly<{ value: string; label: string }>[];
  error: string | null;
}>;

export type ReadingPreferencesFormViewModel = Readonly<{
  fields: Readonly<Record<PreferenceField, FieldModel>>;
  feedback: Readonly<{ kind: "error" | "success"; text: string }> | null;
  submit: Readonly<{ label: string; disabled: boolean; loading: boolean }>;
}>;
```

```tsx
// ✅ CANONICAL — the form composes shared controls with prepared data.
// reading-preferences.form.tsx
import type { ComponentPropsWithoutRef, Ref } from "react";
import type { ReadingPreferencesFormViewModel } from "@/features/reading-preferences/model/reading-preferences-form.view-model";
import { Button } from "@/shared/frontend/ui/button/button.component";
import { FormFeedback } from "@/shared/frontend/ui/form-feedback/form-feedback.component";
import { SelectField } from "@/shared/frontend/ui/select-field/select-field.component";

type PreferenceField = keyof ReadingPreferencesFormViewModel["fields"];
type NativeSelect = ComponentPropsWithoutRef<"select">;

// The RHF orchestrator supplies only the bindings needed by the renderer.
type FieldBinding<Name extends PreferenceField> = Readonly<{
  name: Name;
  ref: Ref<HTMLSelectElement>;
  onChange: NonNullable<NativeSelect["onChange"]>;
  onBlur: NonNullable<NativeSelect["onBlur"]>;
}>;

type ReadingPreferencesFormProps = Readonly<{
  model: ReadingPreferencesFormViewModel;
  bindings: Readonly<{ [Name in PreferenceField]: FieldBinding<Name> }>;
  onSubmit: NonNullable<ComponentPropsWithoutRef<"form">["onSubmit"]>;
}>;

export const ReadingPreferencesForm = ({
  model,
  bindings,
  onSubmit,
}: ReadingPreferencesFormProps) => (
  <form onSubmit={onSubmit}>
    <SelectField field={model.fields.fontFamily} binding={bindings.fontFamily} />
    <SelectField field={model.fields.fontSize} binding={bindings.fontSize} />
    <SelectField field={model.fields.lineHeight} binding={bindings.lineHeight} />

    <FormFeedback feedback={model.feedback} />

    <Button
      type="submit"
      disabled={model.submit.disabled}
      loading={model.submit.loading}
    >
      {model.submit.label}
    </Button>
  </form>
);
```

- `SelectField` renders the label, options, and field error. It binds the provided events and ref to its native select, and associates a visible error with the field using `aria-describedby` and `aria-invalid`.
- `FormFeedback` accepts null, a translated failure message, or a translated success message. `Button` renders its shared loading and disabled variants from the supplied props.
- The client orchestrator initializes RHF with prepared defaults and delegates submission to the existing action. The component receives the ready state, including pending and field feedback. A page-level load failure or initial loader belongs to the parent screen.
