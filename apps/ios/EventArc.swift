import SwiftUI
import WebKit

struct Entity: Decodable, Identifiable {
  let id, name: String
  let email, permission, description, photo: String?
  let roles: [String]?
}
struct Account: Decodable {
  let user: Entity
  let organisations: [Entity]
}
struct Directory: Decodable { let roles, members: [Entity] }
struct Item: Decodable, Identifiable {
  let id, title: String
  let group: String?
  let due, people, prerequisite, description: String?
  let done, blocked, overdue, mine, pending, canStart, canRelease, canComplete: Bool?
  let kind, mode, claimant, owner, role, priority, completedBy: String?
  let needs: [Int]?
  let completionFields, members, extraRoles, blockers: [String]?
  let subtasks: [Check]?

}
struct Show: Decodable, Identifiable {
  struct Lifecycle: Decodable {
    let zone, start, state, blueprint, description, owner: String
    let end, coverImage: String?
    let nodes: [Item]
    let revision: Int
    let fields: [Field]
    let custom: [String: Answer]
    var active: Bool { ["active", "delivered"].contains(state) }
    var timezone: TimeZone { TimeZone(identifier: zone) ?? .current }
  }
  let days: Int
  let id, name, day, venue: String
  let progress: Int?
  let draft: Bool
  let tasks: [Item]
  let lifecycle: Lifecycle?
}
struct Work: Decodable {
  struct Event: Decodable {
    let id, name, zone: String
  }
  struct Ping: Decodable, Identifiable {
    let event: Event
    let id, item, name: String
    let note: String?
  }
  let pings: [Ping]
  struct Entry: Decodable {
    let event: Event
    let task: Item
  }
  let tasks: [Entry]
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

  var changes = 0
  var admin: Bool {
    account?.organisations.contains {
      $0.id == org && ["admin", "owner"].contains($0.permission ?? "")
    } == true
  }
  func data(_ path: String, post: Bool = false, body: [String: Any]? = nil) async throws -> Data {
    let parts = path.split(separator: "?", maxSplits: 1)
    var url = Self.site.appending(path: "api/v1/" + String(parts[0]))
    if parts.count == 2 {
      guard let resolved = URL(string: "?" + parts[1], relativeTo: url) else {
        throw URLError(.badURL)
      }
      url = resolved.absoluteURL
    }
    var request = URLRequest(url: url)
    let active = await cookies.allCookies().filter {
      $0.name == "eventarc_session" && $0.domain == Self.site.host()
    }
    request.httpShouldHandleCookies = false
    request.allHTTPHeaderFields = HTTPCookie.requestHeaderFields(with: active)
    request.setValue(org, forHTTPHeaderField: "x-organisation")
    if let body {
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    }
    if post || body != nil {
      request.httpMethod = "POST"
      request.setValue(Self.site.absoluteString, forHTTPHeaderField: "Origin")
    }
    let (data, response) = try await session.data(for: request)
    let code = (response as? HTTPURLResponse)?.statusCode
    if code == 401 {
      account = nil
      throw URLError(.userAuthenticationRequired)
    }
    guard let code, (200..<300).contains(code) else {
      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
      throw AppFailure(
        message: object?["message"] as? String ?? "Unable to save or load data. Please refresh.")
    }
    if body != nil { changes += 1 }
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

struct AppFailure: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}
struct Check: Codable {
  let title: String
  var done: Bool
}
struct Field: Codable, Identifiable {
  let key, label, type: String
  let required: Bool
  let options: [String]?
  var preset: String?
  var id: String { key }
  var custom: Bool {
    !["name", "day", "time", "end", "zone", "description", "venue", "cover"].contains(key)
  }
}
enum Answer: Decodable {
  case string(String)
  case number(Double)
  case bool(Bool)
  case list([String])
  case empty
  init(from decoder: Decoder) throws {
    let v = try decoder.singleValueContainer()
    if let x = try? v.decode(String.self) {
      self = .string(x)
    } else if let x = try? v.decode(Double.self) {
      self = .number(x)
    } else if let x = try? v.decode(Bool.self) {
      self = .bool(x)
    } else if let x = try? v.decode([String].self) {
      self = .list(x)
    } else {
      self = .empty
    }
  }
  var text: String {
    switch self {
    case .string(let s): s
    case .number(let n): String(n)
    case .bool(let b): b ? "true" : "false"
    case .list(let list): list.joined(separator: ", ")
    case .empty: ""
    }
  }
}
func instant(_ value: String?) -> Date? {
  guard let value else { return nil }
  return (try? Date(value, strategy: .iso8601.time(includingFractionalSeconds: true)))
    ?? (try? Date(value, strategy: .iso8601))
}
func display(_ value: String?, _ zone: TimeZone) -> String {
  guard let date = instant(value) else { return value ?? "" }
  var style = Date.FormatStyle(date: .abbreviated, time: .shortened)
  style.timeZone = zone
  return date.formatted(style)
}
func wallTime(_ date: Date, _ zone: TimeZone, _ pattern: String) -> String {
  let f = DateFormatter()
  f.locale = Locale(identifier: "en_US_POSIX")
  f.timeZone = zone
  f.dateFormat = pattern
  return f.string(from: date)
}
struct Activity: Decodable, Identifiable {
  let id, created, name, action: String
  let title, note: String?
}
