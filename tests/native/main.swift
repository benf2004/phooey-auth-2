import Foundation

let files = CommandLine.arguments
let pass = "only for tests 123"
let sample = try String(contentsOfFile: files[1], encoding: .utf8)
for prefix in [#"{"version":2,"#, #"{"extra":true,"#, #"{"\u0076ersion":2,"#] {
  let malformed = Data((prefix + sample.dropFirst()).utf8)
  precondition((try? Portable.envelope(malformed)) == nil)
}
print("Swift rejected ambiguous backup envelopes before password derivation.")
let entries = try Portable.restore(Data(contentsOf: URL(fileURLWithPath: files[1])), password: pass)
let first = entries[0]
let value = try first.code(at: Date(timeIntervalSince1970: 59))
precondition(first.modifiedAt == 1_735_603_200_123)
precondition(value == "996554" && first.favorite && first.domains == ["example.com"])
try Portable.package(entries, vault: UUID(), password: pass).write(
  to: URL(fileURLWithPath: files[2]))
print("Swift opened JS backup and verified OTP.")

struct Vector: Decodable {
  let period, digits, seconds: Int
  let algorithm, expected: String
}
let vectors = try JSONDecoder().decode(
  [Vector].self, from: Data(contentsOf: URL(fileURLWithPath: files[3])))
for v in vectors {
  let e = Entry(
    issuer: "Example", seed: "JBSWY3DPEHPK3PXP", algorithm: v.algorithm, digits: v.digits,
    period: v.period)
  let code = try e.code(at: Date(timeIntervalSince1970: Double(v.seconds)))
  precondition(code == v.expected)
}
precondition(vectors.count == 135)
for site in [
  "K.example", "127.0.0.1", "host", "*.example.com", "example.com.", "a..com", "example.com:443",
] {
  precondition((try? Entry.host(site)) == nil)
}
print("Swift matched all 135 JavaScript OTP vectors and rejected invalid hostnames.")

let many = try Portable.restore(Data(contentsOf: URL(fileURLWithPath: files[4])), password: pass)
precondition(many.count == 3000)
for (index, row) in many.enumerated() {
  precondition(row.issuer == "Service " + String(index))
  precondition(row.digits == 6 + index % 3 && row.favorite == (index % 2 == 1))
  precondition(row.domains == ["service" + String(index) + ".example.test"])
}
var extra = many[0]
extra.id = UUID()
precondition((try? Portable.package(many + [extra], vault: UUID(), password: pass)) == nil)
let tooLarge = many.map { entry in
  var row = entry
  row.account = String(repeating: "ü", count: 200)
  return row
}
precondition((try? Portable.package(tooLarge, vault: UUID(), password: pass)) == nil)
try Portable.package(many, vault: UUID(), password: pass).write(to: URL(fileURLWithPath: files[5]))
