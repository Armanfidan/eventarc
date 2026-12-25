import { type ReactNode, useState } from "react";
import { ready } from "../../../packages/workflow/src/editor";
import { execution, type NodeSpec } from "../../../packages/workflow/src/plan";
import { prerequisiteOption } from "./prerequisiteOption";

type Props = {
  steps: NodeSpec[];
  index: number;
  name?: string;
  query?: string;
  chosen: number[];
  change: (needs: number[]) => void;
};

export function EventPrerequisites({
  steps,
  index,
  name,
}: Pick<Props, "steps" | "index" | "name">) {
  const [chosen, change] = useState(steps[index].needs);
  return (
    <PrerequisiteTree steps={steps} index={index} name={name} chosen={chosen} change={change} />
  );
}

export function PrerequisiteTree({ steps, index, name, query = "", chosen, change }: Props) {
  const children = new Map<number | null, number[]>();
  steps.forEach(({ parent }, j) => {
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)?.push(j);
  });
  // Store only explicit links. A selected container includes its whole subtree.
  const selected = new Set(chosen);
  for (const j of selected) {
    for (const k of steps[j].needs) selected.add(k);
    for (const k of children.get(j) ?? []) selected.add(k);
  }
  const edges = execution(steps);
  // Adding a downstream item would close a cycle, including implicit completion edges.
  const blocked = new Set([index]);
  {
    const reverse = steps.map(() => [] as number[]);
    edges.forEach((list, j) => {
      for (const k of list) reverse[k]?.push(j);
    });
    for (const j of blocked) for (const k of reverse[j]) blocked.add(k);
  }
  function branch(parent: number | null): ReactNode[] {
    const rows: ReactNode[] = [];
    for (const j of children.get(parent) ?? []) {
      const n = steps[j];
      const nested = branch(j);
      const checked = selected.has(j);
      const implied = checked && !chosen.includes(j);
      const disabled = implied || (!checked && blocked.has(j));
      const option =
        j !== index &&
        (name || ready(steps, j)) &&
        (checked ||
          prerequisiteOption(
            steps[index].kind,
            steps[index].parent,
            n.kind,
            n.parent,
            j,
            (id) => steps[id]?.kind,
          )) &&
        (`${n.kind} ${n.title}`.toLowerCase().includes(query.toLowerCase().trim()) ||
          nested.length > 0);
      if (!option && !nested.length) continue;
      rows.push(
        <div key={j}>
          {option ? (
            <label className="choice">
              <input
                type="checkbox"
                name={name}
                value={j}
                disabled={disabled}
                checked={checked}
                onChange={() => change(checked ? chosen.filter((k) => k !== j) : [...chosen, j])}
              />
              <span>
                {n.title || "Untitled"}
                <small>
                  {n.kind}
                  {implied
                    ? " · Included automatically"
                    : disabled
                      ? " · Would create a cycle"
                      : ""}
                </small>
              </span>
            </label>
          ) : (
            n.title.trim() && <div className="prereqGroup">{n.title}</div>
          )}
          {nested.length > 0 && <div className="prereqChildren">{nested}</div>}
        </div>,
      );
    }
    return rows;
  }

  const options = branch(null);
  return (
    <div className="prereqOptions">{options.length ? options : <p>No other items match.</p>}</div>
  );
}
