import Clibsodium
import Foundation

struct Portable: Codable {
  static let failure = VaultFailure("Check the backup format and password.")
  static let suiteName = "argon2id13-m65536-t3-p1+secretstream"
  let format: String
  let version: Int
  let suite, backupId, vaultId: String
  let salt: Data
  var header: Data
  var box: Data
  private func key(_ password: String) throws -> [UInt8] {
    var key = [UInt8](repeating: 0, count: 32)
    guard sodium_init() >= 0, salt.count == 16, password.unicodeScalars.count >= 12,
      crypto_pwhash(
        &key, 32, password, UInt64(password.utf8.count), Array(salt), 3, 67_108_864,
        crypto_pwhash_alg_argon2id13()) == 0
    else { throw Self.failure }
    return key
  }
  static func package(_ entries: [Entry], vault: UUID, password: String) throws -> Data {
    var salt = [UInt8](repeating: 0, count: 16)
    guard sodium_init() >= 0 else { throw failure }
    randombytes_buf(&salt, salt.count)
    var p = Self(
      format: "phooey-encrypted", version: 2, suite: suiteName, backupId: UUID().uuidString,
      vaultId: vault.uuidString, salt: Data(salt), header: Data(), box: Data())
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    let ad = try SharedCore.backupContext(encoder.encode(p), writing: true)
    var plain = Array(try encoder.encode(entries.map(TransferEntry.init)))
    defer { plain.withUnsafeMutableBytes { sodium_memzero($0.baseAddress, $0.count) } }
    guard plain.count <= 1_499_983 else { throw VaultFailure("This backup is too large.") }
    guard try SharedCore.backupCount(plain) == entries.count else { throw failure }
    var key = try p.key(password)
    defer { key.withUnsafeMutableBytes { sodium_memzero($0.baseAddress, $0.count) } }
    var state = crypto_secretstream_xchacha20poly1305_state()
    var header = [UInt8](repeating: 0, count: 24)
    var box = [UInt8](repeating: 0, count: plain.count + 17)
    guard crypto_secretstream_xchacha20poly1305_init_push(&state, &header, key) == 0,
      crypto_secretstream_xchacha20poly1305_push(
        &state, &box, nil, plain, UInt64(plain.count), ad, UInt64(ad.count), 3) == 0
    else { throw failure }
    p.header = Data(header)
    p.box = Data(box)
    return try encoder.encode(p)
  }
  private static func checked(_ file: Data) throws -> (Portable, [UInt8]) {
    guard let ad = try? SharedCore.backupContext(file),
      let p = try? JSONDecoder().decode(Self.self, from: file)
    else { throw failure }
    return (p, ad)
  }
  static func envelope(_ file: Data) throws -> Portable {
    try checked(file).0
  }
  static func restore(_ file: Data, password: String) throws -> [Entry] {
    let (p, ad) = try checked(file)
    var key = try p.key(password)
    var plain = [UInt8](repeating: 0, count: p.box.count - 17)
    var tag: UInt8 = 0
    defer {
      key.withUnsafeMutableBytes { sodium_memzero($0.baseAddress, $0.count) }
      plain.withUnsafeMutableBytes { sodium_memzero($0.baseAddress, $0.count) }
    }
    var state = crypto_secretstream_xchacha20poly1305_state()
    guard crypto_secretstream_xchacha20poly1305_init_pull(&state, Array(p.header), key) == 0,
      crypto_secretstream_xchacha20poly1305_pull(
        &state, &plain, nil, &tag, Array(p.box), UInt64(p.box.count), ad, UInt64(ad.count)) == 0,
      tag == 3, let count = try? SharedCore.backupCount(plain),
      let rows = try? JSONDecoder().decode([TransferEntry].self, from: Data(plain)),
      rows.count == count
    else { throw failure }
    return try rows.map { try $0.decoded() }
  }
}
