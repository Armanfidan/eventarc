import { execution, type NodeSpec } from "./plan";

export function ready(steps: NodeSpec[], i: number) {
  const n = steps[i];
  if (!n?.title.trim() || /^untitled(?: (?:task|milestone|checkpoint))?$/i.test(n.title.trim()))
    return false;
  if (n.mode === "approval" && !n.approver) return false;
  if (n.mode === "automatic" && !n.needs.length && !steps.some((c) => c.parent === i && c.required))
    return false;
  if (n.anchor === "fixed" && !Number.isFinite(Date.parse(n.fixed ?? ""))) return false;
  if (n.kind === "checkpoint" && (n.parent === null || steps[n.parent]?.kind !== "milestone"))
    return false;
  return (
    Number.isInteger(n.offset) &&
    Math.abs(n.offset) <= 3650 &&
    (n.duration === undefined ||
      (Number.isInteger(n.duration) && n.duration >= 0 && n.duration <= 525600))
  );
}

// A group moves as a unit, including tasks nested under checkpoints.
export function placeStep(steps: NodeSpec[], index: number, gate: NodeSpec["gate"]) {
  const branch = new Set([index]);
  for (const parent of branch)
    steps.forEach((step, i) => {
      if (step.parent === parent) branch.add(i);
    });
  return steps.map((step, i) => (branch.has(i) ? { ...step, gate } : step));
}

// Positions are the wire format for parent, prerequisite and deadline references.
export function moveStep(
  steps: NodeSpec[],
  from: number,
  to: number,
  expanded: number[],
  inside = false,
) {
  const source = steps[from],
    target = steps[to];
  if (!source || !target || from === to) return;
  let parent = source.parent;
  if (source.kind === "task" && inside && target.kind !== "task") parent = to;
  else if (source.kind === "task" && target.kind === "task") parent = target.parent;
  else if (source.parent !== target.parent) return;
  if (source.kind === "checkpoint" && target.kind !== "checkpoint") return;
  const order = steps.map((_, i) => i).filter((i) => i !== from);
  order.splice(inside ? order.length : to, 0, from);
  const index = new Map(order.map((id, i) => [id, i]));
  const remap = (id: number) => index.get(id) ?? id;
  return {
    expanded: expanded.map(remap),
    steps: placeStep(
      order.map((id) => {
        const n = steps[id],
          p = id === from ? parent : n.parent;
        return {
          ...n,
          parent: p === null ? null : remap(p),
          needs: n.needs.map(remap),
          after: n.after == null ? n.after : remap(n.after),
          anchor: typeof n.anchor === "number" ? remap(n.anchor) : n.anchor,
        };
      }),
      remap(from),
      target.gate,
    ),
  };
}

// Reduce the display only. Explicit edges remain editable even when another path implies them.
export function visibleNeeds(nodes: NodeSpec[]) {
  const edges = execution(nodes);
  const cache = new Map<number, Set<number>>();
  function ancestors(i: number) {
    const found = cache.get(i);
    if (found) return found;
    const result = new Set<number>(edges[i]);
    cache.set(i, result);
    for (const j of edges[i] ?? []) for (const k of ancestors(j)) result.add(k);
    return result;
  }
  return nodes.map((n, i) =>
    n.needs.filter((j) => !edges[i].some((k) => k !== j && ancestors(k).has(j))),
  );
}
