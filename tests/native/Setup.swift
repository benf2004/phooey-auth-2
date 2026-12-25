import Foundation

@main struct SetupTest {
  struct Fixture: Decodable {
    struct Expected: Decodable {
      let text, issuer, account, seed, algorithm: String
      let digits, period: Int
      func matches(_ e: Entry) -> Bool {
        issuer == e.issuer && account == e.account && seed == e.seed && digits == e.digits
          && period == e.period && algorithm == e.algorithm && e.domains.isEmpty
      }
    }
    let valid: [Expected]
    let invalid: [String]
  }
  static func main() throws {
    let samples = try JSONDecoder().decode(
      Fixture.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
    var exported = [String]()
    for expected in samples.valid {
      let entry = try Entry.parse(expected.text)
      let restored = try Entry.parse(entry.link)
      precondition(expected.matches(entry) && expected.matches(restored))
      exported.append(try entry.link)
    }
    let full = try Entry.batch(Data(exported.joined(separator: "\r\n").utf8))
    precondition(full.count == 3000 && Set(full.map(\.id)).count == full.count)
    for (expected, actual) in zip(samples.valid, full) { precondition(expected.matches(actual)) }
    let good = exported[0]
    let template = try String(contentsOfFile: "src/otp-template.txt", encoding: .utf8)
      .trimmingCharacters(in: .whitespacesAndNewlines)
    let examples = samples.valid.prefix(16)
    let source = [template] + examples.map(\.text)
    let marked = source.map { $0 + "\\  " }.joined(separator: "\r\n")
    let imported = try Entry.batch(Data(marked.utf8))
    precondition(imported.count == source.count && imported[0].issuer == "Example Service")
    for (expected, actual) in zip(examples, imported.dropFirst()) {
      precondition(expected.matches(actual) && !actual.favorite)
    }
    let present = try Entry.parse(good)
    let other = exported[1]
    let batch = Data(("\u{feff}" + good + "\r\n" + other + "\r" + other).utf8)
    let plan = try LinkImport(batch, before: [present])
    precondition(plan.before == [present] && plan.additions.count == 2 && plan.skipped == 1)
    precondition(Set(plan.additions.map(\.id)).count == 2)
    let many = Array(repeating: present, count: 2999)
    precondition((try? LinkImport(batch, before: many)) == nil)
    precondition((try? Entry.batch(Data(String(repeating: good + "\n", count: 3001).utf8))) == nil)
    precondition((try? Entry.batch(Data(repeating: 65, count: 2_500_001))) == nil)
    for bad in samples.invalid {
      for newline in ["\n", "\r", "\r\n"] {
        let text = [good, "", good, bad, good].joined(separator: newline)
        do {
          _ = try Entry.batch(Data(text.utf8))
          fatalError("Unexpected successful import")
        } catch {
          precondition(
            error.localizedDescription.contains("line 4.")
              && !error.localizedDescription.contains(samples.valid[0].seed))
        }
      }
    }
    try Data(exported.joined(separator: "\n").utf8).write(
      to: URL(fileURLWithPath: CommandLine.arguments[2]))
    print(
      "Swift matched \(samples.valid.count) link imports, re-export and \(samples.invalid.count * 3) invalid batches."
    )
  }
}
