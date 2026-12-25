import type { Entry } from "./assignments";
import { visibleNeeds } from "./editor";
import { inherit, type NodeSpec, type Work } from "./plan";

export type Item = NodeSpec & Partial<Work> & { id: string; owner: string };
export type Vertex = {
  id: string;
  title: string;
  kind: string;
  owner: string;
  assignees: Entry[];
  flags: string[];
  due: string | null;
  gate: string;
  rule: string;
  editable: boolean;
};
export type Relation = "contains" | "requires" | "deadline" | "completion" | "stage";
export type Arc = { source: string; target: string; kind: Relation };
export type Graph = {
  schemaVersion: 1;
  id: string;
  revision: number;
  nodes: Vertex[];
  edges: Arc[];
};

export function project(
  id: string,
  revision: number,
  items: Item[],
  state = "template",
  start?: string,
  end?: string | null,
): Graph {
  const edges: Arc[] = [];
  const link = (source: string, target: string, kind: Relation) =>
    edges.push({ source, target, kind });
  const conception = `${id}:conception`,
    delivery = `${id}:delivery`,
    closure = `${id}:closure`;
  const reduced = visibleNeeds(items);
  const nodes: Vertex[] = items.map((n, i) => {
    const flags: string[] = [];
    if (n.done) flags.push("Complete");
    else {
      if (n.review) flags.push("Review");
      if (n.pending) flags.push("Approval");
      if (n.blocked) flags.push("Blocked");
      if (n.overdue) flags.push("Overdue");
      if ((n.unstaffed && !n.role && !n.extraRoles?.length) || n.missingApprover)
        flags.push("Unassigned");
      if (!flags.length)
        flags.push(
          state === "template" || state === "draft"
            ? "Planned"
            : state === "cancelled"
              ? "Cancelled"
              : state === "closed"
                ? "Closed"
                : "Ready",
        );
    }
    const parent = n.parent === null ? null : items[n.parent];
    if (parent) {
      link(parent.id, n.id, "contains");
      if (n.required) link(n.id, parent.id, "completion");
    }
    for (const j of reduced[i]) if (items[j]) link(items[j].id, n.id, "requires");
    const base = typeof n.anchor === "number" ? items[n.anchor] : null;
    if (!n.override && n.anchor !== "fixed") link(base?.id ?? delivery, n.id, "deadline");
    if (n.required) link(n.id, n.gate === "closure" ? closure : delivery, "completion");
    const rule = n.override
      ? "Overridden deadline"
      : n.anchor === "fixed"
        ? "Fixed deadline"
        : `${n.offset > 0 ? "+" : ""}${n.offset} ${n.unit} from ${base?.title ?? `event ${n.anchor}`}`;
    return {
      id: n.id,
      title: n.title || "Untitled",
      kind: n.kind,
      owner: n.owner,
      assignees: n.assignees ?? [],
      flags,
      due: n.due ?? n.fixed ?? null,
      gate: n.gate,
      rule,
      editable: state === "template" || (!n.completedAt && ["active", "delivered"].includes(state)),
    };
  });
  for (const [key, title, done] of [
    [conception, "Start", true],
    [delivery, "Event Complete", ["delivered", "closed"].includes(state)],
    [closure, "End", state === "closed"],
  ] as const) {
    nodes.push({
      id: key,
      title,
      kind: "anchor",
      owner: "Event",
      assignees: [],
      gate: key === closure ? "closure" : "delivery",
      flags: [
        state === "template"
          ? "Stage"
          : done
            ? "Complete"
            : state === "cancelled"
              ? "Cancelled"
              : "Planned",
      ],
      due: key === delivery ? (start ?? null) : null,
      rule: key === delivery && end ? `Event ends ${end}` : "",
      editable: false,
    });
  }
  edges.push(...stageLinks(nodes, edges));
  return { schemaVersion: 1, id, revision, nodes, edges };
}
export function isExecution(e: Arc) {
  return e.kind === "requires" || e.kind === "completion";
}
export function trace(graph: Graph, id: string) {
  const out = new Map<string, string[]>();
  const predecessors = new Set<string>();
  // Trace inherited requirements without drawing a copy of each ancestor arrow.
  const index = new Map(graph.nodes.map((n, i) => [n.id, i]));
  const inputs = graph.nodes.map(
    (): Pick<NodeSpec, "parent" | "needs"> => ({ parent: null, needs: [] }),
  );
  const edges = graph.nodes.map(() => [] as number[]);
  for (const edge of graph.edges) {
    const source = index.get(edge.source),
      target = index.get(edge.target);
    if (source === undefined || target === undefined) continue;
    if (edge.kind === "contains") inputs[target].parent = source;
    if (edge.kind === "requires") inputs[target].needs.push(source);
    if (isExecution(edge)) edges[target].push(source);
  }
  for (const [i, needs] of inherit(inputs, edges).entries()) {
    const target = graph.nodes[i].id;
    for (const j of needs) {
      const source = graph.nodes[j].id;
      if (target === id) predecessors.add(source);
      const list = out.get(source) ?? [];
      list.push(target);
      out.set(source, list);
    }
  }
  const successors = new Set(out.get(id));
  const impact = new Set(successors);
  for (const key of impact) for (const next of out.get(key) ?? []) impact.add(next);
  impact.delete(id);
  return { predecessors: [...predecessors], successors: [...successors], impact: [...impact] };
}

// Connect phase boundaries to the entries and exits of parallel work. These
// are visual links only and do not participate in execution or completion.
export function stageLinks(nodes: Vertex[], edges: Arc[], parent = new Map<string, string>()) {
  const links: { source: string; target: string; kind: "stage" }[] = [];
  const connect = (source: string, target: string) => links.push({ source, target, kind: "stage" });
  const stage = (name: string) =>
    nodes.find((n) => n.kind === "anchor" && n.id.endsWith(`:${name}`))?.id;
  function root(id: string): string {
    const up = parent.get(id);
    return up ? root(up) : id;
  }
  for (const [gate, from, to] of [
    ["delivery", "conception", "delivery"],
    ["closure", "delivery", "closure"],
  ]) {
    const before = stage(from),
      after = stage(to);
    const work = nodes.filter((n) => n.kind !== "anchor" && n.gate === gate && !parent.has(n.id));
    if (!work.length) {
      if (before && after) connect(before, after);
      continue;
    }
    const ids = new Set(work.map((n) => n.id));
    const incoming = new Set<string>(),
      outgoing = new Set<string>();
    for (const e of edges) {
      if (e.kind !== "requires") continue;
      const a = root(e.source),
        b = root(e.target);
      if (a === b || !ids.has(a) || !ids.has(b)) continue;
      incoming.add(b);
      outgoing.add(a);
    }
    for (const { id } of work) {
      if (before && (!incoming.has(id) || incoming.size === ids.size)) connect(before, id);
      if (after && (!outgoing.has(id) || outgoing.size === ids.size)) connect(id, after);
    }
  }
  return links;
}
