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
export const nodeWidth = (n: Vertex | undefined, vertical: boolean) =>
  !vertical && n?.kind === "anchor" ? (n.id.endsWith(":delivery") ? 178 : 140) : W;
export type Point = { x: number; y: number };
export type Layout = {
  positions: Map<string, Point>;
  frames?: Map<string, { width: number; height: number }>;
  vertical: boolean;
  bands: { owner: string; y: number; width: number; height: number }[];
};

export function visible(
  graph: Graph,
  expanded: Set<string>,
  all: boolean,
  stage: boolean,
  filter: string,
  search: string,
  relation: string,
  grouped = false,
) {
  const parent = new Map(
    graph.edges.filter((e) => e.kind === "contains").map((e) => [e.target, e.source]),
  );
  const visible = new Map<string, string>();
  const totals = new Map<string, number>();
  const matching = !!filter || !!search;
  for (const n of graph.nodes) {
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
    if (!all && !matching) {
      let p = parent.get(rep);
      const visited = new Set<string>();
      while (p && !visited.has(p)) {
        visited.add(p);
        if (!expanded.has(p)) rep = p;
        p = parent.get(p);
      }
    }
    visible.set(n.id, rep);
    if (rep !== n.id) totals.set(rep, (totals.get(rep) ?? 0) + 1);
  }
  const nodes = graph.nodes.filter((n) => visible.get(n.id) === n.id);
  const unique = new Map<string, Arc & { kind: Exclude<Arc["kind"], "completion"> }>();

  for (const e of graph.edges) {
    if (e.kind === "completion" || e.kind === "stage") continue;
    if (relation === "workflow" ? ["contains", "deadline"].includes(e.kind) : e.kind !== relation)
      continue;
    const source = visible.get(e.source),
      target = visible.get(e.target);
    if (!source || !target || source === target) continue;
    const key = `${source}-${target}`;

    if (!unique.has(key) || e.kind === "requires")
      unique.set(key, { source, target, kind: e.kind });
  }
  const edges = [...unique.values()];
  if (relation === "workflow")
    edges.push(...stageLinks(nodes, edges, grouped ? parent : undefined));
  // List mode follows the same boundaries as the graph, even for reordered items.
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
  lanes: boolean,
  vertical: boolean,
  hierarchy?: Arc[],
): Promise<Layout> {
  if (hierarchy) return arrangeGroups(nodes, edges, vertical, hierarchy);
  const result = await engine.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": vertical ? "DOWN" : "RIGHT",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
      "elk.spacing.nodeNode": "32",
      "elk.layered.spacing.nodeNodeBetweenLayers": "46",
      "elk.separateConnectedComponents": "true",
    },
    children: nodes.map((n) => ({ id: n.id, width: nodeWidth(n, vertical), height: H })),
    edges: edges.map((e, i) => ({ id: `edge${i}`, sources: [e.source], targets: [e.target] })),
  });
  const positions = new Map<string, Point>();
  for (const n of result.children ?? []) positions.set(n.id, { x: n.x ?? 0, y: n.y ?? 0 });
  const bands: Layout["bands"] = [];
  if (lanes) {
    const groups = new Map<string, Vertex[]>();
    for (const n of nodes) {
      const group = groups.get(n.owner) ?? [];
      group.push(n);
      groups.set(n.owner, group);
    }
    let top = 0;
    const width = Math.max(...Array.from(positions.values(), (p) => p.x)) + W + 64;
    for (const [owner, group] of groups) {
      const ends: number[] = [];
      for (const n of group.sort(
        (a, b) => (positions.get(a.id)?.x ?? 0) - (positions.get(b.id)?.x ?? 0),
      )) {
        const x = (positions.get(n.id)?.x ?? 0) + 24;
        let row = ends.findIndex((end) => end < x);
        if (row === -1) row = ends.length;
        ends[row] = x + W + 16;
        positions.set(n.id, { x, y: top + 42 + row * (H + 24) });
      }
      const height = 42 + ends.length * (H + 24);
      bands.push({ owner, y: top, width, height });
      top += height + 8;
    }
  }
  return { positions, bands, vertical };
}

// Project cross-boundary links onto sibling boxes for layout only. The canvas
// still draws every visible dependency between its original endpoints.
async function arrangeGroups(
  nodes: Vertex[],
  edges: Arc[],
  vertical: boolean,
  hierarchy: Arc[],
): Promise<Layout> {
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
    const ids = new Set(members.map((n) => n.id));
    function representative(key: string): string | undefined {
      if (ids.has(key)) return key;
      const up = parent.get(key);
      return up ? representative(up) : undefined;
    }
    const links = new Map<string, { id: string; sources: string[]; targets: string[] }>();
    for (const e of constraints) {
      const a = representative(e.source),
        b = representative(e.target);
      if (!a || !b || a === b) continue;
      links.set(`${a}-${b}`, { id: `link${serial++}`, sources: [a], targets: [b] });
    }
    return {
      id,
      layoutOptions: {
        "elk.algorithm": "layered",
        "elk.direction": vertical ? "DOWN" : "RIGHT",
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
        return { id: n.id, width: nodeWidth(n, vertical), height: H };
      }),
      edges: [...links.values()],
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
  return { positions, vertical, bands: [], frames };
}
