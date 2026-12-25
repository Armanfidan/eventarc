import { expect, test } from "vitest";
import { Temporal } from "@js-temporal/polyfill";
import { progress, daysUntil } from "./calendar";
test("calendar countdown ignores changes in day length", () => {
  const start = Temporal.PlainDate.from("2026-03-28");
  expect(daysUntil("2026-03-30", start)).toBe(2);
  expect(daysUntil("2026-03-27", start)).toBe(-1);
});
test("progress handles empty and partially complete checklists", () => {
  expect(progress([])).toBeNull();
  expect(progress([{ done: true }, { done: false }, { done: false }])).toBe(33);
});
