import Foundation

// Only the OS store is substituted. All projections, removals and acknowledgements
// pass through the production SQLite implementation in a disposable directory.
@MainActor final class RecordingStore: SuggestionStore {
  var enabled = true
  var incremental = true
  var events = [String]()
  var items = [Suggestion]()
  var overlaps = false
  var busy = false
  var errors = 0
  var intercept: (() throws -> Void)?

  func capabilities() async -> (enabled: Bool, incremental: Bool) {
    (enabled, incremental)
  }
  func add(_ additions: [Suggestion]) async throws {
    try await write(additions, adding: true)
  }
  func replace(_ replacements: [Suggestion]) async throws {
    try await write(replacements, adding: false)
  }
  func write(_ batch: [Suggestion], adding: Bool) async throws {
    if busy { overlaps = true }
    busy = true
    defer { busy = false }
    events.append((adding ? "add" : "replace") + String(batch.count))
    let handler = intercept
    intercept = nil
    try handler?()
    await Task.yield()
    if errors > 0 {
      errors -= 1
      throw Store.failure
    }
    if adding { items.append(contentsOf: batch) } else { items = batch }
  }
}

extension RegistryTest {
  @MainActor static func publicationChecks() async throws {
    let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
      .appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let os = RecordingStore()
    let writer = SuggestionPublisher(
      store: os, root: root, delays: [.milliseconds(12), .milliseconds(15)])
    var home = Profile(name: "Home", suggestions: true)
    var work = Profile(name: "Work", suggestions: true)
    func save(_ p: inout Profile, _ entries: [Entry], creating: Bool = false) throws {
      let next = swap(p)
      try Registry.access(write: true, root: root) {
        try $0.save(p, next, packet: Data("opaque".utf8), entries: entries, creating: creating)
      }
      p = next
    }
    func pending() throws -> Bool { try Registry.access(root: root) { try $0.pending() } }
    func assertCurrent() throws {
      let list = try Registry.access(root: root) { try $0.projection() }.items
      try check(try !pending() && !os.overlaps && os.items.count == list.count)
      try check(list.allSatisfy(os.items.contains))
    }
    func wait(_ state: SuggestionPublisher.State, _ count: Int) async throws {
      for _ in 0..<400 {
        if writer.state == state && os.events.count == count && !os.busy { return }
        try await Task.sleep(for: .milliseconds(5))
      }
      print("Expected", state, count, "observed", writer.state, os.events)
      throw Store.failure
    }

    try save(&home, [sample], creating: true)
    os.enabled = false
    writer.resume()
    try await wait(.disabled, 0)
    try check(try pending())
    os.enabled = true
    writer.resume()
    try await wait(.ready, 1)
    try assertCurrent()
    let first = os.items[0]
    try save(&work, [sample], creating: true)
    writer.request()
    try await wait(.ready, 2)
    try check(os.events == ["replace1", "add1"])
    try assertCurrent()
    var renamed = sample
    renamed.issuer = "Updated"
    try save(&home, [renamed])
    writer.request()
    try await wait(.ready, 3)
    try assertCurrent()
    try check(os.events.last == "replace2" && !os.items.contains(where: { $0.id == first.id }))
    try check((try? AutoFillTarget(identity: first.identity, root: root)) == nil)

    var extra = sample
    extra.id = UUID()
    extra.issuer = "Extra"
    os.incremental = false
    try save(&home, [renamed, extra])
    writer.request()
    try await wait(.ready, 4)
    try check(os.events.last == "replace3")
    try assertCurrent()
    os.incremental = true
    try save(&work, [sample, extra])
    os.errors = 1
    writer.request()
    try await wait(.ready, 6)
    try check(os.events.suffix(2) == ["add1", "replace4"])
    try assertCurrent()

    // While the OS holds the old batch, commit a removal. Even without a
    // second notification, the writer must discover the changed stamp.
    try save(&home, [renamed])
    os.intercept = { try Registry.access(write: true, root: root) { try $0.remove(work) } }
    writer.request()
    try await wait(.ready, 8)
    try check(os.events.suffix(2) == ["replace3", "replace1"])
    try assertCurrent()
    try check(os.items.allSatisfy { $0.profile == home.id })

    os.errors = 3
    try save(&home, [renamed, extra])
    writer.request()
    try await wait(.failed, 11)
    try check(try pending())
    writer.request(full: true)
    try await wait(.ready, 12)
    try assertCurrent()

    try save(&home, [renamed])
    os.intercept = { writer.suspend() }
    writer.request()
    try await wait(.checking, 13)
    try check(try pending())
    os.items = []
    writer.resume()
    try await wait(.ready, 14)
    try assertCurrent()

    os.intercept = {
      writer.suspend()
      writer.resume()
      writer.request()
    }
    writer.request(full: true)
    try await wait(.ready, 16)
    try assertCurrent()
    try check(os.events.suffix(2) == ["replace1", "replace1"])
    try Registry.access(write: true, root: root) { try $0.remove(home) }
    writer.request()
    try await wait(.ready, 17)
    try check(os.items.isEmpty && os.events.last == "replace0")
    try assertCurrent()
    print(
      "AutoFill publication passed. Disabled store, incremental and full updates, retries, rename, in-flight removal, interruption, resume and clearing all labels."
    )
  }
}
