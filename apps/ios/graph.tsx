import { createRoot } from "react-dom/client";
import type { Graph } from "../../packages/workflow/src/graph";
import "../web/src/style.css";
import { AppearanceProvider } from "../web/src/Appearance";
import Flow from "../web/src/Flow";

const container = document.getElementById("root");
if (!container) throw Error("Missing graph container");
const root = createRoot(container);
Object.assign(window, {
  renderGraph(graph: Graph, zone: string) {
    root.render(
      <AppearanceProvider>
        <Flow
          openOnTap
          graph={graph}
          zone={zone}
          pick={(id) => Reflect.get(window, "webkit")?.messageHandlers.openItem.postMessage(id)}
        />
      </AppearanceProvider>,
    );
  },
});
