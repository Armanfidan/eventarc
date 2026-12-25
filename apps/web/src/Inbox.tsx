import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, CheckCheck, Mail, MailOpen, Settings2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, useNavigate, useSearchParams } from "react-router-dom";
import { IntegerInput } from "./IntegerInput";
import { dismiss, Modal, type ModalHandle } from "./Modal";
import { useTabSlide } from "./motion";
import { request } from "./Team";
import "./inbox.css";

import type { paths } from "../../../packages/contracts/api";

type InboxData =
  paths["/api/v1/workflow/inbox"]["get"]["responses"][200]["content"]["application/json"];
type Preferences = InboxData["preferences"];
type Message = InboxData["messages"][number];
const date = (stamp: string, timeZone?: string) =>
  new Date(stamp).toLocaleString("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" });

const polling = import.meta.env.VITE_UPDATES === "poll";

export function useUpdates(org: string) {
  const client = useQueryClient();
  const [live, setLive] = useState(false);
  const fallback = useQuery({
    queryKey: ["changes", org],
    queryFn: async () => {
      if (!polling) return request("workflow/changes", org);
      const response = await fetch("/api/v1/workflow/changes", {
        headers: { "x-organisation": org },
      });
      if (response.status === 401 || response.status === 403) location.assign("/");
      if (!response.ok) throw Error("Unable to check for changes");
      return response.json();
    },
    enabled: !live,
    refetchInterval: polling ? 20000 : 3000,
    refetchIntervalInBackground: !polling,
    retry: false,
  });
  useEffect(() => {
    if (polling) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function listen() {
      try {
        const response = await fetch("/api/v1/workflow/stream", {
          signal,
          headers: { "x-organisation": org },
        });
        if (!response.ok || !response.body) throw Error();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const records = buffer.split("\n\n");
          buffer = records.pop() ?? "";
          for (const record of records) {
            if (record.includes("event: revoked")) {
              location.assign("/");
              return;
            }
            if (record.includes("data: refresh")) {
              setLive(true);

              for (const key of ["events", "graph", "directory", "inbox"])
                client.invalidateQueries({ queryKey: [key, org] });
            }
          }
        }
      } catch {
        /* Poll while reconnecting. */
      }
      if (!signal.aborted) {
        setLive(false);
        timer = window.setTimeout(listen, 5000);
      }
    }
    let timer: number | undefined;
    listen();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [org, client]);
  useEffect(() => {
    if (fallback.data)
      for (const key of ["events", "directory", "graph", "inbox"])
        client.invalidateQueries({ queryKey: [key, org] });
  }, [fallback.data, org, client]);
}

function useInbox(org: string, before = "", unread = false) {
  const client = useQueryClient(),
    navigate = useNavigate();
  const query = useQuery<InboxData>({
    queryKey: ["inbox", org, before, unread],
    queryFn: () =>
      request(
        `workflow/inbox?${new URLSearchParams({ ...(before ? { before } : {}), ...(unread ? { unread: "1" } : {}) })}`,
        org,
      ),
  });
  const mark = useMutation({
    mutationFn: ({ id, seen }: { id?: string; seen: boolean; open?: boolean }) =>
      request("workflow/inbox/read", org, { id, seen }),
    onSuccess: (result, input) => {
      client.invalidateQueries({ queryKey: ["inbox", org] });
      client.invalidateQueries({ queryKey: ["events", org] });
      if (input.open)
        navigate(`/${org}/events/${result.event}${result.item ? `?task=${result.item}` : ""}`);
    },
    onError: () => client.invalidateQueries({ queryKey: ["inbox", org] }),
  });
  return { ...query, mark };
}
export function InboxBell({ org }: { org: string }) {
  const { data, mark } = useInbox(org);
  const [toast, setToast] = useState<Message>();
  const last = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    const newest = data.messages[0]?.id ?? "";
    if (last.current !== undefined && newest !== last.current && data.preferences.popups) {
      const message = data.messages.find((m) => !m.seen && ["ping", "assignment"].includes(m.kind));
      if (message && message.id === newest) setToast(message);
    }
    last.current = newest;
  }, [data]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(undefined), 6500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  return (
    <>
      <NavLink
        title="Notifications"
        className="bell"
        to={`/${org}/inbox`}
        aria-label={`Inbox, ${data?.unread ?? 0} unread`}
      >
        <Bell />
        <span className="railLabel">Notifications</span>
        {!!data?.unread && <b>{data.unread > 99 ? "99+" : data.unread}</b>}
      </NavLink>
      {toast && data?.messages.some((m) => m.id === toast.id && !m.seen) && (
        <aside className="noticeToast" aria-live="polite">
          <BellRing />
          <button
            type="button"
            onClick={() => {
              mark.mutate({ id: toast.id, seen: true, open: true });
              setToast(undefined);
            }}
          >
            <strong>
              {toast.kind === "ping" ? "New ping" : "New assignment"} · {toast.name}
            </strong>
            <span>View {toast.title}</span>
          </button>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(undefined)}
          >
            <X />
          </button>
        </aside>
      )}
    </>
  );
}
export function Inbox({ org, admin }: { org: string; admin: boolean }) {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState(0);
  const { data, isError, mark } = useInbox(org, params.get("before") ?? "", tab === 1);
  const panel = useTabSlide(tab);
  const client = useQueryClient();
  const [saving, setSaving] = useState<Preferences>();
  const prefs = useMutation({
    onSettled: () => setSaving(undefined),
    mutationFn: (p: Preferences) => request("workflow/preferences", org, p),
    onSuccess: () => client.invalidateQueries({ queryKey: ["inbox", org] }),
  });
  if (!data) return <p>{isError ? "Unable to load inbox." : "Loading inbox…"}</p>;
  const rows = data.messages.filter((m) => tab === 0 || !m.seen);
  return (
    <section className="inbox">
      <div className="heading">
        <h1>Inbox</h1>
        {data.unread > 0 && (
          <button type="button" className="outline" onClick={() => mark.mutate({ seen: true })}>
            <CheckCheck /> Mark all read
          </button>
        )}
      </div>
      <div className="tabs">
        {["All", `Unread (${data.unread})`, "Settings"].map((name, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={tab === i}
            onClick={() => {
              setTab(i);
              setParams({});
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {mark.error && <p role="alert">{mark.error.message}</p>}
      <div ref={panel}>
        {tab === 2 ? (
          <div className="noticePanel">
            <h2>My notifications</h2>
            <p>In-app messages always reach your inbox. Email goes to your account address.</p>
            {(["popups", "instant", "scheduled"] as const).map((key) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={(saving ?? data.preferences)[key]}
                  disabled={prefs.isPending}
                  onChange={(e) => {
                    const next = { ...data.preferences, [key]: e.target.checked };
                    setSaving(next);
                    prefs.mutate(next);
                  }}
                />
                {
                  {
                    instant: "Email assignments and pings",
                    scheduled: "Email scheduled reminders, escalations and summaries",
                    popups: "Show assignment and ping pop-ups",
                  }[key]
                }
              </label>
            ))}
            {prefs.error && <p role="alert">{prefs.error.message}</p>}
            {admin && (
              <>
                <h3>Organisation defaults</h3>
                <p>Blueprint and event schedules can override these settings.</p>
                <Automation org={org} />
                <Retries org={org} />
              </>
            )}
          </div>
        ) : (
          <div className="noticePanel">
            {!rows.length && (
              <p>
                {params.has("before")
                  ? "No matching messages on this page."
                  : "You’re all caught up."}
              </p>
            )}
            {rows.map((m) => (
              <div key={m.id} className="noticeRow" data-unread={!m.seen}>
                <button
                  type="button"
                  onClick={() => mark.mutate({ id: m.id, seen: true, open: true })}
                >
                  <small>
                    {m.kind} · {m.name} · {date(m.created)}
                  </small>
                  <strong>{m.title ?? "Daily summary"}</strong>
                  <span>{m.message}</span>
                </button>
                <button
                  type="button"
                  aria-label={m.seen ? "Mark unread" : "Mark read"}
                  title={m.seen ? "Mark unread" : "Mark read"}
                  onClick={() => mark.mutate({ id: m.id, seen: !m.seen })}
                >
                  {m.seen ? <MailOpen /> : <Mail />}
                </button>
              </div>
            ))}
            {params.has("before") && (
              <button type="button" className="outline" onClick={() => setParams({})}>
                Newest
              </button>
            )}
            {data.more && (
              <button
                type="button"
                className="outline"
                onClick={() => setParams({ before: data.messages[data.messages.length - 1].id })}
              >
                Older messages
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
function Retries({ org }: { org: string }) {
  const queue = useQuery<
    {
      id: string;
      kind: string;
      recipient: string;
      name: string;
      attempts: number;
      retry_at: string;
      email_state: string;
    }[]
  >({
    queryKey: ["retries", org],
    queryFn: () => request("workflow/retries", org),
    refetchInterval: 10000,
  });
  const retry = useMutation({
    mutationFn: (id: string) => request("workflow/retry", org, { id }),
    onSuccess: () => queue.refetch(),
  });
  return (
    <>
      <h3>Email retries</h3>
      {queue.isError || retry.error ? (
        <p role="alert">Unable to update delivery status.</p>
      ) : queue.data?.length ? (
        queue.data.map((j) => (
          <p key={j.id}>
            {j.name} · {j.kind} for {j.recipient} · {j.attempts} attempts ·{" "}
            {j.email_state === "failed" ? (
              <button className="outline" type="button" onClick={() => retry.mutate(j.id)}>
                Retry delivery
              </button>
            ) : (
              `Retry at ${date(j.retry_at)}`
            )}
          </p>
        ))
      ) : (
        <p>No outstanding delivery failures.</p>
      )}
    </>
  );
}

type Scope = { org: string; event?: string; blueprint?: string };
type Settings = { before: number; after: number; daily: string; zone: string };
type Preview = {
  preview: string;
  jobs: {
    at: string;
    name: string;
    title: string;
    recipient: string;
    kind: string;
    zone: string;
    draft: boolean;
    email: boolean;
    message: string;
  }[];
};
export function Automation(props: Scope) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="outline automate" onClick={() => setOpen(true)}>
        <Settings2 />
        Automation
      </button>
      {open && <RuleEditor {...props} close={() => setOpen(false)} />}
    </>
  );
}
function RuleEditor({ org, event, blueprint, close }: Scope & { close: () => void }) {
  const modal = useRef<ModalHandle>(null);
  const level = event ? "Event" : blueprint ? "Blueprint" : "Organisation";
  const [draft, edit] = useState<Settings>();
  const [result, show] = useState<Preview>();
  const send = (action: string) =>
    request("workflow/automation", org, {
      action,
      event,
      blueprint,
      settings: draft ?? data?.settings,
      preview: result?.preview,
    });
  const { data, isError } = useQuery<{ level: string; settings: Settings }>({
    queryKey: ["automation", org, event, blueprint],
    queryFn: () => request("workflow/automation", org, { action: "load", event, blueprint }),
    gcTime: 0,
  });
  const change = useMutation({
    mutationFn: send,
    onSuccess: (response, action) => {
      if (action === "preview") show(response);
      else modal.current?.finish(close);
    },
  });
  const settings = draft ?? data?.settings;
  function patch(next: Partial<Settings>) {
    if (settings) edit({ ...settings, ...next });
    show(undefined);
  }
  return (
    <Modal
      morphFromTrigger={false}
      className="automation"
      aria-label={`${level} automation`}
      ref={modal}
      onDismiss={close}
    >
      <button type="button" className="close" aria-label="Close" onClick={dismiss}>
        <X />
      </button>
      <h2>{level} automation</h2>
      {isError ? (
        <p role="alert">Unable to load settings.</p>
      ) : settings && data ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate(result ? "save" : "preview");
          }}
        >
          <p>
            Using {data.level.toLowerCase()} settings. Use 0 or an empty time to switch a rule off.
          </p>
          <label htmlFor="notice-before">
            Remind assignees before a deadline (hours)
            <IntegerInput
              id="notice-before"
              min={0}
              max={720}
              value={settings.before}
              change={(n) => patch({ before: n ?? NaN })}
            />
          </label>
          <label htmlFor="notice-after">
            Alert owners and admins after a deadline (hours)
            <IntegerInput
              id="notice-after"
              min={0}
              max={720}
              value={settings.after}
              change={(n) => patch({ after: n ?? NaN })}
            />
          </label>
          <div className="pair">
            <label>
              Time zone
              <input
                list="notification-zones"
                placeholder="Event time zone"
                value={settings.zone}
                onChange={(e) => patch({ zone: e.target.value })}
              />
            </label>
            <datalist id="notification-zones">
              {Intl.supportedValuesOf("timeZone").map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </datalist>
            <label>
              Daily summary
              <input
                type="time"
                value={settings.daily}
                onChange={(e) => patch({ daily: e.target.value })}
              />
            </label>
          </div>
          <p>
            Summaries go to owners, admins and assigned members. Draft events start sending on
            activation.
          </p>
          {result && (
            <>
              <h3>Delivery preview · {result.jobs.length}</h3>
              <div className="schedulePreview">
                {result.jobs.length ? (
                  result.jobs.map((j) => (
                    <div key={[j.name, j.recipient, j.kind, j.title, j.at].join("-")}>
                      <strong>
                        {j.kind} · {j.recipient}
                      </strong>
                      <small>
                        {j.name} · {j.title}
                        {j.draft ? " · Draft" : ""}
                      </small>
                      <small>
                        {date(j.at, j.zone)} · {j.zone} · {j.email ? "Inbox + email" : "Inbox only"}
                      </small>
                      {j.kind === "summary" && <span>{j.message}</span>}
                    </div>
                  ))
                ) : (
                  <p>No matching deliveries. Rules apply to future work.</p>
                )}
              </div>
            </>
          )}
          {change.error && <p role="alert">{change.error.message}</p>}
          <button type="submit" className="primary" disabled={change.isPending}>
            {result ? "Save schedule" : "Preview deliveries"}
          </button>
          {level !== "Organisation" && data.level === level && (
            <button
              type="button"
              className="outline"
              disabled={change.isPending}
              onClick={() => change.mutate("inherit")}
            >
              Remove override
            </button>
          )}
        </form>
      ) : (
        <p>Loading schedule…</p>
      )}
    </Modal>
  );
}
