# Hosted operation

M9 provides the application controls and operator commands for a hosted environment. M10 provisions infrastructure and automation. M11 imports workspace data and verifies real accounts before launch. No deployment, backup schedule or provider account is created by installing this release.

## Environments and credentials

Use separate staging and production databases, identity clients, mail credentials and backup destinations. Keep the web app on the same-origin proxy described in [API.md](API.md). Build with `pnpm build:web`. Never put server settings into the frontend bundle.

Set `NODE_ENV=production` for hosted processes. Provide [runtime settings](API.md#runtime-settings) from a secret manager or mounted files. The following pairs are mutually exclusive. File values are UTF-8 with leading and trailing whitespace removed.

| Setting | Mounted alternative | Consumers |
| --- | --- | --- |
| EVENTARC_DATABASE_URL | EVENTARC_DATABASE_URL_FILE | API, worker, preflight and migration job |
| DATABASE_CA | DATABASE_CA_FILE | Optional PostgreSQL certificate authority PEM, otherwise system trust |
| SMTP_URL | SMTP_URL_FILE | Worker and preflight |

Use a dedicated database per environment. Provide the connection URL with encoded credentials, a DNS hostname and a simple database name. The runtime enables certificate verification. The only supported URL option is `sslmode=verify-full`. Local reset and seed commands remain isolated from this connection. Never put hosted credentials in the local development file. Use a schema owner for migrations. Grant runtime accounts access to the application tables, sequences and schemas they use, including read access to the migration ledger. Reapply grants after restoring without privileges.

## First deployment and upgrades

1. Provision an empty PostgreSQL 17 database. For upgrades, back up the old release first. Stop writers and wait for in-flight mail jobs to finish.
2. Run `pnpm hosted:migrate` once with migration credentials. The transaction takes an advisory lock and checks the migration hashes. Initial setup refuses the local pilot and populated application schemas. API and worker startup check for the exact migration history, so coordinate schema upgrades with server releases.
3. Register a public OIDC authorization-code client with PKCE S256, verified email and the exact callback `WEB_ORIGIN/api/v1/auth/callback`. Configure the HTTPS issuer and client ID. Hosted logins use internal UUIDs keyed by issuer and subject. Email matches never grant access to an existing account. Pilot users need an explicit reviewed mapping during migration. Keep the pilot Keycloak realm out of production.
4. Configure authenticated SMTP using `smtps` for implicit TLS or `smtp` for required STARTTLS. Use percent-encoded credentials, no URL options and a single verified address for `MAIL_FROM`. Invitations go to the invited address. Task notifications go to the verified login address. Profile contact details are for the team directory.
5. Run `pnpm hosted:check` with runtime credentials. This reads the ledger, performs issuer discovery and verifies SMTP connectivity and authentication without sending mail. Test browser sign-in and approved test-recipient delivery separately in staging. Confirm sender-domain DNS, bounced mail handling and notification retries before launch.
6. Start the API and one worker with the same web origin. The source entry points are `node --import tsx apps/api/src/main.ts` and `node --import tsx apps/worker/src/main.ts` with workspace dependencies installed. Keep native Sharp binaries for the target OS and architecture. Verify `/ready` and run `pnpm pilot:status` with `API_READY_URL` set to an allowed API hostname. Check worker heartbeat and queue lag.
7. Route HTTPS to the API through the trusted ingress. Set `TRUSTED_PROXY` only to the ingress address or a narrowly scoped network when the ingress overwrites forwarding headers. Default rate limiting uses the direct peer. Hosted limits are 300 requests per IP per minute per API process, excluding health checks. Enforce shared limits at ingress when scaling. Redact cookies, authorization headers, sign-in query strings and invite links in infrastructure logs.

## Media and recovery

Event covers and profile images stay in private PostgreSQL byte columns. The API decodes JPEGs up to 12 megapixels, applies orientation, resizes and re-encodes without original metadata. Covers are capped at 600,000 bytes and profile photos at 150,000 bytes. Membership checks protect covers. Profile photos are private to their owner. Include media growth in capacity planning. No public bucket is required.

Use PostgreSQL client tools on a restricted operations host. Set `PGHOST`, `PGUSER`, `PGDATABASE`, and optional `PGPORT`, `PGSSLROOTCERT` and `PGPASSFILE` for each job. Use a password file with owner-only permissions. The scripts require verified TLS for TCP connections and run non-interactively.

- Run `pnpm hosted:backup /secure/path/unique-name.dump` into a private encrypted destination. Each run requires a fresh filename. The custom-format archive includes identities, media and queued work, and omits active sessions. It contains sensitive data and is not encrypted by the script.
- Schedule backups and retention in M10. Suggested baseline is nightly archives retained for 30 days plus provider point-in-time recovery. Alert on missed runs. Rehearse a restore after schema changes.
- Use only trusted archives. Point the libpq settings at a separate empty recovery database. Keep workers and traffic disconnected. Run `pnpm hosted:restore /secure/path/unique-name.dump` and reapply grants. Use the matching release, then run migrations and preflight before enabling traffic.
- Review outstanding invitation tokens and any mail already delivered after the backup. Revoke stale invites and reconcile the outbox before enabling the worker. Compare workspace, role, event and task counts, sample private media and verify login and organisation boundaries. Switch traffic only after review. Retain the old database for rollback.
- Run `pnpm hosted:rehearse` locally with Compose running. It creates two isolated temporary databases, exercises bootstrap and identity mapping, runs the actual backup and restore scripts inside the database container and checks media integrity, session exclusion and drift detection. It drops only the databases it created and removes its temporary archive. It never targets a hosted service.
