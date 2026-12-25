# Local pilot operations

Use synthetic data on a single trusted machine. Keep Docker ports on loopback. The fixed credentials in `.env.example` and `infra/realm.json` are public development values. Keep real secrets out of the project. Treat database dumps, invitation links, browser profiles and test artifacts as private. Use the [pilot guide](PILOT.md) for the session.

## Bring up the workspace

Follow [local setup](../README.md#start-locally) on a fresh machine. For an existing installation start Docker Desktop and run `pnpm infra`. Stop app processes and take a backup before upgrading. Run `pnpm db:migrate`, then `pnpm dev`. Seed an empty demo with `pnpm db:seed` only when needed. In a second terminal run `pnpm pilot:status` after the worker starts.

| Process | Local address | Check |
| --- | --- | --- |
| Vite web | 127.0.0.1 port 5173 | Open the app using this host so the origin and login callback match. Vite proxies /api. |
| Fastify API | 127.0.0.1 port 3100 | /health checks the process and /ready checks PostgreSQL. |
| PostgreSQL 17 | 127.0.0.1 port 55432 | Compose service db, database eventarc_dev, user eventarc. Keep the local database URL guard enabled. |
| Keycloak | 127.0.0.1 port 58080 | Check the eventarc realm, eventarc-local client and imported test users. App sessions expire after eight hours. |
| Worker | pnpm worker, included in pnpm dev | One delivery loop, periodic schedule scan and ten-second heartbeat. |
| Mailpit | 127.0.0.1 ports 51025 SMTP and 58025 web | Check the recipient and message in the local mailbox. Never enable forwarding. |

Use Ctrl+C to stop the development group. Use `pnpm down` to stop infrastructure and retain the database volume. Keep infrastructure running for recovery.

## Triage

- `pnpm pilot:status` exits unsuccessfully for database or readiness failure, a missing heartbeat or one older than 45 seconds, pending email lag over 60 seconds, or failed notifications or outstanding failed invitations. Last worker failure is historical. A fresh heartbeat alone does not prove successful delivery.
- Check `docker-compose ps`, then inspect API and worker output. Restart the development group if a process stopped. API logs identify requests by ID and report server errors and non-stream responses over 500 ms. Record only the ID, route template, status and elapsed time. Keep URLs with tokens, bodies, cookies and raw database errors out of reports.
- After restoring SMTP, check Mailpit before using **Retry delivery** for a failed notification. Reinvite for exhausted invitations and use the newest link. If SMTP accepted mail before a crash, a retry can send a duplicate. Verify the heartbeat advances and the queue drains.
- For a stale edit, preserve unsaved text, refresh, compare the new state and retry only the intended change. Stop the pilot on isolation or data integrity failures.

## Back up and restore

Stop writers, including tests and the worker. From the repository root, in the same shell, create a private archive and check its contents listing. Stop if any step fails.

```sh
umask 077
mkdir -p .pilot
backup=$(mktemp .pilot/eventarc.XXXXXX)
docker-compose exec -T db pg_dump -U eventarc -Fc eventarc_dev > "$backup" &&
  docker-compose exec -T db pg_restore -l < "$backup" > /dev/null &&
  echo "$backup"
```

This covers PostgreSQL only. Keep the matching source and realm configuration separately. A listing alone cannot confirm recoverability. Validate a trusted dump by restoring to a fresh database. Use the saved path for `backup` if resuming in a new shell.

```sh
stamp=$(date +%Y%m%d%H%M%S)
candidate="eventarc_restore_$stamp"
docker-compose exec -T db createdb -U eventarc "$candidate" &&
  docker-compose exec -T db pg_restore -U eventarc -d "$candidate" --exit-on-error --single-transaction < "$backup" &&
  docker-compose exec -T db psql -U eventarc -d "$candidate" -c 'SELECT organisation, count(*) FROM demo.events GROUP BY organisation'
```

Compare organisation and event counts with the backup source. Review membership changes, unexpired invitations and pending mail since the snapshot. A restore can revive revoked access and resend mail. After verifying the candidate name, expire its restored app sessions before use.

```sh
docker-compose exec -T db psql -U eventarc -d "$candidate" -v ON_ERROR_STOP=1 -c 'UPDATE sessions SET expires=now() WHERE expires>now()'
```

Keep clients disconnected. For an approved recovery only, connect to the **postgres** maintenance database and rename eventarc_dev to a unique quarantine name, then rename the verified candidate to eventarc_dev. If the second rename fails, reverse the first. Keep the original until the organiser confirms the recovery. Run migrations, start the API and web individually with `pnpm api` and `pnpm web`, verify login, access, assignments and lifecycle views, then resume `pnpm worker` and check status. Retire temporary databases only after confirming their exact names and purpose.

## Application rollback and rehearsal

Migration 0009 adds indexes and a worker health table. For an application regression, stop all three processes, keep Compose running, and start the trusted M6 application from the prior source directory with `pnpm dev`. Leave the additive migration in place. Verify login and event views. M6 lacks the heartbeat and handover controls. Stop M6 before restarting M7.

This workspace has a local, ignored M6 source snapshot. Use only a trusted prior release since the rehearsal executes its API and migrations. The dependency link below works for this pair of releases with identical dependencies.

```sh
shasum -a 256 -c .pilot/m6-source.sha256 &&
  prior=$(mktemp -d /tmp/eventarc-m6.XXXXXX) &&
  tar -xf .pilot/m6-source.tar -C "$prior" &&
  ln -s "$PWD/node_modules" "$prior/node_modules" &&
  pnpm pilot:rehearse "$prior"
```

Elsewhere supply a trusted dependency-installed M6 source directory directly. The drill creates two disposable databases, measures workspace and deadline reads, verifies M6 API reads after upgrade, restores a pre-upgrade dump and reapplies migrations. It compares event and work counts and data fingerprints and drops its own databases. It does not back up the working database or test the old browser and worker.

## Release checks

Run `pnpm check`, then `pnpm exec playwright install firefox webkit` and `pnpm test:pilot`. The browser suite uses 5174 and 3101, Chrome by default for Chromium, and an isolated Firefox home on macOS. Test scripts create a separate temporary database for each run and share local Keycloak and Mailpit. Run suites serially. Test mail remains in Mailpit. Use the timings as local comparisons under comparable load.
