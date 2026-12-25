import PhotosUI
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
    }.task(id: store.changes) { await load() }.refreshable { await load() }
  }
}

struct TaskRow: View {
  let item: Item
  var zone: TimeZone = .current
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
        if let people = item.owner ?? item.people {
          Text(people).font(.subheadline).foregroundStyle(.secondary)
        }
        if let kind = item.kind, kind != "task" {
          Text(kind.capitalized).font(.caption.bold()).foregroundStyle(.tint)
        }
        if let due = item.due {
          Text("Due " + display(due, zone)).font(.caption).foregroundStyle(
            item.overdue == true ? Color.red : .secondary)
        }
        if item.blocked == true {
          Text(item.prerequisite.map { "Waiting for " + $0 } ?? "Blocked").font(.caption)
            .foregroundStyle(.orange)
        }
      }
    }.padding(.vertical, 4)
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
        NavigationStack { Events() }
      }
      Tab("My Work", systemImage: "checklist") {
        NavigationStack { MyWork() }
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

struct Artwork: View {
  @Environment(Store.self) var store
  let event: Show
  @State private var photo: UIImage?
  var body: some View {
    GeometryReader { size in
      ZStack {
        LinearGradient(
          colors: [
            Color(red: 0.07, green: 0.14, blue: 0.32), Color(red: 0.17, green: 0.38, blue: 0.69),
          ], startPoint: .topLeading, endPoint: .bottomTrailing)
        Canvas { c, s in
          var path = Path()
          for x in stride(from: 0.0, through: s.width, by: 16) {
            path.move(to: .init(x: x, y: 0))
            path.addLine(to: .init(x: x, y: s.height))
          }
          for y in stride(from: 0.0, through: s.height, by: 16) {
            path.move(to: .init(x: 0, y: y))
            path.addLine(to: .init(x: s.width, y: y))
          }
          c.stroke(path, with: .color(.white.opacity(0.13)))
          for i in 0..<5 {
            let r = s.width * 0.24 + CGFloat(i) * 15
            c.stroke(
              Path(
                ellipseIn: CGRect(
                  x: s.width * 0.78 - r, y: s.height - r, width: r * 2, height: r * 2)),
              with: .color(.white.opacity(0.34)), lineWidth: 1.5)
          }
        }
        if let photo { Image(uiImage: photo).resizable().scaledToFill() }
        LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: .top, endPoint: .bottom)
      }.frame(width: size.size.width, height: size.size.height).clipped()
    }.overlay(alignment: .bottomLeading) {
      VStack(alignment: .leading, spacing: 5) {
        Text(
          event.draft
            ? "Draft"
            : event.days == 0 ? "Today" : event.days > 0 ? "In \(event.days) days" : "Past event"
        ).font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5).background(
          .white.opacity(0.18), in: Capsule())
        Text(event.name).font(.title2.bold()).lineLimit(2)
        Text(
          [event.lifecycle.map { display($0.start, $0.timezone) } ?? event.day, event.venue].filter
          { !$0.isEmpty }.joined(separator: " · ")
        ).font(.subheadline)
      }.foregroundStyle(.white).padding()
    }.task(id: event.lifecycle?.coverImage) {
      photo = nil
      if let id = event.lifecycle?.coverImage, let bytes = try? await store.data("images/" + id) {
        photo = UIImage(data: bytes)
      }
    }
  }
}
struct Events: View {
  @Environment(Store.self) var store
  @State private var search = ""
  @State private var filter = "Upcoming"
  @State private var create = false
  @State private var opened: String?
  let filters = ["Upcoming", "Past", "Drafts"]
  func filtered(_ events: [Show]) -> [Show] {
    events.filter { e in
      let group = e.draft ? "Drafts" : e.days < 0 ? "Past" : "Upcoming"
      return filter == group
        && (search.isEmpty || (e.name + " " + e.venue).localizedCaseInsensitiveContains(search))
    }.sorted { filter == "Past" ? $0.day > $1.day : $0.day < $1.day }
  }
  var body: some View {
    Remote("events") { (events: [Show]) in
      ScrollView {
        LazyVStack(spacing: 18) {
          Picker("Events", selection: $filter) { ForEach(filters, id: \.self) { Text($0) } }
            .pickerStyle(.segmented)
          let shown = filtered(events)
          if shown.isEmpty {
            ContentUnavailableView(
              "No matching events", systemImage: "calendar",
              description: Text("Try a different filter or search."))
          }
          ForEach(shown) { e in
            NavigationLink(value: e.id) {
              VStack(spacing: 0) {
                Artwork(event: e).frame(height: 184)
                HStack {
                  ProgressView(value: Double(e.progress ?? 0), total: 100)
                  Text("\(e.progress ?? 0)%").font(.caption.bold()).monospacedDigit()
                }.padding()
              }.background(
                Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 24)
              ).clipShape(RoundedRectangle(cornerRadius: 24))
            }.buttonStyle(.plain)
          }
        }.padding().padding(.bottom, 60)
      }.background(Color(.systemGroupedBackground))
    }.navigationTitle("Events").searchable(text: $search, prompt: "Event or venue")
      .overlay(alignment: .bottomTrailing) {
        if store.admin {
          Button {
            create = true
          } label: {
            Image(systemName: "plus").font(.title2.bold()).frame(width: 44, height: 44)
          }.buttonStyle(.glassProminent).buttonBorderShape(.circle).accessibilityLabel(
            "Create event"
          ).padding()
        }
      }
      .navigationDestination(for: String.self) { id in EventDestination(id: id) }
      .navigationDestination(item: $opened) { id in EventDestination(id: id) }
      .sheet(isPresented: $create) {
        NavigationStack {
          Remote("workflow/blueprints") { (plans: [Plan]) in
            NewEvent(plans: plans.filter { $0.status == "published" }) { id in
              filter = "Drafts"
              search = ""
              create = false
              opened = id
            }
          }.navigationTitle("New event").navigationBarTitleDisplayMode(.inline).toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { create = false } }
          }
        }
      }
  }
}
struct EventDestination: View {
  let id: String
  var body: some View { Remote("events/" + id) { (event: Show) in Details(event: event) } }
}
struct Details: View {
  let focusID: String?
  init(event: Show, focusID: String? = nil) {
    self.event = event
    self.focusID = focusID
    _tab = State(initialValue: focusID == nil ? "Overview" : "Tasks")
  }
  let event: Show
  @Environment(Store.self) var store
  @State private var tab = "Overview"
  @State private var selected: Item?
  @State private var publish = false
  @State private var schedule = false
  @State private var busy = false
  @State private var failure: String?
  @State private var full = false
  @State private var expandedItem: Item?
  let tabs = ["Overview", "Timeline", "Lifecycle", "Tasks", "Details", "Activity"]
  var body: some View {
    Group {
      if let life = event.lifecycle {
        List {
          Artwork(event: event).frame(height: 208).listRowInsets(EdgeInsets()).listRowBackground(
            Color.clear)
          Section {
            section(life)
          } header: {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack {
                ForEach(tabs, id: \.self) { name in
                  Button(name) { withAnimation { tab = name } }.font(.subheadline.bold()).padding(
                    .horizontal, 11
                  ).padding(.vertical, 8)
                    .foregroundStyle(name == tab ? Color.white : Color.accentColor).background(
                      name == tab ? Color.accentColor : .clear, in: Capsule())
                }
              }
            }.textCase(nil).padding(.vertical, 6)
          }
        }.listSectionSpacing(12)
          .environment(\.defaultMinListRowHeight, 44)
          .toolbar {
            if store.admin && !["closed", "cancelled"].contains(life.state) {
              Menu {
                if event.draft {
                  Button("Publish event", systemImage: "paperplane") { publish = true }
                }
                Button("Reschedule", systemImage: "calendar.badge.clock") { schedule = true }
              } label: {
                Image(systemName: "ellipsis")
              }.disabled(busy)
            }
          }
          .confirmationDialog(
            "Publish this event and notify assignees?", isPresented: $publish,
            titleVisibility: .visible
          ) {
            Button("Publish event") {
              busy = true
              Task {
                defer { busy = false }
                do { _ = try await store.data("events/" + event.id + "/publish", body: [:]) } catch
                { failure = error.localizedDescription }
              }
            }
          }
          .sheet(isPresented: $schedule) { Schedule(event: event, life: life) }
          .sheet(item: $selected) { item in
            TaskPanel(event: event, life: life, item: item).presentationDetents([.medium, .large])
              .presentationDragIndicator(.visible)
          }
          .fullScreenCover(isPresented: $full) {
            NavigationStack {
              GraphView(event: event, life: life) { expandedItem = $0 }.toolbar {
                Button("Done") { full = false }
              }.navigationTitle("Lifecycle").navigationBarTitleDisplayMode(.inline)
            }.sheet(item: $expandedItem) { item in TaskPanel(event: event, life: life, item: item) }
          }
      } else {
        List(event.tasks) { TaskRow(item: $0) }
      }
    }.navigationTitle(event.name).navigationBarTitleDisplayMode(.inline)
      .alert(
        "Couldn’t publish",
        isPresented: Binding(get: { failure != nil }, set: { _ in failure = nil })
      ) {
        Button("OK") {}
      } message: {
        Text(failure ?? "")
      }
  }
  @ViewBuilder func rows(_ items: [Item]) -> some View {
    if items.isEmpty { Text("Nothing here yet").foregroundStyle(.secondary) }
    ForEach(items) { n in
      Button {
        selected = n
      } label: {
        TaskRow(item: n, zone: event.lifecycle?.timezone ?? .current).frame(
          maxWidth: .infinity, alignment: .leading
        ).contentShape(Rectangle())
      }.buttonStyle(.plain)
    }
  }
  @ViewBuilder func section(_ life: Show.Lifecycle) -> some View {
    let tasks = life.nodes.filter { $0.kind == "task" }
    let open = tasks.filter { $0.done != true }.sorted { ($0.due ?? "") < ($1.due ?? "") }
    switch tab {
    case "Overview":
      HStack {
        metric("\(event.progress ?? 0)%", "Complete", .blue)
        Divider()
        metric("\(open.filter{$0.overdue==true}.count)", "Overdue", .red)
        Divider()
        metric("\(open.filter{$0.blocked==true}.count)", "Blocked", .orange)
      }
      ProgressView(value: Double(event.progress ?? 0), total: 100)
      Text("Upcoming deadlines").font(.headline)
      rows(Array(open.prefix(5)))
      Text("Milestones").font(.headline)
      rows(life.nodes.filter { $0.kind == "milestone" })
    case "Timeline":
      let groups = Dictionary(
        grouping: life.nodes,
        by: { wallTime(instant($0.due) ?? .distantFuture, life.timezone, "yyyy-MM-dd") })
      ForEach(groups.keys.sorted(), id: \.self) { day in
        Text(day).font(.headline).foregroundStyle(.tint)
        rows((groups[day] ?? []).sorted { ($0.due ?? "") < ($1.due ?? "") })
      }
    case "Lifecycle":
      Button("Full screen", systemImage: "arrow.up.left.and.arrow.down.right") { full = true }
      GraphView(event: event, life: life) { selected = $0 }.frame(height: 560).listRowInsets(
        EdgeInsets())
    case "Tasks":
      if let focus = life.nodes.first(where: { $0.id == focusID }) {
        Text("From My Work").font(.headline).foregroundStyle(.tint)
        rows([focus])
        Text("Other tasks").font(.headline)
        rows(life.nodes.filter { $0.id != focus.id })
      } else {
        rows(life.nodes)
      }
    case "Details":
      LabeledContent("Status", value: life.state.capitalized)
      LabeledContent("Start", value: display(life.start, life.timezone))
      if let end = life.end { LabeledContent("End", value: display(end, life.timezone)) }
      LabeledContent("Time zone", value: life.zone)
      LabeledContent("Venue", value: event.venue)
      LabeledContent("Blueprint", value: life.blueprint)
      LabeledContent("Created by", value: life.owner)
      if !life.description.isEmpty { Text(life.description) }
      ForEach(life.fields.filter { $0.custom }) { field in
        LabeledContent(field.label, value: life.custom[field.key]?.text ?? "—").textSelection(
          .enabled)
      }
    default:
      Remote("workflow/history/" + event.id) { (entries: [Activity]) in
        if entries.isEmpty { Text("No activity yet") }
        ForEach(entries) { entry in
          VStack(alignment: .leading, spacing: 5) {
            Text(
              entry.name + " · " + entry.action.replacingOccurrences(of: ".", with: " ").capitalized
            ).font(.headline)
            if let title = entry.title { Text(title) }
            if let note = entry.note { Text(note) }
            Text(display(entry.created, life.timezone)).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }
  }
  func metric(_ value: String, _ title: String, _ color: Color) -> some View {
    VStack {
      Text(value).font(.title2.bold()).foregroundStyle(color)
      Text(title).font(.caption)
    }.frame(maxWidth: .infinity)
  }
}

struct FieldInputs: View {
  let fields: [Field]
  @Binding var values: [String: String]
  var body: some View {
    ForEach(fields) { f in
      let text = $values.field(f.key)
      switch f.type {
      case "checkbox":
        Toggle(
          f.label,
          isOn: Binding(
            get: { text.wrappedValue == "true" }, set: { text.wrappedValue = String($0) }))
      case "select":
        Picker(f.label, selection: text) {
          Text("Choose").tag("")
          ForEach(f.options ?? [], id: \.self) { Text($0) }
        }
      case "multiselect":
        DisclosureGroup(f.label) {
          ForEach(f.options ?? [], id: \.self) { option in
            Toggle(
              option,
              isOn: Binding(
                get: { text.wrappedValue.components(separatedBy: ", ").contains(option) },
                set: { on in
                  var parts = text.wrappedValue.components(separatedBy: ", ").filter {
                    !$0.isEmpty && $0 != option
                  }
                  if on { parts.append(option) }
                  text.wrappedValue = parts.joined(separator: ", ")
                }))
          }
        }
      default:
        VStack(alignment: .leading) {
          Text(f.label).font(.caption).foregroundStyle(.secondary)
          TextField(
            f.type == "date"
              ? "YYYY-MM-DD" : f.type == "datetime-local" ? "YYYY-MM-DDTHH:mm" : f.label,
            text: text, axis: .vertical
          ).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(
            f.type == "url" ? .URL : .default)
        }
      }
    }
  }
  static func payload(_ fields: [Field], _ values: [String: String], required: Bool = false) throws
    -> [String: Any]
  {
    var result: [String: Any] = [:]
    for f in fields {
      let text = (values[f.key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let error = AppFailure(message: "Check " + f.label)
      if (f.required || required) && (text.isEmpty || (f.type == "checkbox" && text != "true")) {
        throw error
      }
      if f.type == "checkbox" {
        result[f.key] = text == "true"
      } else if !text.isEmpty {
        switch f.type {
        case "number", "currency":
          guard let n = Double(text), n.isFinite else { throw error }
          result[f.key] = n
        case "multiselect": result[f.key] = text.components(separatedBy: ", ")
        default: result[f.key] = text
        }
      }
    }
    return result
  }
}

struct NewEvent: View {
  let plans: [Plan]
  let created: (String) -> Void
  @State private var cover: PhotosPickerItem?
  func coverData(_ item: PhotosPickerItem) async throws -> String {
    let problem = AppFailure(message: "Choose a smaller image or remove the cover.")
    guard let raw = try await item.loadTransferable(type: Data.self), let image = UIImage(data: raw)
    else { throw problem }
    let factor = min(1, 1280 / max(image.size.width, image.size.height))
    let size = CGSize(width: image.size.width * factor, height: image.size.height * factor)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let scaled = UIGraphicsImageRenderer(size: size, format: format).image { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
    for quality in [0.82, 0.65, 0.45, 0.3] {
      if let jpeg = scaled.jpegData(compressionQuality: quality), jpeg.count <= 600000 {
        return "data:image/jpeg;base64," + jpeg.base64EncodedString()
      }
    }
    throw problem
  }
  @Environment(Store.self) var store
  @State private var chosen = ""
  @State private var values: [String: String] = [:]
  @State private var start = Date()
  @State private var end = Date()
  @State private var includeEnd = false
  @State private var busy = false
  @State private var failure = ""
  var plan: Plan? { plans.first { $0.id == chosen } }
  var zone: TimeZone { TimeZone(identifier: values["zone"] ?? "") ?? .current }
  func select(_ id: String) {
    guard let p = plans.first(where: { $0.id == id }) else { return }
    values = Dictionary(uniqueKeysWithValues: p.fields.map { ($0.key, $0.preset ?? "") })
    if values["zone", default: ""].isEmpty { values["zone"] = "Europe/London" }
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = zone
    f.dateFormat = "yyyy-MM-dd'T'HH:mm"
    let day =
      values["day", default: ""].isEmpty ? wallTime(Date(), zone, "yyyy-MM-dd") : values["day"]!
    start = f.date(from: day + "T" + (values["time"] ?? "20:00")) ?? Date()
    let presetEnd = f.date(from: values["end"] ?? "")
    end = presetEnd ?? start.addingTimeInterval(14400)
    includeEnd = presetEnd != nil || p.fields.contains { $0.key == "end" && $0.required }
  }
  var body: some View {
    Form {
      if plans.isEmpty {
        Text("Publish a blueprint on the web to create an event.")
      } else {
        Picker("Blueprint", selection: $chosen) {
          ForEach(plans) { Text("\($0.name) · v\($0.revision)").tag($0.id) }
        }
        if let plan {
          Section("Event") {
            PhotosPicker(
              cover == nil ? "Add cover" : "Change cover", selection: $cover, matching: .images)
            if cover != nil { Button("Remove cover", role: .destructive) { cover = nil } }
            TextField("Name", text: $values.field("name"))
            TextField("Venue", text: $values.field("venue"))
            TextField("Description", text: $values.field("description"), axis: .vertical)
          }
          Section("Schedule") {
            Picker("Time zone", selection: $values.field("zone")) {
              ForEach(TimeZone.knownTimeZoneIdentifiers, id: \.self) { Text($0) }
            }
            DatePicker("Start", selection: $start)
            Toggle("Set end", isOn: $includeEnd)
            if includeEnd { DatePicker("End", selection: $end) }
          }.environment(\.timeZone, zone)
          FieldInputs(fields: plan.fields.filter { $0.custom }, values: $values)
          if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
          Button("Create draft") { save(plan) }.disabled(
            values["name", default: ""].trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }.disabled(busy).interactiveDismissDisabled(busy)
      .onAppear { if chosen.isEmpty { chosen = plans.first?.id ?? "" } }
      .onChange(of: chosen) { _, id in select(id) }
  }
  func save(_ plan: Plan) {
    busy = true
    Task {
      defer { busy = false }
      do {
        var body: [String: Any] = [
          "organisation": store.org, "version": plan.id, "name": values["name"] ?? "",
          "venue": values["venue"] ?? "", "description": values["description"] ?? "",
          "day": wallTime(start, zone, "yyyy-MM-dd"), "time": wallTime(start, zone, "HH:mm"),
          "zone": zone.identifier, "cover": 0,
          "custom": try FieldInputs.payload(plan.fields.filter { $0.custom }, values),
        ]
        if includeEnd { body["end"] = wallTime(end, zone, "yyyy-MM-dd'T'HH:mm") }
        if let cover { body["coverImage"] = try await coverData(cover) }
        let result = try await store.data("events", body: body)
        struct Created: Decodable { let id: String }
        created(try JSONDecoder().decode(Created.self, from: result).id)
      } catch { failure = error.localizedDescription }
    }
  }
}

struct Schedule: View {
  let event: Show
  let life: Show.Lifecycle
  @Environment(Store.self) var store
  @Environment(\.dismiss) var dismiss
  @State private var start = Date()
  @State private var end = Date()
  @State private var includeEnd = false
  @State private var failure = ""
  @State private var busy = false
  var body: some View {
    NavigationStack {
      Form {
        Section(life.zone) {
          DatePicker("Start", selection: $start)
          Toggle("Set end", isOn: $includeEnd)
          if includeEnd { DatePicker("End", selection: $end) }
        }.environment(\.timeZone, life.timezone)
        Text("Relative deadlines will move with the event. Manually set deadlines stay fixed.")
        if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
        Button("Save schedule") {
          busy = true
          Task {
            defer { busy = false }
            do {
              var body: [String: Any] = [
                "action": "reschedule", "event": event.id, "revision": life.revision,
                "start": start.ISO8601Format(),
              ]
              if includeEnd { body["end"] = end.ISO8601Format() }
              _ = try await store.data("workflow/action", body: body)
              dismiss()
            } catch { failure = error.localizedDescription }
          }
        }.disabled(includeEnd && end <= start)
      }.disabled(busy).navigationTitle("Reschedule").toolbar { Button("Cancel") { dismiss() } }
    }.onAppear {
      start = instant(life.start) ?? Date()
      end = instant(life.end) ?? start.addingTimeInterval(14400)
      includeEnd = life.end != nil
    }
  }
}

struct TaskPanel: View {
  var showEvent: (() -> Void)? = nil
  let event: Show
  let life: Show.Lifecycle
  let item: Item
  @Environment(Store.self) var store
  @Environment(\.dismiss) var dismiss
  @State private var busy = false
  @State private var failure = ""
  @State private var checklist: [Check] = []
  @State private var roles: [String] = []
  @State private var people: [String] = []
  @State private var deadline = Date()
  @State private var values: [String: String] = [:]
  @State private var version: Int?
  var outputs: [Field] { life.fields.filter { item.completionFields?.contains($0.key) == true } }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          if let showEvent {
            Button("Show in " + event.name, systemImage: "arrow.up.right.square", action: showEvent)
          }
          Text(item.title).font(.title2.bold())
          if let priority = item.priority { LabeledContent("Priority", value: priority) }
          if let description = item.description, !description.isEmpty { Text(description) }
          LabeledContent("Assigned to", value: item.owner ?? item.people ?? "Unassigned")
          LabeledContent("Due", value: display(item.due, life.timezone))
          if let person = item.claimant { Text("Started by " + person).foregroundStyle(.tint) }
          if item.done == true {
            Label("Completed", systemImage: "checkmark.circle.fill").foregroundStyle(.green)
          }
          if item.pending == true { Text("Awaiting approval") }
        }
        if !failure.isEmpty { Text(failure).foregroundStyle(.red) }
        if let needs = item.needs, !needs.isEmpty {
          Section("Prerequisites") {
            ForEach(needs, id: \.self) { index in
              if life.nodes.indices.contains(index) {
                let n = life.nodes[index]
                Label(n.title, systemImage: n.done == true ? "checkmark.circle.fill" : "lock")
              }
            }
          }
        }
        if let blockers = item.blockers, !blockers.isEmpty {
          Section("Blocked by") { ForEach(blockers, id: \.self) { Text($0) } }
        }
        if !checklist.isEmpty {
          Section("Checklist") {
            ForEach(checklist.indices, id: \.self) { i in
              Toggle(checklist[i].title, isOn: $checklist[i].done)
            }
            if item.subtasks?.map(\.done) != checklist.map(\.done) {
              Button("Save checklist") {
                send(
                  "subtasks",
                  [
                    "subtasks": checklist.map {
                      ["title": $0.title, "done": $0.done] as [String: Any]
                    }
                  ])
              }
            }
          }.disabled(
            !life.active || item.done == true || item.pending == true
              || !(store.admin || item.mine == true))
        }
        Section {
          if item.canStart == true { Button("Start task") { send("claim") } }
          if item.canRelease == true { Button("Release task") { send("release") } }
          if item.canComplete == true {
            if item.pending == true {
              Button("Approve") { send("approve") }
              Button("Reject", role: .destructive) { send("reject") }
            } else {
              FieldInputs(fields: outputs, values: $values)
              Button(item.mode == "approval" ? "Request approval" : "Complete") {
                do {
                  send(
                    "complete",
                    outputs.isEmpty
                      ? [:] : ["custom": try FieldInputs.payload(outputs, values, required: true)])
                } catch { failure = error.localizedDescription }
              }
            }
          }
        }.disabled(item.subtasks?.map(\.done) ?? [] != checklist.map(\.done))
        if store.admin && !["closed", "cancelled"].contains(life.state) {
          edits
        }
      }.disabled(busy).navigationTitle(item.kind?.capitalized ?? "Task")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { dismiss() } }
    }.interactiveDismissDisabled(busy)
      .onAppear {
        guard version == nil else { return }
        version = life.revision
        checklist = item.subtasks ?? []
        roles = (item.role.map { [$0] } ?? []) + (item.extraRoles ?? [])
        people = item.members ?? []
        deadline = instant(item.due) ?? Date()
        values = life.custom.mapValues(\.text)
      }
  }
  @ViewBuilder var edits: some View {
    Section {
      DisclosureGroup("Edit deadline") {
        DatePicker("Deadline", selection: $deadline).environment(\.timeZone, life.timezone)
        Text(life.zone).font(.caption)
        Button("Save deadline") {
          send("reschedule", ["overrides": [item.id: deadline.ISO8601Format()]])
        }
        Button("Restore calculated deadline") {
          send("reschedule", ["overrides": [item.id: NSNull()]])
        }
      }
      if life.active && item.kind == "task" && item.done != true && item.pending != true {
        DisclosureGroup("Edit assignees") {
          Remote("team") { (directory: Directory) in
            picks("Roles", directory.roles, $roles)
            picks("Members", directory.members, $people)
            Button("Save assignments") {
              var data: [String: Any] = [
                "extraRoles": Array(roles.dropFirst()), "extraPeople": Array(people.dropFirst()),
              ]
              data["role"] = roles.first
              data["direct"] = people.first
              send("assign", data)
            }
          }
        }
      }
    }
  }
  func picks(_ label: String, _ list: [Entity], _ selection: Binding<[String]>) -> some View {
    DisclosureGroup(label) {
      ForEach(list) { e in
        Toggle(
          e.name,
          isOn: Binding(
            get: { selection.wrappedValue.contains(e.id) },
            set: { on in
              selection.wrappedValue.removeAll { $0 == e.id }
              if on { selection.wrappedValue.append(e.id) }
            }))
      }
    }
  }
  func send(_ action: String, _ data: [String: Any] = [:]) {
    guard !busy else { return }
    busy = true
    var body = data
    body["action"] = action
    body["event"] = event.id
    body["item"] = item.id
    body["revision"] = version ?? life.revision
    Task {
      defer { busy = false }
      do {
        _ = try await store.data("workflow/action", body: body)
        dismiss()
      } catch { failure = error.localizedDescription }
    }
  }
}

extension Binding where Value == [String: String] {
  func field(_ key: String) -> Binding<String> {
    Binding<String>(get: { wrappedValue[key] ?? "" }, set: { wrappedValue[key] = $0 })
  }
}

struct MyWork: View {
  struct Target: Identifiable, Hashable {
    let event: String
    let id: String
  }
  @Environment(Store.self) var store
  @State private var query = ""
  @State private var filter = "All"
  @State private var opened: Target?
  @State private var pending: Target?
  @State private var destination: Target?
  @State private var reading = false
  @State private var error: String?
  let groups = ["Overdue", "Due soon", "Actionable", "Blocked", "Awaiting approval"]

  var body: some View {
    Remote("me/work") { (work: Work) in
      inbox(work)
    }
    .navigationTitle("My Work")
    .searchable(text: $query, prompt: "Tasks, events and pings")
    .toolbar {
      Menu {
        Picker("Status", selection: $filter) {
          ForEach(["All"] + groups, id: \.self) { Text($0) }
        }
      } label: {
        Label(
          "Filter tasks",
          systemImage: filter == "All"
            ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
      }
    }
    .sheet(
      item: $opened,
      onDismiss: {
        destination = pending
        pending = nil
      }
    ) { target in
      Remote("events/" + target.event) { (event: Show) in
        if let life = event.lifecycle, let item = life.nodes.first(where: { $0.id == target.id }) {
          TaskPanel(
            showEvent: {
              pending = target
              opened = nil
            }, event: event, life: life, item: item)
        } else {
          ContentUnavailableView("Task unavailable", systemImage: "checklist")
        }
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
    .navigationDestination(item: $destination) { target in
      Remote("events/" + target.event) { (event: Show) in
        Details(event: event, focusID: target.id)
      }
    }
    .alert(
      "Couldn’t mark ping read",
      isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })
    ) {
      Button("OK") { error = nil }
    } message: {
      Text(error ?? "")
    }
  }

  func inbox(_ work: Work) -> some View {
    let tasks = work.tasks.filter {
      (filter == "All" || $0.task.group == filter)
        && (query.isEmpty || ($0.task.title + " " + $0.event.name).localizedStandardContains(query))
    }
    let pings = work.pings.filter {
      query.isEmpty
        || ($0.name + " " + $0.event.name + " " + ($0.note ?? "")).localizedStandardContains(query)
    }
    return List {
      if filter != "All" {
        Button("Clear filter · " + filter, systemImage: "xmark.circle") { filter = "All" }
      }
      if !pings.isEmpty {
        Section("New pings") {
          ForEach(pings) { ping in
            VStack(alignment: .leading, spacing: 8) {
              Button {
                opened = Target(event: ping.event.id, id: ping.item)
              } label: {
                VStack(alignment: .leading) {
                  Label(ping.name + " · " + ping.event.name, systemImage: "bell.fill").font(
                    .headline)
                  Text(ping.note ?? "Please check this task").foregroundStyle(.secondary)
                }
              }.buttonStyle(.plain)
              Button("Mark read") { markRead(ping) }.buttonStyle(.borderless).disabled(reading)
            }
          }
        }
      }
      ForEach(groups, id: \.self) { group in
        let entries = tasks.filter { $0.task.group == group }
        if !entries.isEmpty {
          Section(group + " · " + String(entries.count)) {
            ForEach(entries, id: \.task.id) { entry in
              Button {
                opened = Target(event: entry.event.id, id: entry.task.id)
              } label: {
                VStack(alignment: .leading) {
                  Text(entry.event.name).font(.subheadline.weight(.medium)).foregroundStyle(.tint)
                  TaskRow(
                    item: entry.task, zone: TimeZone(identifier: entry.event.zone) ?? .current)
                  if let person = entry.task.claimant {
                    Text("Started by " + person).font(.caption)
                  }
                  if let checks = entry.task.subtasks, !checks.isEmpty {
                    Label(
                      "\(checks.filter(\.done).count) of \(checks.count) subtasks",
                      systemImage: "checklist"
                    ).font(.caption).foregroundStyle(.secondary)
                  }
                }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
          }
        }
      }
      if tasks.isEmpty && pings.isEmpty {
        ContentUnavailableView(
          query.isEmpty && filter == "All" ? "You’re all caught up" : "No matches",
          systemImage: "checkmark.circle"
        )
        .listRowBackground(Color.clear)
      }
    }
  }

  func markRead(_ ping: Work.Ping) {
    reading = true
    Task {
      defer { reading = false }
      do { _ = try await store.data("workflow/seen", body: ["id": ping.id]) } catch {
        self.error = error.localizedDescription
      }
    }
  }
}
