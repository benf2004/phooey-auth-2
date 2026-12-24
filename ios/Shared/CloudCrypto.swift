import AuthArgon
import Clibsodium
import CryptoKit
import Foundation

typealias Fields = [String: String]
let cloudError = VaultFailure("Unable to verify cloud vault. Check your credentials.")
func data64(_ value: String, _ length: Int? = nil) throws -> [UInt8] {
  guard let data = Data(base64Encoded: value), length == nil || length == data.count else {
    throw cloudError
  }
  return Array(data)
}
func b64(_ value: [UInt8]) -> String { Data(value).base64EncodedString() }
func json<T: Encodable>(_ value: T) throws -> String {
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
  return String(decoding: try encoder.encode(value), as: UTF8.self)
}
func fresh(_ n: Int) throws -> [UInt8] {
  guard sodium_init() >= 0 else { throw cloudError }
  var data = [UInt8](repeating: 0, count: n)
  randombytes_buf(&data, n)
  return data
}
func deriveKey(_ password: String, _ salt: String) throws -> [UInt8] {
  var result = [UInt8](repeating: 0, count: 32)
  let bytes = Array(password.utf8)
  guard
    argon2id_hash_raw(3, 65536, 4, bytes, bytes.count, try data64(salt, 16), 16, &result, 32) == 0
  else { throw cloudError }
  return result
}
func expand(_ key: [UInt8], _ label: String) -> [UInt8] {
  let k = HKDF<SHA256>.deriveKey(
    inputKeyMaterial: SymmetricKey(data: key), salt: Data(repeating: 0, count: 32),
    info: Data(("phooey-auth-v1/" + label).utf8), outputByteCount: 32)
  return k.withUnsafeBytes { Array($0) }
}
func openKey(_ value: String, _ wrapping: [UInt8]) throws -> [UInt8] {
  let box = try data64(value, 72)
  var key = [UInt8](repeating: 0, count: 32)
  guard wrapping.count == 32,
    crypto_secretbox_open_easy(&key, Array(box.dropFirst(24)), 48, Array(box.prefix(24)), wrapping)
      == 0
  else { throw cloudError }
  return key
}
func signer(_ key: [UInt8]) throws -> Curve25519.Signing.PrivateKey {
  try Curve25519.Signing.PrivateKey(rawRepresentation: key)
}
func sign(_ key: [UInt8], _ parts: [String]) throws -> String {
  try signer(key).signature(for: Data(json(parts).utf8)).base64EncodedString()
}
// Check service keys before Foundation reduces an object to a dictionary.
// The API uses literal ASCII field names. Values may contain arbitrary JSON escapes.
func checkWireJSON(_ data: Data) throws {
  let bytes = Array(data)
  var scopes = [Set<String>]()
  var i = 0
  while i < bytes.count {
    switch bytes[i] {
    case 123, 91:
      guard scopes.count < 16 else { throw cloudError }
      scopes.append([])
    case 125, 93:
      guard !scopes.isEmpty else { throw cloudError }
      scopes.removeLast()
    case 34:
      i += 1
      let start = i
      while i < bytes.count && bytes[i] != 34 {
        if bytes[i] == 92 { i += 1 }
        i += 1
      }
      guard i < bytes.count else { throw cloudError }
      var after = i + 1
      while after < bytes.count && [9, 10, 13, 32].contains(bytes[after]) { after += 1 }
      if after < bytes.count && bytes[after] == 58 {
        guard let level = scopes.indices.last, scopes[level].count < 128,
          (1...127).contains(i - start), !(48...57).contains(bytes[start]),
          bytes[start..<i].allSatisfy({ b in
            b == 95 || (65...90).contains(b) || (97...122).contains(b) || (48...57).contains(b)
          })
        else { throw cloudError }
        let key = String(decoding: bytes[start..<i], as: UTF8.self)
        guard scopes[level].insert(key).inserted else { throw cloudError }
      }
    default: break
    }
    i += 1
  }
  guard scopes.isEmpty else { throw cloudError }
}

struct CloudSnapshot: Codable, Equatable {
  var owner, vault: String
  var version, epoch: Int
  var salt, master, auth, publicKey, box: String
  // Ordinary writes can change only the encrypted contents and version.
  func follows(_ prior: Self, allowRotation: Bool = false) -> Bool {
    guard owner == prior.owner, vault == prior.vault, !prior.signed || signed,
      !prior.master.hasPrefix("k1.") || master.hasPrefix("k1.")
    else { return false }
    if version == prior.version { return self == prior }
    guard version > prior.version else { return false }
    if epoch != prior.epoch { return allowRotation && epoch > prior.epoch }
    return publicKey == prior.publicKey && master == prior.master && auth == prior.auth
      && salt == prior.salt
  }
  private var previewAD: [UInt8] {
    Array(
      "[\"phooey-cloud-1\",\"\(owner)\",\"\(vault)\",\(version),\(epoch),\"\(publicKey)\"]".utf8)
  }
  private func seal(_ bytes: [UInt8], _ key: [UInt8], _ context: [UInt8]) throws -> [UInt8] {
    var header = [UInt8](repeating: 0, count: 24)
    var cipher = [UInt8](repeating: 0, count: bytes.count + 17)
    var state = crypto_secretstream_xchacha20poly1305_state()
    var buffer = bytes
    if buffer.isEmpty { buffer = [0] }
    guard key.count == 32,
      crypto_secretstream_xchacha20poly1305_init_push(&state, &header, key) == 0,
      crypto_secretstream_xchacha20poly1305_push(
        &state, &cipher, nil, buffer, UInt64(bytes.count), context, UInt64(context.count), 3) == 0
    else { throw cloudError }
    return header + cipher
  }
  private func unseal(_ data: [UInt8], _ key: [UInt8], _ context: [UInt8]) throws -> [UInt8] {
    guard key.count == 32, data.count >= 41, data.count <= 1_500_000 else { throw cloudError }
    var plain = [UInt8](repeating: 0, count: max(1, data.count - 41))
    var tag: UInt8 = 0
    var state = crypto_secretstream_xchacha20poly1305_state()
    guard crypto_secretstream_xchacha20poly1305_init_pull(&state, Array(data.prefix(24)), key) == 0,
      crypto_secretstream_xchacha20poly1305_pull(
        &state, &plain, nil, &tag, Array(data.dropFirst(24)), UInt64(data.count - 24), context,
        UInt64(context.count)) == 0, tag == 3
    else { throw cloudError }
    return data.count == 41 ? [] : plain
  }
  private static let marker = Array("PHOOEY".utf8) + [UInt8(2), 1]
  private static let headerBytes = 108
  private static let maxPacked = 1_500_000 - headerBytes - 41
  private static func lengthBytes(_ n: Int) -> [UInt8] {
    withUnsafeBytes(of: UInt32(n).bigEndian) { Array($0) }
  }
  private func context(_ operation: String) throws -> [UInt8] {
    try SharedCore.snapshotScope([
      owner, vault, String(version), String(epoch), publicKey, salt, master, auth, operation,
    ])
  }
  private static func proof(_ ad: [UInt8], _ ciphertext: [UInt8]) -> [UInt8] {
    ad + lengthBytes(headerBytes + ciphertext.count) + Array(SHA256.hash(data: Data(ciphertext)))
  }
  private static func clear(_ bytes: inout [UInt8]) {
    bytes.withUnsafeMutableBytes { p in
      if let start = p.baseAddress { sodium_memzero(start, p.count) }
    }
  }
  var signed: Bool { box.hasPrefix("UEhPT0VZ") }
  func decrypt(_ mainKey: [UInt8], operation: String? = nil) throws -> [Entry] {
    guard UUID(uuidString: owner) != nil, UUID(uuidString: vault) != nil,
      box.utf8.count <= 2_000_000, mainKey.count == 32,
      (1...9_007_199_254_740_991).contains(version), (1...9_007_199_254_740_991).contains(epoch)
    else { throw cloudError }
    let signerKey = try signer(signingSeed(mainKey)).publicKey
    guard signerKey.rawRepresentation.base64EncodedString() == publicKey else { throw cloudError }
    let raw = try data64(box)
    guard b64(raw) == box else { throw cloudError }
    var key = try dataKey(mainKey)
    defer { Self.clear(&key) }
    let ad: [UInt8]
    var body: [UInt8]
    if signed {
      guard raw.count >= Self.headerBytes + 45, raw.starts(with: Self.marker),
        let identifier = String(bytes: raw[8..<44], encoding: .utf8),
        operation == nil || operation == identifier
      else { throw cloudError }
      ad = try context(identifier)
      let ciphertext = Array(raw.dropFirst(Self.headerBytes))
      guard
        signerKey.isValidSignature(
          Data(raw[44..<Self.headerBytes]), for: Data(Self.proof(ad, ciphertext)))
      else { throw cloudError }
      var outer = expand(mainKey, "snapshot-collection-v2")
      defer { Self.clear(&outer) }
      body = try unseal(ciphertext, outer, ad)
    } else {
      ad = previewAD
      body = try unseal(raw, key, ad)
    }
    defer { Self.clear(&body) }
    var offset = 0
    func nextLength() throws -> Int {
      guard offset + 4 <= body.count else { throw cloudError }
      defer { offset += 4 }
      return body[offset..<offset + 4].reduce(0) { $0 * 256 + Int($1) }
    }
    let count = signed ? try nextLength() : nil
    guard (count ?? 0) <= 3000 else { throw cloudError }
    var entries = [Entry]()
    var seen = Set<UUID>()
    while offset < body.count {
      guard entries.count < 3000 else { throw cloudError }
      let n = try nextLength()
      guard n >= 41, n <= body.count - offset else { throw cloudError }
      var plain = try unseal(Array(body[offset..<offset + n]), key, ad)
      defer { Self.clear(&plain) }
      let entry =
        signed
        ? try SharedCore.decodeRecord(plain, vault: vault)
        : try JSONDecoder().decode(TransferEntry.self, from: Data(plain)).decoded()
      guard seen.insert(entry.id).inserted else { throw cloudError }
      entries.append(entry)
      offset += n
    }
    guard count == nil || count == entries.count else { throw cloudError }
    return entries
  }
  mutating func encrypt(
    _ entries: [Entry], _ mainKey: [UInt8], operation: String = UUID().uuidString
  ) throws {
    guard entries.count <= 3000 else {
      throw VaultFailure("A vault can hold up to 3,000 accounts. Your saved copy is unchanged.")
    }
    guard mainKey.count == 32, Set(entries.map(\.id)).count == entries.count else {
      throw cloudError
    }
    let ad = try context(operation)
    let signing = try signer(signingSeed(mainKey))
    guard signing.publicKey.rawRepresentation.base64EncodedString() == publicKey else {
      throw cloudError
    }
    var key = try dataKey(mainKey)
    var payload = Self.lengthBytes(entries.count)
    defer {
      Self.clear(&key)
      Self.clear(&payload)
    }
    for e in entries {
      var plain = try SharedCore.encodeRecord(e, vault: vault)
      defer { Self.clear(&plain) }
      guard payload.count + plain.count + 45 <= Self.maxPacked else {
        throw VaultFailure(
          "This vault exceeds its encrypted size limit. Your saved copy is unchanged.")
      }
      let part = try seal(plain, key, ad)
      payload += Self.lengthBytes(part.count)
      payload += part
    }
    var outer = expand(mainKey, "snapshot-collection-v2")
    defer { Self.clear(&outer) }
    let ciphertext = try seal(payload, outer, ad)
    let signature = try signing.signature(for: Data(Self.proof(ad, ciphertext)))
    var output = Self.marker + Array(operation.utf8)
    output += signature
    output += ciphertext
    box = b64(output)
  }
}

// PAK1 is 77 bytes of non-secret context and a 32-byte key, authenticated
// together. The Rust binding owns the encoding on both client platforms.
enum KeyEnvelope {
  static func wipe(_ bytes: inout [UInt8]) {
    bytes.withUnsafeMutableBytes { raw in
      if let ptr = raw.baseAddress { sodium_memzero(ptr, raw.count) }
    }
  }

  static func protect(_ key: [UInt8], under wrapping: [UInt8], context: [UInt8]) throws -> [UInt8] {
    guard key.count == 32, wrapping.count == 32, context.count == 77 else { throw cloudError }
    let nonce = try fresh(24)
    var plain = context + key
    defer { wipe(&plain) }
    var sealed = [UInt8](repeating: 0, count: 125)
    guard crypto_secretbox_easy(&sealed, plain, 109, nonce, wrapping) == 0 else { throw cloudError }
    return nonce + sealed
  }
  static func reveal(_ raw: [UInt8], under wrapping: [UInt8], context: [UInt8]) throws -> [UInt8] {
    guard raw.count == 149, wrapping.count == 32, context.count == 77 else { throw cloudError }
    var plain = [UInt8](repeating: 0, count: 109)
    defer { wipe(&plain) }
    guard
      crypto_secretbox_open_easy(
        &plain, Array(raw.dropFirst(24)), 125, Array(raw.prefix(24)), wrapping) == 0,
      sodium_memcmp(plain, context, 77) == 0
    else { throw cloudError }
    return Array(plain.suffix(32))
  }
  static func encode(_ raw: [UInt8]) -> String {
    "k1."
      + b64(raw).replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }
  static func decode(_ record: String) throws -> [UInt8] {
    guard record.utf8.count == 202, record.hasPrefix("k1.") else { throw cloudError }
    let encoded =
      String(record.dropFirst(3)).replacingOccurrences(of: "-", with: "+").replacingOccurrences(
        of: "_", with: "/") + "="
    let raw = try data64(encoded, 149)
    guard encode(raw) == record else { throw cloudError }
    return raw
  }
}
extension CloudSnapshot {
  func keyPrefix(_ purpose: String, _ slot: [String] = []) throws -> [UInt8] {
    try SharedCore.keyContext([purpose, owner, vault, String(epoch), publicKey, salt] + slot)
  }
  func protect(_ purpose: String, _ key: [UInt8], under wrapping: [UInt8], slot: [String] = [])
    throws -> String
  {
    try KeyEnvelope.encode(
      KeyEnvelope.protect(key, under: wrapping, context: keyPrefix(purpose, slot)))
  }
  private var previousKeys: Bool { master.utf8.count == 96 && auth.utf8.count == 96 }
  private func records() throws -> (String, String) {
    guard master.utf8.count == 202, master.hasPrefix("k1."), auth.utf8.count == 405 else {
      throw cloudError
    }
    let fields = auth.split(separator: ".", omittingEmptySubsequences: false)
    guard fields.count == 4, fields[0] == "k1", fields[2] == "k1",
      fields[1].utf8.count == 199, fields[3].utf8.count == 199
    else { throw cloudError }
    return ("k1." + fields[1], "k1." + fields[3])
  }
  func reveal(_ purpose: String, _ value: String, under wrapping: [UInt8], slot: [String] = [])
    throws -> [UInt8]
  {
    if previousKeys && value.utf8.count == 96 { return try openKey(value, wrapping) }
    if !previousKeys { _ = try records() }
    return try KeyEnvelope.reveal(
      KeyEnvelope.decode(value), under: wrapping, context: keyPrefix(purpose, slot))
  }
  func passwordMaster(_ pass: [UInt8]) throws -> [UInt8] {
    try reveal("password", master, under: pass)
  }
  func dataKey(_ mainKey: [UInt8]) throws -> [UInt8] {
    try reveal("auth", previousKeys ? auth : records().0, under: mainKey)
  }
  func signingSeed(_ mainKey: [UInt8]) throws -> [UInt8] {
    if previousKeys { return expand(mainKey, "signing") }
    return try reveal("signing", records().1, under: mainKey)
  }
}
