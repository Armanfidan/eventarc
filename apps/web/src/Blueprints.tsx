import { Expandable } from "./Expandable";
import { Temporal } from "@js-temporal/polyfill";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, GitBranchPlus, LockKeyhole, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { ready } from "../../../packages/workflow/src/editor";
import { project } from "../../../packages/workflow/src/graph";
import {
  type Blueprint,
  customFields,
  deriveAssignments,
  eventFields,
  type Field,
  fixedField,
  local,
  type NodeSpec,
  normalize,
  type Step,
  schedule,
  standard,
  standardFields,
  types,
  validate,
} from "../../../packages/workflow/src/plan";
import {
  assignmentLabels,
  type Member,
  type Owner,
} from "../../../packages/workflow/src/assignments";
import { PhotoInput } from "./Cover";
import { GraphPanel } from "./GraphPanel";
import { Automation } from "./Inbox";
import { dismiss, Modal, type ModalHandle } from "./Modal";
import { request } from "./Team";
import "./workflow.css";
import { WorkflowCards, WorkflowList } from "./WorkflowList";

type Role = { id: string; name: string };
export function usePlans(org: string) {
  const plans = useQuery<Blueprint[]>({
    queryKey: ["blueprints", org],
    queryFn: () => request("workflow/blueprints", org),
  });
  const team = useQuery<{ roles: Role[]; members: Member[] }>({
    queryKey: ["owners", org],
    queryFn: () => request("team", org),
  });
  const owner = assignmentLabels(team.data?.roles ?? [], team.data?.members ?? []);
  return { plans, members: team.data?.members ?? [], roles: team.data?.roles ?? [], owner };
}
const defaults: Step[] = ["Announcement ready", "Produce artwork", "Approve artwork"].map(
  (title, i) => ({ title, role: null, after: i === 2 ? 1 : null, offset: i === 1 ? -45 : -30 }),
);
export function PlanPreview({
  plan,
  day,
  time = "20:00",
  end,
  zone = "Europe/London",
  owner,
}: {
  plan: Blueprint;
  day?: string;
  time?: string;
  end?: string;
  zone?: string;
  owner: Owner;
}) {
  let dates: string[] = [];
  if (day)
    try {
      dates = schedule(
        plan.steps.map(normalize),
        local(`${day}T${time}`, zone),
        end ? local(end, zone) : null,
        zone,
      );
    } catch {
      return (
        <p role="alert">
          Check start, end, time zone and deadlines. Avoid ambiguous or missing local times.
        </p>
      );
    }
  return <BlueprintWorkflow key={plan.id} plan={plan} owner={owner} dates={dates} zone={zone} />;
}

function blueprintGraph(plan: Blueprint | null, steps: NodeSpec[], owner: Owner, dates?: string[]) {
  const graph = project(
    plan?.id ?? "draft",
    plan?.lock ?? 0,
    steps.map((n, i) => ({
      ...n,
      id: String(i),
      due: dates?.[i],
      ...owner(n),
      unstaffed: !n.members?.length && !n.role && !n.extraRoles?.length,
    })),
  );
  steps.forEach((_, i) => {
    graph.nodes[i].editable = ready(steps, i);
  });
  return graph;
}
function BlueprintOverview({ plan, owner }: { plan: Blueprint; owner: Owner }) {
  return (
    <>
      <div className="editorSection">
        <h3>Fields</h3>
      </div>
      <table className="blueprintFields" aria-label="Fields">
        <thead>
          <tr>
            <th>Field</th>
            <th>Type</th>
            <th>Required</th>
          </tr>
        </thead>
        <tbody>
          {eventFields(plan.fields).map((f) => (
            <tr key={f.key}>
              <th scope="row">
                {f.label}
                {f.preset && (
                  <small>{f.key === "cover" ? "Default image" : `Default · ${f.preset}`}</small>
                )}
                {f.options.length > 0 && f.type.includes("select") && (
                  <small>{f.options.join(", ")}</small>
                )}
              </th>
              <td>{f.type}</td>
              <td>{f.required ? "Yes" : "No"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <BlueprintWorkflow plan={plan} owner={owner} />
    </>
  );
}
function BlueprintWorkflow({
  plan,
  owner,
  dates,
  zone,
}: {
  plan: Blueprint;
  owner: Owner;
  dates?: string[];
  zone?: string;
}) {
  const steps = deriveAssignments(plan.steps.map(normalize));
  const [expanded, setExpanded] = useState<number | null>(null);
  const [graph, setGraph] = useState(false);
  const reveal = (i: number) => {
    setExpanded(i);
    requestAnimationFrame(() => {
      const card = document.getElementById(`${plan.id}-info-${i}`);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "center" });
    });
  };
  return (
    <>
      <div className="editorSection">
        <h3>{dates ? "Workflow preview" : "Workflow"}</h3>
        <button
          type="button"
          className="outline"
          aria-expanded={graph}
          onClick={() => setGraph(!graph)}
        >
          {graph ? "Hide lifecycle" : "Show lifecycle"}
        </button>
      </div>
      <Expandable
        className="lifecycleReveal"
        open={graph}
        render={() => (
          <GraphPanel
            zone={zone}
            graph={blueprintGraph(plan, steps, owner, dates)}
            pick={(id) => reveal(Number(id))}
          />
        )}
      />
      <WorkflowCards
        steps={steps}
        owner={owner}
        deadlines={dates?.map((date) => {
          const due = Temporal.Instant.from(date).toZonedDateTimeISO(zone ?? "Europe/London");
          return (
            <time dateTime={date}>
              {due.toPlainDate().toString()} · {due.toPlainTime().toString().slice(0, 5)}
            </time>
          );
        })}
        expanded={expanded}
        setExpanded={setExpanded}
        settings={(n, i) => (
          <dl
            tabIndex={-1}
            aria-label={`${n.title} details`}
            id={`${plan.id}-info-${i}`}
            className="planFacts stepFacts"
          >
            <div>
              <dt>Prerequisites</dt>
              <dd>
                {n.needs.length
                  ? n.needs.map((j) => (
                      <button key={j} type="button" onClick={() => reveal(j)}>
                        {steps[j].title}
                      </button>
                    ))
                  : "None"}
              </dd>
            </div>
            <div>
              <dt>Completion</dt>
              <dd>
                {n.mode === "approval"
                  ? `Approval by ${owner({ role: n.approver ?? null }).owner}`
                  : n.mode === "automatic"
                    ? "Automatic"
                    : "Manual"}
              </dd>
            </div>
            {!!n.completionFields?.length && (
              <div>
                <dt>Event fields required on completion</dt>
                <dd>
                  {plan.fields
                    .filter((f) => n.completionFields?.includes(f.key))
                    .map((f) => f.label)
                    .join(", ")}
                </dd>
              </div>
            )}
            {!!n.subtasks?.length && (
              <div className="stepDescription">
                <dt>Subtasks</dt>
                <dd>
                  <ul>
                    {n.subtasks.map((s, i) => (
                      <li key={i}>{s.title}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            )}
            {n.description && (
              <div className="stepDescription">
                <dt>Description</dt>
                <dd>{n.description}</dd>
              </div>
            )}
            <div>
              <dt>Priority</dt>
              <dd>{n.priority}</dd>
            </div>
            {n.duration != null && (
              <div>
                <dt>Estimate</dt>
                <dd>{n.duration} min</dd>
              </div>
            )}
          </dl>
        )}
      />
    </>
  );
}
export function Blueprints({ org }: { org: string }) {
  const { plans, roles, members, owner } = usePlans(org);
  const [editing, edit] = useState<{ plan: Blueprint | null; duplicate?: boolean }>();
  const duplicate = useMutation({
    mutationFn: async (blueprint: string) => {
      // Another editor may have published a revision since this page loaded.
      const latest = await plans.refetch({ throwOnError: true });
      const source = latest.data?.find(
        (p) => p.blueprint === blueprint && p.status === "published",
      );
      if (!source) throw new Error("This blueprint is no longer published.");
      return source;
    },
    onSuccess: (plan) => edit({ plan, duplicate: true }),
  });
  const modal = useRef<ModalHandle>(null);
  const save = useMutation({
    mutationFn: (data: unknown) => request("workflow/blueprints", org, data),
    onSuccess: async () => {
      await plans.refetch();
      modal.current?.finish(() => edit(undefined));
    },
  });
  const change = useMutation({
    mutationFn: (data: unknown) => request("workflow/status", org, data),
    onSuccess: () => plans.refetch(),
  });
  const [history, showHistory] = useState(false);
  if (plans.isError && !plans.data) return <p role="alert">Unable to load blueprints.</p>;
  const all = plans.data ?? [];
  return (
    <section className="plans">
      <div className="heading">
        <h1>Blueprints</h1>
        <button
          className="primary"
          type="button"
          disabled={duplicate.isPending}
          onClick={() => edit({ plan: null })}
        >
          <Plus />
          New blueprint
        </button>
      </div>
      <p className="subtitle">
        Publish a workflow to use it when creating events. Changes apply only to new events.
      </p>
      {duplicate.error && <p role="alert">{duplicate.error.message}</p>}
      {change.error && <p role="alert">{change.error.message}</p>}
      <div className="planGrid">
        {all
          .filter((p) => history || p.status !== "archived")
          .map((p) => (
            <article key={p.id}>
              <div className="heading">
                <h2>{p.name}</h2>
                <small>
                  {p.status} · v{p.revision}
                </small>
              </div>
              <footer>
                {p.status !== "archived" && <Automation org={org} blueprint={p.blueprint} />}
                {p.status === "draft" && (
                  <button
                    disabled={change.isPending || duplicate.isPending}
                    type="button"
                    className="primary"
                    onClick={() => change.mutate({ id: p.id, action: "publish" })}
                  >
                    Publish
                  </button>
                )}
                {p.status !== "archived" && (
                  <>
                    {(p.status === "draft" ||
                      !all.some((a) => a.blueprint === p.blueprint && a.status === "draft")) && (
                      <button
                        type="button"
                        disabled={duplicate.isPending}
                        onClick={() => edit({ plan: p })}
                      >
                        {p.status === "draft" ? (
                          "Edit draft"
                        ) : (
                          <>
                            <GitBranchPlus size={18} aria-hidden="true" /> New version
                          </>
                        )}
                      </button>
                    )}
                    {p.status === "published" && (
                      <button
                        type="button"
                        disabled={change.isPending || duplicate.isPending}
                        onClick={() => duplicate.mutate(p.blueprint)}
                      >
                        <Copy size={18} aria-hidden="true" /> Duplicate
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={change.isPending || duplicate.isPending}
                      onClick={() => change.mutate({ id: p.id, action: "archive" })}
                    >
                      Archive
                    </button>
                  </>
                )}
              </footer>
              <BlueprintOverview plan={p} owner={owner} />
            </article>
          ))}
      </div>
      {all.some((p) => p.status === "archived") && (
        <button type="button" onClick={() => showHistory(!history)}>
          {history ? "Hide" : "Show"} archived versions
        </button>
      )}
      {editing !== undefined && (
        <Editor
          modal={modal}
          owner={owner}
          plan={editing.plan}
          duplicate={editing.duplicate}
          roles={roles}
          members={members}
          save={save.mutate}
          cancel={() => {
            save.reset();
            edit(undefined);
          }}
          busy={save.isPending}
          error={save.error}
        />
      )}
    </section>
  );
}
function Editor({
  modal,
  owner,
  plan,
  duplicate,
  roles,
  members,
  save,
  cancel,
  busy,
  error,
}: {
  modal: React.RefObject<ModalHandle | null>;
  owner: Owner;
  plan: Blueprint | null;
  duplicate?: boolean;
  roles: Role[];
  members: Member[];
  save: (v: unknown) => void;
  cancel: () => void;
  busy: boolean;
  error: Error | null;
}) {
  const [invalid, setInvalid] = useState("");
  const [showGraph, setGraph] = useState(false);
  const [draft, setSteps] = useState((plan?.steps ?? defaults).map(normalize));
  const steps = deriveAssignments(draft);
  const [fields, setFields] = useState<Field[]>(() => eventFields(plan?.fields ?? []));
  const initial = useRef(JSON.stringify({ steps, fields }));
  // Field keys and workflow positions share one open detail panel.
  const [detail, setExpanded] = useState<string | number | null>(null);
  const expanded = typeof detail === "number" ? detail : null;
  function reveal(i: number) {
    setExpanded(i);
    requestAnimationFrame(() => {
      const field = document.getElementById(`step-${i}`);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center" });
    });
  }
  function remove(i: number) {
    if (steps.some((n) => n.needs.includes(i) || n.parent === i || n.anchor === i)) {
      alert("Remove references to this item first.");
      return;
    }
    const remap = (j: number) => (j > i ? j - 1 : j);
    if (expanded !== null) setExpanded(expanded === i ? null : remap(expanded));
    setSteps(
      steps
        .filter((_, j) => j !== i)
        .map((n) => ({
          ...n,
          after: n.after == null ? n.after : remap(n.after),
          parent: n.parent === null ? null : remap(n.parent),
          needs: n.needs.map(remap),
          anchor: typeof n.anchor === "number" ? remap(n.anchor) : n.anchor,
        })),
    );
  }
  return (
    <Modal
      className={showGraph ? "editor graphEditor" : "editor"}
      aria-label="Blueprint editor"
      ref={modal}
      dirty={initial.current !== JSON.stringify({ steps, fields })}
      onDismiss={cancel}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const missing = steps.findIndex((_, i) => !ready(steps, i));
          if (missing >= 0) {
            const n = steps[missing];
            setInvalid(
              !n.title.trim() || /^untitled/i.test(n.title)
                ? "Give each workflow item a name."
                : n.subtasks?.some((s) => !s.title.trim())
                  ? "Name or remove the empty subtask."
                  : n.mode === "approval" && !n.approver
                    ? `Choose an approver for ${n.title}.`
                    : n.anchor === "fixed" && !n.fixed
                      ? `Set the deadline for ${n.title}.`
                      : n.mode === "automatic" &&
                          !n.needs.length &&
                          !steps.some((c) => c.parent === missing && c.required)
                        ? "Add a required child or prerequisite to " +
                          n.title +
                          ", or choose manual completion."
                        : `Check the timing for ${n.title}.`,
            );
            reveal(missing);
            return;
          }
          setInvalid("");
          save({
            base: duplicate ? null : (plan?.id ?? null),
            lock: duplicate ? undefined : plan?.lock,
            name: new FormData(e.currentTarget).get("name"),
            steps: steps.map((n) => ({
              ...n,
              required: true,
              ...(n.kind === "task" ? {} : { role: null, members: [], extraRoles: [] }),
            })),
            fields: fields.map((f) => ({
              ...f,
              options: f.options.map((x) => x.trim()).filter(Boolean),
            })),
          });
        }}
      >
        <h2>{duplicate ? "Duplicate blueprint" : plan ? "Edit blueprint" : "New blueprint"}</h2>
        <label>
          Blueprint name
          <input
            name="name"
            required
            maxLength={100}
            defaultValue={duplicate ? `Copy of ${plan?.name}`.slice(0, 100) : plan?.name}
          />
        </label>
        <div className="editorSection">
          <h3>Fields</h3>{" "}
          <button
            className="outline"
            type="button"
            onClick={() => {
              const key = `f${crypto.randomUUID()}`;
              setExpanded(key);
              setFields([
                ...fields,
                {
                  key,
                  label: "",
                  type: "text",
                  options: [],
                  required: false,
                },
              ]);
            }}
          >
            + Add field
          </button>
        </div>
        <datalist id="blueprint-zones">
          {Intl.supportedValuesOf("timeZone").map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        <div className="fieldList">
          {fields.map((f) => {
            const base = standard(f.key);
            const locked = fixedField(f.key);
            const patch = (x: Partial<Field>) =>
              setFields(fields.map((a) => (a === f ? { ...f, ...x } : a)));
            return (
              <details
                key={f.key}
                className="fieldRow"
                open={detail === f.key}
                onToggle={(event) => {
                  if (event.currentTarget.open) setExpanded(f.key);
                  else if (detail === f.key) setExpanded(null);
                }}
                onInvalidCapture={(event) => {
                  if (
                    event.currentTarget
                      .closest("form")
                      ?.querySelector("input:invalid, select:invalid, textarea:invalid") ===
                    event.target
                  )
                    setExpanded(f.key);
                }}
              >
                <summary className={locked ? "fixedField" : undefined}>
                  {locked && <LockKeyhole aria-label="Fixed definition" />}
                  <strong>{f.label || "New field"}</strong>
                  <small>
                    {f.type} · {f.required ? "Required" : "Optional"}
                  </small>
                </summary>
                <div className="fieldSettings">
                  {!locked && (
                    <div className="pair">
                      <label>
                        Field label
                        <input
                          required
                          maxLength={100}
                          value={f.label}
                          onChange={(e) => patch({ label: e.target.value })}
                        />
                      </label>
                      <label>
                        Type
                        <select
                          disabled={!!base}
                          value={f.type}
                          onChange={(e) => patch({ type: e.target.value, preset: "" })}
                        >
                          {(base ? [base.type] : types).map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                  {f.type.includes("select") && (
                    <label>
                      Options, separated by commas
                      <input
                        value={f.options.join(",")}
                        onChange={(e) => patch({ options: e.target.value.split(",") })}
                      />
                    </label>
                  )}
                  {f.key === "cover" ? (
                    <PhotoInput
                      title="Default cover"
                      value={f.preset ?? ""}
                      change={(preset) => patch({ preset })}
                    />
                  ) : (
                    <label htmlFor={`preset-${f.key}`}>
                      Default value
                      {f.type === "long text" ? (
                        <textarea
                          id={`preset-${f.key}`}
                          maxLength={f.key === "venue" ? 100 : 4000}
                          value={f.preset ?? ""}
                          onChange={(e) => patch({ preset: e.target.value })}
                        />
                      ) : f.type === "select" || f.type === "checkbox" ? (
                        <select
                          id={`preset-${f.key}`}
                          value={f.preset ?? ""}
                          onChange={(e) => patch({ preset: e.target.value })}
                        >
                          <option value="">None</option>
                          {(f.type === "checkbox"
                            ? ["true", "false"]
                            : f.options.map((o) => o.trim()).filter(Boolean)
                          ).map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : f.type === "multiselect" ? (
                        <select
                          id={`preset-${f.key}`}
                          multiple
                          value={f.preset?.split(",") ?? []}
                          onChange={(e) =>
                            patch({
                              preset: Array.from(e.target.selectedOptions, (x) => x.value).join(
                                ",",
                              ),
                            })
                          }
                        >
                          {f.options
                            .map((o) => o.trim())
                            .filter(Boolean)
                            .map((o) => (
                              <option key={o}>{o}</option>
                            ))}
                        </select>
                      ) : (
                        <input
                          id={`preset-${f.key}`}
                          type={f.type === "currency" ? "number" : f.type}
                          step={
                            f.type === "currency" ? "0.01" : f.type === "number" ? "any" : undefined
                          }
                          list={f.key === "zone" ? "blueprint-zones" : undefined}
                          maxLength={base ? 100 : 4000}
                          value={f.preset ?? ""}
                          onChange={(e) => patch({ preset: e.target.value })}
                        />
                      )}
                    </label>
                  )}
                  {!locked && (
                    <label className="choice">
                      <input
                        disabled={f.key === "cover"}
                        type="checkbox"
                        checked={f.required}
                        onChange={() => patch({ required: !f.required })}
                      />
                      Required
                    </label>
                  )}
                  {!locked && (
                    <button
                      className="danger"
                      type="button"
                      onClick={() => {
                        setExpanded(null);
                        setFields(fields.filter((a) => a !== f));
                        setSteps(
                          steps.map((n) =>
                            n.completionFields?.includes(f.key)
                              ? {
                                  ...n,
                                  completionFields: n.completionFields.filter(
                                    (key) => key !== f.key,
                                  ),
                                }
                              : n,
                          ),
                        );
                      }}
                    >
                      Remove field
                    </button>
                  )}
                </div>
              </details>
            );
          })}
        </div>
        {standardFields
          .filter((base) => !fields.some((f) => f.key === base.key))
          .map((base) => (
            <button
              key={base.key}
              type="button"
              className="restoreField"
              onClick={() => {
                setFields([...fields, base]);
                setExpanded(base.key);
              }}
            >
              + Restore {base.label}
            </button>
          ))}
        <div className="editorSection">
          <h3>Workflow</h3>{" "}
          <button
            type="button"
            className="outline"
            aria-expanded={showGraph}
            onClick={() => setGraph(!showGraph)}
          >
            {showGraph ? "Hide lifecycle" : "Show lifecycle"}
          </button>
        </div>
        <Expandable
          className="lifecycleReveal"
          open={showGraph}
          render={() => (
            <GraphPanel
              template
              graph={blueprintGraph(plan, steps, owner)}
              pick={(id) => reveal(Number(id))}
              edit={async (from, to, remove) => {
                if (!remove && !ready(steps, Number(from)))
                  throw Error("Complete the prerequisite first.");
                const next = steps.map((n, i) =>
                  String(i) !== to
                    ? n
                    : {
                        ...n,
                        needs: remove
                          ? n.needs.filter((j) => j !== Number(from))
                          : [...n.needs, Number(from)],
                      },
                );
                setSteps(validate(next));
              }}
            />
          )}
        />

        <WorkflowList
          fields={fields}
          steps={steps}
          setSteps={setSteps}
          roles={roles}
          members={members}
          owner={owner}
          remove={remove}
          expanded={expanded}
          setExpanded={setExpanded}
          reveal={reveal}
        />
        {invalid && <p role="alert">{invalid}</p>}
        {error && <p role="alert">{error.message}</p>}
        <footer>
          <button type="button" onClick={dismiss}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={busy}>
            Save draft
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function Fields({
  fields,
  initial,
}: {
  fields: Field[];
  initial?: Record<string, unknown>;
}) {
  const defaults: Record<string, unknown> =
    initial ??
    Object.fromEntries(
      fields.map((f) => [
        f.key,
        f.type === "checkbox"
          ? f.preset === "true"
          : f.type === "multiselect"
            ? f.preset?.split(",")
            : f.preset,
      ]),
    );
  return (
    <>
      {fields.map((f) => (
        <label key={f.key} htmlFor={f.key}>
          {f.label}
          {f.required ? " *" : ""}
          {f.type === "long text" ? (
            <textarea
              maxLength={f.key === "description" ? 4000 : f.key === "venue" ? 100 : undefined}
              defaultValue={String(defaults[f.key] ?? "")}
              id={f.key}
              name={f.key}
              required={f.required}
            />
          ) : f.type.includes("select") ? (
            <select
              defaultValue={defaults[f.key] as string | string[] | undefined}
              id={f.key}
              name={f.key}
              multiple={f.type === "multiselect"}
              required={f.required}
            >
              {f.type === "select" && <option value="">Choose…</option>}
              {f.options.map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              id={f.key}
              name={f.key}
              maxLength={standard(f.key) ? 100 : undefined}
              defaultChecked={f.type === "checkbox" ? Boolean(defaults[f.key]) : undefined}
              defaultValue={f.type === "checkbox" ? undefined : String(defaults[f.key] ?? "")}
              type={f.type === "currency" ? "number" : f.type}
              required={f.required}
              step={f.type === "currency" ? "0.01" : "any"}
            />
          )}
        </label>
      ))}
    </>
  );
}
export function values(fields: Field[], data: FormData) {
  const result: Record<string, unknown> = {};
  for (const f of customFields(fields)) {
    const raw = data.get(f.key);
    if (f.type === "checkbox") result[f.key] = data.has(f.key);
    else if (f.type === "multiselect") result[f.key] = data.getAll(f.key);
    else if (raw) result[f.key] = ["currency", "number"].includes(f.type) ? Number(raw) : raw;
  }
  return result;
}
