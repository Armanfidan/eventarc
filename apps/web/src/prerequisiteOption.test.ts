import { expect, test } from "vitest";
import { prerequisiteOption } from "./prerequisiteOption";

test("limit new choices by hierarchy without changing task dependencies", () => {
  const kinds = [
    "milestone",
    "task",
    "checkpoint",
    "checkpoint",
    "task",
    "task",
    "task",
    "task",
    "milestone",
    "task",
  ];
  const parents = [null, 0, 0, 0, 2, 2, 3, null, null, 8];
  const choices = (i: number) =>
    kinds.flatMap((kind, j) =>
      i !== j && prerequisiteOption(kinds[i], parents[i], kind, parents[j], j, (id) => kinds[id])
        ? [j]
        : [],
    );
  expect(choices(0)).toEqual([7, 8]);
  expect(choices(7)).toEqual([0, 8]);
  expect(choices(2)).toEqual([1, 3]);
  expect(choices(4)).toEqual([5]);
  expect(choices(6)).toEqual([]);
  expect(choices(1)).toEqual([2, 3, 8]);
});
