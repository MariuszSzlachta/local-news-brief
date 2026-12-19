---
status: in-force
date: 2026-12-10
---

# 0002. Name frontend files by role

## Context

The frontend uses the Next.js App Router. Framework-reserved filenames determine routing, layout, and other behavior. Application-owned files use the same subject-and-role grammar as backend files.

## Decision

Name application-owned frontend TypeScript modules and CSS Modules `<name>.<role>.<extension>`. The subject name matches `[a-z0-9]+(?:-[a-z0-9]+)*`, and the catalog defines the allowed role and extension combinations.

Preserve Next.js filenames at their framework-defined locations. This includes `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `global-error.tsx`, `not-found.tsx`, `template.tsx`, `default.tsx`, `route.ts`, and reserved metadata files. Application files can live alongside them. For example, `page.tsx` can render `brief-edition.view.tsx` in the same directory.

Server and Client Components use the same role suffixes. The `"use client"` directive marks a client entry point. `.client.ts` identifies an API client. A React hook uses `use…` in its function name, and its filename follows the responsibility of the containing module. For example, a private `useEditionFilters` hook belongs in `edition-filter.form.tsx`.

For a colocated TypeScript test, append `.test` before the extension and preserve the role, as in `brief-card.component.test.tsx` or `edition-selection.store.test.ts`.

### Role catalog

| Suffix | Responsibility | Example |
| --- | --- | --- |
| `.view.tsx` | Composes the UI for a screen or feature from smaller components. | `brief-edition.view.tsx` |
| `.component.tsx` | Renders an individual UI element. | `brief-card.component.tsx` |
| `.form.tsx` | Renders a form and handles field interactions, validation feedback, and submission. | `edition-filter.form.tsx` |
| `.provider.tsx` | Supplies a React context value to a component subtree. | `theme.provider.tsx` |
| `.context.ts` | Declares a React context and the type of its value. | `theme.context.ts` |
| `.module.css` | Defines locally scoped styles using CSS Modules. | `brief-card.module.css` |
| `.state.ts` | Defines a state shape and its initial value. | `edition-selection.state.ts` |
| `.reducer.ts` | Computes the next state from the current state and an action. | `edition-selection.reducer.ts` |
| `.selector.ts` | Reads or derives a value from state. | `selected-editions.selector.ts` |
| `.store.ts` | Holds current client state outside components, accepts updates, and manages subscriptions. | `edition-selection.store.ts` |
| `.view-model.ts` | Defines the data prepared for a particular view. | `brief-edition.view-model.ts` |
| `.dto.ts` | Defines the shape of data transferred across a boundary, such as an API response. | `brief-edition.dto.ts` |
| `.mapper.ts` | Transforms one typed representation into another, such as a DTO into a view model. | `brief-edition.mapper.ts` |
| `.formatter.ts` | Formats a value for display using locale or time zone where relevant. | `edition-date.formatter.ts` |
| `.schema.ts` | Defines a runtime-checkable data shape. | `edition-filter.schema.ts` |
| `.validator.ts` | Validates relationships between fields or conditions that depend on the input context. | `edition-date-range.validator.ts` |
| `.pattern.ts` | Defines named regular expression patterns. | `edition-date.pattern.ts` |
| `.serializer.ts` | Encodes data for storage or transport, such as filters in URL parameters. | `edition-filter.serializer.ts` |
| `.client.ts` | Handles communication with an API. | `briefs-api.client.ts` |
| `.action.ts` | Defines a Next.js Server Action exported from its own module. | `save-preferences.action.ts` |

## Consequences

Use the most specific role in the catalog. For example, a filter form uses `.form.tsx`, a screen made up of several components uses `.view.tsx`, and a card uses `.component.tsx`.

Use component-local state for a form that owns its own state. Use `.store.ts` when consumers share client state outside components through a subscription contract. The store contract test covers reading the current state, updating it, subscriber notification, and unsubscribing. The suffix leaves the store implementation open.

Every skill that generates frontend files must include a deterministic Node.js verifier written in TypeScript. The verifier checks the subject name, the role and extension from the skill's explicit template, test naming, and applicable Next.js filename exceptions.

Adding a suffix or changing its meaning requires a new ADR that supersedes this one.
