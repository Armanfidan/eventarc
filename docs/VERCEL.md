# Vercel pilot

This deployment lives on `deployment/vercel`. Keep the repository default branch at `main`. Use a separate Vercel project, select the repository root and the Other preset, and set the project's production branch to `deployment/vercel`. Disable automatic deployments from unrelated branches. Use production-scoped credentials only. A preview that needs sign-in requires its own stable HTTPS origin, registered callback, isolated database and test mail credentials. Keep production data out of previews.

## Provision once

1. Use an empty PostgreSQL 17 database near Frankfurt (fra1). Follow [hosted setup](HOSTED.md) with the direct TLS URL for `pnpm hosted:migrate`. Use a pooled TLS URL for the functions. A provider connection string may contain driver options. Supply only the credentials, host, port and database path. Certificate verification is always enabled. Never seed the hosted database.
2. For the Auth0 Marketplace integration, use its server-only AUTH0_DOMAIN, AUTH0_CLIENT_ID and AUTH0_CLIENT_SECRET. Leave OIDC_ISSUER and OIDC_CLIENT_ID unset. Register the callback at WEB_ORIGIN followed by `/api/v1/auth/callback` for each hostname. Alternatively, configure a public OIDC client with authorization code, PKCE S256, no client secret and verified email. Register `https://eventarc.app/api/v1/auth/callback` exactly. Configure an authenticated SMTP sender with a verified domain, using port 465 or 587.
3. Set the following server variables in Vercel and in the local shell used for `pnpm hosted:check`. The check tests the migration history, identity discovery and SMTP connection without sending mail.

| Variable | Example |
| --- | --- |
| WEB_ORIGIN | https://eventarc.app |
| EVENTARC_DATABASE_URL | postgres://user:password@pool.example.org/eventarc |
| OIDC_ISSUER | https://issuer.example.org/ |
| OIDC_CLIENT_ID | public client identifier |
| SMTP_URL | smtps://user:password@smtp.example.org:465 |
| MAIL_FROM | notifications@eventarc.app |

Percent-encode credentials in URLs. Leave TRUSTED_PROXY and API_HOSTNAME unset. Keep Vercel system environment variables enabled. Use Corepack with the package manager pinned in package.json. Never put secrets in VITE_ variables.

## Build and release

- Run `pnpm check` and `VITE_UPDATES=poll pnpm test:e2e inbox.spec.ts` with the local pilot services. Run `pnpm build:vercel` before local function testing. The build emits the static SPA and bundles both Node entry points. The Vercel build includes the database migration ledger in both functions.
- Review `vercel build --prod` locally. Check that the output includes api/handler and the private api/scheduled function with a schedule/v1beta trigger. Do not run migrations in a build or on cold start. For upgrades, back up first and coordinate compatible schema and application releases.
- Attach eventarc.app to the project and use the DNS records Vercel displays at Hostinger. Preserve existing mail records. Verify HTTPS, `/api/ready` (200), unauthenticated `/api/v1/me` (401), sign-in, direct event URLs, cross-session changes and delivery to an approved test mailbox. Check the delivery schedule's execution history and run it manually once. Use `EVENTARC_SCHEDULED=1 API_READY_URL=https://eventarc.app/api/ready pnpm pilot:status` with the runtime database configuration.
- Configure independent database backups and restore testing per [hosted recovery](HOSTED.md). Monitor database storage, function usage, delivery failures and provider quotas. A free plan is not a guarantee of uninterrupted service.

## Runtime differences

Active tabs check the change marker every 20 seconds. The normal development and Docker builds retain streaming. Successful API writes start a bounded delivery pass via waitUntil. Pending jobs survive in PostgreSQL for retry. The private [Vercel Schedule](https://vercel.com/docs/schedules/quickstart) runs every 15 minutes, scans for due reminders, clears expired sessions and drains pending mail. Hobby can vary each start by up to 15 minutes, so successive scans can be nearly 30 minutes apart. The status command allows 35 minutes in scheduled mode. Check logs for overdue work. Do not run a second continuous worker against this database.

The API reuses a small connection pool per instance. Rate limits apply per instance. Account for platform payload limits on large responses. Keep the existing Docker deployment available if the application needs faster reminders or steady background throughput.
