import SwiftUI

struct Remote<Value: Decodable, Content: View>: View {
  @Environment(Store.self) var store
  let path: String
  @ViewBuilder var content: (Value) -> Content
  init(_ path: String, @ViewBuilder content: @escaping (Value) -> Content) {
    self.path = path
    self.content = content
  }
  @State private var value: Value?
  @State private var error = false

  func load() async {
    do {
      let data = try await store.data(path)
      if let raw = data as? Value {
        value = raw
      } else {
        value = try JSONDecoder().decode(Value.self, from: data)
      }
      error = false
    } catch { if !Task.isCancelled { self.error = true } }
  }
  var body: some View {
    Group {
      if error {
        ContentUnavailableView {
          Label("Couldn’t load this page", systemImage: "wifi.exclamationmark")
        } actions: {
          Button("Retry") { Task { await load() } }
        }
      } else if let value {
        content(value)
      } else {
        ProgressView()
      }
    }.task { await load() }.refreshable { await load() }
  }
}

struct TaskRow: View {
  let item: Item
  var body: some View {
    HStack(alignment: .top) {
      Image(
        systemName: item.done == true
          ? "checkmark.circle.fill" : item.blocked == true ? "lock.fill" : "circle"
      )
      .foregroundStyle(
        item.done == true ? Color.green : item.blocked == true ? .orange : .secondary)
      VStack(alignment: .leading, spacing: 5) {
        Text(item.title).font(.headline)
        if let people = item.people { Text(people).font(.subheadline).foregroundStyle(.secondary) }
        if let due = item.due {
          Text("Due " + due.prefix(10)).font(.caption).foregroundStyle(.secondary)
        }
        if item.blocked == true {
          Text(item.prerequisite.map { "Waiting for " + $0 } ?? "Blocked").font(.caption)
            .foregroundStyle(.orange)
        }
      }
    }.padding(.vertical, 4)
  }
}

struct Details: View {
  let event: Show
  @State private var failed = false
  var body: some View {
    List {
      Section {
        Label(event.day, systemImage: "calendar")
        Label(event.venue, systemImage: "mappin.and.ellipse")
        if let lifecycle = event.lifecycle {
          NavigationLink {
            Remote("workflow/events/\(event.id)/graph") { (graph: Data) in
              if failed {
                ContentUnavailableView(
                  "Graph unavailable", systemImage: "point.3.connected.trianglepath.dotted")
              } else {
                Lifecycle(graph: graph, zone: lifecycle.zone, failed: $failed)
              }
            }.navigationTitle("Lifecycle").navigationBarTitleDisplayMode(.inline)
          } label: {
            Label("Lifecycle", systemImage: "flowchart")
          }
        }
      }
      Section("Tasks") { ForEach(event.tasks) { TaskRow(item: $0) } }
    }.navigationTitle(event.name)
  }
}

struct Workspace: View {
  let me: Account
  @Environment(Store.self) var store
  @State private var settings = false
  @AppStorage("theme") var theme = "Automatic"
  var body: some View {
    TabView {
      Tab("Events", systemImage: "calendar") {
        NavigationStack {
          Remote("events") { (events: [Show]) in
            List(events) { event in
              NavigationLink {
                Details(event: event)
              } label: {
                VStack(alignment: .leading, spacing: 9) {
                  Text(event.name).font(.title3.bold())
                  Text([event.day, event.venue].joined(separator: " · ")).foregroundStyle(
                    .secondary)
                  if let p = event.progress {
                    ProgressView(value: Double(p), total: 100)
                    Text("\(p)% complete").font(.caption)
                  }
                  if event.draft { Text("Draft").font(.caption.bold()).foregroundStyle(.orange) }
                }.padding(.vertical, 10)
              }
            }.overlay {
              if events.isEmpty { ContentUnavailableView("No events", systemImage: "calendar") }
            }
          }.navigationTitle("Events")
        }
      }
      Tab("My Work", systemImage: "checklist") {
        NavigationStack {
          Remote("me/work") { (work: Work) in
            List(work.tasks, id: \.task.id) { entry in
              NavigationLink {
                Remote("events/" + entry.event.id) { (event: Show) in Details(event: event) }
              } label: {
                VStack(alignment: .leading) {
                  Text(entry.event.name).font(.caption).foregroundStyle(.tint)
                  TaskRow(item: entry.task)
                }
              }
            }.overlay {
              if work.tasks.isEmpty {
                ContentUnavailableView("All caught up", systemImage: "checkmark.circle")
              }
            }
          }.navigationTitle("My Work")
        }
      }
      Tab("Blueprints", systemImage: "square.3.layers.3d") {
        NavigationStack {
          Remote("workflow/blueprints") { (plans: [Plan]) in
            List(plans) { plan in
              NavigationLink {
                List(plan.steps.indices, id: \.self) { i in
                  let step = plan.steps[i]
                  VStack(alignment: .leading, spacing: 5) {
                    Text(step.kind.capitalized).font(.caption).foregroundStyle(.tint)
                    Text(step.title).font(.headline)
                    if let text = step.description, !text.isEmpty {
                      Text(text).foregroundStyle(.secondary)
                    }
                  }
                }.navigationTitle(plan.name)
              } label: {
                VStack(alignment: .leading) {
                  Text(plan.name).font(.headline)
                  Text("Version \(plan.revision) · \(plan.status.capitalized)").foregroundStyle(
                    .secondary)
                }
              }
            }.overlay {
              if plans.isEmpty {
                ContentUnavailableView("No blueprints", systemImage: "square.stack")
              }
            }
          }.navigationTitle("Blueprints")
        }
      }
      Tab("Team", systemImage: "person.2") {
        NavigationStack {
          Remote("team") { (team: Directory) in
            List {
              Section("Members") {
                ForEach(team.members) { member in
                  VStack(alignment: .leading) {
                    Text(member.name).font(.headline)
                    Text(member.email ?? "").foregroundStyle(.secondary)
                  }
                }
              }
              Section("Roles") {
                ForEach(team.roles) { role in
                  DisclosureGroup(role.name) { Text(role.description ?? "No description") }
                }
              }
            }
          }.navigationTitle("Team").toolbar {
            Button {
              settings = true
            } label: {
              if let photo = store.photo {
                Image(uiImage: photo).resizable().scaledToFill().frame(width: 32, height: 32)
                  .clipShape(Circle())
              } else {
                Image(systemName: "person.crop.circle")
              }
            }.accessibilityLabel("Profile and settings")
          }
        }
      }
    }.sheet(isPresented: $settings) {
      NavigationStack {
        Form {
          Section("Profile") {
            Text(me.user.name)
            Text(me.user.email ?? "")
          }
          Picker("Workspace", selection: Bindable(store).org) {
            ForEach(me.organisations) { Text($0.name).tag($0.id) }
          }
          Picker("Appearance", selection: $theme) {
            ForEach(["Automatic", "Light", "Dark"], id: \.self) { Text($0) }
          }
          Button("Sign out", role: .destructive) { Task { await store.logout() } }
        }.navigationTitle("Settings").toolbar { Button("Done") { settings = false } }
      }
    }
  }
}
