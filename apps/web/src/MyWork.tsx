import { Subtasks } from "./Subtasks";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import type { Life, Subtask } from "../../../packages/workflow/src/plan";
import type { Show } from "./api";
import { EventPage } from "./EventPage";
import { request } from "./Team";

export function personalWork(shows: Show[]) {
  const events = shows
    .filter((e) => e.lifecycle)
    .map((e) => ({ event: e, life: e.lifecycle as unknown as Life }));
  return {
    events,
    pings: events.flatMap(({ event, life }) => life.pings.map((p) => ({ ...p, event }))),
    tasks: events
      .filter(({ life }) => ["active", "delivered"].includes(life.state))
      .flatMap(({ event, life }) =>
        life.nodes
          .filter(
            (n) => !n.done && n.mode !== "automatic" && (n.mine || (n.pending && n.canApprove)),
          )
          .map((task) => ({ event, life, task })),
      )
      .sort((a, b) => Date.parse(a.task.due) - Date.parse(b.task.due)),
  };
}
export function MyWork({
  work,
  me,
  admin,
}: {
  admin: boolean;
  work: ReturnType<typeof personalWork>;
  me: string;
}) {
  const client = useQueryClient();
  const checklist = useMutation({
    mutationFn: ({
      event,
      life,
      task,
      items,
    }: (typeof work.tasks)[number] & { items: Subtask[] }) =>
      request("workflow/action", event.organisation, {
        event: event.id,
        item: task.id,
        revision: life.revision,
        action: "subtasks",
        subtasks: items,
      }),
    onSettled: () => client.invalidateQueries({ queryKey: ["events"] }),
  });
  const seen = useMutation({
    mutationFn: ({ event, id }: (typeof work.pings)[number]) =>
      request("workflow/seen", event.organisation, { id }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["events"] }),
  });
  const [opened, setOpened] = useState<{ eventId: string; taskId: string } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = work.events.find(({ event }) => event.id === opened?.eventId)?.event;
  const open = (event: Show, taskId: string) => (e: React.MouseEvent<HTMLButtonElement>) => {
    trigger.current = e.currentTarget;
    setOpened({ eventId: event.id, taskId });
  };
  useLayoutEffect(() => {
    if (!current && trigger.current) {
      const target = trigger.current.isConnected ? trigger.current : heading.current;
      target?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [current]);
  return (
    <>
      <section className="personal">
        <h1 tabIndex={-1} ref={heading}>
          My work
        </h1>
        <p className="subtitle">Open work for {me} · Due soon covers the next 72 hours</p>
        {work.pings.length > 0 && (
          <>
            <h2>New pings</h2>
            <div className="panel">
              {work.pings.map((p) => (
                <div key={p.id} className="personalRow">
                  <button
                    type="button"
                    className="openWork"
                    aria-haspopup="dialog"
                    onClick={open(p.event, p.item)}
                  >
                    {p.name} · {p.event.name}
                    <small>{p.note || "Please check this task"}</small>
                  </button>
                  <button type="button" disabled={seen.isPending} onClick={() => seen.mutate(p)}>
                    Mark read
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {seen.error && <p role="alert">{seen.error.message}</p>}
        {!work.tasks.length && !work.pings.length && (
          <div className="empty">You're all caught up.</div>
        )}
        {["Overdue", "Due soon", "Actionable", "Blocked", "Awaiting approval"].map((group) => {
          const items = work.tasks.filter((x) => x.task.group === group);
          if (!items.length) return null;
          return (
            <section key={group}>
              <h2>
                {group} <span className="count">{items.length}</span>
              </h2>
              <div className="panel">
                {items.map(({ task, event, life }) => (
                  <div className="personalRow taskRow" key={task.id}>
                    <div>
                      <button
                        type="button"
                        className="openWork"
                        aria-haspopup="dialog"
                        onClick={open(event, task.id)}
                      >
                        <strong>{task.title}</strong>
                      </button>
                      <small>
                        {event.name} · {task.owner}
                        {task.claimant && ` · Claimed by ${task.claimant}`}
                        {task.review && " · Needs review"}
                        {task.pending && task.canApprove && " · Your decision"}
                      </small>
                      <Subtasks
                        compact
                        items={task.subtasks ?? []}
                        busy={checklist.isPending}
                        save={
                          !task.pending && (task.mine || admin)
                            ? (items) => checklist.mutate({ task, event, life, items })
                            : undefined
                        }
                      />
                      {checklist.error && checklist.variables?.task.id === task.id && (
                        <p role="alert">{checklist.error.message}</p>
                      )}
                      {task.blockerIds.map((id, i) => (
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          className="waitingLink"
                          key={id}
                          onClick={open(event, id)}
                        >
                          Waiting for {task.blockers[i]} →
                        </button>
                      ))}
                    </div>
                    <time className={task.overdue ? "red" : ""}>
                      {task.overdue && group !== "Overdue" ? "Overdue · " : ""}
                      {new Date(task.due).toLocaleString("en-GB", {
                        timeZone: life.zone,
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                      <small>{life.zone}</small>
                    </time>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </section>
      {opened && current && (
        <EventPage
          show={current}
          admin={admin}
          popupTask={opened.taskId}
          close={() => setOpened(null)}
        />
      )}
    </>
  );
}
