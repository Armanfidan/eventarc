# eventArc

See the [Vercel pilot guide](docs/VERCEL.md) for branch-specific configuration, checks and release steps.

See [Shared API and independent clients](docs/API.md) for the v1 contract, standalone web build, runtime configuration and upgrade order.

A local event planning workspace for AYA Nights and Lone Collective. See the [implementation plan](IMPLEMENTATION_PLAN.md) for delivery milestones. For a local pilot, use the [operations runbook](docs/OPERATIONS.md) and [guided rehearsal and feedback form](docs/PILOT.md).

See [hosted operation](docs/HOSTED.md) for the separate production migration, preflight and backup commands.

## Start locally

Use Node 22.22.3 (see `.nvmrc`), pnpm 11.25.0, Docker Desktop with the `docker-compose` command and Google Chrome for browser tests. On this Mac, if the shell selects Node 20, run `export PATH="/usr/local/bin:$PATH"` first and confirm with `node -v`.

```sh
pnpm install --frozen-lockfile
pnpm setup
pnpm dev
```

Open [eventArc](http://127.0.0.1:5173) and sign in with Keycloak. Use the exact loopback address for callback and origin checks.

| Local account | Email | Starting access |
| --- | --- | --- |
| `alex` | alex@example.test | Owner of AYA Nights and Lone Collective |
| `sam` | sam@example.test | No organisation |
| `mia` | mia@example.test | No organisation |

All three use `local-demo-only`. Use synthetic data only. Development uses local HTTP, a single test issuer, fixed demo identities and eight-hour server sessions. Sign out ends the app session and the next sign-in asks for credentials again.

## Your account and workspace

Use the sidebar for Events, My work, Blueprints and Team. At the bottom are notifications, the workspace switcher and your account menu. Open **Profile** to edit your display name, username, contact email, details and picture. The contact email is used for team display and notifications. Sign-in and invitations still use the verified Keycloak address. **Settings** is reserved for future preferences.

## Try the team workflow

1. As Alex, open **Team**. Add a role, then add a second role reporting to it. Use the disclosure controls to expand or collapse branches. Empty roles are marked unstaffed.
2. Invite `sam@example.test` and select one or more roles. Find the invitation in [Mailpit](http://127.0.0.1:58025) and open its link in a separate browser profile. Sign in as Sam and accept. Only imported local identities can sign in.
3. Use **Manage** to change roles, promote a member or remove access. Owners control admin permissions and deletion. Operational roles never confer admin rights. The API checks current membership on every scoped request. The browser refreshes session membership every ten seconds.
4. Use the organisation selector to switch workspaces or create another one. Event and task access now require a session and an authorised organisation.

Invitations expire after 48 hours. Reinviting replaces the pending link. The worker retries failed SMTP delivery up to six attempts. Only Mailpit receives mail. Automated browser tests create their own temporary organisation and leave sample mail in Mailpit. Test links use port 5174 and expire with the test fixture.

## Run a blueprint with two people

1. As Alex, create a Creative role under **Team**. Assign Alex and Sam to it using **Manage** or invite Sam with that role.
2. Open **Blueprints → New blueprint**. Name it Creative launch. Under **Workflow**, expand each card, choose Creative as the assignee and keep Produce artwork as a prerequisite of Approve artwork. Save the draft, then publish it. The default example has one milestone and two required tasks. Add milestones, checkpoints, tasks and custom event fields as needed. Items start **Unassigned**. Use **Assignees** to select multiple people and roles. Each person sees one copy even if several roles include them.
3. Under **Events → New event**, choose the published version. Enter a date and check the preview. Deadlines can be fixed or offset from event start, event end or another deadline. Days use the event’s local calendar and hours use elapsed time. Save the draft. Neither member sees work in their queue until activation.
4. Activate the event. Open **My work** as Sam and complete Produce artwork. Alex sees approval become available. **Tasks** opens the same detail drawer with the prerequisite, people, deadline and completion history. Completing both tasks closes the milestone.
5. Use **New version** to change the dates or roles. Publishing archives the previous version. Existing events keep their own work items and deadlines. Role membership is resolved live, so changing the people in a role changes who can complete its outstanding tasks.

## Blueprint editor

Expand any row under **Fields** to set or clear its default. The six grey rows have fixed definitions. Their values can be overridden when creating an event. Use **Cover** for a default photo, or upload an individual cover on creation or under **Details → Edit details**. Without a photo, all events use the same blueprint illustration. JPEG, PNG and WebP uploads up to 12 MB are resized in the browser and stored locally.

The workflow runs from **Start** through **Event Complete** to **End**. In the editor, use **Event phase** on a milestone or standalone task to choose **Before event** or **After event**. Drag it onto **Event Complete** to switch sides. Checkpoints and nested tasks follow their group. Moving work preserves deadline offsets. Before-event work cannot depend on after-event work.

Expand a workflow item to add instructions, select assignees and set deadlines. A negative offset schedules the item before its reference date. Drag a grip or focus it and press the up or down arrow key to reorder. Moving a milestone keeps its children together. Drop a task on a task in another group to change its parent. Prerequisites and deadline references follow the moved items.

Incomplete items stay out of the prerequisite picker. The lifecycle hides implied prerequisites. When C requires both A and B and B requires A, the diagram shows A → B → C. The picker checks A automatically when you choose B. Removing B clears inherited selections unless another prerequisite still implies them or you picked them separately. Save the draft to persist edits.

## Event workspace

Open an event for its full-page **Overview**. Check pressing deadlines and delivery readiness, then select a task to inspect blockers, approvals or history. **Timeline** plots estimated work ending at each deadline. A diamond marks a deadline with no duration. **Lifecycle** shows the dependency graph and list. All lifecycle views hide completion lines.

Preview a reschedule before committing it. Fixed deadlines, overrides and completed work retain their dates. Reopening a prerequisite flags affected completed work for review. Delivering an event leaves post-event work available. Finish required reconciliation to close it. Cancellation and closure stop pending reminders.

Run `pnpm db:migrate` to upgrade existing events in place. Date-only events default to 20:00 Europe/London. The sample production checklist gains milestones, dependencies and a reconciliation task. Legacy checkmarks have no recorded completion time or actor, so the upgrade uses the import time and leaves attribution unknown. When an assignee lacks organisation membership, the work stays unassigned and the original name is retained in the item data.

Activation and completion write activity and outbox entries in the workflow transaction. Browsers use an authenticated server-sent event stream to refresh organisation data. During a disconnect the client polls every three seconds and reconnects automatically. The stream sends invalidations only.

## Inbox and automation

Open the bell in the header. **All** and **Unread** show messages for the selected organisation. Opening a message marks it read and opens the task or event. A ping’s read state also updates in My work. The sender can ping up to five times per minute in each organisation.

In **Inbox → Settings**, choose pop-ups and email preferences. Pop-ups are on by default. Assignment and ping emails are opt-in. Scheduled email is on for members when an administrator enables a schedule. All SMTP traffic stays in [Mailpit](http://127.0.0.1:58025).

Owners and admins can configure **Automation** at three levels. An event override in **Details** takes precedence over a blueprint default in **Blueprints**, which takes precedence over the organisation default in **Inbox → Settings**. A blueprint default covers all its versions. Remove an override to resume inheritance. No rules are enabled initially.

- Choose a reminder lead time for assignees and a delay for overdue alerts to owners and admins. Both are elapsed hours from the task deadline. Zero disables that rule.
- Choose a daily summary time for owners, admins and assigned members. Leave it empty to turn summaries off. The clock uses the event timezone unless you provide an IANA zone.
- Choose **Preview deliveries** to see matching work, recipients, channels and local times. Already due alerts appear at the preview time. Save to apply. Draft events begin sending on activation.
- The worker checks schedules every 15 seconds. A failed email retries with exponential backoff up to six attempts. Admins can inspect failures and retry exhausted deliveries in **Inbox → Settings**. Recipient access and task state are checked again before sending. Each email has a stable Message-ID. SMTP can still deliver a duplicate if the process stops between server acceptance and database commit.

## Editing a blueprint

Enter the blueprint name and define any custom fields before building the workflow. Each card summarises its assignee and deadline rule. Select a card to edit its settings. **Add task** places work inside that card, while **Add event task** creates standalone work. Checkpoints appear inside their parent milestone and can contain tasks of their own.

The faint lines show grouping and sequence. Use **Prerequisites** to search for other items and select the ones that must finish first. Choices that would create a cycle are disabled. The list and Lifecycle share the same draft.

## Exploring the lifecycle

Start in **Lifecycle → Milestones**. Milestones stay collapsed, including when search matches a nested task. **Full workflow** shows every item. **Role lanes** groups work by assignment. Drag the background to pan and use the zoom and fit controls to navigate. **List** supports the same inspection and dependency edits by keyboard.

Select an item to see its predecessors and downstream impact. **Open details** opens the existing task controls. In Workflow links, purple arrows indicate prerequisites and grey links indicate project stages. Use the relationship filter to isolate containment, deadlines or prerequisites. **Before event** hides after-event work. Deadlines are independent of execution order.

Owners and admins can drag from a prerequisite’s output handle to the dependent item’s input handle. On narrow screens the graph runs from top to bottom, except in Role lanes. Alternatively, select the dependent item, choose a prerequisite, then use **Add prerequisite** or remove one from the list. Changes to active events save immediately. In **Blueprints → Edit draft → Show lifecycle**, changes remain local until **Save draft**. Use **Edit item** to reach the corresponding form fields.

The graph API lives under `/api/v1/workflow`. Event graph, health and impact reads use `events/:id/graph`, `events/:id/graph/health` and `events/:id/graph/tasks/:item`. Blueprint reads use `blueprints/:id/graph?version=<version UUID>`. Send source and target item UUIDs and the event revision to `POST events/:id/graph/validate` for a dry run or to `POST` and `DELETE events/:id/dependencies` for live changes. The source is the prerequisite. Browser layout and viewport changes remain local.

## Daily operations

1. Open an active event and choose **Add task**. Set a fixed deadline in the event timezone and choose any combination of people and roles. New work counts towards completion. Tasks created after delivery belong to closure.
2. Open **My work** in the selected organisation. Each unfinished assignment appears once. Pending approvals and blocked items have dedicated sections even when overdue. Due soon covers the next 72 hours. Follow a waiting link to open the blocking work.
3. Select the task title to claim or release work, post a comment, attach a web link or ping a member. Members can use **Hand over task** on an open direct assignment to pass it to another member. This keeps the role and clears their own claim. Claiming leaves the task available to other assignees. Pings appear in the recipient’s My work until marked read. The comment, recipient and link remain visible to the team in Activity.
4. Owners and admins can change an open assignment or use **Details → Edit details** to update the name, venue, description and custom fields. Use **Reschedule** for timing changes. If the event changes while an editor is open, copy any unsaved text before reloading the latest version.

## Services and commands

- Vite serves React and proxies `/api` to Fastify on port 3100. Check [liveness](http://127.0.0.1:3100/health) and [database readiness](http://127.0.0.1:3100/ready).
- Docker Compose provides PostgreSQL on 55432, [Mailpit](http://127.0.0.1:58025) with SMTP on 51025 and a [Keycloak realm](http://127.0.0.1:58080/realms/eventarc/.well-known/openid-configuration). These ports bind to loopback. The development command starts the API, web client and communications worker. If updating an existing M0 Keycloak container, recreate only the disposable identity service with `docker-compose up -d --force-recreate identity` to import the new test realm.
- `pnpm setup` starts containers, migrates PostgreSQL and seeds an empty demo. Defaults are in `.env.example`. No secrets or external accounts are required.
- `pnpm db:migrate` applies checked-in SQL. After schema changes, run `pnpm exec drizzle-kit generate` and review the migration before applying it. `pnpm db:seed` leaves existing events untouched.
- **`pnpm db:reset` deletes legacy checklist events** and recreates samples in the local development database. Blueprint-backed events are retained.
- Stop the development servers with Ctrl+C. `pnpm down` stops the containers and keeps the database volume.

## Verify changes

Run `pnpm check` after setup. It runs Biome lint, TypeScript checks, the web build, contract drift detection, Vitest and Playwright. The pnpm test scripts create, migrate and seed disposable PostgreSQL databases, then drop them after the run. Browser tests use ports 3101 and 5174. Keycloak and Mailpit remain shared. They exercise desktop and narrow Chrome layouts. To use Playwright's Chromium instead, install it with `pnpm exec playwright install chromium` and run `PW_CHANNEL=chromium pnpm check`.

For the full pilot matrix, install the other engines with `pnpm exec playwright install firefox webkit` and run `pnpm test:pilot`. With the development group running, use `pnpm pilot:status` to check API readiness, worker heartbeat, queue lag and failed mail.

Run `pnpm format` for formatting. After API schema changes, run `pnpm contract` and review both the OpenAPI document and generated types in `packages/contracts`. The web client uses those types via openapi-fetch. The demo tables remain separate from the account and membership tables. The access schema uses a custom SQL migration. Team and event routes require the `X-Organisation` header. Browser mutations require the configured web origin.
