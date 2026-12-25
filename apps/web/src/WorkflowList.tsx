import {
  CalendarDays,
  ChevronDown,
  Diamond,
  Flag,
  GitBranch,
  GripVertical,
  Plus,
  Search,
  SquareCheck,
  UserRound,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { moveStep, placeStep, ready } from "../../../packages/workflow/src/editor";
import {
  execution,
  type NodeSpec,
  normalize,
  type Step,
} from "../../../packages/workflow/src/plan";
import { Assignees, assignees } from "./Assignees";
import { prerequisiteOption } from "./prerequisiteOption";
import { IntegerInput } from "./IntegerInput";
import { reorderPreview } from "./reorderPreview";
import "./workflowList.css";

type ListProps = {
  steps: NodeSpec[];
  members: { id: string; name: string }[];
  roles: { id: string; name: string }[];
  setSteps: (nodes: NodeSpec[]) => void;
  owner: (id: string | null) => string;
  remove: (i: number) => void;
  expanded: number[];
  setExpanded: (items: number[]) => void;
  reveal: (i: number) => void;
};
function deadline(n: NodeSpec, steps: NodeSpec[]) {
  if (n.anchor === "fixed")
    return n.fixed ? n.fixed.replace("T", " ").replace("Z", " UTC") : "Set deadline";
  const base =
    typeof n.anchor === "number" ? steps[n.anchor].title || "untitled item" : `event ${n.anchor}`;
  if (!n.offset) return `At ${base}`;
  const amount = Math.abs(n.offset);
  return `${amount} ${amount === 1 ? n.unit.slice(0, -1) : n.unit} ${n.offset < 0 ? "before" : "after"} ${base}`;
}

function Prerequisites({
  steps,
  index,
  change,
}: {
  steps: NodeSpec[];
  index: number;
  change: (needs: number[]) => void;
}) {
  const [open, show] = useState(false);
  const [query, search] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = steps[index].needs;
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
  const visible = chosen.filter((j) => ready(steps, j));
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      // WebKit may return focus to the dialog when clicking a checkbox.
      if (
        e.type === "focusin" &&
        (e.target === document.body || e.target instanceof HTMLDialogElement)
      )
        return;
      if (!box.current?.contains(e.target as Node)) show(false);
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      show(false);
      trigger.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  const edges = open ? execution(steps) : [];
  // Adding a downstream item would close a cycle, including implicit completion edges.
  const blocked = new Set([index]);
  if (open) {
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
        ready(steps, j) &&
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
            <label>
              <input
                type="checkbox"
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
  const options = open ? branch(null) : [];
  return (
    <div className="prereq" ref={box}>
      <span id={`prereq-label-${index}`}>Prerequisites</span>
      <button
        type="button"
        className="prereqTrigger"
        ref={trigger}
        aria-labelledby={`prereq-label-${index}`}
        aria-expanded={open}
        aria-controls={open ? `options-${index}` : undefined}
        onClick={() => {
          search("");
          show(!open);
        }}
      >
        <span>
          {visible.length
            ? visible.map((j) => (
                <span className="chosen" key={j}>
                  {steps[j].title || "Untitled"}
                </span>
              ))
            : "Select prerequisites"}
        </span>
        <ChevronDown />
      </button>
      {open && (
        <div className="prereqMenu" id={`options-${index}`}>
          <div className="findStep">
            <Search />
            <input
              type="search"
              aria-label="Find prerequisite"
              placeholder="Search workflow"
              value={query}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="prereqOptions">
            {!options.length && <p>No other items match.</p>}
            {options}
          </div>
          <div className="menuActions">
            <button type="button" disabled={!chosen.length} onClick={() => change([])}>
              Clear all
            </button>
            <button
              type="button"
              onClick={() => {
                show(false);
                trigger.current?.focus();
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function WorkflowList({
  steps,
  roles,
  members,
  setSteps,
  owner,
  remove,
  expanded,
  setExpanded,
  reveal,
}: ListProps) {
  function add(kind: NodeSpec["kind"], parent: number | null = null) {
    const index = steps.length;
    setSteps([
      ...steps,
      normalize(
        {
          kind,
          parent,
          gate: parent === null ? "delivery" : steps[parent].gate,
          title: "",
          role: null,
          offset: 0,
        },
        index,
      ),
    ]);
    reveal(index);
  }
  function settings(n: NodeSpec, i: number) {
    const patch = (value: Partial<Step>) => {
      const next = steps.map((s, j) => (j === i ? normalize({ ...s, ...value }, j) : s));
      setSteps(value.parent != null ? placeStep(next, i, steps[value.parent].gate) : next);
    };
    const options = steps.map(
      (x, j) =>
        i !== j && (
          <option key={String(j) + x.title} value={j}>
            {j + 1}. {x.title}
          </option>
        ),
    );
    const owners = roles.map((r) => (
      <option key={r.id} value={r.id}>
        {r.name}
      </option>
    ));
    return (
      <fieldset className="stepSettings" disabled={!expanded.includes(i)}>
        <div className="pair">
          <label>
            Name
            <input
              required
              maxLength={100}
              pattern=".*\S.*"
              id={`step-${i}`}
              value={n.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
          </label>
          <Assignees roles={roles} members={members} node={n} change={patch} />
        </div>
        <label>
          Description
          <textarea
            rows={3}
            maxLength={4000}
            value={n.description ?? ""}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </label>
        {n.kind !== "milestone" && (
          <label>
            Parent
            <select
              value={n.parent ?? ""}
              onChange={(e) =>
                patch({ parent: e.target.value === "" ? null : Number(e.target.value) })
              }
            >
              {n.kind === "task" && <option value="">Event</option>}
              {options.filter(
                (_, j) =>
                  steps[j].kind === "milestone" ||
                  (n.kind === "task" && steps[j].kind === "checkpoint"),
              )}
            </select>
          </label>
        )}
        {n.parent === null && (
          <label>
            Event phase
            <select
              value={n.gate}
              onChange={(e) => setSteps(placeStep(steps, i, e.target.value as NodeSpec["gate"]))}
            >
              <option value="delivery">Before event</option>
              <option value="closure">After event</option>
            </select>
          </label>
        )}
        <Prerequisites steps={steps} index={i} change={(needs) => patch({ needs })} />
        <label>
          Deadline relative to
          <select
            value={n.anchor}
            onChange={(e) =>
              patch({
                anchor: /^\d+$/.test(e.target.value)
                  ? Number(e.target.value)
                  : (e.target.value as Step["anchor"]),
              })
            }
          >
            <option value="start">Event start</option>
            <option value="end">Event end</option>
            <option value="fixed">Fixed time</option>
            {options}
          </select>
        </label>
        {n.anchor === "fixed" ? (
          <label>
            Fixed deadline (UTC)
            <input
              type="datetime-local"
              value={n.fixed?.slice(0, 16) ?? ""}
              onChange={(e) => patch({ fixed: e.target.value ? `${e.target.value}Z` : "" })}
            />
          </label>
        ) : (
          <div className="pair">
            <label htmlFor={`offset-${i}`}>
              Offset · negative for earlier
              <IntegerInput
                id={`offset-${i}`}
                min={-3650}
                max={3650}
                value={n.offset}
                change={(offset) => patch({ offset: offset ?? NaN })}
              />
            </label>
            <label>
              Unit
              <select
                value={n.unit}
                onChange={(e) => patch({ unit: e.target.value as Step["unit"] })}
              >
                <option>days</option>
                <option>hours</option>
              </select>
            </label>
          </div>
        )}
        <div>
          <label>
            Completion
            <select
              value={n.mode}
              onChange={(e) => patch({ mode: e.target.value as Step["mode"] })}
            >
              <option>manual</option>
              <option>automatic</option>
              <option>approval</option>
            </select>
          </label>
        </div>
        {n.mode === "approval" && (
          <label>
            Approver
            <select
              value={n.approver ?? ""}
              onChange={(e) => patch({ approver: e.target.value || null })}
            >
              <option value="">Choose a role</option>
              {owners}
            </select>
          </label>
        )}
        <div className="pair">
          <label>
            Priority
            <select value={n.priority} onChange={(e) => patch({ priority: e.target.value })}>
              {["Normal", "High", "Urgent", "Low"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label htmlFor={`duration-${i}`}>
            Estimate (minutes)
            <IntegerInput
              id={`duration-${i}`}
              min={0}
              max={525600}
              optional
              value={n.duration}
              change={(duration) => patch({ duration })}
            />
          </label>
        </div>
        <button className="danger" type="button" onClick={() => remove(i)}>
          Remove item
        </button>
      </fieldset>
    );
  }
  return (
    <WorkflowCards
      steps={steps}
      owner={owner}
      expanded={expanded}
      setExpanded={setExpanded}
      settings={settings}
      add={add}
      place={(i, gate) => setSteps(placeStep(steps, i, gate))}
      move={(from, to, inside) => {
        const result = moveStep(steps, from, to, expanded, inside);
        if (result) {
          setSteps(result.steps);
          setExpanded(result.expanded);
        }
      }}
    />
  );
}

function StepDetails({ open, id, render }: { open: boolean; id: string; render: () => ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (open) {
      setMounted(true);
      // Let the collapsed controls paint before the browser calculates their full height.
      const frame = requestAnimationFrame(() => {
        element.getBoundingClientRect();
        element.dataset.expanded = "true";
      });
      return () => cancelAnimationFrame(frame);
    }
    delete element.dataset.expanded;
    if (!mounted) return;
    // Keep the contents for the closing transition, then release the form controls.
    const transitions = panel.current?.getAnimations() ?? [];
    if (!transitions.length) {
      setMounted(false);
      return;
    }
    let cancelled = false;
    Promise.allSettled(transitions.map((t) => t.finished)).then(() => {
      if (!cancelled) setMounted(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mounted]);
  if (!open && !mounted) return null;
  return (
    <div className="stepDetails" ref={panel} id={id} inert={!open}>
      <div>{render()}</div>
    </div>
  );
}

type CardProps = Pick<ListProps, "steps" | "owner" | "expanded" | "setExpanded"> & {
  place?: (i: number, gate: NodeSpec["gate"]) => void;
  move?: (from: number, to: number, inside: boolean) => void;
  deadlines?: ReactNode[];
  settings: (n: NodeSpec, i: number) => ReactNode;
  add?: (kind: NodeSpec["kind"], parent?: number | null) => void;
};
export function WorkflowCards({
  steps,
  owner,
  deadlines,
  expanded,
  setExpanded,
  settings,
  add,
  place,
  move,
}: CardProps) {
  const prefix = useId();
  const drag = useRef<number | null>(null);
  const preview = useRef<ReturnType<typeof reorderPreview> | null>(null);
  const [dragPhase, setDragPhase] = useState<NodeSpec["gate"]>();
  const [over, highlight] = useState<number | null>(null);
  const finish = () => {
    preview.current?.clear();
    preview.current = null;
    drag.current = null;
    setDragPhase(undefined);
    highlight(null);
  };
  function previewMove(e: React.DragEvent, drop = false) {
    const from = drag.current;
    if (!move || from === null || !preview.current) return;
    const destination = (e.target as Element).closest(".workflowStage")
      ? undefined
      : preview.current.at(e.clientX, e.clientY);
    if (destination === undefined) {
      preview.current.clear();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (over !== null) highlight(null);
    if (drop) {
      finish();
      if (from !== destination) move(from, destination, false);
    }
  }
  function card(i: number) {
    const n = steps[i];
    function startDrag(e: React.DragEvent) {
      drag.current = i;
      const element = e.currentTarget.closest<HTMLElement>(".stepCard");
      if (element) preview.current = reorderPreview(element, steps, i);
      if (n.parent === null) setDragPhase(n.gate);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(i));
    }
    const Icon = n.kind === "milestone" ? Flag : n.kind === "checkpoint" ? Diamond : SquareCheck;
    const open = expanded.includes(i);
    const children = steps.flatMap((s, j) => (s.parent === i ? [j] : []));
    return (
      <fieldset
        key={i}
        data-step={i}
        aria-label={n.title || n.kind}
        className={`stepCard step-${n.kind}${over === i ? " dropTarget" : ""}`}
        onDragOver={(e) => {
          if (!move || drag.current === null) return;
          if (n.parent !== null && steps[drag.current].parent === null) return;
          e.stopPropagation();
          e.preventDefault();
          highlight(i);
        }}
        onDrop={(e) => {
          if (!move || drag.current === null) return;
          if (n.parent !== null && steps[drag.current].parent === null) return;
          e.preventDefault();
          e.stopPropagation();
          const from = drag.current;
          finish();
          move(
            from,
            i,
            steps[from].kind === "task" && steps[from].parent !== null && n.kind !== "task",
          );
        }}
      >
        {move && (
          <button
            type="button"
            draggable
            className="stepGrip"
            aria-label={`Move ${n.title || n.kind}`}
            title="Drag to reorder or use the up and down arrow keys"
            onDragStart={startDrag}
            onDragEnd={finish}
            onKeyDown={(e) => {
              if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
              e.preventDefault();
              const siblings = steps.flatMap((s, j) =>
                s.parent === n.parent && (n.parent === null ? s.gate === n.gate : s.kind === n.kind)
                  ? [j]
                  : [],
              );
              const to = siblings[siblings.indexOf(i) + (e.key === "ArrowUp" ? -1 : 1)];
              if (to !== undefined) {
                move(i, to, false);
                requestAnimationFrame(() =>
                  document.getElementById(`${prefix}-grip-${to}`)?.focus(),
                );
              }
            }}
            id={`${prefix}-grip-${i}`}
          >
            <GripVertical />
          </button>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? `${prefix}-settings-${i}` : undefined}
          className="stepSummary"
          draggable={!!move}
          onDragStart={move ? startDrag : undefined}
          onDragEnd={finish}
          onClick={() => setExpanded(open ? expanded.filter((j) => j !== i) : [...expanded, i])}
        >
          <span className="stepSymbol">
            <Icon />
          </span>
          <span className="stepInfo">
            <small>{n.kind}</small>
            <strong>{n.title || `New ${n.kind}`}</strong>
            <span className="stepMeta">
              <span>
                <UserRound />
                {assignees(n, owner)}
              </span>
              <span>
                <CalendarDays />
                {deadlines?.[i] ?? deadline(n, steps)}
              </span>
              {n.needs.length > 0 && (
                <span title={n.needs.map((j) => steps[j].title).join(", ")}>
                  <GitBranch />
                  {n.needs.length} prerequisite{n.needs.length === 1 ? "" : "s"}
                </span>
              )}
            </span>
          </span>
          <ChevronDown className="stepArrow" />
        </button>
        <StepDetails open={open} id={`${prefix}-settings-${i}`} render={() => settings(n, i)} />
        {n.kind !== "task" && (
          <>
            {children.length > 0 && <div className="nestedTasks">{children.map(card)}</div>}
            {add && (
              <div className="stepActions">
                <button type="button" onClick={() => add("task", i)}>
                  <Plus />
                  Add task
                </button>
                {n.kind === "milestone" && (
                  <button type="button" onClick={() => add("checkpoint", i)}>
                    <Plus />
                    Add checkpoint
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </fieldset>
    );
  }
  const roots = steps.flatMap((n, i) => (n.parent === null ? [i] : []));
  function stage(title: string, target?: NodeSpec["gate"]) {
    const gate = target ?? (dragPhase === "delivery" ? "closure" : "delivery");
    const marker = !target ? -1 : gate === "delivery" ? -2 : -3;
    const active = place && dragPhase && gate !== dragPhase;

    return (
      <fieldset
        aria-label={title}
        data-boundary={!target && active ? gate : undefined}
        className={`workflowStage${active ? " stageTarget" : ""}${active && over === marker ? " dropTarget" : ""}`}
        onDragOver={(e) => {
          if (!active) return;
          e.preventDefault();
          highlight(marker);
        }}
        onDrop={(e) => {
          if (!active || drag.current === null) return;
          e.preventDefault();
          place(drag.current, gate);
          finish();
        }}
      >
        <Flag size={15} />
        <span>Stage</span>
        <strong>{title}</strong>
        {active && <small>Move {gate === "delivery" ? "before" : "after"} event</small>}
      </fieldset>
    );
  }
  return (
    <>
      <div
        className="workflowSteps"
        onDragEnterCapture={(e) => previewMove(e)}
        onDragOverCapture={(e) => previewMove(e)}
        onDropCapture={(e) => previewMove(e, true)}
      >
        {stage("Start", "delivery")}
        {roots.filter((i) => steps[i].gate !== "closure").map(card)}
        {stage("Event Complete")}
        {roots.filter((i) => steps[i].gate === "closure").map(card)}
        {stage("End", "closure")}
      </div>
      {add && (
        <div className="stepActions rootActions">
          <button type="button" className="outline" onClick={() => add("milestone")}>
            <Plus />
            Add milestone
          </button>
          <button type="button" className="outline" onClick={() => add("task")}>
            <Plus />
            Add event task
          </button>
        </div>
      )}
    </>
  );
}
