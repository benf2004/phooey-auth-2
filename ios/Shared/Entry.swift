import CPhooeyCore
import Foundation

struct VaultFailure: LocalizedError {
  let message: String
  init(_ message: String) { self.message = message }
  var errorDescription: String? { message }
}

struct Entry: Identifiable, Codable, Hashable {
  var id = UUID()
  var issuer = ""
  var account = ""
  var seed = ""
  var algorithm = "SHA1"
  var digits = 6
  var period = 30
  var favorite = false
  var domains = [String]()
  var binding = UUID()
  var modifiedAt: Int64? = Int64(Date().timeIntervalSince1970 * 1000)
  var label: String { account.isEmpty ? "Personal account" : account }

  struct Fields: Codable {
    let issuer, account, seed, algorithm: String
    let digits, period: Int
  }
  var fields: Fields {
    Fields(
      issuer: issuer, account: account, seed: seed, algorithm: algorithm, digits: digits,
      period: period)
  }

  static func host(_ text: String) throws -> String {
    let values: [String] = try SharedCore.json(.domains, [text])
    guard let value = values.first else { throw SharedCore.failure }
    return value
  }

  mutating func validate() throws {
    if let modifiedAt, !(0...8_640_000_000_000_000).contains(modifiedAt) {
      throw VaultFailure("Invalid modification date.")
    }
    let row: Fields = try SharedCore.json(.validate, fields)
    let approved: [String] = try SharedCore.json(.domains, domains)
    issuer = row.issuer
    account = row.account
    seed = row.seed
    domains = approved
  }

  func code(at time: Date = Date()) throws -> String {
    struct Request: Encodable {
      let seed, algorithm: String
      let digits, period: Int
      let seconds: UInt64
    }
    let now = time.timeIntervalSince1970
    guard now.isFinite, now >= 0, now < 9_007_199_254_740_992 else {
      throw VaultFailure("Check the device clock.")
    }
    let input = Request(
      seed: seed, algorithm: algorithm, digits: digits, period: period, seconds: UInt64(now))
    return try SharedCore.text(.code, input)
  }
}

struct TransferEntry: Codable {
  let id: UUID
  let issuer, account, seed, algorithm: String
  let digits, period: Int
  let favorite: Bool
  let domains: [String]
  let modifiedAt: Int64?
  init(_ e: Entry) {
    id = e.id
    issuer = e.issuer
    account = e.account
    seed = e.seed
    algorithm = e.algorithm
    digits = e.digits
    period = e.period
    favorite = e.favorite
    domains = e.domains
    modifiedAt = e.modifiedAt
  }
  func decoded() throws -> Entry {
    var e = Entry(
      id: id, issuer: issuer, account: account, seed: seed, algorithm: algorithm, digits: digits,
      period: period, favorite: favorite, domains: domains, modifiedAt: modifiedAt)
    try e.validate()
    guard e.seed == seed, e.issuer == issuer, e.account == account, e.domains.count == domains.count
    else { throw SharedCore.failure }
    return e
  }
}

enum SharedCore {
  enum Action: UInt32 {
    case validate = 1, parse, export, merge, domains, code, backupRead, backupWrite, backupRows,
      cloudEncode, cloudDecode, cloudScope, keyContext
  }
  static let failure = VaultFailure("Check the account details and try again.")

  // Never surface a JSON error containing an entry, setup URI or secret.
  private static func invoke<T>(_ action: Action, _ input: inout Data, _ read: (Data) throws -> T)
    throws -> T
  {
    defer { input.resetBytes(in: input.indices) }
    guard pa_version() == 1, input.count <= 12_000_000 else { throw failure }
    let length = input.count
    let capacity = max(length, action == .merge ? 16384 : action == .code ? 256 : 8192)
    input.count = capacity
    let result = input.withUnsafeMutableBytes { bytes in
      pa_invoke(
        action.rawValue, bytes.bindMemory(to: UInt8.self).baseAddress, UInt32(length),
        UInt32(capacity))
    }
    guard result != 0, abs(Int(result)) <= capacity else { throw failure }
    let value = input.prefix(abs(Int(result)))
    if result < 0 { throw VaultFailure(String(decoding: value, as: UTF8.self)) }
    do { return try read(value) } catch { throw failure }
  }

  static func json<T: Encodable, U: Decodable>(_ action: Action, _ value: T) throws -> U {
    var bytes = try JSONEncoder().encode(value)
    return try invoke(action, &bytes) { try JSONDecoder().decode(U.self, from: $0) }
  }
  static func text<T: Encodable>(_ action: Action, _ value: T) throws -> String {
    var bytes = try JSONEncoder().encode(value)
    return try invoke(action, &bytes) { String(decoding: $0, as: UTF8.self) }
  }
  static func backupContext(_ file: Data, writing: Bool = false) throws -> [UInt8] {
    guard file.count <= 2_500_000 else { throw failure }
    var bytes = file
    return try invoke(writing ? .backupWrite : .backupRead, &bytes) { Array($0) }
  }
  static func backupCount(_ plain: [UInt8]) throws -> Int {
    var bytes = Data(plain)
    return try invoke(.backupRows, &bytes) { try JSONDecoder().decode(Int.self, from: $0) }
  }
  private struct CloudRow: Codable {
    let row: TransferEntry
    let vault: String
  }
  static func encodeRecord(_ entry: Entry, vault: String) throws -> [UInt8] {
    var bytes = try JSONEncoder().encode(CloudRow(row: TransferEntry(entry), vault: vault))
    return try invoke(.cloudEncode, &bytes) { Array($0) }
  }
  static func decodeRecord(_ plain: [UInt8], vault: String) throws -> Entry {
    var bytes = Data(plain)
    let record = try invoke(.cloudDecode, &bytes) {
      try JSONDecoder().decode(CloudRow.self, from: $0)
    }
    guard record.vault == vault else { throw failure }
    return try record.row.decoded()
  }
  static func keyContext(_ fields: [String]) throws -> [UInt8] {
    var bytes = try JSONEncoder().encode(fields)
    return try invoke(.keyContext, &bytes) { Array($0) }
  }
  static func snapshotScope(_ fields: [String]) throws -> [UInt8] {
    var bytes = try JSONEncoder().encode(fields)
    return try invoke(.cloudScope, &bytes) { Array($0) }
  }
  static func parse(_ value: String) throws -> Entry.Fields {
    var bytes = Data(value.utf8)
    return try invoke(.parse, &bytes) { try JSONDecoder().decode(Entry.Fields.self, from: $0) }
  }
}
