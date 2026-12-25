import SwiftUI
import WebKit

struct Lifecycle: UIViewRepresentable {
  let graph: Data
  let zone: String
  @Binding var failed: Bool
  @MainActor class Renderer: NSObject, WKNavigationDelegate {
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
