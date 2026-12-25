import type { Member } from "../../../packages/workflow/src/assignments";
import { CompletionFieldPicker } from "./CompletionFields";
import { SubtaskFields } from "./Subtasks";
import { EventPrerequisites } from "./PrerequisiteTree";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  eventFields,
  normalize,
  type Life,
  local,
  type Step,
  standard,
  type Work,
} from "../../../packages/workflow/src/plan";
import { Assignees } from "./Assignees";
import type { Show } from "./api";
import { Fields, values } from "./Blueprints";
import { PhotoInput } from "./Cover";
import { request } from "./Team";

type Person = { id: string; name: string };
type Props = {
  show: Show;
  life: Life;
  busy: boolean;
  run: (name: string, data: Record<string, unknown>) => void;
  task?: Work;
};
export function EditDetails({ show, life, run, busy }: Props) {
  const [coverImage, setCover] = useState(life.coverImage ?? "");
  return (
    <form
      data-dirty={coverImage !== (life.coverImage ?? "")}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        run("details", {
          coverImage,
          title: data.get("name"),
          venue: data.get("venue") ?? "",
          description: data.get("description") ?? "",
          custom: values(life.fields, data),
        });
      }}
    >
      <h2>Edit event details</h2>
      <PhotoInput title="Cover" value={coverImage} change={setCover} />
      <Fields
        fields={eventFields(life.fields).filter(
          (f) => !standard(f.key) || ["name", "description", "venue"].includes(f.key),
        )}
        initial={{
          ...life.custom,
          name: show.name,
          venue: show.venue,
          description: life.description,
        }}
      />
      <button className="primary" type="submit" disabled={busy}>
        Save details
      </button>
    </form>
  );
}
export function TeamControls({
  show,
  life,
  busy,
  run,
  task,
  admin,
  deadline,
}: { admin: boolean; deadline: string } & Props) {
  const [completionFields, setCompletionFields] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<Step["subtasks"]>([]);
  const [parent, setParent] = useState<number | null>(null);
  const [assignment, change] = useState<Partial<Step>>({});
  const selected = {
    title: "",
    offset: 0,
    role: task?.role ?? null,
    extraRoles: task?.extraRoles,
    members: task?.members,
    ...assignment,
  };
  const team = useQuery<{ members: Member[]; roles: Person[] }>({
    queryKey: ["directory", show.organisation, show.id],
    queryFn: () => request("team", show.organisation),
  });
  const [error, setError] = useState("");
  if (team.isPending) return <p>Loading team…</p>;
  if (team.isError)
    return (
      <p role="alert">
        Team unavailable.{" "}
        <button type="button" onClick={() => team.refetch()}>
          Retry
        </button>
      </p>
    );
  const options = (items: Person[]) =>
    items.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
      </option>
    ));
  const form = (
    <form
      key={JSON.stringify([task?.members, task?.role, task?.extraRoles])}
      data-dirty={
        JSON.stringify([selected.members ?? [], selected.role, selected.extraRoles ?? []]) !==
        JSON.stringify([task?.members ?? [], task?.role ?? null, task?.extraRoles ?? []])
      }
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const [direct, ...extraPeople] = selected.members ?? [],
          role = selected.role ?? undefined,
          extraRoles = selected.extraRoles;
        if (task) return run("assign", { item: task.id, direct, role, extraPeople, extraRoles });
        try {
          const due = local(String(data.get("due")), life.zone);
          run("add", {
            title: data.get("title"),
            subtasks,
            completionFields,
            description: data.get("description"),
            due,
            direct,
            extraPeople,
            extraRoles,
            role,
            required: true,
            gate: life.state === "delivered" ? "closure" : "delivery",
            priority: data.get("priority"),
            parent: data.get("parent") ? Number(data.get("parent")) : undefined,
            needs: data.getAll("needs").map(Number),
          });
        } catch {
          setError("Choose an unambiguous local date and time.");
        }
      }}
    >
      {!task && (
        <>
          <h2>Add task</h2>
          <label>
            Task title
            <input name="title" required maxLength={140} />
          </label>
          <label>
            Description
            <textarea name="description" maxLength={4000} />
          </label>
          <SubtaskFields items={subtasks} change={setSubtasks} />
          {admin && (
            <CompletionFieldPicker
              fields={life.fields}
              selected={completionFields}
              change={setCompletionFields}
            />
          )}
          <label>
            Deadline · {life.zone}
            <input name="due" type="datetime-local" defaultValue={deadline} required />
          </label>
        </>
      )}
      <Assignees
        roles={team.data.roles}
        members={team.data.members}
        node={selected}
        change={(p) => change({ ...assignment, ...p })}
      />
      <small>Shared work appears once per person.</small>
      {!task && (
        <>
          <label>
            Priority
            <select name="priority">
              <option>Normal</option>
              <option>High</option>
              <option>Urgent</option>
              <option>Low</option>
            </select>
          </label>
          <label>
            Milestone or checkpoint
            <select
              name="parent"
              onChange={(e) => setParent(e.target.value === "" ? null : Number(e.target.value))}
            >
              <option value="">Event level</option>
              {life.nodes.map(
                (n, i) =>
                  n.kind !== "task" &&
                  !n.done && (
                    <option key={n.id} value={i}>
                      {n.title}
                    </option>
                  ),
              )}
            </select>
          </label>
          <details>
            <summary>Prerequisites</summary>
            <EventPrerequisites
              key={String(parent)}
              steps={[
                ...life.nodes,
                normalize({ ...selected, kind: "task", parent }, life.nodes.length),
              ]}
              index={life.nodes.length}
              name="needs"
            />
          </details>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>
        {task ? "Save assignment" : "Create task"}
      </button>
    </form>
  );
  if (!task) return form;
  return (
    <>
      {task.kind === "task" &&
        !admin &&
        task.directlyAssigned &&
        (!task.claimant || task.claimedByMe) &&
        !task.done &&
        !task.pending &&
        task.mode !== "automatic" && (
          <details>
            <summary>Hand over task</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run("handover", {
                  item: task.id,
                  direct: new FormData(e.currentTarget).get("direct"),
                });
              }}
            >
              <label>
                New assignee
                <select name="direct" required defaultValue="">
                  <option value="">Choose a member</option>
                  {options(team.data.members.filter((m) => !task.members?.includes(m.id)))}
                </select>
              </label>
              <small>
                Other assignees stay assigned. You’ll release the task if you’ve started it.
              </small>
              <button className="outline" type="submit" disabled={busy}>
                Confirm handover
              </button>
            </form>
          </details>
        )}
      {task.kind === "task" &&
        admin &&
        !task.done &&
        !task.pending &&
        task.mode !== "automatic" && (
          <details>
            <summary>Change assignment</summary>
            {form}
          </details>
        )}
      <form
        className="discussion"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget),
            recipient = data.get("recipient") || undefined;
          run(recipient ? "ping" : "comment", {
            item: task.id,
            note: data.get("note"),
            link: data.get("link") || undefined,
            recipient,
          });
        }}
      >
        <h3>Discussion</h3>
        <label>
          Comment
          <textarea name="note" maxLength={4000} placeholder="Add context or record a decision" />
        </label>
        <label>
          Evidence link
          <input type="url" name="link" placeholder="https://" maxLength={2048} />
        </label>
        <label>
          Ping a member
          <select name="recipient">
            <option value="">No ping</option>
            {options(team.data.members)}
          </select>
        </label>
        <small>Comments and pings are visible to the team. Pings also appear in My work.</small>
        <button className="outline" disabled={busy} type="submit">
          Post update
        </button>
      </form>
    </>
  );
}
export function Entries({ items, zone }: { items: Life["history"]; zone: string }) {
  return (
    <>
      {items.map((h) => (
        <div key={h.id} className="entry">
          <small>{new Date(h.created).toLocaleString("en-GB", { timeZone: zone })}</small>
          <div>
            <strong>{h.name}</strong> ·{" "}
            {h.action === "claimed" ? "started" : h.action.replace(".v1", "").replaceAll(".", " ")}{" "}
            {h.recipient} {h.title && ` · ${h.title}`}
          </div>
          {h.note && <p>{h.note}</p>}
          {h.link && (
            <a href={h.link} target="_blank" rel="noreferrer">
              View evidence ↗
            </a>
          )}
        </div>
      ))}
    </>
  );
}
