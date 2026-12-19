---
status: in-force
date: 2026-12-10
---

# 0003. Enforce module boundaries in the Next.js application

The Next.js App Router owns routes and rendering entry points. Backend features live under `src/backend/<feature>/`. Frontend features live under `src/features/<feature>/`.

Backend layers are `domain`, `application`, `infrastructure`, `presentation`, and `composition`. Application owns ports. Infrastructure implements them. Presentation translates a transport contract into an application operation. A composition entry named `*.composition.ts` wires the operation at the server boundary.

Frontend layers are `model`, `api`, `store`, and `ui`. A pure model owns view models, validation, and transformations. UI owns rendering and interaction orchestration. App Router pages can compose named UI entries and fetch data through a marked server composition entry. Route Handlers can call backend presentation and composition. App Router `*.action.ts` modules declare `"use server"` and can call those same backend entry layers.

Each feature depends on its own layers. Shared code lives in `src/shared/core/`, `src/shared/backend/`, or the layered `src/shared/frontend/`. Shared areas depend on shared code within their own allowed layers. The core stays framework-free. Import application modules through `@/`.

Oxlint validates direct dependency edges and server entry markers. Next.js checks server-only imports across the compiled component graph. The architecture applies to colocated tests, which may import the Node test and assertion modules.
