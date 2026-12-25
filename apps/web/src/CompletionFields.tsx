import { customFields, type Field } from "../../../packages/workflow/src/plan";

export function CompletionFieldPicker({
  fields,
  selected = [],
  change,
}: {
  fields: Field[];
  selected?: string[];
  change: (keys: string[]) => void;
}) {
  const options = customFields(fields).filter((f) => f.label.trim());
  if (!options.length) return null;
  return (
    <details className="completionFields">
      <summary>Update event fields on completion · {selected.length || "None"}</summary>
      <p>
        The assignee must provide these values to complete the task. Leave fields optional in the
        blueprint if they can be blank at event creation.
      </p>
      {options.map((f) => (
        <label key={f.key} className="choice">
          <input
            type="checkbox"
            checked={selected.includes(f.key)}
            onChange={(e) =>
              change(
                e.target.checked ? [...selected, f.key] : selected.filter((key) => key !== f.key),
              )
            }
          />
          {f.label} <small>{f.type}</small>
        </label>
      ))}
    </details>
  );
}
