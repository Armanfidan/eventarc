import { Temporal } from "@js-temporal/polyfill";
export const today = () => Temporal.Now.plainDateISO("Europe/London");
export function daysUntil(day: string, from = today()) {
  return from.until(Temporal.PlainDate.from(day)).days;
}
export function progress(tasks: readonly { done: boolean }[]) {
  return tasks.length
    ? Math.round((100 * tasks.filter((t) => t.done).length) / tasks.length)
    : null;
}
