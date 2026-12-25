// Presentation only. Never use this to validate or rewrite stored dependencies.
export function prerequisiteOption<T extends string | number>(
  kind: string,
  parent: T | null | undefined,
  candidate: string,
  other: T | null | undefined,
  kindOf: (id: T) => string | undefined,
) {
  if (kind === "milestone" || parent == null)
    return candidate === "milestone" || (candidate === "task" && other == null);
  if (kind === "checkpoint")
    return (
      candidate === "checkpoint" ||
      (candidate === "task" && other != null && kindOf(other) === "milestone")
    );
  if (kindOf(parent) === "checkpoint") return candidate === "task" && parent === other;
  return true;
}
