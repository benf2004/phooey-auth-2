import Foundation

@main struct RoundTrip {
  static func main() async throws {
    let email = CommandLine.arguments[1]
    let cloud = try await CloudClient.login(email: email, password: "only for tests 123")
    if CommandLine.arguments.contains("--capacity") {
      for malformed in [
        #"{"version":1,"version":2}"#, #"{"nested":[{"id":1,"id":2}]}"#,
        #"{"id":1,"\u0069d":2}"#,
        String(repeating: "[", count: 17) + String(repeating: "]", count: 17),
      ] {
        precondition((try? checkWireJSON(Data(malformed.utf8))) == nil)
      }
      try checkWireJSON(Data(#"{"items":[{"id":"a"},{"id":"\"x\":4,{}[]"}]}"#.utf8))
      let preview = try JSONDecoder().decode(
        CloudSnapshot.self,
        from:
          Data(contentsOf: URL(fileURLWithPath: "tests/native/preview-cloud.json")))
      let oldKey = try openKey(preview.master, deriveKey("preview fixture only 123", preview.salt))
      let oldRows = try preview.decrypt(oldKey)
      precondition(!preview.signed && oldRows.count == 1 && oldRows[0].issuer == "Preview")
      let earlier = try JSONDecoder().decode(
        CloudSnapshot.self,
        from: Data(contentsOf: URL(fileURLWithPath: "tests/native/preview-signed.json")))
      let earlierMaster = try earlier.passwordMaster(
        deriveKey("preview fixture only 123", earlier.salt))
      let earlierRows = try earlier.decrypt(earlierMaster)
      precondition(
        earlier.signed && earlierRows.count == 1 && earlierRows.first?.id == oldRows.first?.id)
      let seed = try cloud.snapshot.signingSeed(cloud.mainKey)
      precondition(
        seed != expand(cloud.mainKey, "signing") && cloud.snapshot.master.count == 202
          && cloud.snapshot.auth.count == 405)
      let wrapped = String(cloud.snapshot.auth.prefix(202))
      precondition((try? cloud.snapshot.reveal("signing", wrapped, under: cloud.mainKey)) == nil)
      let slot = UUID().uuidString
      let recovery = try cloud.snapshot.protect(
        "recovery", seed, under: cloud.mainKey, slot: [slot, "2"])
      let opened = try cloud.snapshot.reveal(
        "recovery", recovery, under: cloud.mainKey, slot: [slot, "2"])
      precondition(opened == seed)
      precondition(
        (try? cloud.snapshot.reveal("recovery", recovery, under: cloud.mainKey, slot: [slot, "3"]))
          == nil)
      var upgraded = preview
      upgraded.version += 1
      try upgraded.encrypt(oldRows, oldKey)
      precondition(upgraded.follows(preview))
      var downgrade = preview
      downgrade.version = upgraded.version + 1
      precondition(!downgrade.follows(upgraded, allowRotation: true))
      let reopened = try upgraded.decrypt(oldKey)
      precondition(upgraded.signed && reopened.first?.id == oldRows.first?.id)
      precondition(
        cloud.entries.count == 3000 && cloud.snapshot.signed && cloud.snapshot.version == 2)
      let wire = try data64(cloud.snapshot.box)
      precondition(wire.count == 1_500_000)
      for (i, row) in cloud.entries.enumerated() {
        precondition(
          row.issuer == "Vault " + String(i) && row.digits == 6 + i % 3
            && row.favorite == (i % 2 == 0))
        precondition(row.domains == (i % 2 == 1 ? ["auth.example.test"] : []))
        precondition(row.modifiedAt == 1_735_603_200_123 + Int64(i))
      }
      for index in [6, 7, 8, 44, 107, 108, wire.count - 1] {
        var changed = wire
        changed[index] ^= 1
        var rejected = cloud.snapshot
        rejected.box = b64(changed)
        precondition((try? rejected.decrypt(cloud.mainKey)) == nil)
      }
      var rows = cloud.entries
      var next = cloud.snapshot
      rows[0].account = "x"
      precondition((try? next.encrypt(rows, cloud.mainKey)) == nil)
      rows[0].account = ""
      var extra = rows[0]
      extra.id = UUID()
      precondition((try? next.encrypt(rows + [extra], cloud.mainKey)) == nil)
      precondition((try? next.encrypt(rows.dropLast() + [rows[0]], cloud.mainKey)) == nil)
      precondition(next == cloud.snapshot)
      rows[2999].issuer = "Phone 2999"
      let request = try cloud.write(rows)
      let result = try await cloud.submit(request)
      precondition(result.version == 3 && result.box.count == 2_000_000)
      let replay = try await cloud.submit(request)
      precondition(replay == result)
      print(
        "Swift accepted a previous preview, rejected invalid proofs and preserved the original when either limit was exceeded."
      )
      return
    }
    precondition(cloud.entries.first?.issuer == "GitHub")
    let unchanged = try await CloudClient.call(
      .readVault, access: cloud.access, known: cloud.snapshot)
    precondition(unchanged.unchanged == true && unchanged.snapshot == nil)
    let metadata = try await CloudClient.call(.readAccess, access: cloud.access)
    let digest = try cloud.snapshot.digest()
    precondition(
      metadata.access?.vault == cloud.snapshot.vault && metadata.digest == digest
        && metadata.snapshot == nil)
    let value = try await cloud.submit(
      cloud.write(cloud.entries + [Entry(issuer: "Swift", seed: "JBSWY3DPEHPK3PXP")]))
    precondition(value.version == 3)
    let updated = try await CloudClient.call(
      .readVault, access: cloud.access, known: cloud.snapshot)
    precondition(updated.snapshot == value && updated.unchanged == nil)
    let c = CloudClient(
      access: cloud.access, snapshot: value, mainKey: cloud.mainKey,
      entries: try value.decrypt(cloud.mainKey))
    guard let webCode = readLine() else { throw cloudError }
    typealias Recovery = CloudClient.RecoveryCode
    let webText = "phooey! auth recovery code\r\n\r\n" + webCode + "\r\n\r\nKeep this file private."
    let fileCode = try Recovery.fromFile(Data(("\u{feff}" + webText).utf8))
    precondition(fileCode == webCode)
    try await c.activate(fileCode)
    let (code, _) = try await c.prepare()
    let typo = String(code.dropLast()) + (code.hasSuffix("0") ? "1" : "0")
    precondition((try? CloudClient.RecoveryCode.parse(typo)) == nil)
    let file = Recovery.document(code)
    let read = try Recovery.fromFile(file)
    precondition(read == code)
    let saved = String(decoding: file, as: UTF8.self)
    precondition(saved.contains("private") && saved.contains("activate") && saved.contains("sign-in"))
    for bad in [
      Data(), Data([0xff]), Data(typo.utf8), Data(repeating: 97, count: 8193),
      Data((saved + "\n" + webCode).utf8), Data(("Other file\n" + code).utf8),
      Data((code + "\n" + code).utf8), Data((saved + "\0").utf8),
    ] { precondition((try? Recovery.fromFile(bad)) == nil) }
    try await c.activate(read)
    let journal = try await CloudClient.reserve(code, password: "changed via native 123")
    let first = try await journal.finish("changed via native 123")
    let second = try await journal.finish("changed via native 123")
    precondition(first.access.session == second.access.session && second.entries.count == 2)
    let auth = try await second.reauthenticate("changed via native 123")
    let operation = try await second.stagePassword(
      password: "password rotation 234", revision: auth)
    let restored = try JSONDecoder().decode(
      ResetJournal.self, from: JSONEncoder().encode(operation))
    let rotated = try await restored.finishPassword("password rotation 234", access: second.access)
    let replay = try await restored.finishPassword("password rotation 234", access: second.access)
    precondition(replay.snapshot == rotated.snapshot)
    precondition(
      rotated.access.until == second.access.until && rotated.access.session == second.access.session
    )
    let next = try await rotated.prepare()
    print(next.0)

  }
}
