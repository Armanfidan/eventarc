import Elk, { type ElkNode } from "elkjs/lib/elk-api";
import workerUrl from "elkjs/lib/elk-worker.min.js?url";
import {
  type Arc,
  type Graph,
  type Vertex,
  stageLinks,
} from "../../../packages/workflow/src/graph";

const engine = new Elk({ workerUrl });
export const W = 212,
  H = 98;
export type Point = { x: number; y: number };
export type Layout = {
  positions: Map<string, Point>;
  copies?: Map<string, { id: string; position: Point; name: string }[]>;
  frames?: Map<string, { width: number; height: number }>;
  boundaries?: { title: string; y: number; width: number }[];
  bands: { owner: string; x: number; width: number; height: number }[];
};

export function visible(
  graph: Graph,
  all: boolean,
  stage: boolean,
  filter: string,
  search: string,
  relation: string,
  grouped = false,
  lanes = false,
) {
  const parent = new Map(
    graph.edges.filter((e) => e.kind === "contains").map((e) => [e.target, e.source]),
  );
  const visible = new Map<string, string>();
  const totals = new Map<string, number>();
  for (const n of graph.nodes) {
    if (lanes && n.kind === "anchor") continue;
    if (!stage && n.gate === "closure") continue;
    if (filter && !n.flags.includes(filter)) continue;
    if (search && !`${n.title} ${n.owner}`.toLowerCase().includes(search.toLowerCase())) continue;
    if (grouped) {
      let id = parent.get(n.id);
      while (id && !visible.has(id)) {
        visible.set(id, id);
        id = parent.get(id);
      }
    }
    let rep = n.id;
    if (!all) {
      let p = parent.get(rep);
      const visited = new Set<string>();
      while (p && !visited.has(p)) {
        visited.add(p);
        rep = p;
        p = parent.get(p);
      }
    }
    visible.set(n.id, rep);
    if (!all) visible.set(rep, rep);
    if (rep !== n.id) totals.set(rep, (totals.get(rep) ?? 0) + 1);
  }
  const nodes = graph.nodes.filter((n) => visible.get(n.id) === n.id);
  // Only replace cross-stage arrows when Event Complete is drawn between the phases.
  const showStages = relation === "workflow" && !lanes;
  const throughDelivery =
    showStages && nodes.some((n) => n.kind === "anchor" && n.id.endsWith(":delivery"));
  const gates = new Map(nodes.map((n) => [n.id, n.gate]));
  const unique = new Map<string, Arc & { kind: Exclude<Arc["kind"], "completion"> }>();

  for (const e of graph.edges) {
    if (e.kind === "completion" || e.kind === "stage") continue;
    if (relation === "workflow" ? ["contains", "deadline"].includes(e.kind) : e.kind !== relation)
      continue;
    const source = visible.get(e.source),
      target = visible.get(e.target);
    if (!source || !target || source === target) continue;
    if (
      throughDelivery &&
      e.kind === "requires" &&
      gates.get(source) === "delivery" &&
      gates.get(target) === "closure"
    )
      continue;
    const key = `${source}-${target}`;

    if (!unique.has(key) || e.kind === "requires")
      unique.set(key, { source, target, kind: e.kind });
  }
  const edges = [...unique.values()];
  if (showStages) edges.push(...stageLinks(nodes, edges, grouped ? parent : undefined));
  const rank = (n: Vertex) =>
    n.kind === "anchor"
      ? n.id.endsWith(":conception")
        ? 0
        : n.id.endsWith(":delivery")
          ? 2
          : 4
      : n.gate === "closure"
        ? 3
        : 1;
  nodes.sort((a, b) => rank(a) - rank(b));
  return { nodes, edges, totals };
}
export async function arrange(
  nodes: Vertex[],
  edges: Arc[],
  lanes: false | "full" | "pre",
  hierarchy?: Arc[],
): Promise<Layout> {
  if (lanes && hierarchy) return arrangeLanes(nodes, edges, lanes === "full", hierarchy);
  if (hierarchy) return arrangeGroups(nodes, edges, hierarchy);
  const result = await engine.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
      "elk.spacing.nodeNode": "32",
      "elk.layered.spacing.nodeNodeBetweenLayers": "46",
      "elk.separateConnectedComponents": "true",
    },
    children: nodes.map((n) => ({ id: n.id, width: W, height: H })),
    edges: edges.map((e, i) => ({ id: `edge${i}`, sources: [e.source], targets: [e.target] })),
  });
  const positions = new Map<string, Point>();
  for (const n of result.children ?? []) positions.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
  return { positions, bands: [] };
}

// Project links onto sibling boxes for layout only. Both views draw the
// original endpoints, even when a dependency crosses a container boundary.
function grouping(nodes: Vertex[], hierarchy: Arc[]) {
  const parent = new Map(
    hierarchy.filter((e) => e.kind === "contains").map((e) => [e.target, e.source]),
  );
  const groups = new Map<string, Vertex[]>();
  for (const n of nodes) {
    const key = parent.get(n.id) ?? "root";
    const children = groups.get(key) ?? [];
    children.push(n);
    groups.set(key, children);
  }
  function siblingLinks(members: Vertex[], edges: Arc[]) {
    const ids = new Set(members.map((n) => n.id));
    function representative(id: string): string | undefined {
      if (ids.has(id)) return id;
      const up = parent.get(id);
      return up ? representative(up) : undefined;
    }
    const links = new Map<string, { source: string; target: string }>();
    for (const edge of edges) {
      if (edge.kind === "contains") continue;
      const source = representative(edge.source),
        target = representative(edge.target);
      if (source && target && source !== target)
        links.set(`${source}-${target}`, { source, target });
    }
    return [...links.values()];
  }
  return { groups, siblingLinks };
}

function arrangeLanes(nodes: Vertex[], edges: Arc[], full: boolean, hierarchy: Arc[]): Layout {
  const { groups, siblingLinks } = grouping(nodes, hierarchy);
  const positions = new Map<string, Point>();
  const frames: NonNullable<Layout["frames"]> = new Map();
  const copies: NonNullable<Layout["copies"]> = new Map();
  const owners: string[] = [];
  const columns = new Map<string, number>();
  const lanes = new Map<string, number[]>();
  for (const node of nodes) {
    if (groups.has(node.id)) continue;
    const assignees = node.assignees?.length
      ? node.assignees
      : [{ id: "unassigned", name: node.owner }];
    const indexes = assignees.map(({ id, name }) => {
      let column = columns.get(id);
      if (column === undefined) {
        column = owners.length;
        columns.set(id, column);
        owners.push(name);
      }
      return column;
    });
    lanes.set(
      node.id,
      indexes.sort((a, b) => a - b),
    );
  }
  const stride = W + 96;
  const width = owners.length * stride - 8;
  // A group reserves every column between its outermost descendants.
  function span(n: Vertex): { left: number; right: number } {
    const children = groups.get(n.id);
    if (!children) {
      const indexes = lanes.get(n.id) ?? [0];
      return { left: indexes[0], right: indexes[indexes.length - 1] };
    }
    const spans = children.map(span);
    return {
      left: Math.min(...spans.map((s) => s.left)),
      right: Math.max(...spans.map((s) => s.right)),
    };
  }
  function place(members: Vertex[], top: number): number {
    const links = siblingLinks(members, edges);
    const pending = new Map(members.map((n) => [n.id, n]));
    const bottom = new Map<string, number>();
    const free = owners.map(() => top);
    while (pending.size) {
      // Independent tasks in separate groups can imply links in both
      // directions between the groups. Break only that layout tie.
      const remaining = [...pending.values()];
      const n =
        remaining.find(
          (node) => !links.some((e) => e.target === node.id && pending.has(e.source)),
        ) ?? remaining[0];
      pending.delete(n.id);
      const { left, right } = span(n);
      const y = Math.max(
        ...free.slice(left, right + 1),
        ...links.filter((e) => e.target === n.id).map((e) => bottom.get(e.source) ?? top),
      );
      const children = groups.get(n.id);
      const container = n.kind === "milestone" || n.kind === "checkpoint";
      const padding = container ? (n.kind === "milestone" ? 40 : 20) : 0;
      positions.set(n.id, { x: left * stride + 44 - padding, y });
      // Reserve the whole row span so no other task interrupts the shared-task link.
      const indexes = lanes.get(n.id);
      if (!container && indexes && indexes.length > 1) {
        copies.set(
          n.id,
          indexes.map((column, i) => ({
            id: i === 0 ? n.id : `${n.id}:lane:${column}`,
            position: { x: column * stride + 44, y },
            name: owners[column],
          })),
        );
      }
      const height = children ? place(children, y + 86) - y + 20 : H;
      if (container) frames.set(n.id, { width: (right - left) * stride + W + padding * 2, height });
      free.fill(y + height + 48, left, right + 1);
      bottom.set(n.id, y + height + 48);
    }
    return Math.max(...free) - 48;
  }
  let y = 56;
  const boundaries = [{ title: "Start", y, width }];
  for (const gate of full ? ["delivery", "closure"] : ["delivery"]) {
    const roots = (groups.get("root") ?? []).filter((n) => n.gate === gate);
    y = roots.length ? place(roots, y + 40) + 40 : y + 64;
    boundaries.push({ title: gate === "delivery" ? "Event Complete" : "End", y, width });
  }
  const bands = owners.map((owner, i) => ({
    owner,
    x: i * stride,
    width: stride - 8,
    height: y + 28,
  }));
  return { positions, frames, bands, boundaries, copies };
}

async function arrangeGroups(nodes: Vertex[], edges: Arc[], hierarchy: Arc[]): Promise<Layout> {
  const { groups, siblingLinks } = grouping(nodes, hierarchy);
  const constraints = edges.filter((e) => e.kind !== "contains");
  const roots = constraints.some((e) => e.kind === "stage") ? [] : (groups.get("root") ?? []);
  const anchor = (name: string) =>
    roots.find((n) => n.kind === "anchor" && n.id.endsWith(`:${name}`));
  for (const n of roots) {
    if (n.kind === "anchor") continue;
    const late = n.gate === "closure";
    const before = anchor(late ? "delivery" : "conception"),
      after = anchor(late ? "closure" : "delivery");
    if (before) constraints.push({ source: before.id, target: n.id, kind: "stage" });
    if (after) constraints.push({ source: n.id, target: after.id, kind: "stage" });
  }
  const frames: NonNullable<Layout["frames"]> = new Map();
  let serial = 0;
  function box(id: string): ElkNode {
    const members = groups.get(id) ?? [];
    const links = siblingLinks(members, constraints).map(({ source, target }) => ({
      id: `link${serial++}`,
      sources: [source],
      targets: [target],
    }));
    return {
      id,
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": "DOWN",
        "elk.padding":
          id === "root"
            ? "[top=12,left=12,right=12,bottom=12]"
            : "[top=86,left=24,right=24,bottom=24]",
        "elk.spacing.nodeNode": "30",
        "elk.layered.spacing.nodeNodeBetweenLayers": "54",
        "elk.separateConnectedComponents": "false",
      },
      children: members.map((n) => {
        if (groups.has(n.id)) return box(n.id);
        return { id: n.id, width: W, height: H };
      }),
      edges: links,
    };
  }
  const result = await engine.layout(box("root"));
  const positions = new Map<string, Point>();
  function place(container: ElkNode, x: number, y: number) {
    for (const n of container.children ?? []) {
      const pos = { x: x + (n.x ?? 0), y: y + (n.y ?? 0) };
      positions.set(n.id, pos);
      if (n.children?.length) {
        frames.set(n.id, { width: n.width ?? W, height: n.height ?? H });
        place(n, pos.x, pos.y);
      }
    }
  }
  place(result, 0, 0);
  return { positions, bands: [], frames };
}
