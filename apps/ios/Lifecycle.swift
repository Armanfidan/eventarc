import SwiftUI
import WebKit

struct Lifecycle: UIViewRepresentable {
  let pick: (String) -> Void
  let graph: Data
  let zone: String
  @Binding var failed: Bool
  @MainActor class Renderer: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    func userContentController(
      _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
    ) {
      if message.frameInfo.isMainFrame, let id = message.body as? String { parent.pick(id) }
    }

    let parent: Lifecycle
    init(_ parent: Lifecycle) { self.parent = parent }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      Task {
        do {
          let payload = try JSONSerialization.jsonObject(with: parent.graph)
          _ = try await webView.callAsyncJavaScript(
            "window.renderGraph(graph, zone)",
            arguments: ["graph": payload, "zone": parent.zone], in: nil, contentWorld: .page)
        } catch { parent.failed = true }
      }
    }
  }
  func makeCoordinator() -> Renderer { Renderer(self) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.add(context.coordinator, name: "openItem")
    config.websiteDataStore = .nonPersistent()
    let view = WKWebView(frame: .zero, configuration: config)
    view.navigationDelegate = context.coordinator
    if let url = Bundle.main.url(forResource: "graph", withExtension: "html") {
      view.loadFileURL(url, allowingReadAccessTo: url)
    } else {
      Task { failed = true }
    }
    return view
  }
  func updateUIView(_ view: WKWebView, context: Context) {}
}

struct GraphView: View {
  let event: Show
  let life: Show.Lifecycle
  let pick: (Item) -> Void
  @State private var failed = false
  var body: some View {
    Remote("workflow/events/" + event.id + "/graph") { (graph: Data) in
      if failed {
        ContentUnavailableView("Graph unavailable", systemImage: "flowchart")
      } else {
        Lifecycle(
          pick: { id in if let item = life.nodes.first(where: { $0.id == id }) { pick(item) } },
          graph: graph, zone: life.zone, failed: $failed
        ).id(life.revision)
      }
    }.id(life.revision)
  }
}
