# Local News Brief

**In active development** · [Product brief](docs/product.md) · [Roadmap](docs/roadmap.md) · [Architecture](docs/architecture.md)

Local News Brief is a personal project exploring how readers can catch up on
local news in the time they have. The goal is to turn reporting from selected
sources into short briefings and let readers ask follow-up questions about
each story. Readers should always be able to open the original reporting.

## Try the current preview

Compare five versions of the same story, from XS to XL. The preview uses a
fixed example so you can see exactly what each length adds. Reloading resets
the selection. Live feeds and AI-generated text are [planned](docs/roadmap.md).

Use Node.js 26 and npm. From the project root, run

```sh
npm ci
NEXT_PUBLIC_APP_LOCALE=en npm run dev
```

Open [the length preview](http://localhost:3000/rozmiar-briefu). No database,
mail server or AI key is required for this page. The default locale is Polish.
Set the locale before starting development or building for production.

## Accounts

[Account access](http://localhost:3000/access) supports registration, email
confirmation, sign-in and password recovery. The forms work without client
JavaScript. A password reset revokes existing sessions.

Registration is closed by default. To enable it in an isolated environment,
follow the [PostgreSQL and SMTP setup](docs/accounts.md). The Accounts
[formal acceptance review](docs/accounts-release.md) is required before beta.
Do not use this preview for live accounts.

## Engineering

| Area | Implementation |
| --- | --- |
| Interface | Next.js App Router, React, TypeScript, Tailwind CSS and next-intl |
| Identity and storage | Better Auth, Kysely, PostgreSQL and Nodemailer |
| Verification | Node.js test runner, Playwright, Oxlint, ast-grep and dependency-cruiser |

Explore [the preview route](src/app/rozmiar-briefu/page.tsx), the
[account boundaries](docs/ADR/0004-accounts-identity-boundaries.md) and
[why the forms use native submissions](docs/ADR/0006-native-accounts-forms.md).

## Verification

[Secret scanning](CONTRIBUTING.md#secret-scanning) runs on pushes and pull
requests. Run the same check locally before publishing a branch.

- Run `npm run check` for type, lint, dependency, Accounts unit and mutation checks.
- Run `npm run test:rules` to exercise the repository tooling.
- Run `npm run build` for a production build.
- For Accounts integration and browser tests, provide Docker with a local
  `postgres:16-alpine` image and Playwright Chromium, then run
  `npm run test:accounts-system`. Release approval also requires independent
  review evidence held outside the public checkout.

Read [Contributing](CONTRIBUTING.md) before opening a change.

## License

[MIT](LICENSE) © 2026 Mariusz Szlachta.

[Review the contribution guidelines](CONTRIBUTING.md#updating-and-landing-a-feature) before submitting a pull request.
