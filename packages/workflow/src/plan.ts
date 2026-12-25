import type { Entry } from "./assignments";
import { Temporal } from "@js-temporal/polyfill";
export const types = [
  "text",
  "long text",
  "number",
  "currency",
  "date",
  "datetime-local",
  "checkbox",
  "select",
  "multiselect",
  "url",
];
export type Field = {
  preset?: string;
  key: string;
  label: string;
  type: string;
  required: boolean;
  options: string[];
};
export type Subtask = { title: string; done: boolean };
export type Step = {
  completionFields?: string[];
  subtasks?: Subtask[];
  description?: string;
  extraRoles?: string[];
  members?: string[];
  title: string;
  role: string | null;
  offset: number;
  after?: number | null;
  kind?: "milestone" | "checkpoint" | "task";
  parent?: number | null;
  needs?: number[];
  mode?: "manual" | "automatic" | "approval";
  approver?: string | null;
  required?: boolean;
  priority?: string;
  duration?: number;
  gate?: "delivery" | "closure";
  anchor?: "start" | "end" | "fixed" | number;
  unit?: "hours" | "days";
  fixed?: string;
};
export type Blueprint = {
  id: string;
  blueprint: string;
  revision: number;
  lock: number;
  name: string;
  status: "draft" | "published" | "archived";
  steps: Step[];
  fields: Field[];
};
export function normalize(s: Step, i: number) {
  const kind = s.kind ?? (i ? "task" : "milestone");
  return {
    ...s,
    kind,
    parent: s.parent === undefined ? (i ? 0 : null) : s.parent,
    needs: s.needs ?? (s.after == null ? [] : [s.after]),
    mode: s.mode ?? (kind === "task" ? "manual" : "automatic"),
    priority: s.priority ?? "Normal",
    gate: s.gate ?? "delivery",
    required: s.required ?? true,
    anchor: s.anchor ?? "start",
    unit: s.unit ?? "days",
  };
}
export type NodeSpec = ReturnType<typeof normalize>;
// Only task assignments are authoritative. Follow containment, never prerequisite links.
export function deriveAssignments(nodes: NodeSpec[]): NodeSpec[] {
  const groups = nodes.map(() => ({ roles: new Set<string>(), members: new Set<string>() }));
  for (const task of nodes) {
    if (task.kind !== "task") continue;
    const seen = new Set<number>();
    for (let i = task.parent; i !== null && nodes[i] && !seen.has(i); i = nodes[i].parent) {
      seen.add(i);
      const group = groups[i];
      if (task.role) group.roles.add(task.role);
      for (const role of task.extraRoles ?? []) group.roles.add(role);
      for (const member of task.members ?? []) group.members.add(member);
    }
  }
  return nodes.map((node, i) => {
    if (node.kind === "task") return node;
    const [role = null, ...extraRoles] = groups[i].roles;
    return { ...node, role, extraRoles, members: [...groups[i].members] };
  });
}

export function order(edges: number[][]) {
  const sorted: number[] = [];
  const seen = new Set<number>();
  function visit(i: number) {
    if (sorted.includes(i)) return;
    if (!edges[i] || seen.has(i)) throw Error("Circular or missing dependency");
    seen.add(i);
    for (const j of edges[i]) visit(j);
    sorted.push(i);
  }
  for (const i of edges.keys()) visit(i);
  return sorted;
}
export function directEdges(nodes: NodeSpec[]) {
  return nodes.map((s, i) => [
    ...s.needs,
    ...nodes.flatMap((child, j) => (child.parent === i && child.required ? [j] : [])),
  ]);
}
export function execution(nodes: NodeSpec[]) {
  return inherit(nodes, directEdges(nodes));
}
export function inherit(nodes: Pick<NodeSpec, "parent" | "needs">[], edges: number[][]) {
  const ancestors = nodes.map((node) => {
    const path = new Set<number>();
    for (let p = node.parent; p != null && nodes[p]; p = nodes[p].parent) {
      if (path.has(p)) throw Error("Circular containment");
      path.add(p);
    }
    return path;
  });
  return edges.map((direct, i) => {
    const prerequisites = new Set(direct);
    for (const parent of ancestors[i]) {
      // A container's own descendants are completion requirements, never entry
      // conditions. Older blueprints also list some of them explicitly in needs.
      for (const j of nodes[parent].needs)
        if (!ancestors[j]?.has(parent)) prerequisites.add(j);
    }
    return [...prerequisites];
  });
}
export function validate(steps: Step[]) {
  const nodes = steps.map(normalize);
  if (!nodes.some((n) => n.kind === "task")) throw Error("Add a task");
  const edges = execution(nodes);
  for (const [i, n] of nodes.entries()) {
    if (n.subtasks?.length && n.kind !== "task") throw Error("Only tasks can have subtasks");
    if (n.completionFields?.length && (n.kind !== "task" || n.mode === "automatic"))
      throw Error("Only manual or approval tasks can collect event fields");
    const parent = n.parent === null ? null : nodes[n.parent]?.kind;
    if (
      n.kind === "checkpoint"
        ? parent !== "milestone"
        : n.kind === "milestone"
          ? parent !== null
          : parent !== null && parent !== "milestone" && parent !== "checkpoint"
    )
      throw Error(`Invalid parent for ${n.title}`);
    if (new Set(n.needs).size !== n.needs.length) throw Error("Duplicate dependency");
    if (n.mode === "approval" && !n.approver) throw Error("Choose an approver role");
    if (n.mode === "automatic" && !edges[i].length)
      throw Error("Automatic completion requires children or prerequisites");
    if (n.anchor === "fixed") Temporal.Instant.from(n.fixed ?? "");
    if (n.required && n.gate === "delivery" && edges[i].some((j) => nodes[j]?.gate === "closure"))
      throw Error(
        `Before-event work cannot depend on after-event work. Check the prerequisites for ${n.title}.`,
      );
  }
  order(edges);
  order(nodes.map((n) => (typeof n.anchor === "number" ? [n.anchor] : [])));
  return deriveAssignments(nodes);
}
export const deadline = (day: string, offset: number) =>
  Temporal.PlainDate.from(day).add({ days: offset }).toString();
export function local(value: string, zone: string) {
  return Temporal.PlainDateTime.from(value)
    .toZonedDateTime(zone, { disambiguation: "reject" })
    .toInstant()
    .toString();
}
export function schedule(
  nodes: NodeSpec[],
  start: string,
  end: string | null,
  zone: string,
  preserved: Record<number, string> = {},
) {
  const dates: string[] = [];
  for (const i of order(nodes.map((n) => (typeof n.anchor === "number" ? [n.anchor] : [])))) {
    const s = nodes[i];
    if (preserved[i]) {
      dates[i] = preserved[i];
      continue;
    }
    if (s.anchor === "fixed") {
      dates[i] = Temporal.Instant.from(s.fixed ?? "").toString();
      continue;
    }
    const anchor =
      typeof s.anchor === "number" ? dates[s.anchor] : s.anchor === "end" ? end : start;
    if (!anchor) throw Error("An event end is required");
    const time = Temporal.Instant.from(anchor).toZonedDateTimeISO(zone);
    dates[i] =
      s.unit === "hours"
        ? time.add({ hours: s.offset }).toInstant().toString()
        : local(time.toPlainDateTime().add({ days: s.offset }).toString(), zone);
  }
  return dates;
}
export const standardFields: Field[] = [
  ["name", "Event name", "text", true, ""],
  ["day", "Event date", "date", true, ""],
  ["time", "Start time", "time", true, "20:00"],
  ["end", "End", "datetime-local", false, ""],
  ["zone", "Time zone", "text", true, "Europe/London"],
  ["venue", "Venue", "text", false, ""],
  ["description", "Description", "long text", false, ""],
  ["cover", "Cover", "cover", false, ""],
].map(([key, label, type, required, preset]) => ({
  key: String(key),
  label: String(label),
  type: String(type),
  required: Boolean(required),
  preset: String(preset),
  options: [],
}));
export const standard = (key: string) => standardFields.find((f) => f.key === key);
export const fixedField = (key: string) =>
  ["name", "day", "time", "zone", "venue", "description"].includes(key);
export function eventFields(fields: Field[]) {
  const legacy = !fields.some((f) => f.key === "name");
  return [
    ...standardFields.flatMap((base) => {
      const existing = fields.find((f) => f.key === base.key);
      if (fixedField(base.key)) return [{ ...base, preset: existing?.preset ?? base.preset }];
      if (!existing) return legacy ? [{ ...base }] : [];
      return [
        base.key === "cover" && /^[0-5]$/.test(existing.preset ?? "")
          ? { ...existing, preset: "" }
          : existing,
      ];
    }),
    ...customFields(fields),
  ];
}
export const customFields = (fields: Field[]) => fields.filter((f) => !standard(f.key));
export function completionFields(fields: Field[], keys: string[] = []) {
  const selected = customFields(fields).filter((f) => keys.includes(f.key));
  if (selected.length !== keys.length) throw Error("Choose existing custom event fields");
  return selected.map((f) => ({ ...f, required: true }));
}
export function checkFields(fields: Field[], values?: Record<string, unknown>) {
  const keys = new Set(fields.map((f) => f.key));
  if (keys.size !== fields.length || Object.keys(values ?? {}).some((k) => !keys.has(k)))
    throw Error("Invalid custom field keys");
  if (fields.some((f) => standard(f.key)) && (!keys.has("name") || !keys.has("day")))
    throw Error("Include event name and date");
  for (const f of fields) {
    const base = standard(f.key);
    if (base) {
      if (
        !f.label.trim() ||
        (base.type !== f.type &&
          !(["venue", "description"].includes(f.key) && ["text", "long text"].includes(f.type))) ||
        (["name", "day"].includes(f.key) && !f.required)
      )
        throw Error("Check event field settings");
      continue;
    }
    if (
      !types.includes(f.type) ||
      !f.label.trim() ||
      !/^f[\w-]+$/.test(f.key) ||
      (f.type.includes("select") && !f.options.length)
    )
      throw Error("Check field labels and options");
    if (!values) continue;
    const v = values[f.key];
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) {
      if (f.required) throw Error(`${f.label} is required`);
      continue;
    }
    const invalid = () => {
      throw Error(`Check ${f.label}`);
    };
    switch (f.type) {
      case "number":
      case "currency":
        if (typeof v !== "number" || !Number.isFinite(v)) invalid();
        break;
      case "checkbox":
        if (typeof v !== "boolean" || (f.required && !v)) invalid();
        break;
      case "multiselect":
        if (!Array.isArray(v) || v.some((x) => !f.options.includes(x))) invalid();
        break;
      default:
        if (typeof v !== "string" || !v.trim()) throw Error(`Check ${f.label}`);
        if (f.type === "select" && !f.options.includes(v)) invalid();
        if (f.type === "date") Temporal.PlainDate.from(v);
        if (f.type === "datetime-local") Temporal.PlainDateTime.from(v);
        if (f.type === "url" && !["http:", "https:"].includes(new URL(v).protocol)) invalid();
    }
  }
}

export type Work = NodeSpec & {
  assignees?: Entry[];
  proposedFields?: Record<string, unknown>;
  legacyOwner?: string;
  direct: string | null;
  directlyAssigned?: boolean;
  claimant: string | null;
  claimedByMe: boolean;
  blockerIds: string[];
  overdue: boolean;
  group: string;
  unstaffed: boolean;
  missingApprover?: string | null;
  id: string;
  due: string;
  override: string | null;
  owner: string;
  people: string;
  mine: boolean;
  canApprove: boolean;
  completedAt: string | null;
  completedBy: string | null;
  review: boolean;
  pending: boolean;
  blocked: boolean;
  blockers: string[];
  done: boolean;
};
export type Life = {
  state: string;
  coverImage?: string | null;
  revision: number;
  start: string;
  end: string | null;
  zone: string;
  description: string;
  owner: string;
  custom: Record<string, unknown>;
  fields: Field[];
  nodes: Work[];
  blueprint: string;
  delivery: boolean;
  closure: boolean;
  health: { overdue: number; blocked: number; unstaffed: string[]; ordered: string[] };
  pings: { id: string; item: string; name: string; note: string | null }[];
  history: {
    id: string;
    item: string | null;
    note: string | null;
    link: string | null;
    recipient: string | null;
    name: string;
    action: string;
    created: string;
    title: string | null;
  }[];
};
export function evaluate(nodes: Work[], now = Date.now()) {
  const edges = execution(nodes);
  for (const i of order(edges)) {
    const n = nodes[i];
    const waiting = [...new Set(edges[i])].filter((j) => !nodes[j].done);
    n.blockerIds = waiting.map((j) => nodes[j].id);
    n.blockers = waiting.map((j) => nodes[j].title);
    n.blocked = n.blockers.length > 0;
    n.done = !!n.completedAt && !n.review && !n.blocked;
  }

  for (const n of nodes) {
    const remaining = Date.parse(n.due) - now;
    n.overdue = !n.done && remaining < 0;
    n.group = n.done
      ? "Complete"
      : n.blocked
        ? "Blocked"
        : n.pending
          ? "Awaiting approval"
          : n.overdue
            ? "Overdue"
            : remaining <= 72 * 3600000
              ? "Due soon"
              : "Actionable";
  }
  const tasks = nodes.filter((n) => n.kind === "task");
  const priority = ["Low", "Normal", "High", "Urgent"];
  const health = {
    overdue: tasks.filter((n) => n.overdue).length,
    blocked: tasks.filter((n) => n.blocked).length,
    unstaffed: [
      ...new Set(
        nodes
          .filter((n) => !n.done)
          .flatMap((n) => [
            ...(n.unstaffed && n.mode !== "automatic"
              ? [n.owner === "Unassigned" ? n.title : n.owner]
              : []),
            ...(n.mode === "approval" && n.missingApprover ? [n.missingApprover] : []),
          ]),
      ),
    ],
    ordered: tasks
      .sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          Date.parse(a.due) - Date.parse(b.due) ||
          priority.indexOf(b.priority) - priority.indexOf(a.priority),
      )
      .map((n) => n.id),
  };
  return {
    health,
    delivery: nodes.every((n) => !n.required || n.gate === "closure" || n.done),
    closure: nodes.every((n) => !n.required || n.done),
  };
}
export function move(
  nodes: Work[],
  start: string,
  end: string | null,
  zone: string,
  overrides: Record<string, string | null> = {},
) {
  const pinned: Record<number, string> = {};
  nodes.forEach((n, i) => {
    const value = Object.hasOwn(overrides, n.id) ? overrides[n.id] : n.override;
    if (n.completedAt) pinned[i] = n.due;
    else if (value) pinned[i] = Temporal.Instant.from(value).toString();
  });
  return schedule(nodes, start, end, zone, pinned);
}
