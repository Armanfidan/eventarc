import {
  Background,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  Position,
  ReactFlow,
  type ReactFlowInstance,
} from "@xyflow/react";
import { reducedMotion, useTabSlide } from "./motion";
import "@xyflow/react/dist/style.css";
import { ChevronRight, Layers, List, Map as MapIcon, Minus, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Relation, trace, type Vertex } from "../../../packages/workflow/src/graph";
import type { GraphProps } from "./GraphPanel";
import { arrange, H, type Layout, nodeWidth, visible, W } from "./graphLayout";
import "./graph.css";

const colors: Record<Exclude<Relation, "completion">, string> = {
  requires: "#5754ce",
  stage: "#97a1b5",
  deadline: "#bd650c",
  contains: "#128474",
};
const labels: Record<Exclude<Relation, "completion">, string> = {
  requires: "Prerequisite",
  stage: "Stage",
  deadline: "Deadline",
  contains: "Contains",
};
type CardData = {
  n: Vertex;
  count: number;
  toggle?: () => void;
  choose: () => void;
  editing: boolean;
  date: string;
  vertical: boolean;
};
function Card({ data }: { data: CardData }) {
  const { n, count, choose, toggle, editing, date } = data;
  return (
    <>
      <Handle
        position={data.vertical ? Position.Top : Position.Left}
        type="target"
        isConnectable={editing && n.editable}
      />
      <button
        type="button"
        onClick={choose}
        title={n.title}
        className="flowNode"
        aria-label={n.title}
      >
        <span>
          {n.kind === "anchor" ? "Stage" : n.kind} {count > 0 && ` · ${count} inside`}
        </span>
        <strong>{n.title}</strong>
        <small>
          {n.kind === "anchor" || n.flags.includes(n.owner) ? "" : n.owner}
          {date && (n.kind === "anchor" || n.flags.includes(n.owner) ? date : ` · ${date}`)}
        </small>
        <b>{n.flags.filter((flag) => flag !== "Stage").join(" · ")}</b>
      </button>
      {toggle && (
        <button
          type="button"
          className="fold"
          onClick={toggle}
          aria-label={(count ? "Expand " : "Collapse ") + n.title}
        >
          {count ? <Plus /> : <Minus />}
        </button>
      )}
      <Handle
        position={data.vertical ? Position.Bottom : Position.Right}
        type="source"
        isConnectable={editing && n.kind !== "anchor"}
      />
    </>
  );
}
function Band({ data }: { data: { label: string } }) {
  return <strong>{data.label}</strong>;
}
const types = { card: Card, band: Band };
const modes = ["Milestones", "Full workflow", "Role lanes", "List"];
const empty = new Set<string>();
const format = (n: Vertex, zone?: string) =>
  n.due
    ? new Date(n.due).toLocaleDateString("en-GB", {
        timeZone: zone,
        month: "short",
        day: "numeric",
      })
    : "";
export default function Flow({ graph, pick, edit, zone, template }: GraphProps) {
  const [mode, setMode] = useState(0),
    [expanded, expand] = useState(empty),
    [selected, select] = useState(""),
    [full, setFull] = useState(true);
  const [filter, setFilter] = useState(""),
    [search, setSearch] = useState(""),
    [relation, setRelation] = useState("workflow");
  const [layout, setLayout] = useState<Layout>(),
    [failed, fail] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, tell] = useState(""),
    [source, setSource] = useState("");
  const [narrow, setNarrow] = useState(() => window.matchMedia("(max-width:650px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width:650px)");
    const update = () => setNarrow(mq.matches);
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const panel = useTabSlide(mode);
  const inspector = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const api = useRef<ReactFlowInstance | null>(null);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const groups = useMemo(
    () => new Set(graph.edges.filter((e) => e.kind === "contains").map((e) => e.source)),
    [graph],
  );
  const { nodes, edges, totals } = useMemo(
    () => visible(graph, expanded, mode !== 0, full, filter, search.trim(), relation, mode === 1),
    [graph, expanded, mode, full, filter, search, relation],
  );
  const current = byId.get(selected);
  const links = useMemo(() => trace(graph, selected), [graph, selected]);
  const needs = graph.edges
    .filter((e) => e.target === selected && e.kind === "requires")
    .map((e) => e.source);
  const editing = !!edit && relation === "workflow" && !busy;
  useEffect(() => {
    if (mode === 3) return;
    let active = true;
    fail(false);
    if (nodes.length)
      arrange(nodes, edges, mode === 2, narrow && mode !== 2, mode === 1 ? graph.edges : undefined)
        .then((next) => {
          if (active) setLayout(next);
        })
        .catch(() => {
          if (active) fail(true);
        });
    return () => {
      active = false;
    };
  }, [nodes, edges, mode, narrow, graph.edges]);
  function frameGraph(instance: ReactFlowInstance, scene: Layout) {
    const bounds = canvas.current?.getBoundingClientRect();
    if (!bounds || !scene.positions.size) return;
    const points = [...scene.positions.values()];
    const left = Math.min(...points.map((p) => p.x)),
      right = Math.max(
        ...Array.from(
          scene.positions,
          ([id, p]) =>
            p.x + (scene.frames?.get(id)?.width ?? nodeWidth(byId.get(id), scene.vertical)),
        ),
      );
    const top = Math.min(...points.map((p) => p.y)),
      bottom = Math.max(
        ...Array.from(scene.positions, ([id, p]) => p.y + (scene.frames?.get(id)?.height ?? H)),
      );
    // On phones, fit parallel branches across the viewport and pan down the timeline.
    const mobileGroups = scene.vertical && scene.frames;
    const zoom = mobileGroups
      ? Math.min(0.85, Math.max(0.4, (bounds.width - 24) / (right - left)))
      : Math.min(
          1,
          Math.max(
            scene.frames ? 0.5 : 0.74,
            Math.min((bounds.width - 48) / (right - left), (bounds.height - 64) / (bottom - top)),
          ),
        );
    const start = scene.positions.get(`${graph.id}:conception`);
    let x =
      Math.max(mobileGroups ? 12 : 24, (bounds.width - (right - left) * zoom) / 2) - left * zoom;
    let y = Math.max(40, (bounds.height - (bottom - top) * zoom) / 2) - top * zoom;
    if (mode === 0 && bottom - top > bounds.height / zoom) {
      const first = nodes.find((n) => n.kind !== "anchor");
      const firstY = first && scene.positions.get(first.id)?.y;
      if (firstY !== undefined) y = 32 - firstY * zoom;
    }
    if (scene.vertical) {
      const root = start ?? points[0];
      if (!scene.frames || (right - left) * zoom > bounds.width)
        x = bounds.width / 2 - (root.x + W / 2) * zoom;
      y = 24 - top * zoom;
    }
    if (mode === 2) {
      x = 16;
      y = 16;
    }
    instance.setViewport({ x, y, zoom });
  }
  useEffect(() => {
    if (!layout) return;
    const frame = requestAnimationFrame(() => {
      if (api.current) frameGraph(api.current, layout);
    });
    return () => cancelAnimationFrame(frame);
  }, [layout]);
  function choose(id: string) {
    if (id) requestAnimationFrame(() => inspector.current?.scrollIntoView({ block: "nearest" }));
    select(id);
    setSource("");
    tell("");
  }
  function jump(id: string) {
    choose(id);
    if (!nodes.some((n) => n.id === id)) {
      setFull(true);
      setSearch("");
      setFilter("");
      if (mode === 0) setMode(1);
    } else if (mode !== 3)
      api.current?.fitView({ nodes: [{ id }], duration: reducedMotion() ? 0 : 280, maxZoom: 1 });
  }
  async function change(from: string, to: string, remove = false) {
    if (!edit || busy) return;
    if (!remove && template && !byId.get(from)?.editable) {
      tell("Complete the prerequisite first.");
      return;
    }
    choose(to);
    setBusy(true);
    try {
      await edit(from, to, remove);
      tell(
        (remove ? "Prerequisite removed" : "Prerequisite added") +
          (template ? " · Save draft to keep changes" : ""),
      );
    } catch (err) {
      tell((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function toggle(id: string) {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    expand(next);
  }
  const cards: Node[] = nodes.flatMap((n) => {
    const position = layout?.positions.get(n.id);
    if (!position) return [];
    const frame = layout?.frames?.get(n.id);
    const flags = n.flags;
    const tone =
      flags.includes("Overdue") || flags.includes("Unassigned")
        ? "risk"
        : flags.includes("Blocked") || flags.includes("Review")
          ? "waiting"
          : flags.includes("Complete")
            ? "done"
            : "";
    const data: CardData = {
      n,
      vertical: layout?.vertical ?? false,
      count: totals.get(n.id) ?? 0,
      editing,
      date: format(n, zone),
      choose: () => choose(n.id),
      toggle: mode === 0 && groups.has(n.id) && !search && !filter ? () => toggle(n.id) : undefined,
    };
    return [
      {
        id: n.id,
        type: "card",
        position,
        data,
        width: frame?.width ?? nodeWidth(n, layout?.vertical ?? false),
        height: frame?.height ?? H,
        zIndex: frame ? (n.kind === "milestone" ? -2 : -1) : 0,
        className: [
          tone,
          frame ? `flowGroup ${n.kind}` : "",
          n.kind === "anchor" ? "anchor" : "workCard",
          selected === n.id ? "chosen" : links.impact.includes(n.id) ? "affected" : "",
        ].join(" "),
      },
    ];
  });
  for (const [i, b] of (layout?.bands ?? []).entries())
    cards.unshift({
      id: `lane${i}`,
      type: "band",
      data: { label: b.owner },
      position: { x: 0, y: b.y },
      width: b.width,
      height: b.height,
      selectable: false,
      connectable: false,
      zIndex: -1,
      className: "lane",
    });
  const lines: Edge[] = edges.map((e) => {
    const lit =
      (e.source === selected || links.impact.includes(e.source)) && links.impact.includes(e.target);
    const color = lit ? "#6342df" : colors[e.kind];
    return {
      ...e,
      id: `${e.source}-${e.target}`,
      type: "smoothstep",
      style: {
        stroke: color,
        strokeWidth: lit ? 3 : 1.65,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      animated: lit,
    };
  });
  function related(title: string, ids: string[]) {
    return (
      ids.length > 0 && (
        <div className="related">
          <b>
            {title} · {ids.length}
          </b>
          {ids.map((id) => (
            <button type="button" key={id} onClick={() => jump(id)}>
              {byId.get(id)?.title} <ChevronRight />
            </button>
          ))}
        </div>
      )
    );
  }
  return (
    <div className="graphUI">
      <div className="graphTop">
        <div className="graphModes">
          {modes.map((m, i) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === i}
              onClick={() => {
                setMode(i);
                expand(empty);
                choose("");
              }}
            >
              {i === 0 ? <Layers /> : i === 2 ? <MapIcon /> : i === 3 ? <List /> : null}
              {m}
            </button>
          ))}
        </div>
        <select
          aria-label="Lifecycle range"
          value={full ? "full" : "pre"}
          onChange={(e) => {
            setFull(e.target.value === "full");
            choose("");
          }}
        >
          <option value="full">Full lifecycle</option>
          <option value="pre">Before event</option>
        </select>
      </div>
      <div className="graphTools">
        <input
          aria-label="Search workflow"
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          placeholder="Find work or owner"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            choose("");
          }}
        />
        <select
          aria-label="Graph status"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            choose("");
          }}
        >
          <option value="">All statuses</option>
          {[...new Set(graph.nodes.flatMap((n) => n.flags))].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          aria-label="Relationships"
          value={relation}
          onChange={(e) => setRelation(e.target.value)}
        >
          <option value="workflow">Workflow links</option>
          {Object.entries(labels)
            .filter(([k]) => k !== "stage")
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </select>
        <span>
          {nodes.filter((n) => n.kind !== "anchor").length} of {graph.nodes.length - 3} items
        </span>
      </div>
      <div ref={panel}>
        {!nodes.length ? (
          <p>No matching work.</p>
        ) : mode === 3 || failed ? (
          <div className="graphList">
            {failed && <p>Layout unavailable. Use the list to inspect and edit work.</p>}
            {nodes.map((n) => (
              <button
                type="button"
                key={n.id}
                onClick={() => choose(n.id)}
                aria-pressed={n.id === selected}
              >
                <strong>{n.title}</strong>
                <span>
                  {n.owner} · {n.flags.join(" · ")}
                </span>
                <small>
                  {graph.edges
                    .filter((e) => e.target === n.id && e.kind === "requires")
                    .map((e) => `After ${byId.get(e.source)?.title}`)
                    .join(", ")}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <div ref={canvas} className="graphCanvas">
            {layout ? (
              <ReactFlow
                nodes={cards}
                edges={lines}
                nodeTypes={types}
                nodesDraggable={false}
                nodesFocusable={false}
                edgesFocusable={false}
                elementsSelectable={false}
                deleteKeyCode={null}
                minZoom={0.015}
                maxZoom={1.8}
                onInit={(instance) => {
                  api.current = instance;
                  frameGraph(instance, layout);
                }}
                onConnect={(c) => {
                  if (editing) change(c.source, c.target);
                }}
                onPaneClick={() => choose("")}
              >
                <Background gap={18} color="#cad1e1" />
                <Controls showInteractive={false} />
              </ReactFlow>
            ) : (
              <p>Arranging workflow…</p>
            )}
          </div>
        )}
      </div>
      <div className="graphHint">
        {relation === "workflow" && (
          <>
            <span>━ Prerequisite</span>
            <span style={{ color: colors.stage }}>━ Stage</span>
          </>
        )}
        {editing && mode !== 3
          ? "Drag between handles to add a prerequisite, or select an item."
          : "Select an item to trace its impact."}
      </div>
      {current && (
        <div className="inspect" ref={inspector}>
          <div className="inspectHead">
            <div>
              <small>
                {current.kind} · {current.flags.join(" · ")}
              </small>
              <h3>{current.title}</h3>
              {current.owner} {current.due && ` · ${format(current, zone)}`}{" "}
              {current.rule && ` · ${current.rule}`}
            </div>
            {current.kind !== "anchor" && (
              <button type="button" className="inspectOpen" onClick={() => pick(current.id)}>
                {template ? "Edit item" : "Open details"}
              </button>
            )}
            <button type="button" onClick={() => choose("")}>
              Deselect
            </button>
          </div>
          {relation !== "workflow" &&
            related(
              "Incoming links",
              graph.edges
                .filter((e) => e.kind === relation && e.target === selected)
                .map((e) => e.source),
            )}
          {related("Predecessors", links.predecessors)}
          {related("Downstream impact", links.impact)}
          {current.editable && edit && (
            <div className="graphEdit">
              {needs.map((id) => (
                <button
                  type="button"
                  disabled={busy}
                  key={id}
                  onClick={() => change(id, current.id, true)}
                >
                  Remove {byId.get(id)?.title}
                </button>
              ))}
              <select
                aria-label="New prerequisite"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              >
                <option value="">Choose prerequisite</option>
                {graph.nodes
                  .filter(
                    (n) =>
                      n.kind !== "anchor" &&
                      (!template || n.editable) &&
                      n !== current &&
                      !needs.includes(n.id),
                  )
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title} · {n.owner}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!source || busy}
                onClick={() => change(source, current.id)}
              >
                Add prerequisite
              </button>
            </div>
          )}
          {message && <p role="status">{message}</p>}
        </div>
      )}
    </div>
  );
}
