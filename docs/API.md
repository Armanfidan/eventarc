# Shared API and independent clients

The API and worker share PostgreSQL and the workflow engine. A client needs only HTTP access and the [v1 contract](../packages/contracts/openapi.json). The [TypeScript declarations](../packages/contracts/api.d.ts) are generated from that document. Clients can use different rendering engines and release schedules.

## Release boundary

- Run `pnpm build:web` to type-check and build the web client and its imported dependencies without starting PostgreSQL, Fastify or the worker. Publish only `apps/web/dist` as static files. Configure SPA fallback for client paths.
- Route `/api/*` before the SPA fallback to the shared API. Preserve the path, browser Origin, session cookies and response headers. Preserve the public web Host or use the allowed API hostname. Disable buffering on the change stream. The web build uses relative URLs and can move between environments without rebuilding.
- Run `pnpm api` and `pnpm worker` separately for development. Run one scheduler for the initial deployment. See [hosted operation](HOSTED.md) for the migration job, credentials and preflight.
- Release the API first for this upgrade. Older web clients can keep using `/api/v1/demo/events`, `/api/v1/demo/events/{id}/activate` and `/api/v1/demo/tasks/{id}`. The server resolves them to the same handlers before authentication. The current web build needs the new server projections. Roll back the web build first if reverting both.
- Keep v1 changes additive. Preserve field names, types, semantics and existing enum values. Use a parallel major version for incompatible changes. Regenerate with `pnpm contract`, review both files and run `pnpm check`. The drift check detects stale generated files. Compatibility still requires reviewing the diff.

## Access and data

The browser uses OIDC login at `/api/v1/auth/login` with the web callback at `/api/v1/auth/callback`. Hosted sessions use an HTTP-only cookie named `eventarc_session`. Local sessions use the web port suffix. Browser writes require the configured origin. The future native client will need its own OAuth adapter before it can call this API directly. It should supply the same authenticated actor to the membership check. Never ship database or mail credentials to a client.

All paths below are relative to `/api/v1`. Start with `GET /me`. Include the selected organisation ID as `X-Organisation` for events, tasks, team, workflow and My Work requests. Treat every response as specific to both the user and organisation.

| Operation | Purpose |
| --- | --- |
| GET /events | Workspace events including lifecycle summaries, dependencies, assignments and task capabilities |
| GET /events/{id} | Refresh one event after a change |
| POST /events | Instantiate a published blueprint version as a draft. The body organisation must match the header |
| POST /events/{id}/publish | Publish a draft with an empty JSON object |
| GET /me/work | Personal tasks ordered by due time and outstanding pings. Each includes an event reference, time zone and revision |
| POST /workflow/action | Change live work, including completion, approvals, handovers, claims and rescheduling |
| GET /workflow/history/{id} | Fetch event activity separately |
| GET /workflow/events/{id}/graph | Fetch the graph independently of layout or viewport |
| GET /workflow/stream | Receive refresh signals. Refetch after reconnect and fall back to polling /workflow/changes |
| PATCH /tasks/{id} | Legacy checklist rows only. Use workflow commands for lifecycle items |

For a task action, send the current event ID, item ID, event revision and action. For example, Start task sends `claim`, Release task sends `release`, and completing a task sends `complete` with any required values in `custom`. An approval decision uses `approve` or `reject`. Refetch on conflict (409) before attempting a new edit. Success is authoritative only after the server accepts the command.

## Business logic audit

| Server decision | Client responsibility |
| --- | --- |
| Resolve membership, direct and role assignments, approval permissions, claims and My Work eligibility | Show the corresponding controls. A start can be allowed while completion is blocked |
| Evaluate prerequisites, blockers, overdue status, deadlines, required progress and milestone completion | Render cards, graphs and countdowns in the event time zone |
| Validate schedule, blueprint, dependencies, task outputs and transitions on write | Preview unsaved edits, display validation results and submit user intent |
| Persist notifications and run scheduled delivery | Render inbox, refetch after updates and manage local preferences |

The web client derives its queue from the event snapshots it already fetches using `inMyWork`. A client that only needs the queue can call `/me/work`. Both use the same projection. Check `canComplete` together with `pending` to choose between completion and approval. These flags describe the snapshot. The server checks the latest permissions and state again when processing commands.

## Runtime settings

Leave the variables unset for the local pilot. Keep hosted values out of the repository and supply them only to the relevant process.

| Variable | Meaning |
| --- | --- |
| WEB_ORIGIN | Public web origin with no path. Used for login, write checks, invitations and notifications |
| API_BIND, API_PORT | Listen address and port. Defaults are 127.0.0.1 and 3100 |
| API_HOSTNAME | Optional additional accepted Host hostname, without a port |
| API_PROXY_TARGET | Development Vite proxy target. Defaults to the local API |
| API_READY_URL | Readiness URL for the status command. Use an allowed hostname |
| OIDC_ISSUER, OIDC_CLIENT_ID | Single issuer and public PKCE client for the browser login flow |
| EVENTARC_DATABASE_URL | Dedicated runtime PostgreSQL URL for API, worker and status. Requires an already provisioned schema |
| SMTP_URL, MAIL_FROM | Worker transport URL and sender in hosted mode |

Production mode requires the runtime database URL. Setting that URL also enables hosted configuration outside disposable tests. Hosted mode requires explicit HTTPS web and issuer URLs and a client ID. The worker requires mail settings too. Plan explicit account migration when switching issuers. The pilot maps subjects directly to user IDs. Hosted mode maps the issuer and subject pair to an internal UUID.

The local CLI retains its separate database guard. Never run seed or reset as part of deployment. The physical PostgreSQL schema named `demo` still holds event records for compatibility. No database rename or data migration is part of M8.
