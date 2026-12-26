import SwiftUI

struct Plan: Decodable, Identifiable {
  enum Anchor: Codable {
    case date(String)
    case step(Int)
    init(from decoder: Decoder) throws {
      let value = try decoder.singleValueContainer()
      if let i = try? value.decode(Int.self) {
        self = .step(i)
      } else {
        self = .date(try value.decode(String.self))
      }
    }
    func encode(to encoder: Encoder) throws {
      var value = encoder.singleValueContainer()
      switch self {
      case .date(let key): try value.encode(key)
      case .step(let i): try value.encode(i)
      }
    }
  }
  struct Step: Codable {
    var title, kind: String
    var description, role, approver, fixed: String?
    var offset: Int
    var parent, duration: Int?
    var needs: [Int]
    var mode, priority, gate, unit: String
    var anchor: Anchor
    var required: Bool
    var members, extraRoles, completionFields: [String]?
    var subtasks: [Check]?
  }
  let id, blueprint, status: String
  let revision, lock: Int
  var name: String
  var steps: [Step]
  var fields: [Field]

  var definitions: [Field] {
    guard !fields.contains(where: { $0.key == "name" }) else { return fields }
    let defaults: [(String, String, String, Bool, String)] = [
      ("name", "Event name", "text", true, ""), ("day", "Event date", "date", true, ""),
      ("time", "Start time", "time", true, "20:00"), ("end", "End", "datetime-local", false, ""),
      ("zone", "Time zone", "text", true, "Europe/London"), ("venue", "Venue", "text", false, ""),
      ("description", "Description", "long text", false, ""),
      ("cover", "Cover", "cover", false, ""),
    ]
    return defaults.map {
      Field(key: $0.0, label: $0.1, type: $0.2, required: $0.3, options: [], preset: $0.4)
    } + fields
  }

  func deadline(_ s: Step) -> String {
    let base: String
    switch s.anchor {
    case .step(let index): base = steps[index].title
    case .date("fixed"): return s.fixed ?? "Fixed date"
    case .date(let key): base = "event " + key
    }
    if s.offset == 0 { return "At " + base }
    return "\(abs(s.offset)) \(s.unit) " + (s.offset < 0 ? "before " : "after ") + base
  }

  // The API uses array indices for all three kinds of workflow links.
  mutating func reorder(_ siblings: [Int], from: IndexSet, to: Int) {
    var order = Array(steps.indices)
    var moved = siblings
    moved.move(fromOffsets: from, toOffset: to)
    for (slot, old) in zip(siblings, moved) { order[slot] = old }
    let positions = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })
    steps = order.map { old in
      var s = steps[old]
      s.parent = s.parent.flatMap { positions[$0] }
      s.needs = s.needs.compactMap { positions[$0] }
      if case .step(let index) = s.anchor, let new = positions[index] { s.anchor = .step(new) }
      return s
    }
  }

  func payload(copy: Bool) throws -> [String: Any] {
    let encoder = JSONEncoder()
    guard
      var items = try JSONSerialization.jsonObject(with: encoder.encode(steps)) as? [[String: Any]]
    else { throw URLError(.cannotParseResponse) }
    for i in items.indices {
      // Missing parent means legacy implicit nesting. Explicit null means top level.
      if steps[i].parent == nil { items[i]["parent"] = NSNull() }
      if steps[i].role == nil { items[i]["role"] = NSNull() }
    }
    return [
      "name": name, "steps": items,
      "fields": try JSONSerialization.jsonObject(with: encoder.encode(fields)),
      "base": copy ? NSNull() as Any : id, "lock": lock,
    ]
  }
}

struct Blueprints: View {
  @Environment(Store.self) var store
  @State private var query = ""
  var body: some View {
    Remote("workflow/blueprints") { (plans: [Plan]) in
      let visible = plans.filter {
        $0.status != "archived" && (query.isEmpty || $0.name.localizedStandardContains(query))
      }
      List(visible) { plan in
        NavigationLink {
          Remote("team") { (team: Directory) in
            BlueprintPage(
              plan: plan, team: team,
              hasDraft: plans.contains { $0.blueprint == plan.blueprint && $0.status == "draft" }
            )
            .id(plan.id + String(plan.lock) + plan.status)
          }
        } label: {
          VStack(alignment: .leading, spacing: 10) {
            Label(plan.name, systemImage: "square.3.layers.3d").font(.headline)
            HStack {
              Text("V\(plan.revision) · " + plan.status.capitalized).font(.caption.bold())
                .foregroundStyle(plan.status == "draft" ? Color.orange : Color.accentColor)
              Spacer()
              Text("\(plan.steps.filter { $0.kind == "task" }.count) tasks").font(.caption)
                .foregroundStyle(.secondary)
            }
          }.padding(.vertical, 8)
        }.listRowSeparator(.hidden)
      }.listRowSpacing(12)
        .overlay {
          if visible.isEmpty {
            ContentUnavailableView("No blueprints", systemImage: "square.stack")
          }
        }
    }.navigationTitle("Blueprints").searchable(text: $query)
  }
}

struct BlueprintPage: View {
  let plan: Plan
  let team: Directory
  let hasDraft: Bool
  @Environment(Store.self) var store
  @Environment(\.dismiss) var dismiss
  @State private var editor: String?
  @State private var expanded: Int?
  @State private var graph = false
  @State private var full = false
  @State private var confirm = false
  @State private var saving = false
  @State private var failure: String?
  var body: some View {
    ScrollViewReader { proxy in
      List {
        Section("Version \(plan.revision) · " + plan.status.capitalized) {
          DisclosureGroup("Fields") {
            ForEach(plan.definitions) { field in
              VStack(alignment: .leading) {
                Text(field.label).font(.headline)
                Text(field.type.capitalized + (field.required ? " · Required" : " · Optional"))
                  .font(
                    .caption
                  ).foregroundStyle(.secondary)
                if let value = field.preset, !value.isEmpty {
                  Text(field.key == "cover" ? "Custom cover" : value)
                }
              }
            }
          }
          if store.admin {
            DisclosureGroup("Lifecycle", isExpanded: $graph) {
              if graph {
                Button("Full screen", systemImage: "arrow.up.left.and.arrow.down.right") {
                  full = true
                }
                diagram.frame(height: 410).listRowInsets(EdgeInsets())
              }
            }
          }
        }
        ForEach(["delivery", "closure"], id: \.self) { gate in
          Section(gate == "delivery" ? "Start" : "Event Complete") {
            children(nil, gate, 0)
          }
        }
        Label("End", systemImage: "flag.checkered").foregroundStyle(.secondary)
      }
      .onChange(of: expanded) { _, index in
        if let index { withAnimation { proxy.scrollTo(index, anchor: .center) } }
      }
    }
    .navigationTitle(plan.name).navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if store.admin {
        Menu("Actions", systemImage: "ellipsis") {
          if plan.status == "draft" {
            Button("Edit draft", systemImage: "pencil") { editor = "Edit draft" }
            Button("Publish", systemImage: "paperplane") { confirm = true }
          } else {
            Button("New version", systemImage: "plus.square.on.square") { editor = "New version" }
              .disabled(hasDraft)
            Button("Duplicate", systemImage: "doc.on.doc") { editor = "Duplicate" }
          }
        }.disabled(saving)
      }
    }
    .confirmationDialog(
      "Publish version \(plan.revision) of \(plan.name)?", isPresented: $confirm,
      titleVisibility: .visible
    ) {
      Button("Publish") { publish() }
    }
    .alert(
      "Couldn’t publish",
      isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
    ) {
      Button("OK") {}
    } message: {
      Text(failure ?? "")
    }
    .sheet(isPresented: Binding(get: { editor != nil }, set: { if !$0 { editor = nil } })) {
      if let editor {
        BlueprintEditor(plan: plan, team: team, action: editor) {
          self.editor = nil
          dismiss()
        }
      }
    }
    .fullScreenCover(isPresented: $full) {
      NavigationStack {
        diagram.navigationTitle("Lifecycle").navigationBarTitleDisplayMode(.inline).toolbar {
          Button("Done") { full = false }
        }
      }
    }
  }
  var diagram: some View {
    BlueprintDiagram(plan: plan) { i in
      full = false
      graph = false
      expanded = i
    }
  }
  func publish() {
    saving = true
    Task {
      defer { saving = false }
      do {
        _ = try await store.data("workflow/status", body: ["id": plan.id, "action": "publish"])
        dismiss()
      } catch { failure = error.localizedDescription }
    }
  }
  func children(_ parent: Int?, _ gate: String, _ depth: Int) -> AnyView {
    let indices = plan.steps.indices.filter {
      plan.steps[$0].parent == parent && (parent != nil || plan.steps[$0].gate == gate)
    }
    return AnyView(
      ForEach(indices, id: \.self) { i in
        let s = plan.steps[i]
        VStack(alignment: .leading, spacing: 6) {
          Button {
            withAnimation { expanded = expanded == i ? nil : i }
          } label: {
            VStack(alignment: .leading) {
              HStack {
                Label(s.kind.capitalized, systemImage: icon(s.kind)).font(.caption.bold())
                  .foregroundStyle(.tint)
                Spacer()
                Image(systemName: "chevron.down").font(.caption).rotationEffect(
                  .degrees(expanded == i ? 180 : 0))
              }
              Text(s.title).font(.headline)
            }
          }.buttonStyle(.plain)
          Text(assignments(s)).font(.subheadline)
          Text(plan.deadline(s)).font(.caption).foregroundStyle(.secondary)
          if expanded == i {
            Divider()
            if let note = s.description, !note.isEmpty { Text(note) }
            Text(s.priority + " priority · " + s.mode.capitalized).font(.caption)
            ForEach(s.needs, id: \.self) { j in
              Label(plan.steps[j].title, systemImage: "link").font(.subheadline)
            }
            ForEach((s.subtasks ?? []).map(\.title), id: \.self) {
              Label($0, systemImage: "square").font(.subheadline)
            }
            ForEach(plan.definitions.filter { s.completionFields?.contains($0.key) == true }) { f in
              Text("Sets " + f.label)
            }
          }
        }.padding(.leading, CGFloat(depth * 14)).padding(.vertical, 5).id(i)
        if depth < 2 && s.kind != "task" { children(i, gate, depth + 1) }
      })
  }
  func assignments(_ s: Plan.Step) -> String {
    let roles = [s.role].compactMap { $0 } + (s.extraRoles ?? [])
    let roleLabels = team.roles.filter { roles.contains($0.id) }.map { role in
      let members = team.members.filter { $0.roles?.contains(role.id) == true }
      return members.count == 1 ? members[0].name : role.name
    }
    let labels = roleLabels + team.members.filter { s.members?.contains($0.id) == true }.map(\.name)
    return labels.isEmpty ? "Unassigned" : labels.joined(separator: ", ")
  }
}
private func icon(_ kind: String) -> String {
  kind == "milestone" ? "flag" : kind == "checkpoint" ? "diamond" : "checkmark.square"
}

struct BlueprintDiagram: View {
  let plan: Plan
  let select: (Int) -> Void
  @State private var failed = false
  struct Projection: Decodable {
    struct Node: Decodable { let id: String }
    let nodes: [Node]
  }
  var body: some View {
    Remote("workflow/blueprints/" + plan.blueprint + "/graph?version=" + plan.id) { (data: Data) in
      if failed {
        ContentUnavailableView("Graph unavailable", systemImage: "flowchart")
      } else {
        Lifecycle(
          pick: { id in
            if let graph = try? JSONDecoder().decode(Projection.self, from: data),
              let i = graph.nodes.firstIndex(where: { $0.id == id }), plan.steps.indices.contains(i)
            {
              select(i)
            }
          }, graph: data, zone: TimeZone.current.identifier, failed: $failed)
      }
    }
  }
}

struct BlueprintEditor: View {
  @State private var draft: Plan
  let team: Directory
  let action: String
  let saved: () -> Void
  @Environment(Store.self) var store
  @Environment(\.dismiss) var dismiss
  @State private var discard = false
  @State private var busy = false
  @State private var failure: String?
  init(plan: Plan, team: Directory, action: String, saved: @escaping () -> Void) {
    var copy = plan
    copy.fields = plan.definitions
    if action == "Duplicate" { copy.name += " copy" }
    _draft = State(initialValue: copy)
    self.team = team
    self.action = action
    self.saved = saved
  }
  var body: some View {
    NavigationStack {
      Form {
        Section("Blueprint name") { TextField("Name", text: $draft.name) }
        Section("Fields") {
          ForEach($draft.fields) { $field in
            if field.key == "cover" {
              LabeledContent("Cover", value: (field.preset ?? "").isEmpty ? "Default" : "Custom")
            } else {
              LabeledContent(field.label) {
                TextField(
                  "Default", text: Binding(get: { field.preset ?? "" }, set: { field.preset = $0 })
                )
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .multilineTextAlignment(.trailing)
              }
            }
          }
        }
        WorkflowRows(plan: $draft, team: team, parent: nil)
      }
      .navigationTitle(action).navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { discard = true } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save draft") { save() }.disabled(
            draft.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .confirmationDialog(
        "Discard this draft’s unsaved changes?", isPresented: $discard, titleVisibility: .visible
      ) {
        Button("Discard changes", role: .destructive) { dismiss() }
      }
      .alert(
        "Couldn’t save draft",
        isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })
      ) {
        Button("OK") {}
      } message: {
        Text(failure ?? "")
      }
    }.disabled(busy).interactiveDismissDisabled().overlay { if busy { ProgressView() } }
  }
  func save() {
    busy = true
    Task {
      defer { busy = false }
      do {
        _ = try await store.data(
          "workflow/blueprints", body: draft.payload(copy: action == "Duplicate"))
        saved()
      } catch { failure = error.localizedDescription }
    }
  }
}

struct WorkflowRows: View {
  @Binding var plan: Plan
  let team: Directory
  let parent: Int?
  var body: some View {
    ForEach(parent == nil ? ["delivery", "closure"] : ["children"], id: \.self) { gate in
      let indices = plan.steps.indices.filter {
        plan.steps[$0].parent == parent && (parent != nil || plan.steps[$0].gate == gate)
      }
      Section {
        ForEach(indices, id: \.self) { index in
          NavigationLink {
            StepEditor(plan: $plan, team: team, index: index)
          } label: {
            Label(plan.steps[index].title, systemImage: icon(plan.steps[index].kind))
          }
        }.onMove { offsets, destination in plan.reorder(indices, from: offsets, to: destination) }
        Menu("Add step", systemImage: "plus") {
          Button("Task") { add("task", gate) }
          if parent == nil {
            Button("Milestone") { add("milestone", gate) }
          } else if let parent, plan.steps[parent].kind == "milestone" {
            Button("Checkpoint") { add("checkpoint", gate) }
          }
        }
      } header: {
        Text(
          parent == nil
            ? (gate == "delivery" ? "Before event" : "After event")
            : "Inside this " + (parent.map { plan.steps[$0].kind } ?? "step"))
      } footer: {
        if indices.count > 1 { Text("Touch and hold a step to reorder it here.") }
      }
    }
  }
  func add(_ kind: String, _ gate: String) {
    plan.steps.append(
      Plan.Step(
        title: "New " + kind, kind: kind, offset: 0, parent: parent, needs: [],
        mode: kind == "task" ? "manual" : "automatic", priority: "Normal",
        gate: parent.map { plan.steps[$0].gate } ?? gate, unit: "days", anchor: .date("start"),
        required: true))
  }
}

struct StepEditor: View {
  @Binding var plan: Plan
  let team: Directory
  let index: Int
  var step: Plan.Step { plan.steps[index] }
  var edit: Binding<Plan.Step> { $plan.steps[index] }
  var choices: [Int] {
    plan.steps.indices.filter { j in
      if j == index { return false }
      let other = plan.steps[j]
      if step.needs.contains(j) { return true }
      if step.gate == "delivery" && other.gate == "closure" { return false }
      if other.parent == step.parent { return true }
      return step.kind == "task"
        && step.parent.map { plan.steps[$0].kind == "milestone" && $0 != j } == true
        && other.kind == "milestone"
    }
  }
  var body: some View {
    Form {
      Section("Details") {
        TextField("Title", text: edit.title)
        TextField(
          "Description",
          text: Binding(
            get: { step.description ?? "" }, set: { edit.description.wrappedValue = $0 }),
          axis: .vertical)
        Picker("Priority", selection: edit.priority) {
          ForEach(["Low", "Normal", "High", "Urgent"], id: \.self) { Text($0) }
        }
      }
      Section("Deadline") {
        if case .date("fixed") = step.anchor {
          Text(step.fixed ?? "Fixed")
        } else {
          Text(plan.deadline(step)).foregroundStyle(.secondary)
          TextField("Signed offset", value: edit.offset, format: .number).keyboardType(
            .numbersAndPunctuation)
          Picker("Unit", selection: edit.unit) {
            Text("Days").tag("days")
            Text("Hours").tag("hours")
          }
        }
      }
      Section("Prerequisites") {
        if choices.isEmpty { Text("None available").foregroundStyle(.secondary) }
        ForEach(choices, id: \.self) { j in
          Toggle(
            plan.steps[j].title,
            isOn: Binding(
              get: { step.needs.contains(j) },
              set: { on in
                if on {
                  plan.steps[index].needs.append(j)
                } else {
                  plan.steps[index].needs.removeAll { $0 == j }
                }
              }))
        }
      }
      if step.kind == "task" {
        assignments
      } else {
        WorkflowRows(plan: $plan, team: team, parent: index)
      }
    }.navigationTitle(step.kind.capitalized).navigationBarTitleDisplayMode(.inline)
  }
  @ViewBuilder var assignments: some View {
    Section("Roles") {
      ForEach(team.roles) { role in
        let roles = [step.role].compactMap { $0 } + (step.extraRoles ?? [])
        Toggle(
          role.name,
          isOn: Binding(
            get: { roles.contains(role.id) },
            set: { on in
              let next = on ? roles + [role.id] : roles.filter { $0 != role.id }
              plan.steps[index].role = next.first
              plan.steps[index].extraRoles = Array(next.dropFirst())
            }))
      }
    }
    Section("People") {
      ForEach(team.members) { person in
        Toggle(
          person.name,
          isOn: Binding(
            get: { step.members?.contains(person.id) == true },
            set: { on in
              let people = step.members ?? []
              plan.steps[index].members =
                on ? people + [person.id] : people.filter { $0 != person.id }
            }))
      }
    }
  }
}
