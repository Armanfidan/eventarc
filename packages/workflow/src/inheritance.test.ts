import { expect, test } from "vitest";
import { evaluate, validate, type Work, type Step } from "./plan";
import { project, trace } from "./graph";

const step = (
  title: string,
  parent: number | null = null,
  needs: number[] = [],
  kind: Step["kind"] = "task",
): Step => ({ title, parent, needs, kind, role: null, offset: 0 });
function work(steps: Step[]) {
  return validate(steps).map((n, i) => ({
    ...n,
    id: String(i),
    due: "2030-01-01T00:00:00Z",
    completedAt: null,
  })) as Work[];
}
test("inherited blockers follow nested containers on completion and reopening without changing authored links", () => {
  const nodes = work([
    step("Promotion"),
    step("Execution", null, [0], "milestone"),
    step("Rig", 1),
    step("Run event", 1, [2], "checkpoint"),
    step("Manage tables", 3),
    step("Manage floor", 3, [2, 4]),
    step("Unrelated"),
  ]);
  expect(evaluate(nodes).health.blocked).toBe(3);
  expect(nodes[2].blockerIds).toEqual(["0"]);
  expect(nodes[3].blockerIds).toEqual(["2", "4", "5", "0"]);
  expect(nodes[4].blockers).toEqual(["Rig", "Promotion"]);
  expect(nodes[5].blockerIds).toEqual(["2", "4", "0"]);
  expect(nodes[6].blocked).toBe(false);
  const graph = project("event", 1, nodes, "active");
  expect(trace(graph, "4").predecessors).toEqual(["2", "0"]);
  expect(trace(graph, "0").impact).toContain("4");
  expect(graph.nodes[4].flags).toContain("Blocked");
  expect(graph.edges.filter((e) => e.target === "4" && e.kind === "requires")).toEqual([]);
  nodes[0].completedAt = nodes[2].completedAt = "2029-01-01";
  evaluate(nodes);
  expect(nodes[4].blocked).toBe(false);
  nodes[0].completedAt = null;
  evaluate(nodes);
  expect(nodes[4].blockers).toEqual(["Rig", "Promotion"]);
  expect(nodes[4].needs).toEqual([]);
});
test("legacy milestone completion links do not make children block themselves or their siblings", () => {
  const nodes = work([
    step("Launch", null, [2, 3], "milestone"),
    step("Prepare", 0, [], "checkpoint"),
    step("Theme", 1),
    step("Brief", 1, [2]),
    step("Launch event", 0, [1], "checkpoint"),
    step("Update Linktree", 4),
  ]);
  evaluate(nodes);
  expect(nodes[2].blocked).toBe(false);
  expect(nodes[3].blockers).toEqual(["Theme"]);
  expect(nodes[5].blockers).toEqual(["Prepare"]);
});
