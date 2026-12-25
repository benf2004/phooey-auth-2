import Foundation

extension Entry {
  var link: String {
    get throws { try SharedCore.text(.export, fields) }
  }
  static func parse(_ text: String) throws -> Entry {
    let f = try SharedCore.parse(text)
    return Entry(issuer: f.issuer, account: f.account, seed: f.seed, algorithm: f.algorithm,
                 digits: f.digits, period: f.period)
  }
  static func batch(_ data: Data) throws -> [Entry] {
    guard data.count <= 2_500_000, var text = String(data: data, encoding: .utf8) else {
      throw VaultFailure("Choose a smaller UTF-8 text file.")
    }
    if text.first == "\u{FEFF}" { text.removeFirst() }
    var entries = [Entry]()
    for (i, line) in text.split(omittingEmptySubsequences: false, whereSeparator: { $0.isNewline })
      .enumerated()
    {
      var value = line.trimmingCharacters(in: .whitespaces)
      if value.isEmpty { continue }
      // Some text exports mark the end of each setup link with a backslash.
      if value.hasSuffix("\\") {
        value.removeLast()
        value = value.trimmingCharacters(in: .whitespaces)
      }
      do {
        entries.append(try parse(value))
      } catch {
        let reason = (error as? VaultFailure)?.message ?? "Check the setup link."
        throw VaultFailure("Check line " + String(i + 1) + ". " + reason)
      }
      if entries.count > 3000 { break }
    }
    guard (1...3000).contains(entries.count) else {
      throw VaultFailure("Choose 1 to 3,000 accounts.")
    }
    return entries
  }
}

// Compare only with the original destination. Two accounts in the same source
// can legitimately have identical labels and keys, with different settings.
struct LinkImport {
  let before: [Entry]
  let additions: [Entry]
  let skipped: Int

  init(_ data: Data, before: [Entry]) throws {
    let incoming = try Entry.batch(data)
    func key(_ row: Entry) -> [String] { [row.issuer, row.account, row.seed] }
    let indices: [Int] = try SharedCore.json(.merge, [before.map(key), incoming.map(key)])
    guard indices.allSatisfy(incoming.indices.contains) else { throw SharedCore.failure }
    let additions = indices.map { incoming[$0] }
    self.before = before
    self.additions = additions
    skipped = incoming.count - additions.count
  }
}
