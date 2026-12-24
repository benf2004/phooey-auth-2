import AuthenticationServices
import Clibsodium
import Foundation
import LocalAuthentication
import Security

struct NewerVault: Codable, Hashable {
  let epoch, version: Int
  let publicKey: String
}

struct Profile: Codable, Identifiable, Hashable {
  var id = UUID()
  var name: String
  var cloudOwner: String? = nil
  var needsVerification = false
  var deviceBinding: DeviceBinding?
  var offerReenrollment: Bool?
  var suggestions = false
  // Optional so profiles saved before this setting default to returning locked.
  var reopenOnReturn: Bool?
  var canReopen: Bool {
    reopenOnReturn == true && cloudOwner == nil && lockedBackup == nil && newerVault == nil
      && !needsVerification
  }
  // A backup ID is present only until the first authenticated import.
  var lockedBackup: UUID? = nil
  // An authenticated password change was seen while local writes were pending.
  var newerVault: NewerVault?
  var revision = UUID()
}
private struct Packet: Codable {
  let wrappedMaster, wrappedAuth, header, cipher: [UInt8]
}
enum Store {
  static let shared = "group.foo.phooey.auth"
  static var failure: VaultFailure {
    VaultFailure("Couldn’t open protected storage. Check your device settings.")
  }
  static func root() throws -> URL {
    guard var url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: shared),
      sodium_init() >= 0
    else { throw failure }
    if try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup != true {
      var flags = URLResourceValues()
      flags.isExcludedFromBackup = true
      try url.setResourceValues(flags)
    }
    return url
  }
  static func profiles() throws -> [Profile] { try Registry.access { try $0.list() } }
  static func random(_ size: Int) throws -> [UInt8] {
    var bytes = [UInt8](repeating: 0, count: size)
    guard SecRandomCopyBytes(kSecRandomDefault, size, &bytes) == errSecSuccess else {
      throw failure
    }
    return bytes
  }
  static func query(_ p: Profile) -> [String: Any] {
    var q: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "foo.phooey.auth.device",
      kSecAttrAccount as String: p.id.uuidString,
    ]
    q[kSecAttrAccessGroup as String] = Bundle.main.object(forInfoDictionaryKey: "KeychainGroup")
    return q
  }
  static func device(_ p: Profile, create: Bool = false) throws -> [UInt8] {
    var q = query(p)
    if create {
      let key = try random(32)
      q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
      q[kSecValueData as String] = Data(key)
      guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw failure }
      return key
    }
    q[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let d = item as? Data,
      d.count == 32
    else { throw failure }
    return Array(d)
  }
  private static func localContext(_ purpose: String, _ p: Profile) throws -> [UInt8] {
    try SharedCore.keyContext([
      purpose, p.id.uuidString, p.id.uuidString, "1", "", "", p.revision.uuidString,
    ])
  }
  private static func readKey(_ wrapped: [UInt8], _ key: [UInt8], _ purpose: String, _ p: Profile)
    throws -> [UInt8]
  {
    if wrapped.count == 72 { return try openKey(b64(wrapped), key) }
    return try KeyEnvelope.reveal(wrapped, under: key, context: localContext(purpose, p))
  }
  private static func validateLocal(_ rows: [Entry]) throws {
    guard rows.count <= 3000, Set(rows.map(\.id)).count == rows.count else { throw failure }
    for row in rows {
      var checked = row
      try checked.validate()
      guard checked == row else { throw failure }
    }
  }
  static func open(_ profile: Profile) throws -> [Entry] {
    guard profile.lockedBackup == nil, profile.cloudOwner == nil else { throw failure }
    let bytes = try Registry.access { try $0.packet(profile) }
    let packet = try JSONDecoder().decode(Packet.self, from: bytes)
    guard packet.wrappedMaster.count == packet.wrappedAuth.count else { throw failure }
    var deviceKey = try device(profile)
    defer { KeyEnvelope.wipe(&deviceKey) }
    var master = try readKey(packet.wrappedMaster, deviceKey, "local-master", profile)
    defer { KeyEnvelope.wipe(&master) }
    var key = try readKey(packet.wrappedAuth, master, "local-auth", profile)
    defer { KeyEnvelope.wipe(&key) }
    var state = crypto_secretstream_xchacha20poly1305_state()
    let ad = Array((profile.id.uuidString + profile.revision.uuidString).utf8)
    guard packet.header.count == 24, (17...1_500_000).contains(packet.cipher.count),
      crypto_secretstream_xchacha20poly1305_init_pull(&state, packet.header, key) == 0
    else { throw failure }
    var plain = [UInt8](repeating: 0, count: packet.cipher.count - 17)
    var tag: UInt8 = 0
    guard
      crypto_secretstream_xchacha20poly1305_pull(
        &state, &plain, nil, &tag, packet.cipher, UInt64(packet.cipher.count), ad, UInt64(ad.count))
        == 0, tag == 3
    else { throw failure }
    defer { plain.withUnsafeMutableBytes { sodium_memzero($0.baseAddress, $0.count) } }
    let entries = try JSONDecoder().decode([Entry].self, from: Data(plain))
    try validateLocal(entries)
    guard try profiles().contains(profile) else { throw failure }
    return entries
  }
  static func stage(_ file: Data, name: String) throws -> Profile {
    // Decode and re-encode only the supported encrypted envelope. Ignore
    // unrelated file fields and retain both original IDs for authentication.
    let envelope = try Portable.envelope(file)
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let id = UUID(uuidString: envelope.backupId), (1...40).contains(clean.count) else {
      throw Portable.failure
    }
    let encoded = try JSONEncoder().encode(envelope)
    guard encoded.count <= 2_500_000 else { throw Portable.failure }
    let initial = Profile(name: clean, lockedBackup: id)
    var locked = initial
    locked.revision = UUID()
    _ = try device(locked, create: true)
    do {
      try Registry.access(write: true) { db in
        guard try !db.list().contains(where: { $0.name.lowercased() == clean.lowercased() }) else {
          throw VaultFailure("Choose a unique profile name.")
        }
        try db.save(initial, locked, packet: encoded, entries: [], creating: true)
      }
      return locked
    } catch {
      SecItemDelete(query(locked) as CFDictionary)
      throw error
    }
  }
  static func readBackup(_ profile: Profile, password: String) throws -> [Entry] {
    guard let id = profile.lockedBackup, profile.cloudOwner == nil, !profile.suggestions,
      !profile.needsVerification
    else { throw failure }
    let file = try Registry.access { try $0.packet(profile) }
    guard try UUID(uuidString: Portable.envelope(file).backupId) == id else {
      throw Portable.failure
    }
    return try Portable.restore(file, password: password)
  }
  static func convert(_ profile: Profile, password: String, current: @MainActor () -> Bool)
    async throws -> Profile
  {
    let entries = try await Task.detached { try readBackup(profile, password: password) }.value
    return try await MainActor.run {
      guard current(), !Task.isCancelled else { throw failure }
      return try storeLocal(profile, entries, creating: false)
    }
  }
  static func commit(_ previous: Profile, _ entries: [Entry], creating: Bool = false) throws
    -> Profile
  {
    guard previous.lockedBackup == nil else { throw failure }
    return try storeLocal(previous, entries, creating: creating)
  }
  private static func storeLocal(_ previous: Profile, _ entries: [Entry], creating: Bool) throws
    -> Profile
  {
    guard previous.cloudOwner == nil else { throw failure }
    var p = previous
    p.lockedBackup = nil
    p.revision = UUID()
    try validateLocal(entries)
    var clear = Array(try JSONEncoder().encode(entries))
    defer { KeyEnvelope.wipe(&clear) }
    guard clear.count <= 1_499_983, entries.count <= 3000 else {
      throw VaultFailure("Vault size limit reached.")
    }
    var deviceKey = try device(p, create: creating)
    defer { KeyEnvelope.wipe(&deviceKey) }
    var committed = false
    defer { if creating && !committed { SecItemDelete(query(p) as CFDictionary) } }
    var master = try random(32)
    defer { KeyEnvelope.wipe(&master) }
    var auth = try random(32)
    defer { KeyEnvelope.wipe(&auth) }
    var state = crypto_secretstream_xchacha20poly1305_state()
    var header = [UInt8](repeating: 0, count: 24)
    var cipher = [UInt8](repeating: 0, count: clear.count + 17)
    let ad = Array((p.id.uuidString + p.revision.uuidString).utf8)
    guard crypto_secretstream_xchacha20poly1305_init_push(&state, &header, auth) == 0,
      crypto_secretstream_xchacha20poly1305_push(
        &state, &cipher, nil, clear, UInt64(clear.count), ad, UInt64(ad.count), 3) == 0
    else { throw failure }
    let packet = try Packet(
      wrappedMaster: KeyEnvelope.protect(
        master, under: deviceKey, context: localContext("local-master", p)),
      wrappedAuth: KeyEnvelope.protect(auth, under: master, context: localContext("local-auth", p)),
      header: header,
      cipher: cipher)
    let data = try JSONEncoder().encode(packet)
    try Registry.access(write: true) {
      if previous.lockedBackup != nil { _ = try $0.packet(previous) }
      try $0.save(previous, p, packet: data, entries: entries, creating: creating)
    }
    committed = true
    return p
  }
  static func remove(_ p: Profile) throws {
    try Registry.access(write: true) { try $0.remove(p) }
    SecItemDelete(query(p) as CFDictionary)
  }
  static func verify(_ p: Profile) async throws {
    let context = LAContext()
    defer { context.invalidate() }
    guard
      try await context.evaluatePolicy(
        .deviceOwnerAuthentication, localizedReason: "Show codes for " + p.name)
    else { throw failure }
  }
}

// The availability query only personalizes the prompt. Every actual unlock
// performs a new owner verification through Keychain or LocalAuthentication.
enum DeviceUnlock {
  static var method: (name: String, icon: String) {
    let context = LAContext()
    defer { context.invalidate() }
    _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    switch context.biometryType {
    case .faceID: return ("Face ID", "faceid")
    case .touchID: return ("Touch ID", "touchid")
    default: return ("device passcode", "lock")
    }
  }
}
