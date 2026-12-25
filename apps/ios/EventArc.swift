import SwiftUI
import WebKit

struct Entity: Decodable, Identifiable {
  let id, name: String
  let email, permission, description, photo: String?
}
struct Account: Decodable {
  let user: Entity
  let organisations: [Entity]
}
struct Directory: Decodable { let roles, members: [Entity] }
struct Item: Decodable, Identifiable {
  let id, title: String
  let due, people, prerequisite, description: String?
  let done, blocked: Bool?
}
struct Show: Decodable, Identifiable {
  struct Lifecycle: Decodable { let zone: String }
  let id, name, day, venue: String
  let progress: Int?
  let draft: Bool
  let tasks: [Item]
  let lifecycle: Lifecycle?
}
struct Work: Decodable {
  struct Entry: Decodable {
    let event: Entity
    let task: Item
  }
  let tasks: [Entry]
}
struct Plan: Decodable, Identifiable {
  struct Step: Decodable {
    let title, kind: String
    let description: String?
  }
  let id, name, status: String
  let revision: Int
  let steps: [Step]
}

@MainActor @Observable final class Store {
  static let site = URL(string: "https://eventarc.vercel.app")!
  let cookies = WKWebsiteDataStore.default().httpCookieStore
  var account: Account?
  var org = ""
  var message: String?
  var ready = false
  var photo: UIImage?
  private let session = URLSession(configuration: .ephemeral)

  func data(_ path: String, post: Bool = false) async throws -> Data {
    var request = URLRequest(url: Self.site.appending(path: "api/v1/" + path))
    let active = await cookies.allCookies().filter {
      $0.name == "eventarc_session" && $0.domain == Self.site.host()
    }
    request.httpShouldHandleCookies = false
    request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: active)
    request.setValue(org, forHTTPHeaderField: "x-organisation")
    if post {
      request.httpMethod = "POST"
      request.setValue(Self.site.absoluteString, forHTTPHeaderField: "Origin")
    }
    let (data, response) = try await session.data(for: request)
    let code = (response as? HTTPURLResponse)?.statusCode
    if code == 401 {
      account = nil
      throw URLError(.userAuthenticationRequired)
    }
    guard code == 200 else { throw URLError(.badServerResponse) }
    return data
  }

  func refresh() async {
    defer { ready = true }
    do {
      let me = try JSONDecoder().decode(Account.self, from: await data("me"))
      org = me.organisations.first(where: { $0.id == org })?.id ?? me.organisations.first?.id ?? ""
      account = me
      message = nil
      photo = nil
      if let id = me.user.photo, let bytes = try? await data("images/" + id) {
        photo = UIImage(data: bytes)
      }
    } catch let e as URLError where e.code == .userAuthenticationRequired {
      message = nil
    } catch { message = "Couldn’t connect to eventArc." }
  }

  func logout() async {
    _ = try? await data("logout", post: true)
    for cookie in await cookies.allCookies() where cookie.domain == Self.site.host() {
      await withCheckedContinuation { continuation in
        cookies.delete(cookie) { continuation.resume() }
      }
    }
    account = nil
    photo = nil
    org = ""
  }
}

@main struct EventArc: App {
  @State private var store = Store()
  @State private var login = false
  @AppStorage("theme") var theme = "Automatic"
  var body: some Scene {
    WindowGroup {
      Group {
        if !store.ready {
          ProgressView()
        } else if let me = store.account {
          if store.org.isEmpty {
            ContentUnavailableView {
              Label("No workspace", systemImage: "building.2")
            } actions: {
              Link("Create on the web", destination: Store.site)
              Button("Refresh") { Task { await store.refresh() } }
              Button("Sign out") { Task { await store.logout() } }
            }
          } else {
            Workspace(me: me).id(store.org)
          }
        } else {
          VStack(spacing: 24) {
            Image(systemName: "rainbow").font(.system(size: 72)).foregroundStyle(.tint)
            HStack(spacing: 0) {
              Text("eventArc")
              Text(".").foregroundStyle(.blue)
            }.font(.largeTitle.bold())
            if let error = store.message {
              Text(error)
              Button("Retry") { Task { await store.refresh() } }
            }
            Button("Sign in") { login = true }.buttonStyle(.glassProminent).controlSize(.large)
          }
          .sheet(isPresented: $login, onDismiss: { Task { await store.refresh() } }) {
            NavigationStack {
              Login { login = false }.navigationTitle("Sign in").navigationBarTitleDisplayMode(
                .inline
              )
              .toolbar { Button("Cancel") { login = false } }
            }
          }
        }
      }.environment(store).task { await store.refresh() }
        .preferredColorScheme(theme == "Automatic" ? nil : theme == "Dark" ? .dark : .light)
    }
  }
}

struct Login: UIViewRepresentable {
  let finish: () -> Void
  class Delegate: NSObject, WKNavigationDelegate {
    let finish: () -> Void
    init(_ finish: @escaping () -> Void) { self.finish = finish }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      if webView.url?.host() == Store.site.host(), webView.url?.path == "/" { finish() }
    }
  }
  func makeCoordinator() -> Delegate { Delegate(finish) }
  func makeUIView(context: Context) -> WKWebView {
    let web = WKWebView()
    web.navigationDelegate = context.coordinator
    web.load(URLRequest(url: Store.site.appending(path: "api/v1/auth/login")))
    return web
  }
  func updateUIView(_ uiView: WKWebView, context: Context) {}
}
