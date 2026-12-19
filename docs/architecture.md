# Architecture at a glance

Refresh this summary after a batch of architecture decisions. Keep it self-contained and at most 100 lines, including headings and blank lines.

See [Accounts and sign-in](accounts.md) for the Accounts integration and links to its ADRs.

## Code layout

- `src/app/` owns Next.js routes and rendering entry points. Keep framework-reserved filenames in their required locations.
- `src/backend/<feature>/` contains `domain`, `application`, `infrastructure`, `presentation`, and `composition`.
- `src/features/<feature>/` contains `model`, `api`, `store`, and `ui`.
- Shared code belongs in `src/shared/core/`, `src/shared/backend/`, or the layered `src/shared/frontend/`.
- Import project modules through `@/`. A feature depends on its own layers and the allowed shared areas.

## Persistence and contracts

- Run SQL migrations against an isolated PostgreSQL database, set `ACCOUNTS_CODEGEN_DATABASE_URL` to that database and run `npm run db:generate`. Commit the generated file. CI runs `npm run db:verify` against a fresh service. Keep nominal refinements in the adapter contract.
- Present the repository operation before query details. Group integration assertions by repository. Give substantial runtime units direct behavioral tests. Keep each public contract with its private supporting types in one adjacent file. Require exhaustive handling of closed variants.

## Backend dependencies

| Importer | Allowed layers in the same feature |
|---|---|
| Domain | Domain |
| Application | Application, domain |
| Infrastructure | Infrastructure, application, domain |
| Presentation | Presentation, application |
| Composition | Composition, presentation, infrastructure, application, domain |

- The domain owns business rules and invariants. Application owns use cases and ports. Infrastructure implements those ports and handles persistence and external systems.
- Presentation decodes or translates transport data. Composition wires operations to their dependencies.
- Every layer can use shared core. Infrastructure, presentation, and composition can also use shared backend and external packages.
- Shared core, domain, and application stay framework-free. Shared backend uses shared core, other shared backend modules, and packages.

## Frontend dependencies

| Importer | Allowed layers in the same feature |
|---|---|
| Model | Model |
| API | API, model |
| Store | Store, model |
| UI | UI, API, store, model |

- Every layer can use shared core. API, store, and UI can use shared frontend layers allowed by the same table. Shared frontend stays within shared areas.
- Only shared core input schemas and feature model validators may use Zod within these pure layers. Share constraints with native forms. Backend validation remains mandatory.
- Feature i18n modules own typed dictionaries and pure use-intl translators. Only the app i18n layer assembles feature JSON for next-intl. Set `NEXT_PUBLIC_APP_LOCALE` to `pl` (default) or `en` before building. Keep URLs stable.
- The model stays pure. UI renders prepared data. Parent views and orchestration own screen state and submission.
- Frontend and App Router UI modules avoid Node built-ins. Colocated tests may use `node:test`, `node:assert`, and `node:assert/strict`.

## Public entry points

- Route Handlers can call backend presentation and named `*.composition.ts` entries. Composition entries start with a bare `import "server-only"`.
- App Router Server Actions declare `"use server"` at module scope. A form action delegates to one protected composition entry and leaves access checks and decoding to the shared pipeline.
- App Router pages can use public frontend `*.view.tsx`, `*.component.tsx`, `*.form.tsx`, and `*.provider.tsx` entries. Server rendering can read through a marked composition entry.
- Public entry imports resolve to one canonical file. Follow the applicable skill for the behavior of that entry point.

## Names and contracts

- Use a kebab-case subject and a role suffix. A colocated TypeScript test inserts `.test` before the extension.
- Domain names include `brief-edition.aggregate.ts`, `reading-preferences.entity.ts`, and `font-size.vo.ts`.
- Application owns `*.use-case.ts`, `*.query.ts`, and `*.port.ts`. Use `*.repository.ts` for persistence and `*.client.ts` for external transport.
- Decode raw input in `*.parser.ts`, `*.schema.ts`, or `*.validator.ts`. A `*.mapper.ts` translates a typed representation using decisions already made by the owning layer.
- Name prepared UI contracts `*.view-model.ts`. Use `*.view.tsx` for screen composition and `*.form.tsx` for the presentational form. A React hook starts with `use` and follows its module's role.
