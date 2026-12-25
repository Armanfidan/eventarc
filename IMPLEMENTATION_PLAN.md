# eventArc Web | Implementation plan

**Release goal** — AYA Nights and Lone Collective can each run an event from conception through delivery and reconciliation in a responsive web app. An organiser can see what threatens delivery. A team member can open My Work and act without learning the workflow editor.

**First working demo** — An organiser publishes a small blueprint, creates and activates an event, and two members see the same role-assigned task. One completes it. The other sees it leave their queue, the next task unlocks, and the event summary updates.

**Source and status** — This plan follows [Event software research](chatgpt-conversation://6b2d26b8-9958-83eb-9b72-92734ab83fcc), including the later lifecycle graph decisions ADR-019 through ADR-029. The retrieved Phase 1 document ends during §6.1 and the graph follow-up ends during §12. The delivery order, additional tools and product defaults below are proposals. Reconcile them with the remaining design before adopting infrastructure dependencies. The repository started empty.

## 1. Release boundary

| Deliver in the web release | Leave for later |
| --- | --- |
| Sign-in, organisation switcher, role chart, invitations and permissions | Custom permission designer and billing |
| Blueprint editor, versioning, generated forms, workflow preview and activation | Merging newer templates into running events |
| Event workspace, personal queue, ad-hoc tasks, approvals, comments and pings | Advanced critical path and resource scheduling |
| Live in-app updates, outbound email, configurable reminders and digests | Reading mailboxes, AI agents, MCP server, ticketing and website publishing |
| Documented, versioned HTTP API used by the web app | Swift client, native sign-in, APNs, offline sync and mobile builds |

## 2. Architecture and implementation choices

Use an **event-driven modular monolith**. Organisation, Blueprints, Events, Workflow, Communications and Integrations share one database and codebase. Each owns its writes and exposes application commands and queries. Keep Integrations as an interface boundary until a real connector is needed.

| Layer | From the design | Proposed implementation where unspecified |
| --- | --- | --- |
| Web | React Flow (`@xyflow/react`) and ELK.js for graphs | React, TypeScript, Vite, React Router and TanStack Query. Serve the app and API on one origin |
| API | Versioned REST commands and queries | Node.js LTS, Fastify, JSON Schema validation and OpenAPI. Generate the web API client from the contract |
| Workflow | TypeScript engine | Pure functions with an injected clock, explicit timezone handling and deterministic graph traversal |
| Data | PostgreSQL, UUIDs, shared relational tables, JSONB custom fields | Drizzle with reviewed SQL migrations, including composite foreign keys and indexes |
| Authentication | Global accounts and organisation memberships | Established OIDC provider, server-side sessions, secure HTTP-only cookies and CSRF checks. Map provider subject and issuer to a local user |
| Background work | Asynchronous domain events | PostgreSQL transactional outbox and a worker process from the same codebase. Server-sent events (SSE) for browser refresh, SMTP adapter for outbound email |
| Development | Local repository | pnpm workspace, Docker Compose for PostgreSQL, local OIDC and Mailpit. Vitest, real PostgreSQL integration tests and Playwright |

Suggested layout

```text
apps/web             browser routes, forms, task drawer and graph views
apps/api             HTTP, sessions, permissions and module composition
apps/worker          outbox delivery, scheduled jobs and retries
packages/modules     application commands, queries and domain modules
packages/workflow    graph, scheduling, completion and readiness rules
packages/contracts   API schemas, OpenAPI and versioned domain event payloads
packages/db          migrations, transaction helpers and local fixtures
tests/e2e            multi-user browser journeys
```

### One command, one consistent result

For example, when a member completes “Sign artist contract” —

1. The API authenticates the caller, verifies active membership and assignment, and checks the expected version and request idempotency key.
2. In one transaction, lock the event for the affected workflow change, recheck current state, complete the task, evaluate affected successors and required parents, and increment affected versions.
3. Write attributed activity and a versioned outbox record such as `task.completed.v1` in that transaction. Return the committed result. A rollback leaves no notification to deliver.
4. The worker resolves eligible recipients, deduplicates by event message, recipient and channel, and delivers inbox updates and email. Retry failures with backoff and record exhausted attempts for replay. A mail failure cannot reverse completion.
5. Browsers use authorised SSE invalidations to refetch the relevant queue, graph and summary. Refetch on reconnect and provide polling fallback. Never depend on receiving every notification for correctness.

### Client boundary

All business rules, permissions, timestamps and computed states belong on the server. The web app consumes `/api/v1` over JSON. Document stable IDs, UTC timestamps with IANA event zones, nullability, pagination, errors, role capabilities and version conflicts. Return a conflict on stale writes and let the browser reload and review changes. Test the contract without a browser session UI.

Keep cookie handling in the HTTP adapter. Commands receive an authenticated actor and organisation context. A future native authentication adapter can supply that same context. Keep React state, ELK coordinates and browser-specific events out of shared domain payloads. Generate no Swift code in this release.

Keep graph, task impact and readiness queries callable from application code without an HTTP request. A later MCP adapter can use them to propose changes based on incoming email. Record the actor and origin of each command so future approved changes can follow the same access checks and audit trail.

## 3. Delivery sequence

Each increment includes migrations, API, web interaction, tests and a runnable demonstration. The first three increments form the first working demo. Expand the same implementation for the pilot.

### M0 — Local foundation

Implemented locally. See [setup and verification](README.md). The web shell includes a temporary interactive demo with its own PostgreSQL schema and API routes. Its organisation filter and sample checklist are for UI testing only. M1 still owns authentication and access control, and M2 owns published blueprints and transactional workflow activation.

- [x] Record stack decisions and pin dependencies. Add environment examples, local startup, migration, seed, reset and test commands. Restrict reset to disposable local databases.
- [x] Establish the workspace, health and readiness endpoints, structured logs, request IDs, API error schema, OpenAPI generation and a responsive web shell.
- [x] Build the local verification pipeline for lint, types, migrations, contract checks, unit tests and browser smoke tests. Use synthetic data and capture all local mail.

**Exit test** — From a fresh checkout, start services, migrate a blank database, open the web shell and run the checks without production credentials.

### M1 — Organisations, access and onboarding

Implemented for local development with Keycloak, an invitation worker and Mailpit. See the [account and team walkthrough](README.md). M1 protects the M0 sample events. Blueprint-based role assignment, ad-hoc tasks, comments and pings remain in their respective later milestones.

- [x] Add users, organisations, memberships, roles, role memberships, invitations and invitation roles. Use tenant-scoped foreign keys, unique memberships and cycle checks on parent roles.
- [x] Build sign-in, organisation creation and switching, a keyboard-accessible role tree, invitation acceptance and member management. Hash expiring single-use invitation tokens and verify recipient identity.
- [x] Introduce the outbox and worker here for invitation delivery to Mailpit. Reuse them for workflow events in M2 and scheduled communications in M6.
- [x] Separate Owner, Admin and Member permissions from job roles. Owners manage admins and organisation deletion. Owners and admins manage roles, invitations, blueprints, events and automation. Members can view their organisation's events, assign ad-hoc work, update assigned work, comment and ping.
- [x] Support multiple roles per person and zero or more members per role. Surface uncovered responsibilities. Clear organisation-specific caches and subscriptions on switch or revocation.

**Exit test** — A dual-organisation user switches safely between AYA and Lone. An AYA-only member cannot read or mutate Lone data by changing IDs. Expired or reused invitations and circular hierarchies fail.

### M2 — First working event

Implemented and verified locally. See the [two-person walkthrough](README.md#run-a-blueprint-with-two-people). The first workflow supports one milestone and two tasks, calendar-day offsets, and optional assignments to members and roles. Browser refresh uses authenticated polling of an outbox change marker. Earlier sample events keep their checklists.

- [x] Add blueprints, versions, template work items, role assignments and dependencies. Build a minimal form editor for one milestone, two dependent tasks, role owners and event-relative dates. Support draft, immutable published and archived versions.
- [x] Add events, work items, role and direct assignments, dependencies and activity tables. Use a single typed work-item table. Preserve source template IDs for traceability.
- [x] Build event creation, preview, draft save and activation. In one transaction, pin the published version, allocate fresh IDs and remap parents, dependencies and deadline references. Drafts stay out of personal queues and send no task notifications.
- [x] Deliver an event list, basic Overview, Tasks, My Work and a shared task drawer. Resolve role assignments dynamically. One completion satisfies the shared task for every assignee. Record the actual actor.
- [x] Implement finish-to-start blocking, required-child completion and cycle validation for this first path. Use the outbox to trigger authorised browser refreshes after completion.

**Exit test** — Run the first demo in two browser sessions. Publish a changed blueprint and create a second event. The first event's work, due dates and completion history remain unchanged. Simulate a failed creation and verify no partial graph survives.

**Demo fixture** — Give two Creative members “Produce artwork” and make “Approve artwork” depend on it. Before activation neither queue contains work. After activation both can act on the first task. On completion, both see 1 of 2 required tasks done and approval becomes actionable. Completing the second task closes the milestone once. Retry the first command and verify no duplicate activity.

### M3 — Complete the blueprint and workflow engine

- [x] Add optional checkpoints, priority, required flags, optional duration estimates and manual, automatic and approval-required completion. Milestones sit at the event root. Checkpoints sit under milestones. Tasks may sit at any of those three levels. Prevent deeper nesting.
- [x] Generate forms from versioned field schemas with stable keys. Support text, long text, numeric, currency, date, date/time, checkbox, select, multiselect and URL. Validate JSONB values on the server. Keep name, description, start, optional end, timezone, owner and status relational.
- [x] Store fixed and relative rules alongside UTC due dates. Support offsets in days or hours from event start, end or another item's due date, including post-event work. Calculate calendar days in the event zone. Preview rescheduling, preserve fixed dates and explicit overrides, and replace obsolete reminders.
- [x] Validate containment, explicit dependencies, implied child-to-parent completion edges and temporal references. Reject self-links, duplicate dependencies, cross-event links and cycles. Check scheduling cycles separately from execution cycles. Serialise concurrent graph edits per event or draft version.
- [x] Warn about unstaffed roles and past deadlines before activation. Reject missing anchors and invalid fields. On reopening, re-evaluate blockers and flag completed downstream work for revalidation while preserving its history.
- [x] Add delivery, closure and cancellation actions with activity records. Keep reconciliation available after delivery. Stop pending automation on cancellation or closure.
- [x] Mark required outcomes as delivery or closure conditions in the blueprint. Test that an outstanding reconciliation task leaves delivery readiness intact while preventing normal closure.

**Exit test** — Simulate a London daylight-saving transition, a move in event date, two concurrent edits that together create a cycle, and a reopened artist contract. Verify the preview matches committed dates and completed downstream work remains visible.

**Workspace refinement** — M3 opens events as full pages. Timeline plots deadlines and estimated durations chronologically. Lifecycle shows the execution graph and dependency list. M5 adds the advanced graph controls.

### M4 — Daily operations and event workspace

- [x] Finish the six-tab workspace. **Timeline** shows deadlines and duration estimates. **Overview** shows countdown, completeness, readiness, uncovered roles and an ordered table of pressing tasks. **Tasks** supports search and filters. **Details** edits core and custom fields. **Activity** shows changes, comments and decisions. **Lifecycle** includes a dependency list and diagram, with advanced graph interactions in M5.
- [x] Add ad-hoc tasks, direct and role assignment, optional claiming, approvals, comments, pings and links to supporting evidence. Deduplicate overlapping assignments. A claim indicates responsibility without hiding the task from its role.
- [x] Build My Work across active events in the selected organisation. Group actionable, blocked and awaiting-approval work. Show the reason for each blocker and link to the prerequisite.
- [x] Return shared summary and health calculations from the API for reuse in digests. Provide clear empty, loading, permission, retry and stale-edit states.

**Exit test** — A member creates a task for another member. It appears once in their queue and in the event. A role change transfers outstanding work without changing past attribution. An organiser can trace a delayed milestone to its blocking task.

**Verified locally** — The two-session browser test covers member-created work, overlapping direct and role assignments, shared claims, evidence links and in-app pings. The API handover test covers membership changes, attribution, claim invalidation and stale updates. Due soon covers 72 hours. M6 expands pings into a full inbox and adds external delivery.

### M5 — Interactive Lifecycle tab

- [x] Project a versioned node-and-edge response from PostgreSQL. Derive stable conception, delivery and closure anchors from event data. Represent containment, execution dependencies, deadline references and completion conditions separately.
- [x] Use React Flow and ELK.js in the blueprint editor and live workspace. Default to collapsed milestones. Add full workflow and role swimlanes, expand/collapse, zoom, fit, node selection, downstream impact, filters and a pre-event/full-lifecycle toggle.
- [x] Highlight blocked, overdue and unassigned nodes with text as well as colour. Include ad-hoc tasks. Offer a structured editing alternative and validate authorised graph edits on the server. Persist operational changes independently of layout.

**Exit test** — Render a 150-item event, trace a dependency across roles, edit it with permissions and compare the result with Tasks. Verify the same information is reachable by keyboard and on narrow screens.

**Implementation** — The graph module loads on demand and ELK runs in a web worker. Role lanes use the current assignment label. Pre-event mode excludes closure work. A task’s impact follows execution prerequisites and required completion conditions. Browser tests cover a 150-item event, two roles, narrow-screen keyboard edits, Tasks consistency and drag-to-connect in a blueprint. See the [lifecycle walkthrough](README.md#exploring-the-lifecycle).

### M6 — Communications and scheduling

- [x] Deliver an inbox, unread state, assignment pop-ups, manual pings and email. Link each message to the relevant event and work item. Enforce recipient access on delivery and on open.
- [x] Add blueprint automation defaults, event overrides and member preferences. Schedule reminders, overdue escalations and summaries in the configured timezone. Include completion, urgent work and blockers. Preview recipients and timing before enabling a rule.
- [x] Recheck status, membership and schedule version before sending. Cancel obsolete jobs after completion, rescheduling or reassignment. Add retry visibility, deduplication, provider idempotency where available and rate limits for pings.

**Exit test** — Advance a test clock, replay a job, interrupt the worker, revoke a member and move the event. Verify the inbox and captured mail contain the expected current notifications and no stale reminders.

**Verified locally** — An integration test advances the clock, repeats a scheduling pass, interrupts a transaction, simulates SMTP failure, moves the event, completes work and removes a recipient. A browser test follows an assignment from the live inbox, previews and saves a reminder, and checks the message and task link in Mailpit. SMTP uses a stable Message-ID with at-least-once delivery.

### M7 — Pilot readiness

- [x] Run the full journey with separate synthetic AYA and Lone fixtures. Cover activation through reconciliation and closure, changing membership, approvals, cancellation and concurrent edits.
- [x] Test tenant isolation across queries, commands, background jobs and streams. Check session expiry, input validation, accessible keyboard navigation, responsive layouts and browser coverage in Chromium, WebKit and Firefox.
- [x] Measure slow queries and graph rendering with realistic fixtures. Index assignment, dependency, deadline and pending-job lookups. Monitor worker lag, failed deliveries and application errors without logging private content.
- [x] Rehearse migrations, backup restoration and application rollback locally. Document the web/API process, worker, PostgreSQL, identity and email configuration, secrets and recovery procedures. Prepare pilot onboarding and feedback capture. Production deployment is a separate action.

**Release gate** — An organiser can configure and run a complete event without database edits. Members can find, complete and hand over work without administrator help. Tenant isolation, workflow consistency, recovery and notification tests pass.

**Verified locally** — All 15 Vitest checks and 18 browser cases passed across the suite and targeted reruns. The two-session test waits for the recipient’s updated assignment before opening the task. The API test checks concurrent handovers, approval, closure, cancellation of queued reminders and session and membership revocation. The facilitator-led pilot remains to be run.

**Local measurements** — The [recovery drill](docs/OPERATIONS.md#application-rollback-and-rehearsal) restored 18 events with 1,340 work items, verified M6 API reads on the upgraded schema and reapplied M7 to the restored copy. The median of seven warm AYA workspace reads was 27 ms before migration 0009 and 26 ms after. A top-20 open deadline query took 0.812 ms and 0.119 ms respectively. These are local samples. The full 150-item graph took 238 ms in Chromium, 275 ms in Firefox and 189 ms in WebKit in one run.

**Pilot materials** — Use the [operations runbook](docs/OPERATIONS.md) for health checks and recovery and the [pilot guide](docs/PILOT.md) for onboarding and feedback.

### M8 — Backend independence

- [x] Publish canonical v1 event routes and retain compatibility with existing web builds.
- [x] Provide single-event and My Work reads, server-calculated capability flags and completion counts.
- [x] Separate the actor context from HTTP session handling and the runtime database connection from local seed/reset tools.
- [x] Document response models, organisation headers, errors, browser authentication and independent web builds in the [API guide](docs/API.md).
- [x] Generate a versioned contract and verify tenant isolation, backward compatibility and task projections.

The generated OpenAPI document supersedes the illustrative paths in section 5. M9 covers production readiness, M10 infrastructure and deployment, M11 data migration and launch. Native authentication, APNs and the Swift client remain deferred to M12–M13.

### M9 — Production readiness

- [x] Isolate hosted database bootstrap, migration verification and runtime configuration from all pilot fixtures.
- [x] Resolve verified hosted identities by issuer and subject, enforce login nonce checks and limit API traffic.
- [x] Support mounted secrets, TLS database and SMTP configuration, and a no-send provider preflight.
- [x] Re-encode bounded private media and include it in the backup and restore rehearsal.
- [x] Document [hosted operation and recovery](docs/HOSTED.md). Provider validation, deployment, backup scheduling and pilot import await M10–M11.

## 4. Proposed product defaults to validate

| Decision | Initial behaviour | Validate by |
| --- | --- | --- |
| Completeness | Completed required tasks divided by all required tasks. Exclude optional work and parent roll-ups. Show “No required tasks” for an empty denominator | M4 |
| Readiness | Show unresolved required delivery conditions, approvals, blockers and revalidation separately. Post-event reconciliation affects closure, not delivery readiness | M3 |
| Urgency | Show overdue work first, then work due within 48 hours, then later work. Sort within groups by priority and due time. Surface blocking predecessors alongside urgent work | M4 |
| Approval | Use a designated approver role. Require an explicit decision and retain the reviewer and timestamp | M3 |
| Scheduling | Preview ambiguous or missing local times at daylight-saving boundaries and require an explicit resolution. Preserve completed-item history on reschedule | M3 |
| Notifications | Immediate in-app assignments and pings. Preview and enable email reminders and scheduled digests per organisation | M6 |

## 5. API delivery checklist

All paths below are relative to `/api/v1`. Resolve and verify organisation access on every request, including nested resources. Include the organisation in cache keys and scope idempotency keys to the actor and operation.

| Increment | Representative contract |
| --- | --- |
| M1 | `/me`, `/organisations`, `/organisations/:id/roles`, `/organisations/:id/invitations`, `/memberships/:id` |
| M2 | `/blueprints`, `/blueprints/:id/versions`, `/blueprint-versions/:id/publish`, `/events/preview`, `/events`, `/events/:id/activate`, `/me/work`, `/tasks/:id/complete` |
| M3–M4 | Event reschedule preview and commit, lifecycle transitions, summary, tasks, comments, activity, approval, reopen and revalidation commands |
| M5 | GET `/events/:id/graph`, `/events/:id/graph/health` and `/blueprints/:id/graph` with explicit blueprint version. POST graph validation. POST and DELETE event dependencies. GET task predecessors, successors and impact |
| M6 | Notification inbox and read state, pings, preferences, automation previews, schedules and authenticated change stream |
| M7 | POST `/api/v1/workflow/action` with action `handover`, event, item, revision and direct recipient. Local health and recovery checks run from the CLI. |

**Build order** — M0 → M1 → M2 → M3 → M4. M5 and M6 can proceed independently once the workflow and summary contracts are stable. Both must pass before M7. Use the M2 demo to test adoption with the team before investing in the visual editor and automation controls.
