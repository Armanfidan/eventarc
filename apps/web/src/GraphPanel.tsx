import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import type { Graph } from "../../../packages/workflow/src/graph";
import { request } from "./Team";

const Flow = lazy(() => import("./Flow"));
export type GraphProps = {
  graph: Graph;
  pick: (id: string) => void;
  edit?: (source: string, target: string, remove: boolean) => Promise<void>;
  zone?: string;
  template?: boolean;
};
export function GraphPanel(props: GraphProps) {
  return (
    <Suspense fallback={<p className="graphLoading">Loading graph…</p>}>
      <Flow {...props} />
    </Suspense>
  );
}
export function EventGraph({
  org,
  event,
  revision,
  pick,
  edit,
  zone,
}: {
  org: string;
  event: string;
  revision: number;
  pick: (id: string) => void;
  edit: boolean;
  zone: string;
}) {
  const client = useQueryClient();
  const path = `workflow/events/${event}`;
  const query = useQuery<Graph>({
    queryKey: ["graph", org, event, revision],
    queryFn: () => request(`${path}/graph`, org),
    placeholderData: (prev) => (prev?.id === event ? prev : undefined),
    refetchInterval: 60000,
  });
  if (query.isPending) return <p>Loading lifecycle…</p>;
  if (query.isError)
    return (
      <p role="alert">
        Graph unavailable.{" "}
        <button type="button" onClick={() => query.refetch()}>
          Retry
        </button>
      </p>
    );
  const graph = query.data;
  const change = async (source: string, target: string, remove: boolean) => {
    try {
      await request(
        `${path}/dependencies`,
        org,
        { source, target, revision: graph.revision },
        remove ? "DELETE" : "POST",
      );
    } finally {
      await client.invalidateQueries({ queryKey: ["events", org] });
    }
  };
  return (
    <GraphPanel
      graph={graph}
      zone={zone}
      pick={pick}
      edit={edit && !query.isPlaceholderData ? change : undefined}
    />
  );
}
