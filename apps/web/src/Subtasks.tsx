import { Pencil, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Subtask } from "../../../packages/workflow/src/plan";
import "./subtasks.css";

export function SubtaskFields({
  items = [],
  change,
}: {
  items?: Subtask[];
  change: (items: Subtask[]) => void;
}) {
  const lastField = useRef<HTMLInputElement>(null);
  return (
    <div className="subtasks">
      <strong>Subtasks</strong>
      {items.map((s, i) => (
        <div className="todoLine" key={i}>
          <input
            type="text"
            ref={i === items.length - 1 ? lastField : undefined}
            required
            pattern=".*\S.*"
            aria-label={`Subtask ${i + 1}`}
            placeholder="What needs doing?"
            maxLength={200}
            value={s.title}
            onChange={(e) =>
              change(items.map((old, j) => (i === j ? { ...old, title: e.target.value } : old)))
            }
          />
          <button
            type="button"
            aria-label={`Remove subtask ${i + 1}`}
            onClick={() => change(items.filter((_, j) => i !== j))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {items.length < 100 && (
        <button
          type="button"
          onClick={() => {
            change([...items, { title: "", done: false }]);
            requestAnimationFrame(() => lastField.current?.focus());
          }}
        >
          <Plus size={15} />
          Add subtask
        </button>
      )}
    </div>
  );
}

type Props = {
  items: Subtask[];
  busy: boolean;
  save?: (items: Subtask[], success?: () => void) => void;
  compact?: boolean;
};
export function Subtasks({ items, busy, save, compact }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [edit, setEdit] = useState<number | null>(null);
  const reset = () => {
    setText("");
    setEdit(null);
  };
  if (!items.length && (!save || compact)) return null;
  return (
    <section className={compact ? "subtasks compactTodos" : "subtasks"} aria-label="Subtasks">
      <div className="todoHeading">
        <strong>Subtasks</strong>
        {items.length > 0 && (
          <span>
            {items.filter((s) => s.done).length} of {items.length} done
          </span>
        )}
      </div>
      {items.map((s, i) => (
        <div className="todoLine" key={i}>
          <label>
            <input
              type="checkbox"
              checked={s.done}
              disabled={!save || busy}
              onChange={() =>
                save?.(items.map((old, j) => (j === i ? { ...old, done: !old.done } : old)))
              }
            />
            <span>{s.title}</span>
          </label>
          {!compact && save && (
            <>
              <button
                type="button"
                disabled={busy || edit !== null}
                aria-label={`Edit ${s.title}`}
                onClick={() => {
                  setEdit(i);
                  setText(s.title);
                  requestAnimationFrame(() => input.current?.select());
                }}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                disabled={busy || edit !== null}
                aria-label={`Remove ${s.title}`}
                onClick={() => save(items.filter((_, j) => i !== j))}
              >
                <X size={16} />
              </button>
            </>
          )}
        </div>
      ))}
      {!compact && save && (items.length < 100 || edit !== null) && (
        <form
          className="todoLine"
          data-dirty={!!text.trim() && (edit === null || items[edit]?.title !== text)}
          onSubmit={(e) => {
            e.preventDefault();
            const title = text.trim();
            if (!title || busy) return;
            save(
              edit === null
                ? [...items, { title, done: false }]
                : items.map((old, j) => (j === edit ? { ...old, title } : old)),
              reset,
            );
          }}
        >
          <input
            ref={input}
            aria-label={edit === null ? "New subtask" : "Edit subtask"}
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            disabled={busy}
            placeholder="What needs doing?"
          />
          <button type="submit" disabled={busy || !text.trim()}>
            {edit === null ? "Add subtask" : "Save"}
          </button>
          {edit !== null && (
            <button type="button" onClick={reset}>
              Cancel
            </button>
          )}
        </form>
      )}
    </section>
  );
}
