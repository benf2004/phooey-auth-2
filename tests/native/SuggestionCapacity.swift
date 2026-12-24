import AuthenticationServices
import Foundation
import SQLite3

extension RegistryTest {
  static func upgradeApprovals() throws {
    let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
      .appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    var handle: OpaquePointer?
    try check(sqlite3_open(root.appendingPathComponent("auth.sqlite3").path, &handle) == SQLITE_OK)
    defer { sqlite3_close(handle) }
    func exec(_ sql: String) throws {
      try check(sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK)
    }
    func scalar(_ sql: String) throws -> Int32 {
      var st: OpaquePointer?
      try check(sqlite3_prepare_v2(handle, sql, -1, &st, nil) == SQLITE_OK)
      defer { sqlite3_finalize(st) }
      try check(sqlite3_step(st) == SQLITE_ROW)
      return sqlite3_column_int(st, 0)
    }
    func blob(_ d: Data) -> String { "X'" + d.map { String(format: "%02x", $0) }.joined() + "'" }
    func key(_ id: UUID) -> String { blob(Data(id.uuidString.utf8)) }
    let p = Profile(name: "Home", suggestions: true)
    let disabled = Profile(name: "Work", suggestions: false)
    let active = Suggestion.project(p, [sample], previous: [])[0]
    var obsolete = active
    obsolete.id = UUID()
    obsolete.profile = disabled.id
    let packet = Data("opaque bytes".utf8)
    let encoder = JSONEncoder()
    func add(_ profile: Profile, _ list: [Suggestion]) throws {
      let data = blob(try encoder.encode(profile))
      let records = blob(try encoder.encode(list))
      try exec(
        "INSERT INTO vaults VALUES(\(key(profile.id)),NULL,NULL,\(key(profile.revision)),\(data),\(blob(packet)),\(records))"
      )
    }
    try exec(
      """
      CREATE TABLE vaults (id BLOB PRIMARY KEY NOT NULL, owner BLOB UNIQUE, vault BLOB UNIQUE,
        revision BLOB UNIQUE NOT NULL, profile BLOB NOT NULL, packet BLOB NOT NULL, suggestions BLOB NOT NULL);
      CREATE TABLE removed (id BLOB PRIMARY KEY NOT NULL);
      CREATE TABLE publication (id INTEGER PRIMARY KEY CHECK(id=1), desired BLOB NOT NULL, published BLOB);
      INSERT INTO publication VALUES(1,X'01',X'01');
      PRAGMA user_version=1;
      """)
    try add(p, [active, active])
    try add(disabled, [obsolete])
    try check((try? Registry.access(root: root) { try $0.list() }) == nil)
    try check(try scalar("PRAGMA user_version") == 1)
    try check(try scalar("SELECT count(*) FROM sqlite_master WHERE name='approvals'") == 0)
    try check(
      try scalar(
        "SELECT count(*) FROM vaults WHERE suggestions IS NOT NULL AND packet=\(blob(packet))") == 2
    )
    let fixed = blob(try encoder.encode([active]))
    try exec("UPDATE vaults SET suggestions=\(fixed) WHERE id=\(key(p.id))")
    try Registry.access(root: root) { db in
      try check(try db.list() == [p, disabled])
      try check(try db.packet(p) == packet && db.packet(disabled) == packet)
      try check(try db.projection().items == [active] && db.pending())
      try check(try db.approval(obsolete.id) == nil)
    }
    try check(try scalar("PRAGMA user_version") == 2)
    try check(
      try scalar("SELECT count(*) FROM pragma_table_info('vaults') WHERE name='suggestions'") == 0)
    try AutoFillTarget(identity: active.identity, root: root).validate(p, root: root)
    print(
      "SQLite v1 upgrade passed. Partial failure rolled back, encrypted packets preserved, disabled approvals discarded."
    )
  }

  @MainActor static func capacity() async throws {
    let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
      .appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let names = "abcdefghijklmnopqrst".map { String($0) + ".test" }
    let entries = (0..<3000).map { i in
      Entry(issuer: "Example", account: "User \(i)", seed: sample.seed, domains: names)
    }
    let initial = Profile(name: "Home", suggestions: true)
    let profile = swap(initial)
    let password = UUID().uuidString
    let packet = try Portable.package(entries, vault: profile.id, password: password)
    let restored = try Portable.restore(packet, password: password)
    try check(restored.count == 3000 && restored.allSatisfy { $0.domains == names })
    try check(try JSONEncoder().encode(restored).count <= 1_499_983)
    let start = Date()
    try Registry.access(write: true, root: root) {
      try $0.save(initial, profile, packet: packet, entries: restored, creating: true)
    }
    let saved = Date()
    let batch = try Registry.access(root: root) { try $0.projection() }
    let loaded = Date()
    try check(batch.items.count == 60_000 && Set(batch.items.map(\.id)).count == 60_000)
    let chosen = batch.items.last!
    let identity = chosen.identity
    let before = Date()
    let selected = try AutoFillTarget(identity: identity, root: root)
    let elapsed = Int(Date().timeIntervalSince(before) * 1_000_000)
    try check(selected.suggestion == chosen && selected.allows(restored.last!, in: profile))
    var samples = [Int]()
    for _ in 0..<40 {
      let start = Date()
      let item = try AutoFillTarget(identity: identity, root: root)
      try item.validate(profile, root: root)
      samples.append(Int(Date().timeIntervalSince(start) * 1_000_000))
    }
    for record in batch.items {
      try autoreleasepool {
        let native = record.identity
        try check(native.recordIdentifier == record.id.uuidString)
        try check(native.serviceIdentifier.identifier == record.domain)
      }
    }
    let os = RecordingStore()
    let writer = SuggestionPublisher(store: os, root: root, delays: [.milliseconds(15)])
    func settle(_ count: Int) async throws {
      for _ in 0..<1500 {
        if writer.state == .ready && os.events.count >= count && !os.busy {
          try check(!os.overlaps && os.events.count == count)
          try check(try Registry.access(root: root) { try !$0.pending() })
          return
        }
        try await Task.sleep(for: .milliseconds(5))
      }
      throw Store.failure
    }
    // Fail the second page, then require the retry to restart at the beginning.
    os.intercept = { os.intercept = { os.errors = 1 } }
    writer.resume()
    try await settle(62)
    try check(os.events.prefix(3) == ["replace1000", "add1000", "replace1000"])
    try check(os.events.dropFirst(3).allSatisfy { $0 == "add1000" })
    try check(os.items == batch.items)
    var updated = restored
    updated[2999].domains.removeLast()
    let changed = swap(profile)
    let newPacket = try Portable.package(updated, vault: changed.id, password: password)
    os.intercept = {
      try Registry.access(write: true, root: root) {
        try $0.save(profile, changed, packet: newPacket, entries: updated, creating: false)
      }
    }
    writer.request(full: true)
    try await settle(123)
    try check(os.events[62...63] == ["replace1000", "replace1000"] && os.events.last == "add999")
    try check(os.items == Array(batch.items.dropLast()))
    try check((try? selected.validate(profile, root: root)) == nil)
    try check((try? selected.validate(changed, root: root)) == nil)
    try check((try? AutoFillTarget(identity: identity, root: root)) == nil)
    let retained = try AutoFillTarget(identity: batch.items[0].identity, root: root)
    try retained.validate(changed, root: root)
    try Registry.access(write: true, root: root) { try $0.remove(changed) }
    writer.request()
    try await settle(124)
    try check(os.events.last == "replace0" && os.items.isEmpty)
    try check((try? AutoFillTarget(identity: batch.items[0].identity, root: root)) == nil)
    print(
      "60,000 suggestions. First save ms", Int(saved.timeIntervalSince(start) * 1000),
      "full read ms", Int(loaded.timeIntervalSince(saved) * 1000), "one identity µs", elapsed,
      "lookup and validation p95 µs", samples.sorted()[37])
  }
}
