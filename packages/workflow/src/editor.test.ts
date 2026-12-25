import { expect, test } from "vitest";
import { moveStep, placeStep, ready } from "./editor";
import { project, trace } from "./graph";
import { normalize, validate } from "./plan";

const steps = ["Production", "A", "B", "C", "Finance"].map((title, i) =>
  normalize(
    {
      title,
      role: null,
      kind: i === 0 || i === 4 ? "milestone" : "task",
      mode: "manual",
      offset: 0,
      parent: i === 0 || i === 4 ? null : 0,
      needs: i === 3 ? [1, 2] : i === 2 ? [1] : [],
      anchor: i === 3 ? 1 : "start",
    },
    i,
  ),
);
test("the lifecycle hides implied edges without rewriting stored prerequisites", () => {
  const graph = project(
    "test",
    1,
    steps.map((n) => ({ ...n, id: n.title, owner: "Unassigned" })),
  );
  expect(
    graph.edges.filter((e) => e.kind === "requires" && e.target === "C").map((e) => e.source),
  ).toEqual(["B"]);
  expect(trace(graph, "A").impact).toContain("C");
  expect(steps[3].needs).toEqual([1, 2]);
  expect(
    graph.edges.some((e) => e.kind === "deadline" && e.target === "C" && e.source === "A"),
  ).toBe(true);
});
test("dragging groups and tasks preserves parents, dependencies, expansion and date anchors", () => {
  const first = moveStep(steps, 4, 0, [0, 3]);
  expect(first?.expanded).toEqual([1, 4]);
  const second = moveStep(first?.steps ?? [], 4, 2, []);
  const result = validate(second?.steps ?? []);
  expect(result.map((n) => n.title)).toEqual(["Finance", "Production", "C", "A", "B"]);
  expect(result[2]).toMatchObject({ parent: 1, needs: [3, 4], anchor: 3 });
  expect(moveStep(result, 2, 0, [], true)?.steps.at(-1)).toMatchObject({ title: "C", parent: 0 });
});
test("prerequisite choices exclude incomplete entries", () => {
  for (const change of [
    { title: " " },
    { title: "Untitled" },
    { anchor: "fixed" as const },
    { mode: "approval" as const },
    { offset: NaN },
  ]) {
    expect(ready([{ ...steps[1], ...change }], 0)).toBe(false);
  }
  expect(ready(steps, 2)).toBe(true);
});

test("placing a milestone after the event moves its entire subtree and preserves deadlines", () => {
  const nested = steps.map((n, i) =>
    i === 1 ? { ...n, kind: "checkpoint" as const } : i === 2 ? { ...n, parent: 1, needs: [] } : n,
  );
  const late = placeStep(nested, 0, "closure");
  expect(late.map((n) => n.gate)).toEqual(["closure", "closure", "closure", "closure", "delivery"]);
  expect(validate(late)[3].anchor).toBe(1);
  expect(moveStep(late, 4, 0, [])?.steps[0].gate).toBe("closure");
  expect(moveStep(late, 2, 4, [], true)?.steps.at(-1)?.gate).toBe("delivery");
});

test("stage links enter and leave each phase without skipping work", () => {
  const items = steps.map((n, i) => ({
    ...n,
    parent: null,
    gate: i === 4 ? ("closure" as const) : ("delivery" as const),
    id: n.title,
    owner: "Team",
  }));
  const graph = project("show", 1, items);
  expect(graph.nodes.filter((n) => n.kind === "anchor").map((n) => n.title)).toEqual([
    "Start",
    "Event Complete",
    "End",
  ]);
  expect(graph.edges.filter((e) => e.kind === "stage").map((e) => [e.source, e.target])).toEqual([
    ["show:conception", "Production"],
    ["Production", "show:delivery"],
    ["show:conception", "A"],
    ["C", "show:delivery"],
    ["show:delivery", "Finance"],
    ["Finance", "show:closure"],
  ]);
  expect(project("show", 1, []).edges.map((e) => [e.source, e.target])).toEqual([
    ["show:conception", "show:delivery"],
    ["show:delivery", "show:closure"],
  ]);
});

test("entering a checkpoint redirects external prerequisites and keeps internal links and dates", () => {
  const checkpoint = normalize(
    { title: "Review", kind: "checkpoint", parent: 0, role: null, offset: 0, needs: [1] },
    5,
  );
  const child = normalize(
    { title: "Inspect", kind: "task", parent: 5, role: null, offset: 0, needs: [1] },
    6,
  );
  const input = [...steps, checkpoint, child];
  input[2] = { ...input[2], after: 1, needs: [1, 5] };
  for (const [to, inside] of [
    [5, true],
    [6, false],
  ] as const) {
    const result = validate(moveStep(input, 1, to, [], inside)?.steps ?? []);
    const a = result.findIndex((n) => n.title === "A");
    const review = result.findIndex((n) => n.title === "Review");
    expect(result[a].parent).toBe(review);
    expect(result[review].needs).toEqual([]);
    expect(result.find((n) => n.title === "Inspect")?.needs).toEqual([a]);
    expect(result.find((n) => n.title === "B")).toMatchObject({ needs: [review], after: review });
    expect(result.find((n) => n.title === "C")).toMatchObject({ needs: [review, 1], anchor: a });
  }
  expect(input[2].needs).toEqual([1, 5]);
});

test("reject a move when the destination checkpoint depends on downstream work", () => {
  const checkpoint = normalize(
    { title: "Review", kind: "checkpoint", parent: 0, role: null, offset: 0, needs: [2] },
    5,
  );
  expect(() => moveStep([...steps, checkpoint], 1, 5, [], true)).toThrow(/Circular/);
  expect(steps[1].parent).toBe(0);
});
