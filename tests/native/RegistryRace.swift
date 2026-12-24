import AuthenticationServices
import Darwin
import Foundation

@main struct RegistryTest {
  static let sample = Entry(
    issuer: "Example", account: "user@example.test", seed: "JBSWY3DPEHPK3PXP",
    domains: ["login.example.test"])
  static func check(_ value: Bool) throws {
    if !value { throw VaultFailure("Registry check failed.") }
  }
  static func swap(_ from: Profile) -> Profile {
    var p = from
    p.revision = UUID()
    return p
  }
  @MainActor static func main() async {
    do {
      try run()
      if CommandLine.arguments.count == 1 {
        try upgradeApprovals()
        try await publicationChecks()
        try await capacity()
      }
    } catch {
      FileHandle.standardError.write(
        Data(("Registry test failed. " + error.localizedDescription + "\n").utf8))
      exit(1)
    }
  }
  static func run() throws {
    let args = CommandLine.arguments
    if args.count == 4 {
      let root = URL(fileURLWithPath: args[2])
      let before = try JSONDecoder().decode(Profile.self, from: Data(base64Encoded: args[3])!)
      if args[1] == "abandon" {
        try Registry.access(write: true, root: root) { db in
          try db.remove(before)
          Darwin._exit(47)
        }
        return
      }
      var changed = sample
      changed.domains = ["changed.test"]
      do {
        try Registry.access(write: true, root: root) { db in
          try db.save(
            before, swap(before), packet: Data("changed encrypted bytes".utf8), entries: [changed],
            creating: false)
          usleep(80000)
        }
      } catch { exit(17) }
      return
    }
    let root = FileManager.default.temporaryDirectory.resolvingSymlinksInPath()
      .appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    let profile = Profile(name: "Work", suggestions: true)
    let first = swap(profile)
    let other = Profile(name: "Personal", suggestions: true)
    let second = swap(other)
    let data = Data("opaque test bytes".utf8)
    print("setup")
    let original = try Registry.access(write: true, root: root) { db in
      try db.save(profile, first, packet: data, entries: [sample], creating: true)
      try db.save(other, second, packet: data, entries: [sample], creating: true)
      let batch = try db.projection()
      try check(batch.items.count == 2 && batch.items[0].id != batch.items[1].id)
      try check(
        !String(decoding: JSONEncoder().encode(batch.items), as: UTF8.self).contains(sample.seed))
      try check(try db.acknowledge(batch.stamp))
      try check(try !db.pending())
      return batch
    }
    func domain(_ name: String) -> ASCredentialServiceIdentifier {
      ASCredentialServiceIdentifier(identifier: name, type: .domain)
    }
    func url(_ name: String) -> ASCredentialServiceIdentifier {
      ASCredentialServiceIdentifier(identifier: name, type: .URL)
    }
    let site = try AutoFillTarget(services: [
      domain("LOGIN.EXAMPLE.TEST"), url("https://login.example.test:443/login?next=home"),
    ])
    let manual = try AutoFillTarget(services: [])
    let chosen = try AutoFillTarget(identity: original.items[0].identity, root: root)
    var another = sample
    another.id = UUID()
    var unlinked = sample
    unlinked.domains = []
    var rotated = sample
    rotated.binding = UUID()
    var locked = first
    locked.lockedBackup = UUID()
    var disabled = first
    disabled.suggestions = false
    try check(manual.allows(unlinked, in: second) && !manual.allows(locked))
    try check(site.allows(sample, in: first) && site.allows(another, in: second))
    try check(!site.allows(unlinked, in: first))
    try check(chosen.allows(sample, in: first) && !chosen.allows(sample, in: second))
    try check(!chosen.allows(another, in: first) && !chosen.allows(rotated, in: first))
    try check(!chosen.allows(disabled) && !chosen.allows(locked))
    let wrongSite = ASOneTimeCodeCredentialIdentity(
      serviceIdentifier: domain("example.test"), label: "Untrusted label",
      recordIdentifier: original.items[0].id.uuidString)
    try check((try? AutoFillTarget(identity: wrongSite, root: root)) == nil)
    for name in ["example.test", "x.login.example.test", "login.example.test.evil.test"] {
      let unrelated = try AutoFillTarget(services: [domain(name)])
      try check(!unrelated.allows(sample, in: first))
      try check(
        (try? AutoFillTarget(services: [domain("login.example.test"), domain(name)])) == nil)
    }
    for invalid in [
      domain("localhost"), domain("*.example.test"), domain("127.0.0.1"),
      domain("login.example.test:443"),
      url("http://login.example.test"), url("https://a@login.example.test"),
      url("https://login%2Eexample.test"), url("https://login.example.test:99999"),
      url("https://login.example.test:"), url("https://login.example.test."), url("https://☀.test"),
    ] {
      try check((try? AutoFillTarget(services: [invalid])) == nil)
      try check((try? AutoFillTarget(services: [domain("login.example.test"), invalid])) == nil)
    }
    print(
      "AutoFill manual, exact domain, selected identity, cross-profile and conflicting request checks passed."
    )
    func child(_ mode: String, _ p: Profile) throws -> Process {
      let proc = Process()
      proc.executableURL = URL(fileURLWithPath: args[0])
      proc.arguments = [mode, root.path, try JSONEncoder().encode(p).base64EncodedString()]
      try proc.run()
      return proc
    }
    print("race")
    let firstWriter = try child("save", first)
    let secondWriter = try child("save", first)
    firstWriter.waitUntilExit()
    secondWriter.waitUntilExit()
    try check([firstWriter.terminationStatus, secondWriter.terminationStatus].sorted() == [0, 17])
    print("stale")
    let updated = try Registry.access(write: true, root: root) { db in
      let current = try db.list()[0]
      try check(current.revision != first.revision)
      try check((try? db.packet(first)) == nil)
      try check(try db.packet(current) == Data("changed encrypted bytes".utf8))
      try check(try db.packet(second) == data)
      let projection = try db.projection()
      try check(
        projection.items.count == 2 && projection.items[0].id != original.items[0].id
          && projection.items[1] == original.items[1])
      try check(try db.approval(original.items[0].id) == nil)
      try check(try !db.acknowledge(original.stamp))
      try check(try db.pending())
      try check((try? db.remove(first)) == nil)
      return current
    }
    try check((try? AutoFillTarget(identity: original.items[0].identity, root: root)) == nil)
    print("rollback")
    let aborted = try child("abandon", updated)
    aborted.waitUntilExit()
    print("deletion")
    try check(aborted.terminationStatus == 47)
    try Registry.access(write: true, root: root) { db in
      try check(try db.list() == [updated, second])
      try check(try db.projection().items.count == 2)
      try db.remove(updated)
    }
    try Registry.access(write: true, root: root) { db in
      try check(try db.list() == [second])
      try check(try db.projection().items == [original.items[1]])
      try check(
        (try? db.save(updated, swap(updated), packet: data, entries: [], creating: true)) == nil)
      let cloud = Profile(name: "Example", cloudOwner: UUID().uuidString)
      let vault = UUID().uuidString
      let persisted = swap(cloud)
      try db.save(cloud, persisted, packet: data, vault: vault, entries: [], creating: true)
      let deadline = Date().addingTimeInterval(30)
      try check(try db.syncAfter(persisted.id) == nil)
      try check(try db.deferSync(persisted, until: deadline) == deadline)
      try check(try db.deferSync(persisted, until: Date()) == deadline)
      try check(try db.syncAfter(second.id) == nil)
      try check(try db.packet(persisted) == data)
      try check((try? db.deferSync(cloud, until: deadline)) == nil)
      try check(try db.syncAfter(persisted.id) == deadline)
      let duplicate = Profile(name: "B", cloudOwner: cloud.cloudOwner)
      try check(
        (try? db.save(
          duplicate, swap(duplicate), packet: data, vault: UUID().uuidString, entries: [],
          creating: true)) == nil)
      let wrong = Profile(name: "C", cloudOwner: UUID().uuidString)
      try check(
        (try? db.save(wrong, swap(wrong), packet: data, vault: vault, entries: [], creating: true))
          == nil)
    }
    try Registry.access(write: true, root: root) { db in
      guard let profile = try db.list().first(where: { $0.cloudOwner != nil }) else {
        throw Store.failure
      }
      try check(try db.syncAfter(profile.id) != nil)
      try db.remove(profile)
      try check(try db.syncAfter(profile.id) == nil)
      try check((try? db.deferSync(profile, until: .now)) == nil)
    }
    print("Sync deadline isolation, stale write rejection and deletion passed.")
    print("migration")
    let migration = root.appendingPathComponent("migration")
    try FileManager.default.createDirectory(at: migration, withIntermediateDirectories: true)
    try JSONEncoder().encode([second]).write(to: migration.appendingPathComponent("profiles.json"))
    try check((try? Registry.access(root: migration) { try $0.list() }) == nil)
    try data.write(to: migration.appendingPathComponent(second.revision.uuidString + ".box"))
    try Registry.access(root: migration) { db in try check(try db.packet(second) == data) }
    print(
      "Real SQLite process race, abandoned transaction, stale removal, tombstone, unique owners, permission invalidation and preview upgrade passed."
    )
  }
}
