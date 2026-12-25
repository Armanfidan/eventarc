import { useAppearance } from "./Appearance";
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
import { ChevronRight, Layers, Link2, Maximize2, Minimize2, Map as MapIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Relation, trace, type Vertex } from "../../../packages/workflow/src/graph";
import { prerequisiteOption } from "./prerequisiteOption";
import type { GraphProps } from "./GraphPanel";
import { arrange, H, type Layout, visible, W } from "./graphLayout";
import { useGraphExpansion } from "./useGraphExpansion";
import "./graph.css";

const lightColors: Record<Exclude<Relation, "completion" | "requires">, string> = {
  stage: "#97a1b5",
  deadline: "#bd650c",
  contains: "#128474",
};
const darkColors: typeof lightColors = {
  stage: "#98a6c2",
  deadline: "#ffc074",
  contains: "#59dbc2",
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
  lane?: string;
  bridge?: number;
  choose: () => void;
  editing: boolean;
  date: string;
};
function Card({ data }: { data: CardData }) {
  const { n, count, choose, editing, date } = data;
  return (
    <>
      {!!data.bridge && (
        <div className="sharedBridge" aria-hidden="true" style={{ width: data.bridge }}>
          <Link2 />
        </div>
      )}
      <Handle position={Position.Top} type="target" isConnectable={editing && n.editable} />
      <button
        type="button"
        onClick={choose}
        title={data.lane ? `${n.title} · Shared by ${n.owner}` : n.title}
        className="flowNode"
        aria-label={n.title}
        aria-description={data.lane ? `${data.lane} lane · Shared by ${n.owner}` : undefined}
      >
        <span>
          {n.kind === "anchor" ? "Stage" : n.kind}
          {data.lane && ` · Shared ×${n.assignees.length}`} {count > 0 && ` · ${count} inside`}
        </span>
        <strong>{n.title}</strong>
        <small>
          {n.kind === "anchor" || n.flags.includes(n.owner) ? "" : (data.lane ?? n.owner)}
          {date && (n.kind === "anchor" || n.flags.includes(n.owner) ? date : ` · ${date}`)}
        </small>
        <b>{n.flags.filter((flag) => flag !== "Stage").join(" · ")}</b>
      </button>
      <Handle
        position={Position.Bottom}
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
const modes = ["Milestones", "Full workflow", "Role lanes"];
const format = (n: Vertex, zone?: string) =>
  n.due
    ? new Date(n.due).toLocaleDateString("en-GB", {
        timeZone: zone,
        month: "short",
        day: "numeric",
      })
    : "";
export default function Flow({
  graph,
  pick,
  edit,
  zone,
  template,
  openOnTap,
}: GraphProps & { openOnTap?: boolean }) {
  const { mode: theme, accent } = useAppearance();
  const colors = { ...(theme === "dark" ? darkColors : lightColors), requires: accent[theme] };
  const [mode, setMode] = useState(0),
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
  const panel = useTabSlide(mode);
  const view = useGraphExpansion();
  const inspector = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const api = useRef<ReactFlowInstance | null>(null);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const parents = useMemo(
    () =>
      new Map(graph.edges.filter((e) => e.kind === "contains").map((e) => [e.target, e.source])),
    [graph],
  );
  const { nodes, edges, totals } = useMemo(
    () => visible(graph, mode !== 0, full, filter, search.trim(), relation, mode !== 0, mode === 2),
    [graph, mode, full, filter, search, relation],
  );
  const current = byId.get(selected);
  const links = useMemo(() => trace(graph, selected), [graph, selected]);
  const needs = graph.edges
    .filter((e) => e.target === selected && e.kind === "requires")
    .map((e) => e.source);
  const editing = !!edit && relation === "workflow" && !busy;
  useEffect(() => {
    let active = true;
    fail(false);
    if (nodes.length)
      arrange(
        nodes,
        edges,
        mode === 2 ? (full ? "full" : "pre") : false,
        mode !== 0 ? graph.edges : undefined,
      )
        .then((next) => {
          if (active) setLayout(next);
        })
        .catch(() => {
          if (active) fail(true);
        });
    return () => {
      active = false;
    };
  }, [nodes, edges, mode, graph.edges, full]);
  function frameGraph(instance: ReactFlowInstance, scene: Layout) {
    const canvasWidth = view.canvasWidth.current ?? canvas.current?.clientWidth;
    if (!canvasWidth || !scene.positions.size) return;
    const points = [...scene.positions.values()];
    const left = Math.min(...points.map((p) => p.x)),
      right = Math.max(
        ...Array.from(scene.positions, ([id, p]) => p.x + (scene.frames?.get(id)?.width ?? W)),
      );
    const top = Math.min(...points.map((p) => p.y));
    // Keep the first step visible in wide, parallel workflows. Pan down for later stages.
    const width = scene.boundaries?.[0].width ?? right - left;
    const zoom = Math.min(1, Math.max(0.5, (canvasWidth - 32) / width));
    const first = nodes.find((n) => n.kind !== "anchor");
    const focus =
      mode === 0 && first
        ? scene.positions.get(first.id)
        : scene.positions.get(`${graph.id}:conception`);
    let x = (canvasWidth - (right - left) * zoom) / 2 - left * zoom;
    if (focus && (right - left) * zoom > canvasWidth)
      x = Math.min(
        16 - left * zoom,
        Math.max(canvasWidth - 16 - right * zoom, canvasWidth / 2 - (focus.x + W / 2) * zoom),
      );
    let y = 24 - top * zoom;
    if (mode === 2) {
      x = Math.max(12, (canvasWidth - width * zoom) / 2);
      y = 12;
    }
    instance.setViewport({ x, y, zoom });
  }
  useEffect(() => {
    if (!layout) return;
    const center = () => {
      if (api.current) frameGraph(api.current, layout);
    };
    const frame = requestAnimationFrame(center);
    // The blueprint may still be widening when the layout worker finishes.
    const element = canvas.current;
    if (view.expanded || !element?.closest(".lifecycleReveal"))
      return () => cancelAnimationFrame(frame);
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      center();
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [layout, view.expanded]);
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
    } else
      api.current?.fitView({
        nodes: layout?.copies?.get(id) ?? [{ id }],
        duration: reducedMotion() ? 0 : 280,
        maxZoom: 1,
      });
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
  const copies = mode === 2 ? layout?.copies : undefined;
  const originals = new Map<string, string>();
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
      count: totals.get(n.id) ?? 0,
      editing,
      date: format(n, zone),
      choose: () => {
        choose(n.id);
        if (openOnTap && n.kind !== "anchor") pick(n.id);
      },
    };
    const instances = copies?.get(n.id) ?? [{ id: n.id, position, name: undefined }];
    return instances.map(({ id, position, name }, index) => {
      originals.set(id, n.id);
      const next = instances[index + 1];
      return {
        id,
        type: "card",
        position,
        data: { ...data, lane: name, bridge: next ? next.position.x - position.x - W : 0 },
        width: frame?.width ?? W,
        height: frame?.height ?? H,
        zIndex: frame ? (n.kind === "milestone" ? -2 : -1) : 0,
        className: [
          tone,
          frame ? `flowGroup ${n.kind}` : "",
          n.kind === "anchor" ? "anchor" : "workCard",
          selected === n.id ? "chosen" : links.impact.includes(n.id) ? "affected" : "",
        ].join(" "),
      };
    });
  });
  for (const [i, b] of (layout?.bands ?? []).entries())
    cards.unshift({
      id: `lane${i}`,
      type: "band",
      data: { label: b.owner },
      position: { x: b.x, y: 0 },
      width: b.width,
      height: b.height,
      selectable: false,
      connectable: false,
      zIndex: -3,
      className: "lane",
    });
  for (const boundary of layout?.boundaries ?? [])
    cards.push({
      id: `boundary-${boundary.title}`,
      type: "band",
      data: { label: boundary.title },
      position: { x: 0, y: boundary.y - 14 },
      width: boundary.width,
      height: 28,
      selectable: false,
      connectable: false,
      zIndex: -1,
      className: "stageBoundary",
    });
  const lines: Edge[] = edges.map((e) => {
    const lit =
      (e.source === selected || links.impact.includes(e.source)) && links.impact.includes(e.target);
    const color = lit ? accent[theme] : colors[e.kind];
    // Draw each dependency once, joining the nearest pair of cards.
    let source = e.source,
      target = e.target;
    if (copies?.has(source) || copies?.has(target)) {
      const endpoints = (id: string) =>
        copies?.get(id) ?? [{ id, position: layout?.positions.get(id) }];
      let distance = Infinity;
      for (const a of endpoints(e.source)) {
        for (const b of endpoints(e.target)) {
          if (!a.position || !b.position) continue;
          const gap = Math.abs(a.position.x - b.position.x);
          if (gap < distance) {
            distance = gap;
            source = a.id;
            target = b.id;
          }
        }
      }
    }
    return {
      ...e,
      source,
      target,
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
    if (mode === 2) ids = ids.filter((id) => byId.get(id)?.kind !== "anchor");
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
    <div className="graphSlot" ref={view.slot}>
      <div className="graphUI" ref={view.panel}>
        <div className="graphTop">
          <div className="graphModes">
            {modes.map((m, i) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === i}
                onClick={() => {
                  setMode(i);
                  choose("");
                }}
              >
                {i === 0 ? <Layers /> : i === 2 ? <MapIcon /> : null}
                {m}
              </button>
            ))}
          </div>
          <div className="graphActions">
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
            <button
              ref={view.button}
              type="button"
              className="graphExpand"
              onClick={view.toggle}
              aria-label={view.expanded ? "Restore lifecycle" : "Expand lifecycle"}
              title={view.expanded ? "Restore lifecycle (Esc)" : "Expand lifecycle"}
            >
              {view.expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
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
        <div ref={panel} className="graphPanel">
          {!nodes.length ? (
            <p>No matching work.</p>
          ) : failed ? (
            <p role="alert">Layout unavailable. Try another lifecycle view.</p>
          ) : (
            <div ref={canvas} className="graphCanvas">
              {layout ? (
                <ReactFlow
                  forceColorMode={theme}
                  proOptions={{ hideAttribution: true }}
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
                    const from = originals.get(c.source),
                      to = originals.get(c.target);
                    if (editing && from && to && from !== to) change(from, to);
                  }}
                  onPaneClick={() => choose("")}
                >
                  <Background gap={18} color={theme === "dark" ? "#49516b" : "#cad1e1"} />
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
              {mode === 2 ? (
                <span className="boundaryKey">Stage boundary</span>
              ) : (
                <span style={{ color: colors.stage }}>━ Stage</span>
              )}
            </>
          )}
          {editing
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
                <button
                  type="button"
                  className="inspectOpen"
                  onClick={() => view.restore(() => pick(current.id))}
                >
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
                        prerequisiteOption(
                          current.kind,
                          parents.get(current.id),
                          n.kind,
                          parents.get(n.id),
                          n.id,
                          (id) => byId.get(id)?.kind,
                        ) &&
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
    </div>
  );
}
