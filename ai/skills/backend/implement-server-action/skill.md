---
name: implement-server-action
description: Load this skill when implementing or reviewing a Next.js Server Action that submits a form to a protected application mutation.
---

# Server Action for a Protected Mutation

## Hard Rules

- Do not let a protected Server Action call a use case, repository, or storage client directly. Its only backend dependency is the registered public mutation entry. Enforce that import boundary for Server Actions and other public entry points that expose the mutation.
- Do not fetch a session, accept an actor ID from the form, or wrap individual actions in authentication helpers. Register a mandatory access policy. The shared pipeline resolves the authenticated actor and enforces the policy before invoking the use case. Protection at the route or Proxy layer does not replace this check.
- Do not read, coerce, or validate raw form fields in the action or use case. Use a dedicated decoder at the server boundary. Use the same named options and ranges in the view and decoder. Keep domain invariants in the domain.
- Do not declare the action with the `function` keyword. Export an async `const` arrow from a `"use server"` module and delegate to the registered entry.
- Do not write raw form data or an ad hoc object to storage. The use case creates or changes the domain entity and passes it to an application-owned repository port. The infrastructure implementation owns the storage mapping and atomic write.
- Do not throw an exception for an expected rejection in a new domain factory. Return a typed result. If an existing factory throws an expected invariant error, translate only that specific error at the factory call. Keep persistence outside that catch.
- Do not return an undifferentiated error shape, internal exception details, or UI copy from the mutation. Return a serializable outcome with explicit access, input, domain rejection, and success variants. The UI owns presentation.
- Do not catch unexpected failures in the action or report a later refresh failure as a failed write. Let the shared error boundary report unexpected exceptions. Return success only after the repository completes the write.

## Naming & File Contracts

| Role | File suffix | Naming convention |
|---|---|---|
| Server Action | `*.action.ts` | `save-reading-preferences.action.ts` exports `saveReadingPreferencesAction`. |
| Public mutation entry | `*.composition.ts` | `submit-reading-preferences.composition.ts` exports `submitReadingPreferences`. |
| Shared mutation registration | `*.factory.ts` | `protected-form-mutation.factory.ts` exports `registerProtectedMutation`. |
| Form decoder | `*.parser.ts` | `reading-preferences-form.parser.ts` exports `decodeReadingPreferencesForm`. |
| Application command | `*.command.ts` | `save-reading-preferences.command.ts` exports `SaveReadingPreferencesCommand`. |
| Application operation | `*.use-case.ts` | `save-reading-preferences.use-case.ts` exports `saveReadingPreferences`. |
| Application outcome | `*.result.ts` | `save-reading-preferences.result.ts` exports `SaveReadingPreferencesResult`. |
| Domain construction | `*.factory.ts` | `reading-preferences.factory.ts` exports `createReadingPreferences`. |
| Domain entity | `*.entity.ts` | `reading-preferences.entity.ts` exports `ReadingPreferences`. |
| Persistence port | `*.port.ts` | `reading-preferences.port.ts` exports `ReadingPreferencesRepository`. |
| Persistence implementation | `*.repository.ts` | Name the implementation for its domain subject and storage technology. |

## Canonical Pattern

### 1. Submit a protected mutation to save reading preferences

```typescript
// ❌ ANTI-PATTERN — the action owns access, decoding, storage, and UI outcomes.

// [Entry] The server directive selects the runtime. It does not enforce access.
"use server";

// [Refresh] The action mixes cache refresh with the write request.
import { revalidatePath } from "next/cache";
// [Access] Imports session handling into one action instead of the pipeline.
import { auth } from "@/auth";
// [Persistence] Imports a concrete storage client into the action.
import { prisma } from "@/lib/prisma";

// [Result] The action defines an outcome tied to local UI concerns.
export type ReadingPreferencesState = {
  // [Result] A single error status collapses access, input, and write failures.
  status: "idle" | "success" | "error";
  // [Presentation] Makes display copy mandatory in every outcome variant.
  message: string;
  // [Result] Optional errors allow contradictory states such as success.
  fieldErrors?: {
    // [Presentation] Uses display copy as the theme error contract.
    theme?: string;
    // [Presentation] Uses display copy as the font-size error contract.
    fontSize?: string;
    // [Presentation] Uses display copy as the line-spacing error contract.
    lineSpacing?: string;
  };
};

// [Action] Declares a full workflow as a function instead of an async const.
export async function saveReadingPreferences(
  // [Result] The React argument is valid, but uses the ambiguous state type.
  _previousState: ReadingPreferencesState,
  // [Boundary] Raw form data will be decoded inside the action body.
  formData: FormData,
// [Action] Opens a body combining access, input checks, storage, and UI copy.
): Promise<ReadingPreferencesState> {
  // [Access] Resolves the session locally, so every action must repeat it.
  const session = await auth();
  // [Access] Derives the actor in the action instead of the shared pipeline.
  const userId = session?.user?.id;

  // [Access] Adds a per-action authentication branch.
  if (!userId) {
    // [Presentation] Bakes sign-in copy into an ambiguous outcome.
    return { status: "error", message: "Sign in to save your settings." };
  }

  // [Boundary] Extracts a raw theme value without a dedicated decoder.
  const theme = formData.get("theme");
  // [Boundary] Leaks raw number input into the action workflow.
  const fontSizeText = formData.get("fontSize");
  // [Boundary] Repeats raw field extraction for a second number input.
  const lineSpacingText = formData.get("lineSpacing");

  // [Mutation] Creates an object that subsequent validation branches mutate.
  const fieldErrors: NonNullable<ReadingPreferencesState["fieldErrors"]> = {};

  // [Options] Hard-codes theme choices independently of the view contract.
  if (theme !== "light" && theme !== "dark" && theme !== "system") {
    // [Mutation] Mutates the accumulator with localized presentation copy.
    fieldErrors.theme = "Choose a valid theme.";
  }

  // [Coercion] Introduces NaN and permissive number parsing in the action.
  const fontSize = typeof fontSizeText === "string" ? Number(fontSizeText) : NaN;
  // [Limits] Hard-codes a range that can drift from the view and domain.
  if (!Number.isInteger(fontSize) || fontSize < 14 || fontSize > 24) {
    // [Presentation] Repeats the range inside a mutable error message.
    fieldErrors.fontSize = "Choose a font size from 14 to 24.";
  }

  // [Coercion] Declares a second manually parsed numeric value in the action.
  const lineSpacing =
    // [Coercion] Repeats permissive conversion and the NaN sentinel.
    typeof lineSpacingText === "string" ? Number(lineSpacingText) : NaN;
  // [Limits] Embeds another business range and validity test in the action.
  if (!Number.isFinite(lineSpacing) || lineSpacing < 1.2 || lineSpacing > 2) {
    // [Presentation] Duplicates the limits in UI copy and mutates the map.
    fieldErrors.lineSpacing = "Choose a line height from 1.2 to 2.";
  }

  // [Types] An empty error map does not prove that the values are refined.
  if (Object.keys(fieldErrors).length > 0) {
    // [Result] Builds a loose return shape instead of an invalid-input variant.
    return {
      // [Result] Reuses the same status as access and infrastructure failures.
      status: "error",
      // [Presentation] Makes the server choose the form's display copy.
      message: "Check the highlighted fields.",
      // [Boundary] Returns the action's mutable error accumulator.
      fieldErrors,
    };
  }

  // [Errors] One catch covers both persistence and post-write refresh.
  try {
    // [Persistence] Writes directly with an ORM and bypasses the entity.
    await prisma.readingPreference.upsert({
      // [Ownership] Selects the row inside the action rather than the use case.
      where: { userId },
      // [Entity] Constructs a storage record where domain creation belongs.
      create: {
        // [Mapping] Maps the authenticated ID to a storage field in the action.
        userId,
        // [Types] Passes a raw form entry that TypeScript has not refined.
        theme,
        // [Entity] Persists a coerced number without constructing the entity.
        fontSize,
        // [Entity] Skips the invariant check for the complete preference set.
        lineSpacing,
      },
      // [Entity] Changes storage fields directly and skips domain behavior.
      update: {
        // [Mapping] Repeats the theme mapping from the create branch.
        theme,
        // [Mapping] Repeats the font-size mapping in the action.
        fontSize,
        // [Mapping] Repeats the line-spacing mapping in the action.
        lineSpacing,
      },
    });

    // [Refresh] Hard-codes a route and puts refresh inside the write catch.
    revalidatePath("/settings/reading");

    // [Presentation] Returns display copy and ties saved status to refresh.
    return { status: "success", message: "Reading preferences saved." };
  // [Errors] Catches every failure without distinguishing its source.
  } catch {
    // [Errors] Converts unexpected exceptions into routine form state.
    return {
      // [Result] Again uses the same status as input and access failures.
      status: "error",
      // [Accuracy] Claims save failed even if only post-write refresh failed.
      message: "Could not save reading preferences. Try again.",
    };
  }
}
```

```typescript
// ✅ CANONICAL — one public entry for the form mutation.
// save-reading-preferences.action.ts
"use server";

import { submitReadingPreferences } from "@/backend/reading-preferences/composition/submit-reading-preferences.composition";

// Derive the submitted outcomes from the entry. Only the form adds idle.
type FormState =
  | { readonly status: "idle" }
  | Awaited<ReturnType<typeof submitReadingPreferences>>;

// React supplies the previous state. The write depends on this submission.
export const saveReadingPreferencesAction = async (
  _previousState: FormState,
  formData: FormData,
): Promise<FormState> =>
  submitReadingPreferences(formData);
```

```typescript
// ✅ CANONICAL — registration declares policy and wires dependencies once.
// submit-reading-preferences.composition.ts
import "server-only";

import { saveReadingPreferences } from "@/backend/reading-preferences/application/save-reading-preferences.use-case";
import { readingPreferencesRepository } from "@/backend/reading-preferences/infrastructure/reading-preferences.repository";
import { decodeReadingPreferencesForm } from "@/backend/reading-preferences/presentation/reading-preferences-form.parser";
import { accessPolicies } from "@/shared/backend/access/access-policies.policy";
import { registerProtectedMutation } from "@/shared/backend/mutations/protected-form-mutation.factory";

export const submitReadingPreferences = registerProtectedMutation({
  policy: accessPolicies.ownReadingPreferences,
  decode: decodeReadingPreferencesForm,
  // The trusted actor determines record ownership on every submission.
  execute: ({ actor }, preferences) =>
    saveReadingPreferences(
      { ownerId: actor.id, preferences },
      readingPreferencesRepository,
    ),
});
```

```typescript
// ✅ CANONICAL — the shared pipeline owns the order and applies it to every
// registered mutation. It returns expected access and input failures.
// protected-form-mutation.factory.ts
import "server-only";

import { authorizeMutation } from "@/shared/backend/access/authorize-mutation.guard";
import type { MutationAccessDenial } from "@/shared/backend/access/mutation-access-denial.result";
import type { InvalidForm } from "@/shared/backend/mutations/invalid-form.result";
import type { ProtectedFormMutation } from "@/shared/backend/mutations/protected-form-mutation.contract";

export const registerProtectedMutation = <Input, Outcome>(
  mutation: ProtectedFormMutation<Input, Outcome>,
): ((formData: FormData) => Promise<MutationAccessDenial | InvalidForm | Outcome>) =>
  async (formData) => {
    // Resolve the session and enforce the declared policy on each request.
    const access = await authorizeMutation(mutation.policy);
    if (!access.ok) {
      return access.failure;
    }

    // Decode raw input once. Only validated values reach the operation.
    const input = mutation.decode(formData);
    if (!input.ok) {
      return input.failure;
    }

    // Leave unexpected exceptions to shared reporting and error handling.
    return mutation.execute(access.context, input.value);
  };
```

```typescript
// ✅ CANONICAL — use the validated command to construct and persist an entity.
// save-reading-preferences.use-case.ts
import type { ReadingPreferencesRepository } from "@/backend/reading-preferences/application/reading-preferences.port";
import type { SaveReadingPreferencesCommand } from "@/backend/reading-preferences/application/save-reading-preferences.command";
import type { SaveReadingPreferencesResult } from "@/backend/reading-preferences/application/save-reading-preferences.result";
import { createReadingPreferences } from "@/backend/reading-preferences/domain/reading-preferences.factory";

export const saveReadingPreferences = async (
  { ownerId, preferences }: SaveReadingPreferencesCommand,
  repository: ReadingPreferencesRepository,
): Promise<SaveReadingPreferencesResult> => {
  // The factory checks rules that apply to the complete preference set.
  const creation = createReadingPreferences(ownerId, preferences);
  if (!creation.ok) {
    return { status: "rejected", code: creation.code };
  }

  // The repository maps the entity to storage and commits the write.
  await repository.save(creation.entity);
  return { status: "saved" };
};
```

- The form uses shared, named theme choices and numeric limits for its controls. The decoder uses the same definitions to enforce the input contract server-side and returns field error codes. The form translates outcome codes into display copy.
- The protected mutation contract requires a policy, a decoder returning a typed result, and an operation taking the authorized context and decoded input. For this example the record owner always comes from the authenticated actor. Test a direct submission with a missing or expired session and an attempt to supply a different owner. Only the authenticated user's record can be written. Route-level checks can stop requests earlier. [Next.js Proxy and Server Functions](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#execution-order)
- The example replaces the complete preference set on an entity with a stable identity per owner. The repository owns the atomic write. Test that invalid input and a domain rejection never reach the repository and that a rejected write never returns `saved`.
- With a legacy factory, catch only the specific, recoverable domain error around creation and return its declared rejection code. Treat unexpected invariant errors and infrastructure failures as exceptions. The form receives expected outcomes, and the shared error boundary handles unexpected exceptions. If a separate refresh happens after commit, handle its failure independently from the saved outcome. [Next.js Error Handling](https://nextjs.org/docs/app/getting-started/error-handling)
