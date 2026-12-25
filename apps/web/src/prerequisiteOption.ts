// Presentation only. Never use this to validate or rewrite stored dependencies.
export function prerequisiteOption<T extends string | number>(
  kind: string,
  parent: T | null | undefined,
  candidate: string,
  other: T | null | undefined,
  candidateId: T,
  kindOf: (id: T) => string | undefined,
) {
  if (kind === "milestone" || parent == null)
    return candidate === "milestone" || (candidate === "task" && other == null);
  if (kindOf(parent) === "checkpoint") return candidate === "task" && parent === other;
  if (candidate === "milestone") return kind === "task" && candidateId !== parent;
  return parent === other && (candidate === "checkpoint" || candidate === "task");
}
