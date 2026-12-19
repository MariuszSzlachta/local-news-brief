# Accounts maintenance

## Set up retention

1. Apply the missing [Accounts migrations](../db/migrations) in numeric order. From a trusted administrative connection to the approved database, read `SELECT installation_id FROM accounts.installation;`.
2. Set `ACCOUNTS_MAINTENANCE_INSTALLATION_ID` for each environment. Keep the approved identifier when a database address changes. After restoring a backup into another environment, have the table owner assign a new identifier before enabling retention there.
3. Set `ACCOUNTS_MAINTENANCE_DATABASE_URL` using a role distinct from the application role. Use a direct PostgreSQL connection or session-affine pooling. Configure the same `ACCOUNTS_RATE_KEY` in the application and maintenance processes.
4. Grant the maintenance role `USAGE` on the `accounts` schema and the table permissions below. Run `npm run accounts:prune` in the approved environment. If the command exits with code 1, check the target, migration version, and permissions before retrying.

| Tables in the `accounts` schema | Maintenance role permissions |
| --- | --- |
| `installation` | SELECT |
| `pending_retention_cursor` | SELECT, UPDATE |
| `mailbox_operation` | SELECT, INSERT, DELETE |
| `user`, `session`, `verification`, `admission_bucket` | SELECT, DELETE |

## Rotate the admission key

The rate key determines the mailbox identifier used in reservations and admission limits. Rotate it during a maintenance window.

1. Stop every application instance, worker, and retention job. Confirm old processes cannot resume.
2. While the old configuration is still in place, inspect outstanding `accounts.mailbox_operation` records through an authorized connection. Correlate `operation_id` with the diagnostic warning and use the persisted account state and operation logs to establish the outcome. Escalate unresolved records to the Accounts owner and keep their markers.
3. Wait until all active admission windows have expired according to the database clock. The longest window ends at the next UTC midnight after the last possible daily charge.
4. Update `ACCOUNTS_RATE_KEY` across the application and maintenance CLI. Resume after confirming consistent configuration and reconciling outstanding markers. Check that new operations use the new key.
