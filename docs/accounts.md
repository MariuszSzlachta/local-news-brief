# Accounts and sign-in

Readers use `/access` to register, confirm a mailbox, sign in, request a recovery code, or reset a password. Signed-in readers use `/account` to view their account and sign out. An account requires mailbox confirmation before sign-in. Registration is closed by default and can be enabled by deployment configuration.

Recovery gives the same public feedback for eligible, missing, and pending accounts. Only eligible accounts can receive a recovery code. A successful reset revokes the reader's existing sessions and returns them to sign-in. Readers can use the forms with JavaScript disabled.

## Deploy Accounts

Apply the PostgreSQL migrations in [db/migrations](../db/migrations) in numeric order. Set the following groups of configuration on the application.

| Purpose | Settings |
| --- | --- |
| Deployment | `ACCOUNTS_TIER` (`local`, `staging`, or `production`), `ACCOUNTS_APP_ORIGIN`, and `ACCOUNTS_PUBLIC_REGISTRATION` |
| Identity and persistence | `ACCOUNTS_DATABASE_URL`, `ACCOUNTS_DATABASE_CA` as required by the deployment tier, and `BETTER_AUTH_SECRET` |
| Admission | `ACCOUNTS_TRUSTED_CLIENT_IP_HEADER`, `ACCOUNTS_DAILY_MAIL_CAP`, and `ACCOUNTS_RATE_KEY` |
| Mail | `ACCOUNTS_SMTP_HOST`, `ACCOUNTS_SMTP_PORT`, `ACCOUNTS_SMTP_SENDER`, and the paired `ACCOUNTS_SMTP_USER` and `ACCOUNTS_SMTP_SECRET` when authentication is required |

Configure the ingress to supply the trusted client IP header. Use independent values for the auth secret and the rate key. See the [maintenance guide](accounts-maintenance.md) for retention, database permissions, and rate-key rotation.

## Maintain the integration

The [route registry](../src/shared/core/routing/accounts-routes/accounts-routes.config.ts) owns the page paths, feedback destinations, and six form endpoints. Native form submissions use POST. An HTML navigation rejected by admission receives a localized `429` with `Retry-After`. A temporary failure returns `503`. Both pages offer a link back to a safe GET without resubmitting the form.

- [Identity boundaries and live session reads](ADR/0004-accounts-identity-boundaries.md)
- [Mailbox operation ownership and uncertain outcomes](ADR/0005-mailbox-operation-ownership.md)
- [Native account forms and response ownership](ADR/0006-native-accounts-forms.md)
- [Release acceptance](accounts-release.md)
