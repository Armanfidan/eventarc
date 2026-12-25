import { Expandable } from "./Expandable";
import { Fields, values } from "./Blueprints";
import { Subtasks } from "./Subtasks";
import { EventPrerequisites } from "./PrerequisiteTree";
import { Temporal } from "@js-temporal/polyfill";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Flag,
  LockKeyhole,
  MapPin,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  eventFields,
  completionFields,
  type Life,
  local,
  move,
  type Work,
} from "../../../packages/workflow/src/plan";
import type { Show } from "./api";
import { EditDetails, Entries, TeamControls } from "./Collaboration";
import { Cover } from "./Cover";
import { EventGraph } from "./GraphPanel";
import { Automation } from "./Inbox";
import { dismiss, Modal, type ModalHandle } from "./Modal";
import { useTabSlide } from "./motion";
import { request } from "./Team";
import "./event.css";

const tabs = ["Overview", "Timeline", "Lifecycle", "Tasks", "Details", "Activity"];
const late = (n: Work) => n.overdue;
function status(n: Work) {
  return n.review
    ? "Review"
    : n.done
      ? "Complete"
      : n.pending
        ? "Awaiting approval"
        : n.blocked
          ? "Blocked"
          : late(n)
            ? "Overdue"
            : "Ready";
}
const fmt = (iso: string, zone: string, time = false) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: zone,
    day: "numeric",
    month: "short",
    ...(time ? { hour: "2-digit", minute: "2-digit", year: "numeric" } : {}),
  });
const input = (iso: string, zone: string) =>
  Temporal.Instant.from(iso).toZonedDateTimeISO(zone).toPlainDateTime().toString().slice(0, 16);
function fieldValue(type: string, value: unknown) {
  if (Array.isArray(value)) return value.join(", ") || "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (type === "url" && typeof value === "string" && /^https?:\/\//i.test(value))
    return (
      <a href={value} target="_blank" rel="noreferrer">
        {value}
      </a>
    );
  return String(value ?? "") || "—";
}
function Badge({ n }: { n: Work }) {
  return <span className={`badge ${status(n).split(" ")[0]}`}>{status(n)}</span>;
}
function Timeline({ life, pick }: { life: Life; pick: (id: string) => void }) {
  const [zoom, setZoom] = useState(1);
  const nodes = [...life.nodes].sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
  const start = (n: Work) => Date.parse(n.due) - (n.duration ?? 0) * 60000;
  const event = Date.parse(life.start);
  const day = 86400000;
  const min = Math.min(event, ...nodes.map(start)) - day;
  const max = Math.max(event, ...nodes.map((n) => Date.parse(n.due))) + day;
  const pct = (t: number) => `${(100 * (t - min)) / (max - min)}%`;
  const ticks = Math.min(10 * zoom, Math.max(2, Math.ceil((max - min) / day)));
  return (
    <article className="panel">
      <div className="heading">
        <h2>Production timeline</h2>
        <button type="button" onClick={() => setZoom(zoom === 1 ? 2 : 1)}>
          {zoom === 1 ? "Zoom in" : "Fit timeline"}
        </button>
      </div>
      <p>
        Bars show estimated work ending at the deadline. Diamonds mark deadlines without a duration.
        Times in {life.zone}.
      </p>
      <div className="timelineLegend">
        {["Ready", "Blocked", "Overdue", "Review", "Complete"].map((s) => (
          <span key={s} className={`badge ${s}`}>
            {s}
          </span>
        ))}
      </div>
      <div className="scroll">
        <div className="gantt" style={{ minWidth: 850 * zoom }}>
          <div className="track scale">
            <b>Work item</b>
            <div>
              {Array.from({ length: ticks }, (_, i) => (
                <small key={String(min + i)} style={{ left: `${(100 * i) / ticks}%` }}>
                  {fmt(new Date(min + ((max - min) * i) / ticks).toISOString(), life.zone)}
                </small>
              ))}
              <em style={{ left: pct(event) }}>Event</em>
            </div>
            <b>Due</b>
          </div>
          {nodes.map((n) => (
            <button type="button" className="track" key={n.id} onClick={() => pick(n.id)}>
              <span>
                {n.kind === "milestone" ? "◆ " : ""}
                {n.title}
              </span>
              <div style={{ backgroundSize: `${100 / ticks}% 100%` }}>
                <i style={{ left: pct(event) }} />
                <b
                  title={status(n)}
                  className={status(n).split(" ")[0] + (n.duration ? " barTime" : " diamond")}
                  style={{
                    left: pct(start(n)),
                    width: n.duration ? `${(100 * n.duration * 60000) / (max - min)}%` : 10,
                  }}
                />
              </div>
              <time>{fmt(n.due, life.zone)}</time>
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}
type Run = (action: string, data?: Record<string, unknown>) => void;
function ItemDeadline({
  life,
  item,
  run,
  busy,
}: {
  life: Life;
  item: Work;
  run: Run;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = input(item.due, life.zone);
  const [value, setValue] = useState(current);
  const [restore, setRestore] = useState(false);
  const changed = restore || value !== current;
  let dates: string[] = [];
  let error = "";
  let deadline: string | null = null;
  if (changed) {
    try {
      deadline = restore ? null : local(value, life.zone);
      dates = move(life.nodes, life.start, life.end, life.zone, { [item.id]: deadline });
    } catch {
      error = `Choose a valid, unambiguous date and time in ${life.zone}.`;
    }
  }
  const affected = life.nodes.flatMap((n, i) =>
    dates[i] && n.id !== item.id && Date.parse(dates[i]) !== Date.parse(n.due)
      ? [
          <li key={n.id}>
            {n.title} · {fmt(dates[i], life.zone, true)}
          </li>,
        ]
      : [],
  );
  return (
    <>
      <button
        type="button"
        className="outline"
        data-dirty={changed}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <CalendarClock /> Reschedule {item.kind}
      </button>
      <Expandable
        className="stepDetails"
        open={open}
        render={() => (
          <form
            className="itemDeadline"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed && !busy && !error)
                run("reschedule", { item: item.id, overrides: { [item.id]: deadline } });
            }}
          >
            <label>
              New deadline · {life.zone}
              <input
                type="datetime-local"
                required
                disabled={restore}
                value={
                  restore && dates.length
                    ? input(dates[life.nodes.indexOf(item)], life.zone)
                    : value
                }
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            {item.override && (
              <label className="choice">
                <input
                  type="checkbox"
                  checked={restore}
                  onChange={(e) => setRestore(e.target.checked)}
                />
                Restore original deadline rule
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            {affected.length > 0 && (
              <>
                <strong>Linked deadlines that will move</strong>
                <ul>{affected}</ul>
              </>
            )}
            <small>Only this event changes. Completed work stays in place.</small>
            <button type="submit" className="primary" disabled={busy || !changed || !!error}>
              Save deadline
            </button>
          </form>
        )}
      />
    </>
  );
}
function Reschedule({ life, run, busy }: { life: Life; run: Run; busy: boolean }) {
  const [start, setStart] = useState(input(life.start, life.zone));
  const [end, setEnd] = useState(life.end ? input(life.end, life.zone) : "");
  const [over, setOver] = useState<Record<string, string>>({});
  let dates: string[] = [],
    error = "",
    payload = {};
  try {
    const a = local(start, life.zone),
      b = end ? local(end, life.zone) : null;
    if (b && Date.parse(b) <= Date.parse(a)) throw Error("End must follow start");
    const overrides = Object.fromEntries(
      Object.entries(over).map(([id, v]) => [id, v ? local(v, life.zone) : null]),
    );
    dates = move(life.nodes, a, b, life.zone, overrides);
    payload = { start: a, end: b, overrides };
  } catch (e) {
    error = (e as Error).message;
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run("reschedule", payload);
      }}
    >
      <h2>Reschedule</h2>
      <p>{life.zone} · Completed work stays in place. Clear an override to restore its rule.</p>
      <label>
        Start
        <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <label>
        End
        <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
      </label>
      {life.nodes.map((n, i) => (
        <details key={n.id}>
          <summary>
            {n.title}
            <small>
              {fmt(n.due, life.zone, true)} → {dates[i] ? fmt(dates[i], life.zone, true) : "—"}
            </small>
          </summary>
          {!n.completedAt && (
            <label>
              Override deadline
              <input
                type="datetime-local"
                value={over[n.id] ?? (n.override ? input(n.override, life.zone) : "")}
                onChange={(e) => setOver({ ...over, [n.id]: e.target.value })}
              />
            </label>
          )}
        </details>
      ))}
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy || !!error} className="primary">
        Apply schedule
      </button>
    </form>
  );
}
export function EventPage({
  show,
  admin,
  close,
  popupTask,
}: {
  popupTask?: string;
  show: Show;
  admin: boolean;
  close: () => void;
}) {
  const life = show.lifecycle as unknown as Life;
  const [params, setParams] = useSearchParams();
  const view = params.get("view") ?? "Overview";
  const panel = useTabSlide(tabs.indexOf(view));
  const change = (v: string) => setParams({ view: v });
  const [selected, setSelected] = useState<string | null>(popupTask ?? params.get("task"));
  const [reload, resetDrawer] = useState(0);
  const [snapshot, freeze] = useState(life.revision);
  const pick = (id: string | null) => {
    if (popupTask && !id) return close();
    freeze(life.revision);
    setSelected(id);
    action.reset();
  };
  const [filter, setFilter] = useState("");
  const [query, search] = useState("");
  const client = useQueryClient();
  const history = useQuery<Life["history"]>({
    queryKey: ["history", show.id, life.revision],
    queryFn: () => request(`workflow/history/${show.id}`, show.organisation),
    enabled: view === "Activity" || !!selected,
  });
  const modal = useRef<ModalHandle>(null);
  const action = useMutation({
    mutationFn: ({ name, data }: { name: string; data: Record<string, unknown> }) =>
      name === "activate"
        ? request(`demo/events/${show.id}/activate`, show.organisation, {})
        : request("workflow/action", show.organisation, {
            event: show.id,
            revision: selected ? snapshot : life.revision,
            action: name,
            ...data,
          }),
    onSuccess: async (_, variables) => {
      await client.invalidateQueries({ queryKey: ["events"] });
      if (["claim", "release", "ping", "comment", "assign", "subtasks"].includes(variables.name)) {
        freeze(snapshot + 1);
        if (["ping", "comment"].includes(variables.name))
          document.querySelector<HTMLFormElement>(".drawer .discussion")?.reset();
      } else if (modal.current) modal.current.finish(() => pick(null));
      else pick(null);
    },
    onError: () => client.invalidateQueries({ queryKey: ["events"] }),
  });
  const run: Run = (name, data = {}) => action.mutate({ name, data });

  const busy = action.isPending;
  const { nodes, zone, state } = life;
  const finished = ["closed", "cancelled"].includes(state);
  const active = !finished && !show.draft;
  const tasks = nodes.filter((n) => n.kind === "task");
  const required = tasks.filter((n) => n.required);
  const goals = nodes.filter((n) => n.kind === "milestone");
  const focus = nodes.find((n) => n.id === selected);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const ordered = life.health.ordered.flatMap((id) => byId.get(id) ?? []);
  const { overdue, blocked } = life.health;
  const unstaffed = life.health.unstaffed.length;
  const warnings = [overdue && `${overdue} overdue`, unstaffed && `${unstaffed} unstaffed`]
    .filter(Boolean)
    .join(" · ");
  const eligible = (n: Work) =>
    active &&
    !n.blocked &&
    !n.done &&
    n.mode !== "automatic" &&
    (n.pending ? n.canApprove : n.mine);
  const can = (n: Work) => !busy && eligible(n);
  const outputs = completionFields(life.fields, focus?.completionFields);
  const complete = (n: Work) => {
    if (n.completionFields?.length && n !== focus) return pick(n.id);
    run(n.pending ? "approve" : "complete", { item: n.id });
  };
  useEffect(() => {
    function handleEscape(e: KeyboardEvent) {
      if (
        e.key === "Escape" &&
        !selected &&
        !e.defaultPrevented &&
        !(e.target instanceof HTMLOptionElement) &&
        !(CSS.supports("selector(select:open)") && document.querySelector("select:open")) &&
        !document.querySelector("dialog[open]")
      )
        close();
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [close, selected]);
  const details: Record<string, unknown> = {
    ...life.custom,
    name: show.name,
    venue: show.venue,
    description: life.description,
    day: new Date(life.start).toLocaleDateString("en-GB", { timeZone: zone, dateStyle: "medium" }),
    time: input(life.start, zone).slice(11),
    end: life.end ? fmt(life.end, zone, true) : null,
    zone,
    cover: life.coverImage ? "Uploaded image" : "Blueprint",
  };
  const drawer = selected === "add" || selected === "edit" || selected === "schedule" || focus;
  const props = { show, life, run, busy: busy || snapshot !== life.revision };
  const controls = { ...props, admin, deadline: input(life.start, zone) };
  const historyState = history.isPending ? (
    <p>Loading activity…</p>
  ) : history.isError ? (
    <p role="alert">
      Activity unavailable.{" "}
      <button type="button" onClick={() => history.refetch()}>
        Retry
      </button>
    </p>
  ) : null;
  const matching = ordered.filter(
    (n) =>
      [n.title, n.description, n.owner, n.people, n.claimant, n.priority]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (!filter ||
        (filter === "Overdue"
          ? late(n)
          : filter === "Blocked"
            ? n.blocked
            : filter === "Not started"
              ? !n.done && !n.claimant
              : filter === "Mine"
                ? n.mine
                : status(n) === filter)),
  );

  const error = action.error && <p role="alert">{action.error.message}</p>;
  const row = (n: Work) => (
    <div className="workRow" key={n.id}>
      <button
        className={`tick${n.done ? " checked" : ""}`}
        type="button"
        aria-label={n.title}
        aria-pressed={n.done}
        disabled={!can(n)}
        onClick={() => complete(n)}
      >
        {n.done ? <Check /> : n.blocked ? <LockKeyhole /> : null}
      </button>
      <button type="button" className="rowMain" onClick={() => pick(n.id)}>
        <span>
          <strong>{n.title}</strong>
          <small>
            {n.owner}
            {["High", "Urgent"].includes(n.priority) && ` · ${n.priority} priority`}
            {n.claimant && ` · Started by ${n.claimant}`}
            {n.blocked ? ` · Waiting for ${n.blockers.join(", ")}` : ""}
          </small>
        </span>
        <time className={late(n) ? "red" : ""}>{fmt(n.due, zone)}</time>
        <Badge n={n} />
        <ChevronRight />
      </button>
    </div>
  );
  return (
    <section className={popupTask ? "event workOverlay" : "event"}>
      {!popupTask && (
        <>
          {" "}
          <button type="button" className="back" onClick={close}>
            <ArrowLeft />
            All events
          </button>
          <div className="eventHead">
            <div className="poster">
              <Cover image={life.coverImage} />
            </div>
            <div>
              <div className="eventName">
                <h1>{show.name}</h1>
                <span className="badge">{state}</span>
              </div>
              <div className="eventMeta">
                <CalendarDays />
                {fmt(life.start, zone, true)}
                <MapPin />
                {show.venue}
              </div>
            </div>
            <div className="toolsRight">
              {active && (
                <button type="button" className="primary" onClick={() => pick("add")}>
                  Add task
                </button>
              )}
              {admin && !finished && (
                <button className="outline" type="button" onClick={() => pick("schedule")}>
                  <CalendarClock />
                  Reschedule
                </button>
              )}
              {admin && show.draft && (
                <button
                  className="primary"
                  type="button"
                  disabled={busy}
                  onClick={() => run("activate")}
                >
                  Publish event
                </button>
              )}
            </div>
          </div>
          <div className="tabs">
            {tabs.map((v) => (
              <button type="button" key={v} aria-pressed={view === v} onClick={() => change(v)}>
                {v}
              </button>
            ))}
          </div>
          {!drawer && error}
          {show.draft && warnings && <p className="red draftNotice">Not published · {warnings}</p>}
          <div key={view} ref={panel} className="tabContent">
            {view === "Overview" && (
              <>
                <div className="metrics">
                  <div>
                    <small>Completion</small>
                    <b>
                      {show.progress ?? "—"}
                      {show.progress !== null ? "%" : ""}
                    </b>
                    <progress value={show.progress ?? 0} max="100" />
                    <small>
                      {required.filter((n) => n.done).length} of {required.length} required tasks
                      complete
                    </small>
                  </div>
                  <div>
                    <small>{show.days < 0 ? "Time since event" : "Event in"}</small>
                    <b>
                      {show.days === 0
                        ? "Today"
                        : `${Math.abs(show.days)} ${Math.abs(show.days) === 1 ? "day" : "days"}`}
                    </b>
                    <small>{zone}</small>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      search("");
                      setFilter("Overdue");
                      change("Tasks");
                    }}
                  >
                    <small>Overdue</small>
                    <b className={overdue ? "red" : ""}>{overdue}</b>
                    <small>Past their deadline</small>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      search("");
                      setFilter("Blocked");
                      change("Tasks");
                    }}
                  >
                    <small>Blocked</small>
                    <b className={blocked ? "amber" : ""}>{blocked}</b>
                    <small>Waiting on other tasks</small>
                  </button>
                </div>
                <div className="eventGrid">
                  <article className="panel">
                    <div className="heading">
                      <h2>Task deadlines</h2>
                      <button
                        type="button"
                        onClick={() => {
                          search("");
                          setFilter("");
                          change("Tasks");
                        }}
                      >
                        View all →
                      </button>
                    </div>
                    {ordered.map(row)}
                  </article>
                  <aside>
                    <article className="panel">
                      <h2>Milestones</h2>
                      {unstaffed > 0 && (
                        <p className="red">Unstaffed · {life.health.unstaffed.join(", ")}</p>
                      )}
                      <p>
                        {life.delivery
                          ? "Before-event work complete"
                          : "Before-event work outstanding"}
                      </p>
                      {goals.map((n) => (
                        <button
                          type="button"
                          key={n.id}
                          className="goal"
                          onClick={() => pick(n.id)}
                        >
                          <Flag />
                          <span>
                            <strong>{n.title}</strong>
                            <small>
                              {n.gate === "closure" ? "After event" : "Before event"} ·{" "}
                              {fmt(n.due, zone)}
                            </small>
                          </span>
                          <Badge n={n} />
                        </button>
                      ))}
                    </article>
                    <article className="panel">
                      <div className="heading">
                        <h2>Timeline</h2>
                        <button type="button" onClick={() => change("Timeline")}>
                          Open →
                        </button>
                      </div>
                      {ordered
                        .filter((n) => !n.done)
                        .slice(0, 4)
                        .map((n) => (
                          <button
                            className="next"
                            type="button"
                            key={n.id}
                            onClick={() => pick(n.id)}
                          >
                            <Clock3 />
                            <time>{fmt(n.due, zone)}</time> {n.title}
                          </button>
                        ))}
                      {tasks.every((n) => n.done) && <p>No open deadlines.</p>}
                    </article>
                  </aside>
                </div>
              </>
            )}
            {view === "Timeline" && <Timeline life={life} pick={pick} />}
            {view === "Tasks" && (
              <article className="panel">
                <div className="heading">
                  <input
                    type="search"
                    aria-label="Search tasks"
                    placeholder="Search tasks"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <select
                    aria-label="Filter tasks"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">All tasks</option>
                    {[
                      "Mine",
                      "Not started",
                      "Overdue",
                      "Blocked",
                      "Review",
                      "Ready",
                      "Awaiting approval",
                      "Complete",
                    ].map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </div>
                {matching.length ? (
                  matching.map(row)
                ) : (
                  <p>No matching tasks. Try a different search or filter.</p>
                )}
              </article>
            )}
            {view === "Lifecycle" && (
              <article className="panel">
                <EventGraph
                  org={show.organisation}
                  event={show.id}
                  revision={life.revision}
                  zone={zone}
                  pick={pick}
                  edit={admin && active}
                />
              </article>
            )}
            {view === "Details" && (
              <article className="panel">
                <div className="heading">
                  <h2>Event details</h2>
                  {admin && !finished && <Automation org={show.organisation} event={show.id} />}
                  {admin && !finished && (
                    <button type="button" className="outline" onClick={() => pick("edit")}>
                      Edit details
                    </button>
                  )}
                </div>
                <dl>
                  <div>
                    <dt>Blueprint</dt>
                    <dd>{life.blueprint}</dd>
                  </div>
                  <div>
                    <dt>Owner</dt>
                    <dd>{life.owner}</dd>
                  </div>
                  {eventFields(life.fields).map((f) => {
                    const value = details[f.key];
                    return (
                      <div key={f.key}>
                        <dt>{f.label}</dt>
                        <dd className={f.type === "long text" ? "stepDescription" : undefined}>
                          {fieldValue(f.type, value)}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                {admin && !finished && (
                  <div className="heading">
                    {active && (
                      <button
                        type="button"
                        className="primary"
                        disabled={busy || !(state === "active" ? life.delivery : life.closure)}
                        onClick={() => run(state === "active" ? "deliver" : "close")}
                      >
                        {state === "active" ? "Mark event complete" : "End event"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="red"
                      onClick={() => {
                        if (confirm("Cancel this event and stop its reminders?")) run("cancel");
                      }}
                    >
                      Cancel event
                    </button>
                  </div>
                )}
              </article>
            )}
            {view === "Activity" && (
              <article className="panel">
                <h2>Activity</h2>
                {historyState}
                <Entries items={history.data ?? []} zone={zone} />
                {history.data?.length === 0 && <p>No activity recorded yet.</p>}
              </article>
            )}
          </div>
        </>
      )}
      {drawer && (
        <Modal
          key={selected + String(reload)}
          className={popupTask ? "drawer workPopup" : "drawer"}
          aria-label={popupTask ? focus?.title : "Event controls"}
          ref={modal}
          onDismiss={() => pick(null)}
        >
          <button type="button" aria-label="Close" className="close" onClick={dismiss}>
            <X />
          </button>
          {popupTask && focus && (
            <div className="projectJump">
              <strong>{show.name}</strong>
              <Link to={`/${show.organisation}/events/${show.id}?task=${focus.id}`}>
                Show in project <ArrowUpRight size={16} />
              </Link>
            </div>
          )}
          {snapshot !== life.revision && !busy && (
            <p role="alert">
              This event changed.{" "}
              <button
                type="button"
                onClick={() => {
                  action.reset();
                  resetDrawer(reload + 1);
                  freeze(life.revision);
                }}
              >
                Reload latest version
              </button>
            </p>
          )}
          {selected === "add" ? (
            <TeamControls {...controls} />
          ) : selected === "edit" ? (
            <EditDetails {...props} />
          ) : focus ? (
            <>
              <small>
                {focus.kind} · {focus.priority} priority ·{" "}
                {focus.required ? "Required" : "Optional"}
              </small>
              <h2>{focus.title}</h2>
              {focus.description && <p className="stepDescription">{focus.description}</p>}
              <Badge n={focus} />
              <p>{focus.owner}</p>
              <p>
                Due {fmt(focus.due, zone, true)} · {zone}
              </p>
              <p>
                {focus.override
                  ? "Overridden deadline"
                  : focus.anchor === "fixed"
                    ? "Fixed deadline"
                    : `${focus.offset} ${focus.unit} from ${typeof focus.anchor === "number" ? nodes[focus.anchor].title : `event ${focus.anchor}`}`}
                {focus.duration ? ` · ${focus.duration} min estimated` : ""}
              </p>
              {admin && !finished && !focus.completedAt && (
                <ItemDeadline life={life} item={focus} run={run} busy={props.busy} />
              )}
              {focus.kind === "task" && (
                <Subtasks
                  key={focus.id}
                  items={focus.subtasks ?? []}
                  busy={props.busy}
                  save={
                    active && !focus.done && !focus.pending && (admin || focus.mine)
                      ? (subtasks, success) =>
                          action.mutate(
                            { name: "subtasks", data: { item: focus.id, subtasks } },
                            { onSuccess: success },
                          )
                      : undefined
                  }
                />
              )}
              {focus.legacyOwner && <p>Original checklist owner · {String(focus.legacyOwner)}</p>}
              {focus.blockerIds.map((id, i) => (
                <button type="button" key={id} className="waitingLink" onClick={() => pick(id)}>
                  Waiting for {focus.blockers[i]} · {nodes.find((n) => n.id === id)?.owner} →
                </button>
              ))}
              {focus.mode === "approval" && focus.missingApprover && (
                <p className="red">No approver assigned to {focus.missingApprover}</p>
              )}
              {focus.claimant && <p>Started by {focus.claimant}</p>}
              {active &&
                focus.mine &&
                !focus.done &&
                !focus.pending &&
                focus.mode !== "automatic" &&
                (!focus.claimant || focus.claimedByMe) && (
                  <button
                    className="outline"
                    type="button"
                    disabled={busy}
                    onClick={() => run(focus.claimedByMe ? "release" : "claim", { item: focus.id })}
                  >
                    {focus.claimedByMe ? "Release task" : "Start task"}
                  </button>
                )}
              {focus.completedBy && (
                <p>
                  Completed by {focus.completedBy} · {fmt(focus.completedAt ?? "", zone, true)}
                </p>
              )}
              {!!outputs.length &&
                (eligible(focus) && !focus.pending ? (
                  <form
                    className="completionValues"
                    onSubmit={(e) => {
                      e.preventDefault();
                      run("complete", {
                        item: focus.id,
                        custom: values(outputs, new FormData(e.currentTarget)),
                      });
                    }}
                  >
                    <strong>Update event fields</strong>
                    <p>
                      {focus.mode === "approval"
                        ? "These values will be saved to the event after approval."
                        : "Completing this task saves these values to the event."}
                    </p>
                    <Fields fields={outputs} initial={life.custom} />
                    <button type="submit" className="primary" disabled={props.busy}>
                      {focus.mode === "approval"
                        ? "Request approval"
                        : focus.review
                          ? "Revalidate"
                          : "Complete task"}
                    </button>
                  </form>
                ) : (
                  <section className="completionValues">
                    <strong>
                      {focus.pending
                        ? "Proposed event updates"
                        : focus.done
                          ? "Event fields"
                          : "Required on completion"}
                    </strong>
                    {outputs.map((f) => {
                      const value = (focus.pending ? focus.proposedFields : life.custom)?.[f.key];
                      return (
                        <p key={f.key}>
                          {f.label} · {fieldValue(f.type, value)}
                        </p>
                      );
                    })}
                  </section>
                ))}
              {can(focus) && (!outputs.length || focus.pending) && (
                <button className="primary" type="button" onClick={() => complete(focus)}>
                  {focus.pending
                    ? "Approve"
                    : focus.mode === "approval"
                      ? "Request approval"
                      : focus.review
                        ? "Revalidate"
                        : "Complete task"}
                </button>
              )}
              {focus.pending && focus.canApprove && active && (
                <button type="button" onClick={() => run("reject", { item: focus.id })}>
                  Return for changes
                </button>
              )}
              {focus.done && active && focus.mode !== "automatic" && (admin || focus.mine) && (
                <button
                  className="outline"
                  type="button"
                  onClick={() => run("reopen", { item: focus.id })}
                >
                  Reopen
                </button>
              )}
              {active && <TeamControls {...controls} task={focus} />}
              <h3>Task activity</h3>
              {historyState}
              <Entries
                zone={zone}
                items={(history.data ?? []).filter((h) => h.item === focus.id)}
              />
              {admin && active && !focus.completedAt && (
                <details>
                  <summary>Edit prerequisites</summary>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run("dependencies", {
                        item: focus.id,
                        needs: new FormData(e.currentTarget).getAll("need").map(Number),
                      });
                    }}
                  >
                    <EventPrerequisites
                      key={JSON.stringify([focus.id, focus.needs])}
                      steps={nodes}
                      index={nodes.indexOf(focus)}
                      name="need"
                    />
                    <button type="submit" className="outline" disabled={busy}>
                      Save prerequisites
                    </button>
                  </form>
                </details>
              )}
            </>
          ) : (
            <Reschedule life={life} run={run} busy={busy} />
          )}
          {error}
        </Modal>
      )}
    </section>
  );
}
