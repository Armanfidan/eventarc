import { AppearanceProvider, Settings } from "./Appearance";
import { QueryClient, QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  Check,
  ChevronsUpDown,
  LayoutGrid,
  List,
  ListChecks,
  MapPin,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { eventFields, standardFields } from "../../../packages/workflow/src/plan";
import { activate, type Brief, create, fetchEvents, type Show, toggle } from "./api";
import { Profile, ProfileMenu } from "./Profile";
import "./sidebar.css";
import { Cover, PhotoInput } from "./Cover";
import { EventPage } from "./EventPage";
import { Inbox, InboxBell, useUpdates } from "./Inbox";
import { dismiss, Modal, rememberTrigger } from "./Modal";
import { MyWork, personalWork } from "./MyWork";
import { useTabSlide } from "./motion";
import "@fontsource-variable/inter";
import "./style.css";
import "./motion.css";
import { Layers } from "lucide-react";

import { Blueprints, Fields, PlanPreview, usePlans, values } from "./Blueprints";
import { needsWelcome, request, type Session, Team, Welcome } from "./Team";

const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });

const tabs = ["Upcoming", "Drafts", "Past"] as const;
function tabFor(event: Show) {
  return event.draft ? "Drafts" : event.days < 0 ? "Past" : "Upcoming";
}
function date(
  day: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  },
) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}

function App() {
  const { org } = useParams();
  useEffect(() => {
    const reset = () => {
      client.clear();
      location.reload();
    };
    const channel = new BroadcastChannel("account");
    channel.onmessage = reset;
    return () => channel.close();
  }, []);
  const session = useQuery<Session | null>({
    queryKey: ["me"],
    queryFn: () => request("me"),
    refetchInterval: 10000,
    retry: false,
  });
  if (session.isPending) return <main className="welcome">Loading workspace…</main>;
  if (session.isError)
    return (
      <main className="welcome">
        Workspace unavailable.{" "}
        <button type="button" onClick={() => session.refetch()}>
          Retry
        </button>
      </main>
    );
  const data = session.data;
  if (!data || needsWelcome() || !data.organisations.length)
    return <Welcome session={data ?? null} />;
  const active = org ? data.organisations.find((o) => o.id === org) : data.organisations[0];
  if (!active)
    return (
      <main className="welcome">
        <a href="/">Return to your organisations</a>
      </main>
    );
  return <Workspace key={active.id + data.user.id} active={active} data={data} />;
}
function Workspace({ active, data }: { active: Session["organisations"][number]; data: Session }) {
  const organisation = active.id;
  const base = `/${active.id}`;
  const me = data.user.name;
  const section = useParams()["*"]?.split("/")[0];
  const page = useTabSlide<HTMLElement>(
    Math.max(
      0,
      ["events", "work", "blueprints", "team", "inbox", "settings", "profile"].indexOf(
        section ?? "",
      ),
    ),
    true,
  );

  const query = useQuery({
    queryKey: ["events", organisation, data.user.id],
    queryFn: () => fetchEvents(organisation),
    refetchInterval: 60000,
    retry: false,
  });
  useUpdates(organisation);
  const shows = query.data ?? [];
  const work = personalWork(shows);
  return (
    <>
      <a href="#workspace" className="skip">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <div className="brand">
          <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
            <path
              d="M3 26V17a13 13 0 0 1 26 0v9M10 26V17a6 6 0 0 1 12 0v9"
              fill="none"
              stroke="currentColor"
              strokeWidth="4.5"
            />
          </svg>
          <span className="railLabel">eventArc</span>
        </div>
        <nav aria-label="Workspace">
          <NavLink
            title="Events"
            aria-label="Events"
            to={`${base}/events`}
            className={({ isActive }) => (isActive || !section ? "active" : "")}
          >
            <CalendarDays />
            <span className="railLabel">Events</span>
          </NavLink>
          <NavLink aria-label="My work" title="My work" to={`${base}/work`}>
            <ListChecks />
            <span className="railLabel">My work</span>{" "}
            <span className="count">{work.tasks.length}</span>
            {work.pings.length > 0 && <span className="pingCount">{work.pings.length} new</span>}
          </NavLink>
          {active.permission !== "member" && (
            <NavLink aria-label="Blueprints" title="Blueprints" to={`${base}/blueprints`}>
              <Layers />
              <span className="railLabel">Blueprints</span>
            </NavLink>
          )}
          <NavLink aria-label="Team" title="Team" to={`${base}/team`}>
            <Users />
            <span className="railLabel">Team</span>
          </NavLink>
        </nav>
        <div className="railBottom">
          <InboxBell org={organisation} />
          <div className="workspaceSelect" title={active.name}>
            <Building2 />
            <select
              aria-label="Organisation"
              value={base}
              onChange={(e) => location.assign(e.target.value)}
            >
              {data.organisations.map((o) => (
                <option key={o.id} value={`/${o.id}`}>
                  {o.name}
                </option>
              ))}
              <option value="/new">+ Create organisation</option>
            </select>
            <ChevronsUpDown size={15} />
          </div>
          <ProfileMenu user={data.user} base={base} />
        </div>
      </aside>
      <main
        id="workspace"
        tabIndex={-1}
        className="wrap"
        ref={page}
        onClickCapture={rememberTrigger}
      >
        {query.isPending ? (
          <p role="status">Loading events…</p>
        ) : query.isError ? (
          <div className="empty" role="alert">
            Couldn’t load the workspace. {query.error.message}{" "}
            <button type="button" onClick={() => query.refetch()}>
              Retry
            </button>
          </div>
        ) : (
          <Routes>
            <Route path="settings" element={<Settings />} />
            <Route path="profile" element={<Profile user={data.user} />} />
            {active.permission !== "member" && (
              <Route path="blueprints" element={<Blueprints org={organisation} />} />
            )}
            <Route
              path="inbox"
              element={<Inbox org={organisation} admin={active.permission !== "member"} />}
            />
            <Route path="team" element={<Team org={active} />} />
            <Route
              path="work"
              element={<MyWork admin={active.permission !== "member"} me={me} work={work} />}
            />
            <Route
              path="*"
              element={
                <Events
                  admin={active.permission !== "member"}
                  me={data.user.id}
                  key={base}
                  shows={shows}
                  organisation={organisation}
                  base={base}
                />
              }
            />
          </Routes>
        )}
      </main>
    </>
  );
}

function Events({
  admin,
  me,
  shows,
  organisation,
  base,
}: {
  shows: Show[];
  admin: boolean;
  me: string;
  organisation: Brief["organisation"];
  base: string;
}) {
  const [search, setSearch] = useState("");
  const [grid, setGrid] = useState(true);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const part = useParams()["*"]?.split("/")[1];
  const current = shows.find((e) => e.id === part);
  const tab = tabs.find((t) => t === params.get("tab")) ?? (current ? tabFor(current) : "Upcoming");
  const panel = useTabSlide(tabs.indexOf(tab));
  const layout = useTabSlide(grid ? 0 : 1);
  const path = `${base}/events`;
  const results = shows.filter(
    (e) =>
      tabFor(e) === tab &&
      `${e.name} ${e.venue}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const close = () => navigate(`${path}?tab=${tab}`, { replace: true });
  if (current?.lifecycle)
    return (
      <EventPage
        key={current.id + (params.get("task") ?? "")}
        show={current}
        admin={admin}
        close={close}
      />
    );
  return (
    <>
      <div className="heading">
        <h1>Events</h1>
        {admin && (
          <button
            type="button"
            className="primary"
            onClick={() => navigate(`${path}/new?tab=${tab}`)}
          >
            <Plus />
            New event
          </button>
        )}
      </div>
      <div className="tools">
        <div className="tabs">
          {tabs.map((t) => (
            <button
              type="button"
              key={t}
              aria-pressed={tab === t}
              onClick={() => setParams({ tab: t })}
            >
              {t}
              <span className="count">{shows.filter((e) => tabFor(e) === t).length}</span>
            </button>
          ))}
        </div>
        <div className="controls">
          <label className="search">
            <Search />
            <input
              type="search"
              placeholder="Search events"
              aria-label="Search events"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <div className="switch">
            {[true, false].map((g) => (
              <button
                type="button"
                key={String(g)}
                aria-label={g ? "Grid view" : "List view"}
                aria-pressed={g === grid}
                onClick={() => setGrid(g)}
              >
                {g ? <LayoutGrid /> : <List />}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div ref={panel} className="eventResults">
        <div ref={layout} className={grid ? "cards" : "rows"}>
          {results.map((show) => (
            <button
              key={show.id}
              type="button"
              className="card"
              onClick={() => navigate(`${path}/${show.id}`)}
            >
              <div className="art">
                <Cover image={show.lifecycle?.coverImage} />
                <span className="stamp">
                  {date(show.day, { month: "short" })}
                  <b>{show.day.slice(-2)}</b>
                </span>
              </div>
              <div className="info">
                <div className="title">
                  <h2>{show.name}</h2>
                  <ArrowUpRight />
                </div>
                <div className="meta">
                  <CalendarDays />
                  {date(show.day)}
                </div>
                <div className="meta">
                  <MapPin />
                  {show.venue}
                </div>
              </div>
              <Progress show={show} />
            </button>
          ))}
        </div>
        {!results.length && (
          <div className="empty">
            {search ? "No events match your search." : "No events in this view."}
          </div>
        )}
      </div>
      {admin && part === "new" && (
        <Dialog close={close}>
          <NewEvent
            organisation={organisation}
            open={(id) => {
              setSearch("");
              navigate(`${path}/${id}`, { replace: true });
            }}
          />
        </Dialog>
      )}
      {current && (
        <Dialog close={close}>
          <Details show={current} admin={admin} me={me} />
        </Dialog>
      )}
      {part && part !== "new" && !current && (
        <Dialog close={close}>
          <h2 id="dialog-title">Event unavailable</h2>
        </Dialog>
      )}
    </>
  );
}

function Progress({ show }: { show: Show }) {
  return (
    <div className="progress">
      <div>
        <span>
          {show.draft
            ? "Draft"
            : show.days < 0
              ? "Past event"
              : show.days === 0
                ? "Today"
                : show.days === 1
                  ? "Tomorrow"
                  : `In ${show.days} days`}
        </span>
        <strong>{show.progress ?? 0}% complete</strong>
      </div>
      <progress max="100" value={show.progress ?? 0} />
    </div>
  );
}

function Dialog({ close, children }: { close: () => void; children: ReactNode }) {
  return (
    <Modal aria-labelledby="dialog-title" onDismiss={close}>
      <button type="button" className="close" aria-label="Close" onClick={dismiss}>
        <X />
      </button>
      {children}
    </Modal>
  );
}
function refresh() {
  return client.invalidateQueries({ queryKey: ["events"] });
}
function NewEvent({
  organisation,
  open,
}: {
  organisation: Brief["organisation"];
  open: (id: string) => void;
}) {
  const { plans, owner } = usePlans(organisation);
  const published = plans.data?.filter((p) => p.status === "published") ?? [];
  const [choice, choose] = useState("");
  const plan = choice ? published.find((p) => p.id === choice) : published[0];
  const fields = plan ? eventFields(plan.fields) : [];
  const field = (key: string) => fields.find((f) => f.key === key);
  const [edits, update] = useState<Record<string, string>>({});
  const value = (key: string) =>
    edits[key] ?? field(key)?.preset ?? standardFields.find((f) => f.key === key)?.preset ?? "";
  const day = value("day"),
    time = value("time") || "20:00",
    end = value("end"),
    zone = value("zone") || "Europe/London",
    coverImage = value("cover");
  const save = useMutation({
    mutationFn: create,
    onSuccess: async (id) => {
      await refresh();
      open(id);
    },
  });
  return (
    <form
      className="newEvent"
      data-dirty={Object.keys(edits).length > 0}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        if (!plan) return;
        save.mutate({
          version: plan.id,
          time,
          end,
          zone,
          description: String(data.get("description") ?? ""),
          custom: values(plan.fields, data),
          name: String(data.get("name")).trim(),
          venue: String(data.get("venue") ?? "").trim(),
          day: String(data.get("day")),
          organisation,
          cover: 0,
          coverImage,
        });
      }}
    >
      <h2 id="dialog-title">New event</h2>
      {choice && !plan && (
        <p role="alert">That version is no longer available. Choose a current blueprint.</p>
      )}
      <label>
        Blueprint
        <select
          required
          value={plan?.id ?? ""}
          onChange={(e) => {
            update({});
            choose(e.target.value);
          }}
        >
          {published.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · v{p.revision}
            </option>
          ))}
        </select>
      </label>
      {plans.isPending && <p>Loading blueprints…</p>}
      {!plan && !plans.isPending && (
        <p>
          <a href={`/${organisation}/blueprints`}>Publish a blueprint first</a>
        </p>
      )}
      <div key={plan?.id}>
        {fields.map((f) => {
          if (f.key === "cover")
            return (
              <PhotoInput
                key={f.key}
                title={f.label}
                value={coverImage}
                change={(cover) => update((old) => ({ ...old, cover }))}
              />
            );
          if (["day", "time", "end", "zone"].includes(f.key))
            return (
              <label key={f.key}>
                {f.label}
                <input
                  name={f.key}
                  type={f.type}
                  required={f.required}
                  list={f.key === "zone" ? "zones" : undefined}
                  value={value(f.key)}
                  onChange={(e) => update({ ...edits, [f.key]: e.target.value })}
                />
              </label>
            );
          return <Fields key={f.key} fields={[f]} />;
        })}
        <datalist id="zones">
          {Intl.supportedValuesOf("timeZone").map((z) => (
            <option key={z}>{z}</option>
          ))}
        </datalist>
      </div>
      {plan && (
        <PlanPreview plan={plan} day={day} time={time} end={end} zone={zone} owner={owner} />
      )}
      {save.isError && <p role="alert">{save.error.message}</p>}
      <button type="submit" className="primary" disabled={save.isPending || !plan}>
        Save draft
      </button>
    </form>
  );
}
function Details({ show, admin, me }: { show: Show; admin: boolean; me: string }) {
  const [params] = useSearchParams();
  const [selected, pick] = useState<string | null>(params.get("task"));
  const [tab, selectTab] = useState("Overview");
  const panel = useTabSlide(tab === "Overview" ? 0 : 1);
  const focus = show.tasks.find((t) => t.id === selected);
  const milestone = show.milestone;
  const update = useMutation({
    mutationFn: async (t: Show["tasks"][number]) => {
      if (milestone)
        await request("workflow/complete", show.organisation, { event: show.id, item: t.id });
      else await toggle(show.organisation, t);
    },
    onSuccess: refresh,
    onError: refresh,
  });
  const locked = (t: Show["tasks"][number]) =>
    update.isPending ||
    show.draft ||
    Boolean(t.blocked) ||
    (milestone ? t.done || t.assignee !== me : !admin && t.assignee !== me);

  const publish = useMutation({
    mutationFn: (id: string) => activate(show.organisation, id),
    onSuccess: refresh,
  });
  return (
    <>
      <div className="banner">
        <Cover image={show.lifecycle?.coverImage} />
      </div>
      <h2 id="dialog-title">{show.name}</h2>
      <p className="subtitle">
        {date(show.day)} · {show.venue}
      </p>
      <Progress show={show} />
      {admin && show.draft && (
        <button
          type="button"
          className="primary"
          disabled={publish.isPending}
          onClick={() => publish.mutate(show.id)}
        >
          Publish event
        </button>
      )}
      {milestone ? (
        <div className="tabs">
          {["Overview", "Tasks"].map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={tab === name}
              onClick={() => selectTab(name)}
            >
              {name}
            </button>
          ))}
        </div>
      ) : (
        <h3>Production checklist</h3>
      )}
      {focus && (
        <Modal className="drawer" aria-label="Task details" onDismiss={() => pick(null)}>
          <button type="button" onClick={dismiss}>
            ← Back to event
          </button>
          <h3>{show.name}</h3>
          <h2>{focus.title}</h2>
          <dl>
            <dt>Owner</dt>
            <dd>{focus.owner}</dd>
            <dt>Deadline</dt>
            <dd>{focus.due ?? show.day}</dd>
            <dt>Requires</dt>
            <dd>{focus.prerequisite ?? "None"}</dd>
            <dt>Status</dt>
            <dd>
              {focus.done ? "Complete" : focus.blocked ? "Blocked" : show.draft ? "Draft" : "Ready"}
            </dd>
            {focus.completedBy && (
              <>
                <dt>Completed by</dt>
                <dd>
                  {focus.completedBy} · {new Date(focus.completedAt ?? "").toLocaleString()}
                </dd>
              </>
            )}
          </dl>
          <button
            type="button"
            className="primary"
            disabled={locked(focus)}
            onClick={() => update.mutate(focus)}
          >
            {focus.done ? (milestone ? "Completed" : "Reopen task") : "Complete task"}
          </button>
          {update.error && <p role="alert">{update.error.message}</p>}
        </Modal>
      )}
      {(update.isError || publish.isError) && (
        <p role="alert">Couldn’t update the event. Please retry.</p>
      )}
      <div ref={panel}>
        {milestone && tab === "Overview" && (
          <>
            <h3>
              {milestone.title} {milestone.done ? "✓" : ""}
            </h3>
            <p className="subtitle">
              {milestone.blueprint} · {milestone.owner} · Due {milestone.due}
            </p>
            <strong>
              {show.tasks.filter((t) => t.done).length} of {show.tasks.length} required tasks
              complete
            </strong>
          </>
        )}
        {show.tasks.map((t) =>
          milestone && tab === "Tasks" ? (
            <button type="button" className="taskInfo" key={t.id} onClick={() => pick(t.id)}>
              {t.title}
              <small>
                {t.owner} · {t.due} ·{" "}
                {t.done ? "Complete" : t.blocked ? `Blocked by ${t.prerequisite}` : "Ready"}
              </small>
            </button>
          ) : (
            <button
              type="button"
              key={t.id}
              disabled={locked(t)}
              aria-pressed={t.done}
              className="task"
              onClick={() => update.mutate(t)}
            >
              <span>{t.done && <Check />}</span>
              {t.title}
              <small>
                {t.blocked ? "Blocked · " : ""}
                {t.owner}
              </small>
            </button>
          ),
        )}
      </div>
    </>
  );
}
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <QueryClientProvider client={client}>
      <AppearanceProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/:org?/*" element={<App />} />
          </Routes>
        </BrowserRouter>
      </AppearanceProvider>
    </QueryClientProvider>,
  );
