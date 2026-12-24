import Foundation
import SQLite3

// One database shared by the host app and its credential provider.
// A packet holds a staged encrypted backup, a local sealed vault or the cloud
// cache of encrypted snapshots. Site labels are projected only on opt-in.
final class Registry {
  let connection: OpaquePointer
  static func access<T>(write: Bool = false, root: URL? = nil, _ body: (Registry) throws -> T)
    throws -> T
  {
    let directory = try root ?? Store.root()
    let db = try Registry(directory)
    if try db.rows("PRAGMA user_version").first?.first != Data("2".utf8) {
      try db.transaction(write: true) { try db.migrate(directory) }
    }
    return try db.transaction(write: write) { try body(db) }
  }
  private init(_ directory: URL) throws {
    var handle: OpaquePointer?
    var flags =
      SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_NOFOLLOW
    #if os(iOS)
      flags |= SQLITE_OPEN_FILEPROTECTION_COMPLETE
    #endif
    // Foundation preserves the /var alias. Resolve only the trusted parent
    // so SQLite can still refuse to follow a link at the database itself.
    guard let base = realpath(directory.path, nil) else { throw Store.failure }
    defer { free(base) }
    let path = String(cString: base) + "/auth.sqlite3"
    guard sqlite3_open_v2(path, &handle, flags, nil) == SQLITE_OK, let handle else {
      sqlite3_close(handle)
      throw Store.failure
    }
    connection = handle
    sqlite3_busy_timeout(handle, 1500)
    try execute("PRAGMA secure_delete=ON")
    try execute("PRAGMA synchronous=FULL")
    try execute("PRAGMA temp_store=MEMORY")
  }
  deinit { sqlite3_close(connection) }
  private func transaction<T>(write: Bool, _ body: () throws -> T) throws -> T {
    try execute(write ? "BEGIN IMMEDIATE" : "BEGIN")
    do {
      let result = try body()
      try execute("COMMIT")
      return result
    } catch {
      try? execute("ROLLBACK")
      throw error
    }
  }
  private func rows(_ sql: String, _ args: [Data?] = []) throws -> [[Data]] {
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(connection, sql, -1, &statement, nil) == SQLITE_OK, let statement
    else { throw Store.failure }
    defer { sqlite3_finalize(statement) }
    for (i, value) in args.enumerated() {
      let position = Int32(i + 1)
      if let value {
        guard value.count <= Int(Int32.max),
          value.withUnsafeBytes({ buf in
            sqlite3_bind_blob(
              statement, position, buf.baseAddress, Int32(buf.count),
              unsafeBitCast(-1, to: sqlite3_destructor_type.self))
          }) == SQLITE_OK
        else { throw Store.failure }
      } else if sqlite3_bind_null(statement, position) != SQLITE_OK {
        throw Store.failure
      }
    }
    var result = [[Data]]()
    while true {
      switch sqlite3_step(statement) {
      case SQLITE_DONE: return result
      case SQLITE_ROW:
        var row = [Data]()
        for i in 0..<sqlite3_column_count(statement) {
          guard let bytes = sqlite3_column_blob(statement, i) else { throw Store.failure }
          row.append(Data(bytes: bytes, count: Int(sqlite3_column_bytes(statement, i))))
        }
        result.append(row)
      default: throw Store.failure
      }
    }
  }
  private func execute(_ sql: String, _ args: [Data?] = []) throws { _ = try rows(sql, args) }
  private func key(_ id: UUID) -> Data { Data(id.uuidString.utf8) }
  private func migrate(_ directory: URL) throws {
    let version = try rows("PRAGMA user_version").first?.first
    if version == Data("2".utf8) { return }
    guard version == Data("0".utf8) || version == Data("1".utf8) else { throw Store.failure }
    try execute(
      """
      CREATE TABLE approvals (
        id BLOB PRIMARY KEY NOT NULL, profile BLOB NOT NULL, entry BLOB NOT NULL,
        binding BLOB NOT NULL, domain BLOB NOT NULL, label BLOB NOT NULL)
      """)
    try execute("CREATE INDEX approvals_by_profile ON approvals(profile)")
    if version == Data("1".utf8) {
      // Upgrade one profile at a time. A malformed or conflicting record
      // rolls back the entire transaction, including the schema stamp.
      for profile in try list() {
        guard
          let raw = try rows("SELECT suggestions FROM vaults WHERE id=?", [key(profile.id)])
            .first?.first
        else { throw Store.failure }
        let previous = try JSONDecoder().decode([Suggestion].self, from: raw)
        guard previous.allSatisfy({ $0.profile == profile.id }) else { throw Store.failure }
        if profile.suggestions && profile.lockedBackup == nil && profile.newerVault == nil {
          try addApprovals(previous)
        }
      }
      try execute("ALTER TABLE vaults DROP COLUMN suggestions")
      try execute("UPDATE publication SET desired=? WHERE id=1", [key(UUID())])
      try execute("PRAGMA user_version=2")
      return
    }
    try execute(
      "CREATE TABLE vaults (id BLOB PRIMARY KEY NOT NULL, owner BLOB UNIQUE, vault BLOB UNIQUE, revision BLOB UNIQUE NOT NULL, profile BLOB NOT NULL, packet BLOB NOT NULL)"
    )
    try execute("CREATE TABLE removed (id BLOB PRIMARY KEY NOT NULL)")
    try execute(
      "CREATE TABLE publication (id INTEGER PRIMARY KEY CHECK(id=1), desired BLOB NOT NULL, published BLOB)"
    )
    try execute("INSERT INTO publication (id,desired) VALUES(1,?)", [key(UUID())])
    // First preview only. Never infer the format of unrelated legacy files.
    let old = directory.appendingPathComponent("profiles.json")
    if FileManager.default.fileExists(atPath: old.path) {
      let list = try JSONDecoder().decode([Profile].self, from: Data(contentsOf: old))
      let source = directory.appendingPathComponent("approved.json")
      let suggestions =
        FileManager.default.fileExists(atPath: source.path)
        ? try JSONDecoder().decode([Suggestion].self, from: Data(contentsOf: source)) : []
      for p in list {
        let packet = try Data(
          contentsOf: directory.appendingPathComponent(p.revision.uuidString + ".box"))
        var vault: String?
        if let owner = p.cloudOwner {
          let cache = try JSONDecoder().decode(CloudCache.self, from: packet)
          guard owner == cache.remote.owner else { throw Store.failure }
          vault = cache.remote.vault
        }
        try insert(
          p, packet: packet, vault: vault,
          suggestions: suggestions.filter {
            $0.profile == p.id && p.suggestions && p.lockedBackup == nil && p.newerVault == nil
          })
        guard try self.packet(p) == packet else { throw Store.failure }
      }
    }
    try execute("PRAGMA user_version=2")
  }
  func list() throws -> [Profile] {
    try rows("SELECT profile FROM vaults ORDER BY rowid").map {
      try JSONDecoder().decode(Profile.self, from: $0[0])
    }
  }
  func contains(_ p: Profile) throws -> Bool {
    guard
      let data = try rows(
        "SELECT profile FROM vaults WHERE id=? AND revision=?",
        [key(p.id), key(p.revision)]
      ).first?.first
    else { return false }
    return try JSONDecoder().decode(Profile.self, from: data) == p
  }
  func packet(_ p: Profile) throws -> Data {
    guard
      let row = try rows(
        "SELECT profile,packet FROM vaults WHERE id=? AND revision=?", [key(p.id), key(p.revision)]
      ).first,
      try JSONDecoder().decode(Profile.self, from: row[0]) == p
    else { throw Store.failure }
    return row[1]
  }
  private func insert(_ p: Profile, packet: Data, vault: String?, suggestions: [Suggestion]) throws
  {
    let owner = p.cloudOwner.map { Data($0.lowercased().utf8) }
    let vaultId = vault.map { Data($0.lowercased().utf8) }
    guard (owner == nil) == (vaultId == nil), !packet.isEmpty else { throw Store.failure }
    try execute(
      "INSERT INTO vaults(id,owner,vault,revision,profile,packet) VALUES(?,?,?,?,?,?)",
      [key(p.id), owner, vaultId, key(p.revision), try JSONEncoder().encode(p), packet])
    try addApprovals(suggestions)
  }
  func save(
    _ before: Profile, _ after: Profile, packet: Data, vault: String? = nil, entries: [Entry],
    creating: Bool
  ) throws {
    guard before.id == after.id, before.cloudOwner == after.cloudOwner,
      after.revision != before.revision
    else { throw Store.failure }
    let identity = key(before.id)
    let projection: [Suggestion]
    if creating {
      guard try rows("SELECT id FROM removed WHERE id=?", [identity]).isEmpty else {
        throw Store.failure
      }
      projection = Suggestion.project(after, entries, previous: [])
      try insert(after, packet: packet, vault: vault, suggestions: projection)
    } else {
      guard
        let row = try rows(
          "SELECT profile FROM vaults WHERE id=? AND revision=? AND vault IS ?",
          [identity, key(before.revision), vault.map { Data($0.lowercased().utf8) }]
        ).first,
        try JSONDecoder().decode(Profile.self, from: row[0]).cloudOwner == before.cloudOwner,
        !packet.isEmpty
      else { throw Store.failure }
      let previous = try approvals(for: before.id)
      projection = Suggestion.project(after, entries, previous: previous)
      try execute(
        "UPDATE vaults SET revision=?,profile=?,packet=? WHERE id=? AND revision=?",
        [
          key(after.revision), try JSONEncoder().encode(after), packet, identity,
          key(before.revision),
        ])
      guard sqlite3_changes(connection) == 1 else { throw Store.failure }
      // Record IDs are stable only while all approved metadata is unchanged.
      let old = Set(previous.map(\.id))
      let next = Set(projection.map(\.id))
      guard next.count == projection.count else { throw Store.failure }
      if old == next { return }
      try removeApprovals(old.subtracting(next), profile: before.id)
      try addApprovals(projection.filter { !old.contains($0.id) })
    }
    try execute("UPDATE publication SET desired=? WHERE id=1", [key(UUID())])
  }
  // A device preference never rewrites the signed outbox or reissues AutoFill identities.
  func setDeviceBinding(_ p: Profile, _ binding: DeviceBinding?, expired: Bool = false) throws
    -> Profile
  {
    guard p.cloudOwner != nil, p.newerVault == nil, p.lockedBackup == nil else {
      throw Store.failure
    }
    _ = try packet(p)
    var next = p
    next.revision = UUID()
    next.needsVerification = binding != nil
    next.deviceBinding = binding
    next.offerReenrollment = expired ? true : nil
    try execute(
      "UPDATE vaults SET revision=?,profile=? WHERE id=? AND revision=?",
      [key(next.revision), try JSONEncoder().encode(next), key(p.id), key(p.revision)])
    guard sqlite3_changes(connection) == 1 else { throw Store.failure }
    return next
  }
  // Keep a server-directed pause separate from the encrypted packet. Changing
  // this date must never make an edit stale or reissue AutoFill permissions.
  private func hasDelays() throws -> Bool {
    try !rows("SELECT name FROM sqlite_master WHERE type='table' AND name='sync_delays'").isEmpty
  }
  func syncAfter(_ id: UUID) throws -> Date? {
    guard try hasDelays(),
      let raw = try rows("SELECT deadline FROM sync_delays WHERE id=?", [key(id)]).first?.first
    else { return nil }
    return try JSONDecoder().decode(Date.self, from: raw)
  }
  func deferSync(_ p: Profile, until: Date) throws -> Date {
    guard p.cloudOwner != nil else { throw Store.failure }
    _ = try packet(p)
    let deadline = max(try syncAfter(p.id) ?? .distantPast, until)
    try execute(
      "CREATE TABLE IF NOT EXISTS sync_delays (id BLOB PRIMARY KEY, deadline BLOB NOT NULL)")
    try execute(
      "INSERT OR REPLACE INTO sync_delays(id,deadline) VALUES(?,?)",
      [key(p.id), try JSONEncoder().encode(deadline)])
    return deadline
  }
  func remove(_ p: Profile) throws {
    try execute("DELETE FROM vaults WHERE id=? AND revision=?", [key(p.id), key(p.revision)])
    guard sqlite3_changes(connection) == 1 else { throw Store.failure }
    try execute("DELETE FROM approvals WHERE profile=?", [packed(p.id)])
    if try hasDelays() {
      try execute("DELETE FROM sync_delays WHERE id=?", [key(p.id)])
    }
    try execute("INSERT INTO removed(id) VALUES(?)", [key(p.id)])
    try execute("UPDATE publication SET desired=? WHERE id=1", [key(UUID())])
  }
  // UUID columns in the new index use their 16-byte representation. The
  // pre-existing vault and revision keys retain their original text encoding.
  private func packed(_ id: UUID) -> Data { withUnsafeBytes(of: id.uuid) { Data($0) } }

  private func approvalStatement(_ sql: String, _ body: (OpaquePointer) throws -> Void) throws {
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(connection, sql, -1, &statement, nil) == SQLITE_OK, let statement
    else { throw Store.failure }
    defer { sqlite3_finalize(statement) }
    try body(statement)
  }

  private func bind(_ st: OpaquePointer, _ slot: Int32, _ data: Data) throws {
    guard !data.isEmpty, data.count <= Int(Int32.max),
      data.withUnsafeBytes({
        sqlite3_bind_blob(
          st, slot, $0.baseAddress, Int32($0.count),
          unsafeBitCast(-1, to: sqlite3_destructor_type.self))
      }) == SQLITE_OK
    else { throw Store.failure }
  }

  private func addApprovals(_ items: [Suggestion]) throws {
    guard !items.isEmpty else { return }
    try approvalStatement(
      "INSERT INTO approvals(id,profile,entry,binding,domain,label) VALUES(?,?,?,?,?,?)"
    ) { st in
      for item in items {
        try bind(st, 1, packed(item.id))
        try bind(st, 2, packed(item.profile))
        try bind(st, 3, packed(item.entry))
        try bind(st, 4, packed(item.binding))
        try bind(st, 5, Data(item.domain.utf8))
        try bind(st, 6, Data(item.label.utf8))
        guard sqlite3_step(st) == SQLITE_DONE, sqlite3_reset(st) == SQLITE_OK else {
          throw Store.failure
        }
      }
    }
  }

  private func removeApprovals(_ ids: Set<UUID>, profile: UUID) throws {
    guard !ids.isEmpty else { return }
    try approvalStatement("DELETE FROM approvals WHERE id=? AND profile=?") { st in
      try bind(st, 2, packed(profile))
      for id in ids {
        try bind(st, 1, packed(id))
        guard sqlite3_step(st) == SQLITE_DONE, sqlite3_changes(connection) == 1,
          sqlite3_reset(st) == SQLITE_OK
        else { throw Store.failure }
      }
    }
  }

  private func readApprovals(_ sql: String, _ value: UUID) throws -> [Suggestion] {
    var result = [Suggestion]()
    try approvalStatement(sql) { st in
      try bind(st, 1, packed(value))
      func id(_ slot: Int32) throws -> UUID {
        guard sqlite3_column_bytes(st, slot) == 16, let bytes = sqlite3_column_blob(st, slot)
        else { throw Store.failure }
        return UUID(uuid: bytes.loadUnaligned(as: uuid_t.self))
      }
      func text(_ slot: Int32) throws -> String {
        guard let bytes = sqlite3_column_blob(st, slot),
          let value = String(
            bytes: UnsafeRawBufferPointer(
              start: bytes,
              count: Int(sqlite3_column_bytes(st, slot))), encoding: .utf8),
          !value.isEmpty
        else { throw Store.failure }
        return value
      }
      while true {
        switch sqlite3_step(st) {
        case SQLITE_DONE: return
        case SQLITE_ROW:
          result.append(
            try Suggestion(
              id: id(0), profile: id(1), entry: id(2), binding: id(3),
              domain: text(4), label: text(5)))
        default: throw Store.failure
        }
      }
    }
    return result
  }
  private func approvals(for profile: UUID) throws -> [Suggestion] {
    try readApprovals(
      "SELECT id,profile,entry,binding,domain,label FROM approvals WHERE profile=? ORDER BY rowid",
      profile)
  }
  func approval(_ id: UUID) throws -> Suggestion? {
    try readApprovals("SELECT id,profile,entry,binding,domain,label FROM approvals WHERE id=?", id)
      .first
  }

  func publicationStamp() throws -> Data {
    guard let stamp = try rows("SELECT desired FROM publication WHERE id=1").first?.first else {
      throw Store.failure
    }
    return stamp
  }
  func projection() throws -> (stamp: Data, items: [Suggestion]) {
    let stamp = try publicationStamp()
    let values = try list().flatMap { try approvals(for: $0.id) }
    return (stamp, values)
  }
  func acknowledge(_ stamp: Data) throws -> Bool {
    try execute("UPDATE publication SET published=? WHERE id=1 AND desired=?", [stamp, stamp])
    return sqlite3_changes(connection) == 1
  }
  func pending() throws -> Bool {
    try !rows("SELECT desired FROM publication WHERE desired IS NOT published").isEmpty
  }
}
