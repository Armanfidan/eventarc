import { ChevronDown } from "lucide-react";
import { useState } from "react";
import type { Step } from "../../../packages/workflow/src/plan";

type Person = { id: string; name: string };
export function assignees(n: Step, owner: (id: string | null) => string) {
  return (
    [n.role, ...(n.extraRoles ?? []), ...(n.members ?? [])]
      .filter(Boolean)
      .map(owner)
      .join(" + ") || "Unassigned"
  );
}
export function Assignees({
  roles,
  members,
  node,
  change,
}: {
  roles: Person[];
  members: Person[];
  node: Step;
  change: (patch: Partial<Step>) => void;
}) {
  const [open, toggle] = useState(false);
  const selected = node.role ? [node.role, ...(node.extraRoles ?? [])] : [];
  const people = node.members ?? [];
  const name = (id: string | null) =>
    [...roles, ...members].find((r) => r.id === id)?.name ?? "Former member";
  function group(title: string, list: Person[], ids: string[], update: (next: string[]) => void) {
    if (!list.length && !ids.length) return null;
    return (
      <div>
        <strong>{title}</strong>
        {[
          ...list,
          ...ids
            .filter((id) => !list.some((x) => x.id === id))
            .map((id) => ({ id, name: "Former member" })),
        ].map((r) => (
          <label className="choice" key={r.id}>
            <input
              type="checkbox"
              checked={ids.includes(r.id)}
              onChange={(e) =>
                update(e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))
              }
            />
            {r.name}
          </label>
        ))}
      </div>
    );
  }
  return (
    <fieldset
      aria-label="Assignment"
      className="prereq assignees"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.preventDefault();
          toggle(false);
          e.currentTarget.querySelector("button")?.focus();
        }
      }}
    >
      Assignees
      <button
        aria-label="Assignees"
        className="prereqTrigger"
        type="button"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>{assignees(node, name)}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="prereqMenu">
          <div className="prereqOptions">
            {group("Roles", roles, selected, (ids) =>
              change({ role: ids[0] ?? null, extraRoles: ids.slice(1) }),
            )}
            {group("Members", members, people, (members) => change({ members }))}
          </div>
          <div className="menuActions">
            <button
              type="button"
              onClick={() => change({ role: null, extraRoles: [], members: [] })}
            >
              Clear all
            </button>
            <button type="button" onClick={() => toggle(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </fieldset>
  );
}
