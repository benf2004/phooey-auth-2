import Foundation
import LocalAuthentication
import Security

// The device key stays in Keychain. Only the encrypted master and the random
// enrollment identifier travel with the profile in the protected App Group.
struct DeviceBinding: Codable, Hashable {
  let id: UUID
  let wrapped: String

  private static func context(
    _ device: [UInt8], id: UUID, profile: Profile, snapshot: CloudSnapshot
  ) throws -> [UInt8] {
    guard device.count == 32, profile.cloudOwner == snapshot.owner, profile.newerVault == nil,
      UUID(uuidString: snapshot.owner) != nil, UUID(uuidString: snapshot.vault) != nil,
      snapshot.epoch > 0
    else { throw cloudError }
    let purpose = try json([
      "device-unlock-v1", id.uuidString, profile.id.uuidString, snapshot.owner,
      snapshot.vault, String(snapshot.epoch), snapshot.publicKey,
    ])
    return expand(device, purpose)
  }
  init(master: [UInt8], device: [UInt8], profile: Profile, snapshot: CloudSnapshot) throws {
    let id = UUID()
    self.id = id
    wrapped = try snapshot.protect(
      "device", master, under: Self.context(device, id: id, profile: profile, snapshot: snapshot),
      slot: [profile.id.uuidString, id.uuidString])
  }
  func open(device: [UInt8], profile: Profile, snapshot: CloudSnapshot) throws -> [UInt8] {
    guard profile.needsVerification, profile.deviceBinding == self else { throw cloudError }
    return try snapshot.reveal(
      "device", wrapped, under: Self.context(device, id: id, profile: profile, snapshot: snapshot),
      slot: [profile.id.uuidString, id.uuidString])
  }
}

struct DeviceRetry: LocalizedError {
  let profile: Profile
  let removed: Bool
  var errorDescription: String? {
    removed
      ? "Device unlock is no longer available. Enter your vault password to set it up again."
      : "Your vault is still locked. Try again or enter your password."
  }
}

struct CloudCache: Codable {
  var remote: CloudSnapshot
  var pending: Fields?
  var approvals: [String: UUID]
  // Only one immutable upload and one newer full replacement need storage.
  var successor: Fields?
  var conflict: Bool?
  static func snapshot(_ request: Fields) throws -> CloudSnapshot {
    guard let text = request["snapshot"] else { throw cloudError }
    let data = Data(text.utf8)
    guard data.count <= 2_004_000 else { throw cloudError }
    try checkWireJSON(data)
    return try JSONDecoder().decode(CloudSnapshot.self, from: data)
  }
  var current: CloudSnapshot {
    get throws {
      guard let latest = successor ?? pending else { return remote }
      return try Self.snapshot(latest)
    }
  }
  func acknowledging(_ submitted: Fields, _ ack: CloudSnapshot) throws -> Fields? {
    guard pending == submitted, try Self.snapshot(submitted) == ack, ack.follows(remote),
      ack.version == remote.version + 1
    else { throw cloudError }
    if let successor {
      let next = try Self.snapshot(successor)
      guard next.follows(ack), next.version == ack.version + 1
      else { throw cloudError }
    }
    return successor
  }
  func rows(_ key: [UInt8]) throws -> [Entry] {
    try current.decrypt(key, operation: (successor ?? pending)?["operation"]).map { entry in
      var e = entry
      if let b = approvals[e.id.uuidString] { e.binding = b }
      return e
    }
  }
  static func load(_ p: Profile) throws -> Self {
    guard p.cloudOwner != nil else { throw cloudError }
    let cache = try JSONDecoder().decode(Self.self, from: Registry.access { try $0.packet(p) })
    guard cache.remote.owner == p.cloudOwner else { throw cloudError }
    return cache
  }
  static func commit(
    _ p: Profile, remote: CloudSnapshot, pending: Fields?, rows: [Entry], successor: Fields? = nil,
    conflict: Bool = false, creating: Bool = false
  ) throws
    -> Profile
  {
    guard p.newerVault == nil, p.cloudOwner == remote.owner, successor == nil || pending != nil,
      Set(rows.map(\.id)).count == rows.count
    else { throw cloudError }
    var next = p
    next.revision = UUID()
    let approvals = Dictionary(uniqueKeysWithValues: rows.map { ($0.id.uuidString, $0.binding) })
    let cache = Self(
      remote: remote, pending: pending, approvals: approvals, successor: successor,
      conflict: conflict)
    let data = try JSONEncoder().encode(cache)
    try Registry.access(write: true) {
      try $0.save(p, next, packet: data, vault: remote.vault, entries: rows, creating: creating)
    }
    return next
  }
  static func lookup(_ p: Profile, binding: DeviceBinding? = nil) -> [String: Any] {
    var q = Store.query(p)
    q[kSecAttrService as String] = "foo.phooey.auth.remembered"
    q[kSecAttrSynchronizable as String] = false
    if let binding = binding ?? p.deviceBinding {
      q[kSecAttrAccount as String] = p.id.uuidString + "." + binding.id.uuidString
    }
    return q
  }
  static func forget(_ p: Profile) throws {
    let status = SecItemDelete(lookup(p) as CFDictionary)
    // Earlier previews stored an unbound encrypted wrapper in a separate file.
    if let url = try? wrapURL(p), FileManager.default.fileExists(atPath: url.path) {
      try FileManager.default.removeItem(at: url)
    }
    guard status == errSecSuccess || status == errSecItemNotFound else { throw cloudError }
  }
  static func disable(_ p: Profile, expired: Bool = false) throws -> Profile {
    // A revision change also invalidates a pending owner prompt in the extension.
    let next = try Registry.access(write: true) {
      try $0.setDeviceBinding(p, nil, expired: expired)
    }
    try forget(p)
    return next
  }
  static func remember(_ p: Profile, key: [UInt8]) throws -> Profile {
    guard p.newerVault == nil, !p.needsVerification, p.deviceBinding == nil else {
      throw cloudError
    }
    let cache = try load(p)
    _ = try cache.rows(key)
    guard
      let acl = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil)
    else { throw cloudError }
    let device = try fresh(32)
    let binding = try DeviceBinding(master: key, device: device, profile: p, snapshot: cache.remote)
    let query = lookup(p, binding: binding)
    var q = query
    q[kSecAttrAccessControl as String] = acl
    q[kSecValueData as String] = Data(device)
    guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else {
      throw VaultFailure("Set a device passcode to enable device unlock.")
    }
    do {
      return try Registry.access(write: true) { try $0.setDeviceBinding(p, binding) }
    } catch {
      SecItemDelete(query as CFDictionary)
      throw error
    }
  }
  private static func wrapURL(_ p: Profile) throws -> URL {
    try Store.root().appendingPathComponent("access-" + p.id.uuidString)
  }
  static func retry(_ p: Profile, stale: Bool) throws -> DeviceRetry {
    let current = try stale ? disable(p, expired: true) : p
    return DeviceRetry(profile: current, removed: stale)
  }
  static func unlock(_ p: Profile, password: String?) async throws -> ([UInt8], [Entry]) {
    let cache = try load(p)
    let master: [UInt8]
    if let password {
      let p = cache.remote
      master = try await Task.detached { try p.passwordMaster(deriveKey(password, p.salt)) }.value
    } else {
      guard p.newerVault == nil, p.needsVerification else { throw cloudError }
      guard let binding = p.deviceBinding else { throw try retry(p, stale: true) }
      let context = LAContext()
      defer { context.invalidate() }
      do {
        guard
          try await context.evaluatePolicy(
            .deviceOwnerAuthentication, localizedReason: "Open " + p.name)
        else { throw cloudError }
      } catch {
        try Task.checkCancellation()
        throw try retry(p, stale: (error as? LAError)?.code == .passcodeNotSet)
      }
      try Task.checkCancellation()
      guard try Store.profiles().contains(p) else { throw Store.failure }
      var q = lookup(p)
      q[kSecReturnData as String] = true
      q[kSecUseAuthenticationContext as String] = context
      var item: CFTypeRef?
      let status = SecItemCopyMatching(q as CFDictionary, &item)
      guard status == errSecSuccess, let data = item as? Data else {
        throw try retry(p, stale: status == errSecItemNotFound || status == errSecDecode)
      }
      do {
        master = try binding.open(device: Array(data), profile: p, snapshot: cache.remote)
      } catch { throw try retry(p, stale: true) }
    }
    try Task.checkCancellation()
    let rows = try cache.rows(master)
    guard try Store.profiles().contains(p) else { throw Store.failure }
    return (master, rows)
  }
}
